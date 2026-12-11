// Who uploaded an item, as archive.org's "Uploaded by" box shows it: their screen name, their profile handle
// and, when they set one, their profile picture. The metadata API only has the uploader's e-mail, so the name
// comes from the item page (read once per item, then remembered).
import { getJson, getText, htmlToText, IA } from './archive';

export interface Uploader {
  name: string;
  /** archive.org's id for the profile, the part after "@" in /details/@handle */
  handle: string;
  /** the profile picture, only when the uploader has one */
  avatar?: string;
}

const KEY = 'matinee.uploaders.v1';
interface Store {
  items: Record<string, [string, string]>; // item id → [name, handle]
  avatars: Record<string, 0 | 1>; // handle → has a picture
}
const store: Store = (() => {
  try {
    return { items: {}, avatars: {}, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { items: {}, avatars: {} };
  }
})();
const save = () => {
  const keys = Object.keys(store.items);
  if (keys.length > 600) keys.slice(0, keys.length - 600).forEach((k) => delete store.items[k]);
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* storage full: it's only a cache */
  }
};

export const avatarUrl = (handle: string) => `${IA}/services/img/@${encodeURIComponent(handle)}`;

async function hasAvatar(handle: string): Promise<boolean> {
  const known = store.avatars[handle];
  if (known != null) return known === 1;
  try {
    const j = await getJson<{ result?: { name: string }[] }>(`${IA}/metadata/@${encodeURIComponent(handle)}/files`);
    const yes = (j.result ?? []).some((f) => /_itemimage\.(jpe?g|png|gif)$/i.test(f.name));
    store.avatars[handle] = yes ? 1 : 0;
    save();
    return yes;
  } catch {
    return false; // not remembered: try again next time
  }
}

// at most three item pages in flight: they're ~45 KB each and a results list asks for a lot of them
let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 3) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

const pending = new Map<string, Promise<Uploader | undefined>>();
export function getUploader(id: string): Promise<Uploader | undefined> {
  let p = pending.get(id);
  if (!p) {
    p = (async () => {
      let hit = store.items[id];
      if (!hit) {
        const html = await slot(() => getText(`${IA}/details/${encodeURIComponent(id)}`));
        const m = /href="\/details\/@([^"]+)"\s+class="item-upload-info__uploader-name">\s*([^<]*?)\s*</.exec(html);
        if (!m) return undefined;
        hit = [htmlToText(m[2]) || m[2], decodeURIComponent(m[1])];
        store.items[id] = hit;
        save();
      }
      const [name, handle] = hit;
      return { name, handle, avatar: (await hasAvatar(handle)) ? avatarUrl(handle) : undefined };
    })().catch(() => {
      pending.delete(id); // network trouble: allow a retry later
      return undefined;
    });
    pending.set(id, p);
  }
  return p;
}

/** The uploader's e-mail is only used to search for their other items, never shown. */
export function getUploaderKey(id: string): Promise<string | undefined> {
  return getJson<{ result?: string }>(`${IA}/metadata/${encodeURIComponent(id)}/metadata/uploader`).then((j) => j.result || undefined);
}
