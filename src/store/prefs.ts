// Small on/off preferences, kept on this computer.
import { useSyncExternalStore } from 'react';

export interface Prefs {
  /** Leave porn and similar spam out of every feed, search and suggestion. */
  hideMature: boolean;
  /** Remember what you watch on the History page. */
  keepHistory: boolean;
  /** Language of the audio track you last picked ("eng"), used for other videos that have it. */
  audioLang?: string;
  /** Language of the subtitles you last picked, or "off". */
  subLang?: string;
  /** Keep My List the same as the archive.org account's Favorites list (when logged in). Default on. */
  syncFavorites?: boolean;
  /** 10-foot UI for TVs: bigger everything, moved around with arrow keys / remote / gamepad. */
  tvMode?: boolean;
  /** When a video ends, play the next suggestion (queued items and playlists always continue). Default on. */
  autoplay?: boolean;
}

const KEY = 'matinee.prefs.v1';
const DEFAULTS: Prefs = { hideMature: true, keepHistory: true, autoplay: true };
const listeners = new Set<() => void>();

let current: Prefs = (() => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
})();

export const getPrefs = () => current;

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  current = { ...current, [key]: value };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {}
  listeners.forEach((l) => l());
}

/** Called after any preference changes; returns an unsubscribe function. */
export function subscribePrefs(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
