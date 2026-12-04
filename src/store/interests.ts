// Opt-in, on-device recommendations. Nothing leaves this computer; the only thing sent anywhere is a search
// for a few of your tags.
//
// The model, per "signal" (an archive.org tag, an uploader "by:…", or a collection "in:…"):
//  - score:   engagement in seconds-equivalent. Watching adds (with diminishing returns per video, so one
//             long film doesn't outweigh twenty clips), watching to the end adds a bonus, likes add a lot,
//             dislikes and quick skips subtract. Fades with a 30-day half-life.
//  - recent:  the same engagement with a 3-hour half-life: what you're into right now (this session).
//  - imp:     impressions: how often things with this signal were put in front of you (a Short on screen,
//             a card you scrolled past, a video you opened). Same 30-day fade.
// A signal's strength is its engagement relative to its exposure: a tag that's on everything you scroll
// past but rarely watch ends up weaker than a niche one you watch every time it comes up.
// Credit and blame are shared between a video's signals by what we already know (see addToTags).
import { useEffect, useSyncExternalStore, type RefObject } from 'react';

const KEY = 'matinee.interests.v1';
const DAY = 86_400_000;
const HALF_LIFE = 30 * DAY;
const RECENT_HALF_LIFE = 3 * 3_600_000;
const RECENT_WEIGHT = 1.5; // how much "right now" counts on top of the long-term picture
const IMP_SCALE = 6; // impressions it takes before exposure starts to dilute a signal
const MIN_SECONDS = 60; // a tag needs about a minute of watching before it counts as an interest
// a like counts like 5 minutes of watching; a dislike pushes the other way twice as hard
const LIKE_SECONDS = 300;
const DISLIKE_SECONDS = -600;
const MAX_REACTIONS = 3000;
// implicit signals: swiping a Short away within a moment is a mild "not for me", watching something to
// the end a mild "more like this"
const SKIP_SECONDS = -20;
const FINISH_SECONDS = 45;
// how much past liking shields a signal from a new dislike (and vice versa): one with ~5 minutes of
// liking takes half the blame an unknown one does
const BLAME_SCALE = 450;
const MAX_TAGS = 4000;
const CREATOR_PREFIX = 'by:';
const COLLECTION_PREFIX = 'in:';

export type Reaction = 'like' | 'dislike';

/** Tags that say where a video came from rather than what it's about. */
const NOISE = new Set([
  'shorts', 'short', 'youtube shorts', 'youtube', 'tiktok', 'tik tok', 'fyp', 'foryou', 'foryoupage', 'for you', 'viral',
  'trending', 'video', 'videos', 'movie', 'movies', 'film', 'films', 'feature film', 'feature films', 'full movie',
  'public domain', 'archive', 'vertical video', 'reels', 'instagram', 'subscribe', 'funny', 'explore', 'xyzbca',
]);
/** Collections that hold anything at all, so they say nothing about taste. */
const GENERIC_COLLECTION = /^(opensource_movies|opensource|movies|moviesandfilms|community|stream_only|additional_collections|.*_inbox|fav-.*|test_collection)$/i;

interface Tag {
  label: string; // as first seen, for display
  score: number; // engagement, decayed (HALF_LIFE)
  recent?: number; // engagement, decayed (RECENT_HALF_LIFE)
  imp?: number; // impressions, decayed (HALF_LIFE)
  at: number; // when the numbers above were last decayed
}

interface InterestState {
  enabled: boolean;
  tags: Record<string, Tag>; // key: normalized signal
  reactions: Record<string, Reaction>; // key: clip (identifier/file, or identifier); kept even with learning off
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
 * What a video is "about": its tags, who uploaded it (a favourite channel counts even when its tags are
 * all over the place) and its specific collections (Prelinger, classic TV, …). Pass this to the
 * functions here instead of bare tags.
 */
export function signals(subjects: string[] | undefined, creator?: string, collections?: string[]): string[] {
  const who = creator?.split(/[;,]/)[0].trim().slice(0, 37);
  const cols = (collections ?? []).filter((c) => !GENERIC_COLLECTION.test(c)).slice(0, 3);
  return [
    ...(subjects ?? []),
    ...(who ? [CREATOR_PREFIX + who] : []),
    ...cols.map((c) => COLLECTION_PREFIX + c.slice(0, 37)),
  ];
}
const isMeta = (key: string) => key.startsWith(CREATOR_PREFIX) || key.startsWith(COLLECTION_PREFIX);
const displayLabel = (label: string) =>
  label.startsWith(CREATOR_PREFIX)
    ? `by ${label.slice(CREATOR_PREFIX.length)}`
    : label.startsWith(COLLECTION_PREFIX)
      ? `in ${label.slice(COLLECTION_PREFIX.length).replace(/_/g, ' ')}`
      : label;

export function normTag(raw: string): string | undefined {
  const t = raw.replace(/^#+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (t.length < 2 || t.length > 40 || /^\d+$/.test(t) || NOISE.has(t)) return undefined;
  return t;
}

/** Unique [key, label] pairs for these signals. */
const keysOf = (subjects: string[]) =>
  [...new Map(subjects.map((s) => [normTag(s), s.replace(/^#+/, '').trim()])).entries()].filter(
    (e): e is [string, string] => !!e[0],
  );

/** A tag's numbers brought up to `now`. */
function fresh(t: Tag, now: number): Required<Tag> {
  const f = (v: number | undefined, half: number) => (v ?? 0) * 0.5 ** ((now - t.at) / half);
  return { label: t.label, score: f(t.score, HALF_LIFE), recent: f(t.recent, RECENT_HALF_LIFE), imp: f(t.imp, HALF_LIFE), at: now };
}

/** How much you like this signal, relative to how often you've been shown it. Negative = rather not. */
function strength(t: Tag | undefined, now: number) {
  if (!t) return 0;
  const f = fresh(t, now);
  return (f.score + RECENT_WEIGHT * f.recent) / Math.sqrt(1 + f.imp / IMP_SCALE);
}

/** Drop what has faded to nothing, and keep the stored list to a sane size. */
function tidy(tags: Record<string, Tag>, now: number) {
  for (const [k, t] of Object.entries(tags)) {
    const f = fresh(t, now);
    if (Math.abs(f.score) < 1 && Math.abs(f.recent) < 1 && f.imp < 0.3) delete tags[k];
  }
  const keys = Object.keys(tags);
  if (keys.length > MAX_TAGS) {
    const weight = (k: string) => {
      const f = fresh(tags[k], now);
      return Math.abs(f.score) + f.imp * 10;
    };
    keys.sort((a, b) => weight(a) - weight(b)).slice(0, keys.length - MAX_TAGS).forEach((k) => delete tags[k]);
  }
  return tags;
}

/** Add `seconds` of engagement (negative for dislikes/skips), shared out between these signals. */
function addToTags(current: Record<string, Tag>, subjects: string[], seconds: number): Record<string, Tag> {
  const keys = keysOf(subjects);
  if (!keys.length || !seconds) return current;
  const now = Date.now();
  const before = keys.map(([key]) => strength(current[key], now));
  // Who gets the credit or the blame. Disliking a "bread, cake" video doesn't mean you dislike both: if
  // you've happily watched lots of cake, the dislike lands mostly on bread. The same goes the other way:
  // a like barely helps a signal you keep disliking. Ones we know nothing about yet split it evenly, and
  // later viewing sorts them out.
  const weights = before.map((s) => Math.exp((seconds < 0 ? -Math.max(0, s) : Math.min(0, s)) / BLAME_SCALE));
  const sum = weights.reduce((a, b) => a + b, 0);
  const total = seconds * Math.sqrt(keys.length); // each gets seconds/√n when even: many tags, thinner credit
  const tags = { ...current };
  keys.forEach(([key, label], i) => {
    const f = tags[key] ? fresh(tags[key], now) : { label, score: 0, recent: 0, imp: 0, at: now };
    const share = (total * weights[i]) / sum;
    tags[key] = { ...f, score: f.score + share, recent: f.recent + share };
  });
  return tidy(tags, now);
}

function addImpressions(current: Record<string, Tag>, batch: [string[], number][]) {
  const now = Date.now();
  const tags = { ...current };
  for (const [subjects, weight] of batch) {
    const keys = keysOf(subjects);
    for (const [key, label] of keys) {
      const f = tags[key] ? fresh(tags[key], now) : { label, score: 0, recent: 0, imp: 0, at: now };
      tags[key] = { ...f, imp: f.imp + weight / Math.sqrt(keys.length) };
    }
  }
  return tidy(tags, now);
}

// impressions come in bursts (scrolling a grid), so they're saved in one go every few seconds
let pendingImpressions: [string[], number][] = [];
let impressionTimer: ReturnType<typeof setTimeout> | undefined;

export const interests = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  get: () => state,

  setEnabled(enabled: boolean) {
    commit({ ...state, enabled });
  },

  /** Credit engagement (already in seconds-equivalent) to these signals. */
  record(subjects: string[], seconds: number) {
    if (!state.enabled || seconds <= 0) return;
    commit({ ...state, tags: addToTags(state.tags, subjects, seconds) });
  },

  /**
   * Something with these signals was put in front of you. `weight` 1 for a Short on screen or a video you
   * opened, less for a card in a grid you only scrolled past.
   */
  impression(subjects: string[], weight = 1) {
    if (!state.enabled || !subjects.length) return;
    pendingImpressions.push([subjects, weight]);
    if (!impressionTimer)
      impressionTimer = setTimeout(() => {
        impressionTimer = undefined;
        const batch = pendingImpressions;
        pendingImpressions = [];
        if (state.enabled) commit({ ...state, tags: addImpressions(state.tags, batch) });
      }, 3000);
  },

  /** Like / dislike a clip (or clear with undefined). Moves its signals' scores when learning is on. */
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

  /** Swiped away within a moment (and not liked): a small step away from these signals. */
  skipped(subjects: string[]) {
    if (state.enabled) commit({ ...state, tags: addToTags(state.tags, subjects, SKIP_SECONDS) });
  },

  /** Watched to the end: a bonus on top of the watching time itself. */
  finished(subjects: string[]) {
    if (state.enabled) commit({ ...state, tags: addToTags(state.tags, subjects, FINISH_SECONDS) });
  },

  /** Sum of these signals' strengths: below zero means they lean towards things you skip or dislike. */
  tagScore(subjects: string[]) {
    if (!state.enabled) return 0;
    const now = Date.now();
    return keysOf(subjects).reduce((sum, [k]) => sum + strength(state.tags[k], now), 0);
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

interface Ranked extends TopTag {
  strength: number;
  imp: number;
}

function ranked(s: InterestState): Ranked[] {
  const now = Date.now();
  return Object.entries(s.tags)
    .filter(([key]) => !isMeta(key))
    .map(([key, t]) => {
      const f = fresh(t, now);
      return { key, label: t.label, minutes: Math.round(f.score / 60), strength: strength(t, now), imp: f.imp, score: f.score };
    })
    .filter((t) => t.score >= MIN_SECONDS && t.strength > 0)
    .sort((a, b) => b.strength - a.strength);
}

/** Your strongest interests (tags only, not uploaders or collections), best first; empty when off. */
export function topTags(s: InterestState = state, n = 6): TopTag[] {
  if (!s.enabled) return [];
  return ranked(s).slice(0, n).map(({ key, label, minutes }) => ({ key, label, minutes }));
}

/**
 * A few of your interests to search for, picked at random (a bandit, roughly): stronger ones more often,
 * plus a bonus for ones we've shown you little of yet, since we're least sure about those. A fresh mix
 * each time keeps the feed from circling the same tags and lets smaller interests prove themselves.
 */
export function sampleTags(n = 4, s: InterestState = state): TopTag[] {
  if (!s.enabled) return [];
  return ranked(s)
    .slice(0, 30)
    .map((t) => {
      const w = Math.sqrt(t.strength / 60) * (1 + 1 / Math.sqrt(1 + t.imp));
      return { t, k: Math.random() ** (1 / Math.max(w, 1e-3)) };
    })
    .sort((a, b) => b.k - a.k)
    .slice(0, n)
    .map(({ t: { key, label, minutes } }) => ({ key, label, minutes }));
}

/** Signals you've mostly disliked (tags, uploaders, collections), most disliked first; empty when off. */
export function dislikedTags(s: InterestState = state, n = 12): TopTag[] {
  if (!s.enabled) return [];
  const now = Date.now();
  return Object.entries(s.tags)
    .map(([key, t]) => ({ key, label: t.label, score: fresh(t, now).score }))
    .filter((t) => t.score <= -MIN_SECONDS)
    .sort((a, b) => a.score - b.score)
    .slice(0, n)
    .map(({ key, label, score }) => ({ key, label: displayLabel(label), minutes: Math.round(-score / 60) }));
}

/**
 * How much you seem to like something, from -1 to 1, weighing all its signals together: one disliked tag
 * among several you watch a lot still comes out positive. Squashed so a few strong tags can't run away.
 */
export function affinity(subjects: string[]): number {
  if (!state.enabled || !subjects.length) return 0;
  const n = keysOf(subjects).length;
  return n ? Math.tanh(interests.tagScore(subjects) / Math.sqrt(n) / 600) : 0;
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

/** Engagement credit for `s` seconds of one video: full for the first minute, then growing like √s. */
const credit = (s: number) => (s <= 60 ? s : 60 * Math.sqrt(s / 60));

/**
 * Count real playing time of a <video> (not seeking, not paused) and credit it to `subjects`, with
 * diminishing returns per video (a 2-hour film counts like ~11 minutes, not 120). Watching to the end
 * (past 90%, having actually watched at least half) adds the "finished" bonus once.
 * Flushes every 15 s and when the video or signals change.
 */
export function useWatchTime(ref: RefObject<HTMLVideoElement>, subjects: string[] | undefined, key?: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !subjects?.length) return;
    let last = el.currentTime;
    let watched = 0; // seconds actually played this time
    let credited = 0; // of which already credited (before diminishing returns)
    let finished = false;
    const onTime = () => {
      const d = el.currentTime - last;
      last = el.currentTime;
      if (d > 0 && d < 2 && !el.paused) watched += d; // bigger jumps are seeks or loops
      if (!finished && el.duration > 3 && el.currentTime > el.duration * 0.9 && watched >= el.duration * 0.5) {
        finished = true;
        interests.finished(subjects);
      }
    };
    const onSeek = () => (last = el.currentTime);
    const flush = () => {
      if (watched - credited < 1) return;
      interests.record(subjects, credit(watched) - credit(credited));
      credited = watched;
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
