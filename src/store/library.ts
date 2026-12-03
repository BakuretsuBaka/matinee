// Local, per-device state: "My List" and watch progress. Kept in localStorage for now;
// swap for a file in app.getPath('userData') if it needs to survive cache clears.
import { useSyncExternalStore } from 'react';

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

interface LibraryState {
  myList: Record<string, SavedItem>;
  progress: Record<string, Progress>; // key: identifier (last file watched in that item)
}

const KEY = 'matinee.library.v1';
const listeners = new Set<() => void>();

function load(): LibraryState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { myList: {}, progress: {}, ...JSON.parse(raw) };
  } catch {}
  return { myList: {}, progress: {} };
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
    if (myList[item.identifier]) delete myList[item.identifier];
    else myList[item.identifier] = { ...item, addedAt: Date.now() };
    commit({ ...state, myList });
  },

  saveProgress(p: Omit<Progress, 'updatedAt'>) {
    const progress = { ...state.progress };
    // Treat >95% watched as finished: drop it from "Continue watching".
    if (p.duration > 0 && p.position / p.duration > 0.95) delete progress[p.identifier];
    else if (p.position > 10) progress[p.identifier] = { ...p, updatedAt: Date.now() };
    commit({ ...state, progress });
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
