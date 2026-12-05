// Local, per-device state: "My List" and watch progress. Kept in localStorage for now;
// swap for a file in app.getPath('userData') if it needs to survive cache clears.
import { useSyncExternalStore } from 'react';
import { getPrefs } from './prefs';

export interface SavedItem {
  identifier: string;
  title: string;
  year?: number;
  addedAt: number;
}

export interface Progress {
  identifier: string;
  title: string;
  file: string;
  position: number;
  duration: number;
  updatedAt: number;
}

/** Something you opened, for the History page. */
export interface HistoryEntry {
  identifier: string;
  title: string;
  creator?: string;
  /** Opened as a film (title/watch pages) or a video (For you watch page). */
  kind: 'film' | 'video';
  watchedAt: number;
}

interface LibraryState {
  myList: Record<string, SavedItem>;
  progress: Record<string, Progress>; // key: identifier (last file watched in that item)
  history: Record<string, HistoryEntry>; // key: identifier; insertion order = oldest first
}

const HISTORY_MAX = 1000;

/** Told about each My List change you make here, so it can be copied to archive.org (api/favoritesSync.ts). */
let myListHook: ((identifier: string, added: boolean) => void) | undefined;

const KEY = 'matinee.library.v1';
const listeners = new Set<() => void>();

function load(): LibraryState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { myList: {}, progress: {}, history: {}, ...JSON.parse(raw) };
  } catch {}
  return { myList: {}, progress: {}, history: {} };
}

let state = load();

function commit(next: LibraryState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  listeners.forEach((l) => l());
}

export const library = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => state,

  toggleMyList(item: Omit<SavedItem, 'addedAt'>) {
    const myList = { ...state.myList };
    const added = !myList[item.identifier];
    if (added) myList[item.identifier] = { ...item, addedAt: Date.now() };
    else delete myList[item.identifier];
    commit({ ...state, myList });
    myListHook?.(item.identifier, added);
  },

  /** Changes that came from archive.org (not passed back to the hook). */
  applyMyList(add: SavedItem[], remove: string[]) {
    if (!add.length && !remove.length) return;
    const myList = { ...state.myList };
    for (const id of remove) delete myList[id];
    for (const item of add) myList[item.identifier] ??= item;
    commit({ ...state, myList });
  },

  onMyListChange(fn: typeof myListHook) {
    myListHook = fn;
  },

  saveProgress(p: Omit<Progress, 'updatedAt'>) {
    const progress = { ...state.progress };
    // Treat >95% watched as finished: drop it from "Continue watching".
    if (p.duration > 0 && p.position / p.duration > 0.95) delete progress[p.identifier];
    else if (p.position > 10) progress[p.identifier] = { ...p, updatedAt: Date.now() };
    commit({ ...state, progress });
  },

  addHistory(entry: Omit<HistoryEntry, 'watchedAt'>) {
    if (!getPrefs().keepHistory) return;
    const history = { ...state.history };
    delete history[entry.identifier]; // re-insert so it moves to the newest end
    history[entry.identifier] = { ...entry, watchedAt: Date.now() };
    const keys = Object.keys(history);
    keys.slice(0, Math.max(0, keys.length - HISTORY_MAX)).forEach((k) => delete history[k]);
    commit({ ...state, history });
  },

  removeHistory(id: string) {
    const history = { ...state.history };
    delete history[id];
    commit({ ...state, history });
  },

  clearHistory() {
    commit({ ...state, history: {} });
  },

  removeProgress(id: string) {
    const progress = { ...state.progress };
    delete progress[id];
    commit({ ...state, progress });
  },
};

export function useLibrary<T>(selector: (s: LibraryState) => T): T {
  return useSyncExternalStore(library.subscribe, () => selector(library.get()));
}
