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
}

const KEY = 'matinee.prefs.v1';
const DEFAULTS: Prefs = { hideMature: true, keepHistory: true };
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

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
