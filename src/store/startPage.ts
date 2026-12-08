// Which mode the app opens in (and where the logo leads): the For you feed or TV (rows of channels).
import { useSyncExternalStore } from 'react';

export type StartPage = 'foryou' | 'tv';
const KEY = 'matinee.startPage';
const listeners = new Set<() => void>();

const read = (): StartPage => {
  try {
    return localStorage.getItem(KEY) === 'tv' ? 'tv' : 'foryou';
  } catch {
    return 'foryou';
  }
};
let current = read();

export function setStartPage(page: StartPage) {
  current = page;
  try {
    localStorage.setItem(KEY, page);
  } catch {}
  listeners.forEach((l) => l());
}

export const getStartPage = () => current;

export const startPath = (page: StartPage) => (page === 'tv' ? '/tv' : '/videos');

export function useStartPage(): StartPage {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
