// Shorts: a TikTok-style feed of any short video on archive.org (up to 10 minutes, any orientation).
// It's deliberately archive.org roulette: anything from cartoons and newsreels to home videos and mirrored
// clips. With recommendations on, it adapts: your favourite tags get searches of their own and make up
// most of the feed (a different weighted-random mix of them each round), and disliked tags and uploaders
// are kept out.
//
// archive.org's search has no usable length field (runtime is almost never filled in), so searches are
// limited to small items (MAX_ITEM_BYTES, which keeps out feature films and huge archives), then each
// item's files are checked for a clip that runs at most MAX_SECONDS.
//
// To feel instant:
//  - several searches run side by side, each on a random page under a random sort order,
//  - each clip is added the moment its item has been checked, not after a whole batch,
//  - a few clips from last time are kept on this computer and shown straight away on the next visit,
//  - clips you've already seen are left out.

import { useSyncExternalStore } from 'react';
import { getItem, NATIVE_QUERY, search, type SortKey, type Video } from './archive';
import { isUnwanted, likeBoost, normTag, sampleTags, signals, tagQuery } from '../store/interests';

const MAX_ITEM_BYTES = 30_000_000;
/** Any small video (search() adds mediatype:movies); your tags are added to it for personal searches. */
export const SHORTS_QUERY = `item_size:[* TO ${MAX_ITEM_BYTES}] AND ${NATIVE_QUERY}`;
const GENERAL_LANES = 3; // parallel random searches over everything, so one slow answer doesn't stall the feed
const MAX_SECONDS = 10 * 60;
const PAGE_ROWS = 20;
const PER_ITEM = 1; // one random clip per item, so the same upload never shows up twice
const PER_CREATOR = 3; // clips from one uploader (or one title series) per app run, so nobody takes over
const WORKERS = 8; // item checks running at once
const BATCH = 10; // new clips per loadMoreShorts
const SEARCH_TIMEOUT = 35_000; // the desktop app itself gives up after 30 s
// archive.org only pages ~10,000 results deep, so each search jumps to a random page under that, sorted
// a random way: every sort order exposes a different 10,000-item window of the ~2.8 million small videos
const MAX_OFFSET = 9_900;
// ...and most searches don't use those windows at all: they pick a random few days of uploads since 2008
// (a few hundred to a few thousand small videos each), which reaches the whole archive evenly
const DATE_SAMPLE_SHARE = 0.7;
const DATE_WINDOW_DAYS = 4;
const FIRST_UPLOAD = Date.UTC(2008, 0, 1);
const SORTS: SortKey[] = ['week desc', 'downloads desc', 'downloads asc', 'addeddate desc', 'addeddate asc', 'identifier asc', 'identifier desc'];
const CACHE_KEY = 'matinee.shorts.cache.v5'; // v5: date sampling, one clip per item
const WATCHED_KEY = 'matinee.shorts.watched.v1';
const WATCHED_ITEMS_KEY = 'matinee.shorts.watchedItems.v1';
const WATCHED_MAX = 10_000;
const CACHE_MAX = 30; // just enough for an instant start; fresh clips load right behind them
const CACHE_MAX_AGE = 3 * 86_400_000;

export interface Short {
  key: string; // identifier + file, unique per clip
  identifier: string;
  title: string; // the item's title for single clips, the clip's own title inside channel archives
  creator?: string;
  subjects: string[]; // archive.org tags, for on-device recommendations
  collections?: string[]; // likewise (missing on clips cached by older versions)
  video: Video;
}

export const shortKey = (identifier: string, file: string) => `${identifier}/${file}`;

/** The clip's tags and uploader, for recommendations. */
export const shortSignals = (s: Short) => signals(s.subjects, s.creator, s.collections);

export function isShortVideo(v: Video) {
  return !!(v.durationSec && v.durationSec <= MAX_SECONDS && !v.transcode); // Shorts must start instantly
}

/** Wider than tall: shown fitted into the portrait frame, with a fullscreen button. */
export const isLandscape = (v: Video) => !!(v.width && v.height && v.width > v.height);

async function shortsFromItem(identifier: string): Promise<Short[]> {
  const item = await getItem(identifier);
  const clips = shuffle(item.videos.filter(isShortVideo)).slice(0, PER_ITEM);
  return clips.map((video) => ({
    key: shortKey(identifier, video.file),
    identifier,
    title: clips.length > 1 || item.videos.length > 1 ? video.title : item.title,
    creator: item.creator,
    subjects: item.subjects,
    collections: item.collections,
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
// whole items too: a seen upload stays out even if it holds other clips or comes back under another file
const watchedItems = new Set<string>(readJson<string[]>(WATCHED_ITEMS_KEY, []));
watched.forEach((k) => watchedItems.add(k.slice(0, k.indexOf('/'))));

/** Remember a clip (and its item) as seen so it doesn't come back in later feeds. */
export function markWatched(key: string) {
  const item = key.slice(0, key.indexOf('/'));
  if (watched.has(key) && watchedItems.has(item)) return;
  watched.add(key);
  watchedItems.add(item);
  writeJson(WATCHED_KEY, [...watched].slice(-WATCHED_MAX));
  writeJson(WATCHED_ITEMS_KEY, [...watchedItems].slice(-WATCHED_MAX));
}

function loadCache(): Short[] {
  const c = readJson<{ at: number; shorts: Short[] } | null>(CACHE_KEY, null);
  if (!c || Date.now() - c.at > CACHE_MAX_AGE) return [];
  return shuffle(
    c.shorts.filter((s) => s?.video?.url && !watched.has(s.key) && !watchedItems.has(s.identifier) && !isUnwanted(s.key, shortSignals({ ...s, subjects: s.subjects ?? [] }))),
  );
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

/**
 * Who a clip is "from", for the per-uploader cap: the uploader's name when there is one, else the item
 * name minus its trailing number, plus the start of the title (catches series like "[PEAK] Show - part 7").
 */
const creatorKeys = (s: Short) => {
  const who = (s.creator || s.identifier.replace(/[-_.]?\d{4,}$/, '')).toLowerCase().trim();
  const series = s.title.toLowerCase().split(/\s[-–—|:]\s/)[0].split(/\s+/).slice(0, 3).join(' ');
  return [`by:${who}`, `title:${series}`];
};
const perCreator = new Map<string, number>();
const countCreator = (s: Short) => creatorKeys(s).forEach((k) => perCreator.set(k, (perCreator.get(k) ?? 0) + 1));
const creatorFull = (s: Short) => creatorKeys(s).some((k) => (perCreator.get(k) ?? 0) >= PER_CREATOR);
cachedAtStart.forEach(countCreator);

function add(clips: Short[]) {
  const fresh = clips.filter(
    (s) =>
      !seen.has(s.key) &&
      !watched.has(s.key) &&
      !watchedItems.has(s.identifier) &&
      !isUnwanted(s.key, shortSignals(s)) &&
      !creatorFull(s),
  );
  if (!fresh.length) return 0;
  fresh.forEach((s) => {
    seen.add(s.key);
    countCreator(s);
  });
  set({ shorts: [...state.shorts, ...fresh] });
  saveCache();
  return fresh.length;
}

interface Source {
  key: string;
  query: string;
  general: boolean; // the everything-search: huge, so it can sample random upload dates
  weight: number; // how many items to take from it per round
  total?: number; // result count, learned from the first search
  misses: number; // searches in a row that turned up nothing new (small sources run dry)
  done: boolean;
  queue: string[]; // item identifiers found but not checked yet
  fetching?: Promise<void>;
  failedAt?: number;
}

const sources = new Map<string, Source>();

function source(query: string, weight: number, lane = 0, general = false) {
  const key = `${lane}|${query}`;
  let s = sources.get(key);
  if (!s) {
    s = { key, query, general, weight, misses: 0, done: false, queue: [] };
    sources.set(key, s);
  }
  s.weight = weight;
  return s;
}

const randomInt = (n: number) => Math.floor(Math.random() * n);

/** Fetch a random page (random sort order) of a source into its queue. */
function refill(s: Source): Promise<void> {
  if (!s.fetching) {
    s.fetching = (async () => {
      try {
        const sort = SORTS[randomInt(SORTS.length)];
        let query = s.query;
        let page: number;
        if (s.general && Math.random() < DATE_SAMPLE_SHARE) {
          // a random few days of uploads, in a random order
          const from = FIRST_UPLOAD + Math.random() * (Date.now() - FIRST_UPLOAD - DATE_WINDOW_DAYS * 86_400_000);
          const day = (t: number) => new Date(t).toISOString().slice(0, 10);
          query += ` AND addeddate:[${day(from)} TO ${day(from + DATE_WINDOW_DAYS * 86_400_000)}]`;
          page = 1;
        } else {
          // a random page of a random sort order (the everything-search is far bigger than archive.org's
          // ~10,000-result paging limit; for your tags, stay near the top until we know how many there are)
          const reach = Math.min(s.total ?? (s.general ? MAX_OFFSET : 400), MAX_OFFSET);
          page = 1 + randomInt(Math.max(1, Math.ceil(reach / PAGE_ROWS)));
        }
        const res = await withTimeout(search({ query, sort, rows: PAGE_ROWS, page }), SEARCH_TIMEOUT);
        if (query === s.query) s.total = res.total;
        const ids = shuffle(
          res.items.map((i) => i.identifier).filter((id) => !seenItems.has(id) && !watchedItems.has(id)),
        );
        ids.forEach((id) => seenItems.add(id));
        s.queue.push(...ids);
        // an empty date window or a page past the end isn't a sign the source has run dry
        if (res.items.length) s.misses = ids.length ? 0 : s.misses + 1;
        if ((query === s.query && !res.total) || s.misses >= 4) s.done = true;
        s.failedAt = undefined;
      } catch {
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
  for (let attempt = 0; attempt < 4; attempt++) {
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
    // a fresh weighted-random handful of your tags each round, not always the same top five
    const tags = tagQuery(sampleTags(4));
    const general = Array.from({ length: GENERAL_LANES }, (_, lane) => source(SHORTS_QUERY, 1, lane, true));
    // two lanes for your tags, each taking two turns: about 4 of every 7 clips match your interests
    const personal = tags ? [0, 1].map((lane) => source(`${SHORTS_QUERY} AND ${tags}`, 2, lane)) : [];
    const all = [...personal, ...general];
    // weighted round-robin order: each personal lane twice, each general lane once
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
    rerankUpcoming();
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

// where the viewer is, so re-ranking leaves the clip on screen and the next one (already loading) alone
let playhead = 0;
export function setShortsPlayhead(index: number) {
  playhead = index;
}

/**
 * Re-order the clips that haven't come up yet: good matches for you tend to move forward (a weighted
 * shuffle, so it never becomes a fixed order), and the same uploader or topic doesn't come twice in a row.
 */
function rerankUpcoming() {
  const from = playhead + 2;
  const tail = state.shorts.slice(from);
  if (tail.length < 3) return;
  const shuffled = tail
    .map((s) => ({ s, k: Math.random() ** (1 / likeBoost(shortSignals(s))) }))
    .sort((a, b) => b.k - a.k)
    .map((x) => x.s);
  const topic = (s: Short) => s.subjects.map(normTag).find(Boolean);
  const similar = (a: Short, b: Short) =>
    creatorKeys(a).some((k) => creatorKeys(b).includes(k)) || (!!topic(a) && topic(a) === topic(b));
  const out: Short[] = [];
  let prev = state.shorts[from - 1];
  while (shuffled.length) {
    const i = prev ? shuffled.findIndex((s) => !similar(s, prev!)) : 0;
    prev = shuffled.splice(Math.max(i, 0), 1)[0];
    out.push(prev);
  }
  set({ shorts: [...state.shorts.slice(0, from), ...out] });
  saveCache();
}

/** After a dislike: drop upcoming clips (after `index`) that you now don't want, so they never come up. */
export function pruneUnwanted(index: number) {
  const later = state.shorts.slice(index + 1);
  const kept = later.filter((s) => !isUnwanted(s.key, shortSignals(s)));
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
