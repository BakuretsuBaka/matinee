// Shorts: vertical videos under 10 minutes, for the swipe feed.
//
// archive.org's search can't filter by orientation or length, so we search the places short vertical
// clips live (mirrored TikToks and YouTube Shorts, things tagged "shorts" / "vertical video"), then check
// each item's files for a portrait rendition (height > width) that runs at most MAX_SECONDS.
// Channel archives hold many clips in one item; each qualifying clip becomes its own short.

import { useSyncExternalStore } from 'react';
import { getItem, search, type Video } from './archive';
import { interests, tagQuery, topTags } from '../store/interests';

export const SHORTS_QUERY =
  '(collection:tiktoks OR subject:shorts OR subject:"youtube shorts" OR subject:tiktok OR subject:"vertical video")';
const MAX_SECONDS = 10 * 60;
const PAGE_ROWS = 30;
const PER_ITEM = 25; // cap clips taken from one channel archive so it can't flood the feed
const CONCURRENCY = 6;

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
  return !!(v.width && v.height && v.height > v.width && v.durationSec && v.durationSec <= MAX_SECONDS);
}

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

/** Run fn over items, at most `limit` at a time, in order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

// ---------- one shared feed, so the Home row and the swipe viewer show the same list ----------

interface FeedState {
  shorts: Short[];
  loading: boolean;
  done: boolean;
  error?: string;
}

let state: FeedState = { shorts: [], loading: false, done: false };
const seen = new Set<string>();
const listeners = new Set<() => void>();

function set(patch: Partial<FeedState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

// Paging per search: the general shorts search, plus one for your top tags when recommendations are on.
const sources = new Map<string, { page: number; done: boolean }>();

async function fetchPage(query: string): Promise<Short[]> {
  const src = sources.get(query) ?? { page: 0, done: false };
  sources.set(query, src);
  if (src.done) return [];
  src.page += 1;
  let res;
  try {
    res = await search({ query, sort: 'week desc', rows: PAGE_ROWS, page: src.page });
  } catch (e) {
    src.page -= 1; // let a retry fetch the same page again
    throw e;
  }
  if (src.page * PAGE_ROWS >= res.total) src.done = true;
  return (await mapLimit(res.items, CONCURRENCY, (it) => shortsFromItem(it.identifier).catch(() => []))).flat();
}

/** Two picks from your interests, then one from everything, so the feed still shows you new things. */
function blend(personal: Short[], general: Short[]): Short[] {
  const out: Short[] = [];
  let p = 0;
  let g = 0;
  while (p < personal.length || g < general.length) {
    for (let k = 0; k < 2 && p < personal.length; k++) out.push(personal[p++]);
    if (g < general.length) out.push(general[g++]);
  }
  return out;
}

/** Load the next batch of clips and add the ones that qualify. */
export async function loadMoreShorts() {
  if (state.loading || state.done) return;
  set({ loading: true, error: undefined });
  try {
    const tags = tagQuery(topTags(interests.get(), 5));
    const personalQuery = tags && `${SHORTS_QUERY} AND ${tags}`;
    // a batch can turn up nothing usable (all landscape / long); keep going a few times before giving up
    for (let tries = 0; tries < 4; tries++) {
      const [general, personal] = await Promise.all([
        fetchPage(SHORTS_QUERY),
        personalQuery ? fetchPage(personalQuery).catch(() => []) : Promise.resolve([]),
      ]);
      const found = blend(personal, general).filter((s) => !seen.has(s.key) && seen.add(s.key));
      const done = sources.get(SHORTS_QUERY)!.done && (!personalQuery || sources.get(personalQuery)!.done);
      set({ shorts: [...state.shorts, ...found], done });
      if (found.length || done) break;
    }
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) });
  } finally {
    set({ loading: false });
  }
}

/** Make sure a specific clip (e.g. opened from a link) is in the feed; returns its index. */
export async function ensureShort(identifier: string, file?: string): Promise<number> {
  const at = () => state.shorts.findIndex((s) => s.identifier === identifier && (!file || s.video.file === file));
  if (at() >= 0) return at();
  const clips = (await shortsFromItem(identifier)).filter((s) => !seen.has(s.key) && seen.add(s.key));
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
