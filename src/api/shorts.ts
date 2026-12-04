// Shorts: videos under 10 minutes, for the swipe feed. Like TikTok / Reels, landscape clips are allowed
// too; the feed shows them fitted into the portrait frame.
//
// archive.org's search has no usable length field (runtime is almost never filled in), so we search the
// places short clips live (mirrored TikToks and YouTube Shorts, things tagged "shorts" / "vertical video")
// limited to small items (MAX_ITEM_BYTES, which keeps out long videos and huge channel archives), then
// check each item's files for a clip that runs at most MAX_SECONDS.
// Channel archives hold many clips in one item; each qualifying clip becomes its own short.
//
// To feel instant like TikTok:
//  - several small searches run side by side (one big OR-search is slow and often fails on archive.org),
//  - each clip is added the moment its item has been checked, not after a whole batch,
//  - clips found last time are kept on this computer and shown straight away on the next visit,
//  - clips you've already watched are left out.

import { useSyncExternalStore } from 'react';
import { getItem, search, type Video } from './archive';
import { interests, isUnwanted, tagQuery, topTags } from '../store/interests';

const PLACES = ['collection:tiktoks', 'subject:shorts', 'subject:"youtube shorts"', 'subject:tiktok', 'subject:"vertical video"'];
const MAX_ITEM_BYTES = 30_000_000;
const SMALL = `item_size:[* TO ${MAX_ITEM_BYTES}]`;
const SOURCES = PLACES.map((p) => `${p} AND ${SMALL}`);
/** The same places in one query, for the recommendations search (combined with your tags). */
export const SHORTS_QUERY = `(${PLACES.join(' OR ')}) AND ${SMALL}`;
const MAX_SECONDS = 10 * 60;
const PAGE_ROWS = 15;
const PER_ITEM = 25; // cap clips taken from one channel archive so it can't flood the feed
const WORKERS = 8; // item checks running at once
const BATCH = 10; // new clips per loadMoreShorts
const SEARCH_TIMEOUT = 35_000; // the desktop app itself gives up after 30 s
const START_PAGES = 8; // start each search on a random early page, so every visit isn't the same feed
const CACHE_KEY = 'matinee.shorts.cache.v2'; // v2: landscape clips allowed
const WATCHED_KEY = 'matinee.shorts.watched.v1';
const CACHE_MAX = 150;
const CACHE_MAX_AGE = 3 * 86_400_000;

export interface Short {
  key: string; // identifier + file, unique per clip
  identifier: string;
  title: string; // the item's title for single clips, the clip's own title inside channel archives
  creator?: string;
  subjects: string[]; // archive.org tags, for on-device recommendations
  video: Video;
}

export const shortKey = (identifier: string, file: string) => `${identifier}/${file}`;

export function isShortVideo(v: Video) {
  return !!(v.durationSec && v.durationSec <= MAX_SECONDS);
}

/** Wider than tall: shown fitted into the portrait frame, with a fullscreen button. */
export const isLandscape = (v: Video) => !!(v.width && v.height && v.width > v.height);

async function shortsFromItem(identifier: string): Promise<Short[]> {
  const item = await getItem(identifier);
  const clips = item.videos.filter(isShortVideo).slice(0, PER_ITEM);
  return clips.map((video) => ({
    key: shortKey(identifier, video.file),
    identifier,
    title: clips.length > 1 || item.videos.length > 1 ? video.title : item.title,
    creator: item.creator,
    subjects: item.subjects,
    video,
  }));
}

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('archive.org search timed out')), ms))]);

const shuffle = <T,>(a: T[]) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// ---------- what you've watched, and last visit's clips (both only on this computer) ----------

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const watched = new Set<string>(readJson<string[]>(WATCHED_KEY, []));

/** Remember a clip as seen so it doesn't come back in later feeds. */
export function markWatched(key: string) {
  if (watched.has(key)) return;
  watched.add(key);
  writeJson(WATCHED_KEY, [...watched].slice(-3000));
}

function loadCache(): Short[] {
  const c = readJson<{ at: number; shorts: Short[] } | null>(CACHE_KEY, null);
  if (!c || Date.now() - c.at > CACHE_MAX_AGE) return [];
  return shuffle(c.shorts.filter((s) => s?.video?.url && !watched.has(s.key) && !isUnwanted(s.key, s.subjects ?? [])));
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function saveCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const unseen = state.shorts.filter((s) => !watched.has(s.key)).slice(-CACHE_MAX);
    writeJson(CACHE_KEY, { at: Date.now(), shorts: unseen });
  }, 1000);
}

// ---------- one shared feed, so the Home row and the swipe viewer show the same list ----------

interface FeedState {
  shorts: Short[];
  loading: boolean;
  done: boolean;
  error?: string;
}

const cachedAtStart = loadCache();
let state: FeedState = { shorts: cachedAtStart, loading: false, done: false };
const seen = new Set<string>(cachedAtStart.map((s) => s.key));
const seenItems = new Set<string>();
const listeners = new Set<() => void>();

function set(patch: Partial<FeedState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function add(clips: Short[]) {
  const fresh = clips.filter((s) => !seen.has(s.key) && !watched.has(s.key) && !isUnwanted(s.key, s.subjects));
  if (!fresh.length) return 0;
  fresh.forEach((s) => seen.add(s.key));
  set({ shorts: [...state.shorts, ...fresh] });
  saveCache();
  return fresh.length;
}

interface Source {
  query: string;
  weight: number; // how many items to take from it per round
  page: number;
  wrapped: boolean; // started on a random page and has gone back to page 1
  done: boolean;
  queue: string[]; // item identifiers found but not checked yet
  fetching?: Promise<void>;
  failedAt?: number;
}

const sources = new Map<string, Source>();

function source(query: string, weight: number) {
  let s = sources.get(query);
  if (!s) {
    s = { query, weight, page: Math.floor(Math.random() * START_PAGES), wrapped: false, done: false, queue: [] };
    sources.set(query, s);
  }
  s.weight = weight;
  return s;
}

/** Fetch the next search page of a source into its queue. */
function refill(s: Source): Promise<void> {
  if (!s.fetching) {
    s.fetching = (async () => {
      try {
        s.page += 1;
        const res = await withTimeout(search({ query: s.query, sort: 'week desc', rows: PAGE_ROWS, page: s.page }), SEARCH_TIMEOUT);
        const ids = res.items.map((i) => i.identifier).filter((id) => !seenItems.has(id));
        ids.forEach((id) => seenItems.add(id));
        s.queue.push(...ids);
        if (s.page * PAGE_ROWS >= res.total) {
          // ran past the end: if we started part-way in, go back to the start once
          if (!s.wrapped && s.page > 1) {
            s.wrapped = true;
            s.page = 0;
          } else s.done = true;
        }
        s.failedAt = undefined;
      } catch {
        s.page -= 1; // try this page again later
        s.failedAt = Date.now();
      } finally {
        s.fetching = undefined;
      }
    })();
  }
  return s.fetching;
}

const usable = (s: Source) => !s.done && !(s.failedAt && Date.now() - s.failedAt < 10_000);

/** Next item to check, taking from sources in weighted turns; refills queues as needed. */
async function nextItem(order: Source[]): Promise<string | undefined> {
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const s of order) if (s.queue.length) return s.queue.shift();
    const live = order.filter(usable);
    if (!live.length) return undefined;
    // wait for whichever search answers first
    await Promise.race(live.map(refill));
  }
  for (const s of order) if (s.queue.length) return s.queue.shift();
  return undefined;
}

let loadingRun: Promise<void> | undefined;

/** Add about BATCH new clips, streaming them in one by one as they're found. */
export function loadMoreShorts(): Promise<void> {
  if (loadingRun) return loadingRun;
  if (state.done) return Promise.resolve();
  loadingRun = (async () => {
    set({ loading: true, error: undefined });
    const tags = tagQuery(topTags(interests.get(), 5));
    const general = SOURCES.map((q) => source(q, 1));
    const personal = tags ? [source(`${SHORTS_QUERY} AND ${tags}`, 2)] : [];
    const all = [...personal, ...general];
    // weighted round-robin order: your tags twice, then each general source once
    const order = all.flatMap((s) => Array.from({ length: s.weight }, () => s));
    let added = 0;
    let turn = 0;
    const worker = async () => {
      while (added < BATCH) {
        const rotated = [...order.slice(turn % order.length), ...order.slice(0, turn % order.length)];
        turn++;
        const id = await nextItem(rotated);
        if (!id) return;
        added += add(await shortsFromItem(id).catch(() => []));
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
    const done = all.every((s) => s.done && !s.queue.length);
    const failed = !added && all.some((s) => s.failedAt);
    set({
      loading: false,
      done,
      error: failed && !state.shorts.length ? "archive.org isn't answering right now." : undefined,
    });
  })().finally(() => (loadingRun = undefined));
  return loadingRun;
}

/** After a dislike: drop upcoming clips (after `index`) that you now don't want, so they never come up. */
export function pruneUnwanted(index: number) {
  const later = state.shorts.slice(index + 1);
  const kept = later.filter((s) => !isUnwanted(s.key, s.subjects));
  if (kept.length !== later.length) {
    set({ shorts: [...state.shorts.slice(0, index + 1), ...kept] });
    saveCache();
  }
}

/** Make sure a specific clip (e.g. opened from a link) is in the feed; returns its index. */
export async function ensureShort(identifier: string, file?: string): Promise<number> {
  const at = () => state.shorts.findIndex((s) => s.identifier === identifier && (!file || s.video.file === file));
  if (at() >= 0) return at();
  const clips = (await shortsFromItem(identifier)).filter((s) => !seen.has(s.key));
  clips.forEach((s) => seen.add(s.key));
  set({ shorts: [...clips, ...state.shorts] });
  return Math.max(0, at());
}

export function useShorts(): FeedState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
