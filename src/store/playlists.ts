// Your playlists and the play queue ("Play next"). Kept on this computer, like My List.
import { useSyncExternalStore } from 'react';

export interface QueueItem {
  identifier: string;
  title: string;
  creator?: string;
}

export interface Playlist {
  id: string;
  name: string;
  items: QueueItem[];
  createdAt: number;
  updatedAt: number;
}

interface State {
  lists: Record<string, Playlist>;
  /** Up next, in order: what "Play next" / "Add to queue" put there. It plays before anything else. */
  queue: QueueItem[];
}

const KEY = 'matinee.playlists.v1';
const QUEUE_MAX = 200;
const listeners = new Set<() => void>();

function load(): State {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { lists: raw.lists ?? {}, queue: Array.isArray(raw.queue) ? raw.queue : [] };
  } catch {
    return { lists: {}, queue: [] };
  }
}

let state = load();

function commit(next: State) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  listeners.forEach((l) => l());
}

const slim = (i: QueueItem): QueueItem => ({ identifier: i.identifier, title: i.title, creator: i.creator });
const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const touch = (p: Playlist, items: QueueItem[]): Playlist => ({ ...p, items, updatedAt: Date.now() });

export const playlists = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => state,

  /** A new playlist, optionally starting with `first`. Returns its id. */
  create(name: string, first?: QueueItem): string {
    const id = newId();
    const now = Date.now();
    commit({
      ...state,
      lists: { ...state.lists, [id]: { id, name: name.trim().slice(0, 80) || 'Untitled playlist', items: first ? [slim(first)] : [], createdAt: now, updatedAt: now } },
    });
    return id;
  },

  rename(id: string, name: string) {
    const p = state.lists[id];
    const n = name.trim().slice(0, 80);
    if (p && n) commit({ ...state, lists: { ...state.lists, [id]: { ...p, name: n, updatedAt: Date.now() } } });
  },

  remove(id: string) {
    const lists = { ...state.lists };
    delete lists[id];
    commit({ ...state, lists });
  },

  /** Adds to the end; an item is in a playlist once. */
  add(id: string, item: QueueItem) {
    const p = state.lists[id];
    if (!p || p.items.some((i) => i.identifier === item.identifier)) return;
    commit({ ...state, lists: { ...state.lists, [id]: touch(p, [...p.items, slim(item)]) } });
  },

  drop(id: string, identifier: string) {
    const p = state.lists[id];
    if (p) commit({ ...state, lists: { ...state.lists, [id]: touch(p, p.items.filter((i) => i.identifier !== identifier)) } });
  },

  /** Moves the item at `from` to `to`. */
  move(id: string, from: number, to: number) {
    const p = state.lists[id];
    if (!p || from === to || from < 0 || to < 0 || from >= p.items.length || to >= p.items.length) return;
    const items = [...p.items];
    items.splice(to, 0, items.splice(from, 1)[0]);
    commit({ ...state, lists: { ...state.lists, [id]: touch(p, items) } });
  },

  /** "Play next": it becomes the very next thing, ahead of what's already queued. */
  playNext(item: QueueItem) {
    commit({ ...state, queue: [slim(item), ...state.queue.filter((i) => i.identifier !== item.identifier)].slice(0, QUEUE_MAX) });
  },

  /** "Add to queue": after everything already queued. */
  enqueue(item: QueueItem) {
    if (state.queue.some((i) => i.identifier === item.identifier)) return;
    commit({ ...state, queue: [...state.queue, slim(item)].slice(0, QUEUE_MAX) });
  },

  unqueue(identifier: string) {
    commit({ ...state, queue: state.queue.filter((i) => i.identifier !== identifier) });
  },

  /** Takes the next queued item off the queue and returns it. */
  shiftQueue(): QueueItem | undefined {
    const [first, ...rest] = state.queue;
    if (first) commit({ ...state, queue: rest });
    return first;
  },

  clearQueue() {
    if (state.queue.length) commit({ ...state, queue: [] });
  },
};

/** Subscribe to a slice of the state, like `useLibrary`. */
export function usePlaylistStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(playlists.subscribe, () => select(state));
}

/** Newest-changed first. */
export const sortedLists = (lists: Record<string, Playlist>) => Object.values(lists).sort((a, b) => b.updatedAt - a.updatedAt);

/** The video page's address, optionally playing as part of playlist `list` at position `li`. */
export const watchUrl = (id: string, ctx?: { list?: string; li?: number }) =>
  `/v/${encodeURIComponent(id)}${ctx?.list ? `?list=${encodeURIComponent(ctx.list)}&li=${ctx.li ?? 0}` : ''}`;
