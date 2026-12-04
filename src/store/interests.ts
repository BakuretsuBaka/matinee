// Opt-in, on-device recommendations: how long you've watched videos with each archive.org tag (subject).
// Nothing leaves this computer; the only thing sent anywhere is a search for your top tags.
// Old viewing fades out (half-life HALF_LIFE_DAYS), so the picks follow what you watch lately.
import { useEffect, useSyncExternalStore, type RefObject } from 'react';

const KEY = 'matinee.interests.v1';
const HALF_LIFE_DAYS = 30;
const DAY = 86_400_000;
const MIN_SECONDS = 60; // a tag needs about a minute of watching before it counts as an interest
// a like counts like 5 minutes of watching; a dislike pushes the other way twice as hard
const LIKE_SECONDS = 300;
const DISLIKE_SECONDS = -600;
const MAX_REACTIONS = 3000;
// implicit signals from the Shorts feed: swiping away within a moment is a mild "not for me", sitting
// through a clip until it loops is a mild "more like this"
const SKIP_SECONDS = -20;
const FINISH_SECONDS = 45;
const CREATOR_PREFIX = 'by:';
// how much past liking shields a tag from a new dislike (and vice versa): a tag with ~5 minutes of liking
// takes half the blame an unknown tag does
const BLAME_SCALE = 450;

export type Reaction = 'like' | 'dislike';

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
  tags: Record<string, Tag>; // key: normalized tag; score goes negative for things you dislike
  reactions: Record<string, Reaction>; // key: clip (identifier/file); kept even with learning off
}

const listeners = new Set<() => void>();

function load(): InterestState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { enabled: false, tags: {}, reactions: {}, ...JSON.parse(raw) };
  } catch {}
  return { enabled: false, tags: {}, reactions: {} };
}

let state = load();

function commit(next: InterestState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  listeners.forEach((l) => l());
}

/**
 * What a video is "about" for recommendations: its tags plus who uploaded it, so a favourite channel
 * counts even when its tags are all over the place. Pass this to record / react / useWatchTime / isUnwanted.
 */
export function signals(subjects: string[] | undefined, creator?: string): string[] {
  const who = creator?.split(/[;,]/)[0].trim().slice(0, 37);
  return [...(subjects ?? []), ...(who ? [CREATOR_PREFIX + who] : [])];
}
const isCreator = (key: string) => key.startsWith(CREATOR_PREFIX);
const displayLabel = (label: string) => (isCreator(label) ? `by ${label.slice(CREATOR_PREFIX.length)}` : label);

export function normTag(raw: string): string | undefined {
  const t = raw.replace(/^#+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (t.length < 2 || t.length > 40 || /^\d+$/.test(t) || NOISE.has(t)) return undefined;
  return t;
}

const decayed = (t: Tag, now: number) => t.score * 0.5 ** ((now - t.at) / (HALF_LIFE_DAYS * DAY));

/** Add `seconds` (negative for dislikes) to each of these tags; items with many tags spread it thinner. */
function addToTags(current: Record<string, Tag>, subjects: string[], seconds: number): Record<string, Tag> {
  const keys = [...new Map(subjects.map((s) => [normTag(s), s.replace(/^#+/, '').trim()])).entries()].filter(
    (e): e is [string, string] => !!e[0],
  );
  if (!keys.length) return current;
  const now = Date.now();
  const before = keys.map(([key]) => (current[key] ? decayed(current[key], now) : 0));
  // Who gets the credit or the blame. Disliking a "bread, cake" video doesn't mean you dislike both: if
  // you've happily watched lots of cake, the dislike lands mostly on bread. The same goes the other way:
  // a like barely helps a tag you keep disliking. Tags we know nothing about yet split it evenly, and
  // later viewing sorts them out.
  const weights = before.map((score) => Math.exp((seconds < 0 ? -Math.max(0, score) : Math.min(0, score)) / BLAME_SCALE));
  const sum = weights.reduce((a, b) => a + b, 0);
  const total = seconds * Math.sqrt(keys.length); // same total as before: each tag gets seconds/√n when even
  const tags = { ...current };
  keys.forEach(([key, label], i) => {
    const prev = tags[key];
    tags[key] = { label: prev?.label ?? label, score: before[i] + (total * weights[i]) / sum, at: now };
  });
  // keep the file small: drop tags that have faded to nothing (either way)
  for (const [k, t] of Object.entries(tags)) if (Math.abs(decayed(t, now)) < 1) delete tags[k];
  return tags;
}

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
    commit({ ...state, tags: addToTags(state.tags, subjects, seconds) });
  },

  /** Like / dislike a clip (or clear with undefined). Moves its tags' scores when learning is on. */
  react(clip: string, subjects: string[], reaction: Reaction | undefined) {
    const prev = state.reactions[clip];
    if (prev === reaction) return;
    const reactions = { ...state.reactions };
    if (reaction) reactions[clip] = reaction;
    else delete reactions[clip];
    const keys = Object.keys(reactions);
    if (keys.length > MAX_REACTIONS) keys.slice(0, keys.length - MAX_REACTIONS).forEach((k) => delete reactions[k]);
    const weight = (r?: Reaction) => (r === 'like' ? LIKE_SECONDS : r === 'dislike' ? DISLIKE_SECONDS : 0);
    // undo the old reaction's effect and apply the new one
    const delta = weight(reaction) - weight(prev);
    const tags = state.enabled && delta ? addToTags(state.tags, subjects, delta) : state.tags;
    commit({ ...state, reactions, tags });
  },

  /** Swiped away within a moment (and not liked): a small step away from these tags. */
  skipped(subjects: string[]) {
    if (state.enabled) commit({ ...state, tags: addToTags(state.tags, subjects, SKIP_SECONDS) });
  },

  /** Watched to the end (it looped): a bonus on top of the watching time itself. */
  finished(subjects: string[]) {
    if (state.enabled) commit({ ...state, tags: addToTags(state.tags, subjects, FINISH_SECONDS) });
  },

  /** Net score of these tags: below zero means mostly things you disliked. */
  tagScore(subjects: string[]) {
    if (!state.enabled) return 0;
    const now = Date.now();
    return subjects.reduce((sum, s) => {
      const k = normTag(s);
      const t = k ? state.tags[k] : undefined;
      return t ? sum + decayed(t, now) : sum;
    }, 0);
  },

  forget(key: string) {
    const tags = { ...state.tags };
    delete tags[key];
    commit({ ...state, tags });
  },

  clear() {
    commit({ ...state, tags: {}, reactions: {} });
  },
};

export interface TopTag {
  key: string;
  label: string;
  minutes: number;
}

/** Your strongest interests (tags, not uploaders), best first (empty when recommendations are off). */
export function topTags(s: InterestState = state, n = 6): TopTag[] {
  if (!s.enabled) return [];
  const now = Date.now();
  return Object.entries(s.tags)
    .filter(([key]) => !isCreator(key))
    .map(([key, t]) => ({ key, label: t.label, score: decayed(t, now) }))
    .filter((t) => t.score >= MIN_SECONDS)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map(({ key, label, score }) => ({ key, label, minutes: Math.round(score / 60) }));
}

/**
 * A few of your interests picked at random, stronger ones more often. Searching for a fresh mix each time
 * keeps the feed from circling the same five tags, and lets smaller interests come up now and then.
 */
export function sampleTags(n = 4, s: InterestState = state): TopTag[] {
  const pool = topTags(s, 25);
  const picked: TopTag[] = [];
  while (picked.length < n && pool.length) {
    const weights = pool.map((t) => Math.sqrt(t.minutes + 1));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let i = 0;
    while (i < pool.length - 1 && (r -= weights[i]) > 0) i++;
    picked.push(...pool.splice(i, 1));
  }
  return picked;
}

/** Tags you've mostly disliked, most disliked first (empty when recommendations are off). */
export function dislikedTags(s: InterestState = state, n = 12): TopTag[] {
  if (!s.enabled) return [];
  const now = Date.now();
  return Object.entries(s.tags)
    .map(([key, t]) => ({ key, label: t.label, score: decayed(t, now) }))
    .filter((t) => t.score <= -MIN_SECONDS)
    .sort((a, b) => a.score - b.score)
    .slice(0, n)
    .map(({ key, label, score }) => ({ key, label: displayLabel(label), minutes: Math.round(-score / 60) }));
}

/**
 * How much you seem to like something, from -1 to 1, weighing all its tags (and uploader) together: one
 * disliked tag among several you watch a lot still comes out positive. Scores are spread over the item's
 * tags the same way watching credits them, and squashed so a few strong tags can't run away with it.
 */
export function affinity(subjects: string[]): number {
  if (!state.enabled || !subjects.length) return 0;
  return Math.tanh(interests.tagScore(subjects) / Math.sqrt(subjects.length) / 600);
}

/**
 * Whether to leave this one out this time. Only a clip you disliked yourself is always out; for everything
 * else it's a dice roll that gets less likely to show the more you lean against it (never below 1 in 10),
 * so "less of" means less, not never, and a tag can win you back.
 */
export function isUnwanted(clip: string, subjects: string[]) {
  if (state.reactions[clip] === 'dislike') return true;
  const a = affinity(subjects);
  return a < 0 && Math.random() > 1 + a * 0.9;
}

/** Ranking weight for feeds: 1 for neutral, up to 3 for things you clearly like. */
export const likeBoost = (subjects: string[]) => 1 + 2 * Math.max(0, affinity(subjects));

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
