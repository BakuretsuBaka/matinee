// Keeps My List and the archive.org account's "Favorites" list the same (desktop app, when logged in).
//
// A full sync is a three-way merge against what both sides held after the last sync (`base`), so a removal
// on either side wins over the other side still having it, and anything new on either side is copied over.
// archive.org lists can also hold books, audio and so on; Matinee leaves those alone (it only ever removes
// something from archive.org that it saw on both sides before).
//
// Changes you make here are sent right away; a full sync runs at start-up, on logging in, when the window
// comes back to the front (at most every 5 minutes) and from Settings.
import { useSyncExternalStore } from 'react';
import { library, type SavedItem } from '../store/library';
import { getPrefs } from '../store/prefs';
import { account, cleanError } from './account';
import { search } from './archive';

interface SyncMemory {
  screenname: string;
  /** On both sides after the last sync. */
  base: string[];
  /** On archive.org but not videos (or hidden by the mature filter): not brought into My List. */
  skip: string[];
  at: number;
}

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'error';
  at?: number;
  listName?: string;
  count?: number;
  error?: string;
}

const KEY = 'matinee.favsync.v1';
const REFRESH_EVERY = 5 * 60_000;

let status: SyncStatus = { state: 'off' };
const listeners = new Set<() => void>();
function setStatus(next: SyncStatus) {
  status = next;
  listeners.forEach((l) => l());
}

function memory(screenname: string): SyncMemory | undefined {
  try {
    const m = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SyncMemory | null;
    return m?.screenname === screenname ? m : undefined; // a different account starts over
  } catch {
    return undefined;
  }
}
function remember(m: SyncMemory) {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {}
}

const enabled = () => !!window.native?.account && account.get().loggedIn && getPrefs().syncFavorites !== false;

/** The merge itself (exported for tests): what each side should end up holding. */
export function mergeLists(local: Set<string>, remote: Set<string>, base: Set<string> | undefined) {
  const all = new Set([...local, ...remote]);
  const result = new Set<string>();
  for (const id of all) {
    // on both sides before, now gone from one of them: it was removed there
    const removed = base?.has(id) && (!local.has(id) || !remote.has(id));
    if (!removed) result.add(id);
  }
  return {
    addRemote: [...result].filter((id) => !remote.has(id)),
    removeRemote: [...remote].filter((id) => !result.has(id)),
    addLocal: [...result].filter((id) => !local.has(id)),
    removeLocal: [...local].filter((id) => !result.has(id)),
  };
}

/** Titles and years for items to add to My List; anything that isn't a (visible) video is left out. */
async function describe(ids: string[]): Promise<SavedItem[]> {
  const out: SavedItem[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const page = await search({ query: `identifier:(${chunk.map((id) => `"${id}"`).join(' OR ')})`, rows: chunk.length, sort: 'addeddate desc' });
    for (const it of page.items) out.push({ identifier: it.identifier, title: it.title, year: it.year, addedAt: Date.now() });
  }
  return out;
}

let running: Promise<void> | undefined;

export function syncNow(): Promise<void> {
  if (!enabled()) {
    setStatus({ state: 'off' });
    return Promise.resolve();
  }
  running ??= (async () => {
    const fav = window.native!.account;
    const screenname = account.get().screenname ?? '';
    setStatus({ ...status, state: 'syncing', error: undefined });
    try {
      const remoteList = await fav.favorites();
      const mem = memory(screenname);
      const skip = new Set(mem?.skip ?? []);
      const local = new Set(Object.keys(library.get().myList));
      const remote = new Set(remoteList.identifiers.filter((id) => !skip.has(id)));
      const plan = mergeLists(local, remote, mem ? new Set(mem.base) : undefined);

      const added = await describe(plan.addLocal);
      const addedIds = new Set(added.map((a) => a.identifier));
      for (const id of plan.addLocal) if (!addedIds.has(id)) skip.add(id);
      library.applyMyList(added, plan.removeLocal);

      const failed: string[] = [];
      for (const id of plan.addRemote) await fav.addFavorite(id).catch(() => failed.push(id));
      for (const id of plan.removeRemote) await fav.removeFavorite(id).catch(() => failed.push(id));

      // both sides now hold this (anything that failed gets another go next time)
      const nowLocal = new Set(Object.keys(library.get().myList));
      const base = [...nowLocal].filter((id) => !failed.includes(id) && (remote.has(id) || plan.addRemote.includes(id)));
      remember({ screenname, base, skip: [...skip], at: Date.now() });
      setStatus({
        state: failed.length ? 'error' : 'idle',
        at: Date.now(),
        listName: remoteList.name,
        count: nowLocal.size,
        error: failed.length ? `${failed.length} change${failed.length === 1 ? '' : 's'} couldn’t be saved on archive.org; will retry.` : undefined,
      });
    } catch (e) {
      setStatus({ ...status, state: 'error', error: cleanError(e) });
    }
  })().finally(() => (running = undefined));
  return running;
}

/** A change you just made in My List: send it now, and keep `base` in step so the next sync agrees. */
async function push(identifier: string, added: boolean) {
  if (!enabled()) return;
  const fav = window.native!.account;
  const screenname = account.get().screenname ?? '';
  try {
    await (added ? fav.addFavorite(identifier) : fav.removeFavorite(identifier));
    const mem = memory(screenname);
    if (mem) {
      const base = new Set(mem.base);
      if (added) base.add(identifier);
      else base.delete(identifier);
      remember({ ...mem, base: [...base] });
    }
    setStatus({ ...status, state: 'idle', at: Date.now(), count: Object.keys(library.get().myList).length, error: undefined });
  } catch (e) {
    setStatus({ ...status, state: 'error', error: cleanError(e) });
  }
}

export function startFavoritesSync() {
  if (!window.native?.account) return;
  library.onMyListChange((id, added) => void push(id, added));
  let wasLoggedIn = false;
  window.native.account.onChange((s) => {
    if (s.loggedIn && !wasLoggedIn) void syncNow();
    if (!s.loggedIn) setStatus({ state: 'off' });
    wasLoggedIn = s.loggedIn;
  });
  window.native.account.status().then((s) => {
    wasLoggedIn = s.loggedIn;
    if (s.loggedIn) void syncNow();
  }, () => undefined);
  window.addEventListener('focus', () => {
    if (enabled() && Date.now() - (status.at ?? 0) > REFRESH_EVERY) void syncNow();
  });
}

export function useFavoritesSync(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}
