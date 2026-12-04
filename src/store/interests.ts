// Opt-in, on-device recommendations: how long you've watched videos with each archive.org tag (subject).
// Nothing leaves this computer; the only thing sent anywhere is a search for your top tags.
// Old viewing fades out (half-life HALF_LIFE_DAYS), so the picks follow what you watch lately.
import { useEffect, useSyncExternalStore, type RefObject } from 'react';

const KEY = 'matinee.interests.v1';
const HALF_LIFE_DAYS = 30;
const DAY = 86_400_000;
const MIN_SECONDS = 60; // a tag needs about a minute of watching before it counts as an interest

/** Tags that say where a video came from rather than what it's about. */
const NOISE = new Set([
  'shorts', 'short', 'youtube shorts', 'youtube', 'tiktok', 'tik tok', 'fyp', 'foryou', 'foryoupage', 'for you', 'viral',
  'trending', 'video', 'videos', 'movie', 'movies', 'film', 'films', 'feature film', 'feature films', 'full movie',
  'public domain', 'archive', 'vertical video', 'reels', 'instagram', 'subscribe', 'funny', 'explore', 'xyzbca',
]);

interface Tag {
  label: string; // as first seen, for display
  score: number; // decayed seconds watched
  at: number; // when score was last decayed
}

interface InterestState {
  enabled: boolean;
  tags: Record<string, Tag>; // key: normalized tag
}

const listeners = new Set<() => void>();

function load(): InterestState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { enabled: false, tags: {}, ...JSON.parse(raw) };
  } catch {}
  return { enabled: false, tags: {} };
}

let state = load();

function commit(next: InterestState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  listeners.forEach((l) => l());
}

export function normTag(raw: string): string | undefined {
  const t = raw.replace(/^#+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (t.length < 2 || t.length > 40 || /^\d+$/.test(t) || NOISE.has(t)) return undefined;
  return t;
}

const decayed = (t: Tag, now: number) => t.score * 0.5 ** ((now - t.at) / (HALF_LIFE_DAYS * DAY));

export const interests = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => state,

  setEnabled(enabled: boolean) {
    commit({ ...state, enabled });
  },

  /** Credit `seconds` of watching to these tags. Items with many tags spread the credit thinner. */
  record(subjects: string[], seconds: number) {
    if (!state.enabled || seconds <= 0) return;
    const keys = [...new Map(subjects.map((s) => [normTag(s), s.replace(/^#+/, '').trim()])).entries()].filter(
      (e): e is [string, string] => !!e[0],
    );
    if (!keys.length) return;
    const share = seconds / Math.sqrt(keys.length);
    const now = Date.now();
    const tags = { ...state.tags };
    for (const [key, label] of keys) {
      const prev = tags[key];
      tags[key] = { label: prev?.label ?? label, score: (prev ? decayed(prev, now) : 0) + share, at: now };
    }
    // keep the file small: drop tags that have faded to nothing
    for (const [k, t] of Object.entries(tags)) if (decayed(t, now) < 1) delete tags[k];
    commit({ ...state, tags });
  },

  forget(key: string) {
    const tags = { ...state.tags };
    delete tags[key];
    commit({ ...state, tags });
  },

  clear() {
    commit({ ...state, tags: {} });
  },
};

export interface TopTag {
  key: string;
  label: string;
  minutes: number;
}

/** Your strongest interests, best first (empty when recommendations are off). */
export function topTags(s: InterestState = state, n = 6): TopTag[] {
  if (!s.enabled) return [];
  const now = Date.now();
  return Object.entries(s.tags)
    .map(([key, t]) => ({ key, label: t.label, score: decayed(t, now) }))
    .filter((t) => t.score >= MIN_SECONDS)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map(({ key, label, score }) => ({ key, label, minutes: Math.round(score / 60) }));
}

/** Solr clause matching any of these tags, e.g. subject:("jazz" OR "trains"). */
export function tagQuery(tags: TopTag[]): string | undefined {
  if (!tags.length) return undefined;
  return `subject:(${tags.map((t) => `"${t.label.replace(/["\\]/g, ' ')}"`).join(' OR ')})`;
}

export function useInterests() {
  return useSyncExternalStore(interests.subscribe, interests.get);
}

/**
 * Count real playing time of a <video> (not seeking, not paused) and credit it to `subjects`.
 * Flushes every 15 s and when the video or tags change.
 */
export function useWatchTime(ref: RefObject<HTMLVideoElement>, subjects: string[] | undefined, key?: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !subjects?.length) return;
    let last = el.currentTime;
    let pending = 0;
    const onTime = () => {
      const d = el.currentTime - last;
      last = el.currentTime;
      if (d > 0 && d < 2 && !el.paused) pending += d; // bigger jumps are seeks or loops
    };
    const onSeek = () => (last = el.currentTime);
    const flush = () => {
      if (pending >= 1) interests.record(subjects, pending);
      pending = 0;
    };
    const timer = setInterval(flush, 15_000);
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('seeked', onSeek);
    el.addEventListener('pause', flush);
    return () => {
      flush();
      clearInterval(timer);
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('seeked', onSeek);
      el.removeEventListener('pause', flush);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, key, subjects?.join('|')]);
}
