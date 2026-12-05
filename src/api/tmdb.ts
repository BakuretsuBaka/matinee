// Optional artwork source: TMDb (https://www.themoviedb.org). Used only when the user saves an
// API key in Settings. Returns full image URLs in the shared Artwork shape (see artwork.ts).
import { useSyncExternalStore } from 'react';
import type { Artwork, ArtworkQuery } from './artwork';
import { DEFAULT_TMDB_TOKEN } from '../config';
import { cleanTitle, normTitle } from './titles';

// ---------- Settings (API key) ----------

const SETTINGS_KEY = 'matinee.settings.v1';
interface Settings {
  tmdbKey?: string;
}
const listeners = new Set<() => void>();
let settings: Settings = (() => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
  } catch {
    return {};
  }
})();

export const tmdbSettings = {
  get: () => settings,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setKey(key: string | undefined) {
    settings = { ...settings, tmdbKey: key?.trim() || undefined };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {}
    listeners.forEach((l) => l());
  },
};

/** Built-in token: a VITE_TMDB_TOKEN build variable if set, otherwise the one in config.ts. */
const BUILT_IN_KEY = (import.meta.env.VITE_TMDB_TOKEN as string | undefined)?.trim() || DEFAULT_TMDB_TOKEN || undefined;
export const hasBuiltInTmdbKey = !!BUILT_IN_KEY;

/** The key actually used: one saved in Settings wins, otherwise the built-in one. */
export const effectiveTmdbKey = () => settings.tmdbKey ?? BUILT_IN_KEY;

export function useTmdbKey() {
  return useSyncExternalStore(tmdbSettings.subscribe, () => settings.tmdbKey);
}

// ---------- API ----------

const MAX_IN_FLIGHT = 4; // TMDb allows ~50 req/s; stay polite
let inFlight = 0;
const waiting: (() => void)[] = [];

/** Without the desktop app (Android): ask TMDb directly. */
async function tmdbFetch<T>(path: string, params: Record<string, string | number | undefined>, key: string): Promise<T> {
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { Accept: 'application/json' };
  const k = key.trim();
  if (k.startsWith('eyJ')) headers.Authorization = `Bearer ${k}`;
  else url.searchParams.set('api_key', k);
  const res = await fetch(url, { headers });
  if (res.status === 401) throw new Error('TMDb rejected the API key (401)');
  if (res.status === 429) throw new Error('TMDb rate limit (429)');
  if (!res.ok) throw new Error(`TMDb HTTP ${res.status}`);
  return res.json();
}

async function api<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const key = effectiveTmdbKey();
  if (!key) throw new Error('No TMDb API key set');
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  try {
    if (window.native) return (await window.native.tmdb(path, params, key)) as T;
    return await tmdbFetch<T>(path, params, key);
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

export async function testTmdbKey(): Promise<void> {
  await api('/configuration');
}

const IMG = 'https://image.tmdb.org/t/p';

// ---------- Matching ----------

export interface TmdbResult {
  id: number;
  title?: string;
  original_title?: string;
  name?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_count?: number;
}

const resultYear = (r: TmdbResult) => Number((r.release_date || r.first_air_date || '').slice(0, 4)) || undefined;

/** Pick a confident match from TMDb search results, or nothing. */
export function pickMatch(results: TmdbResult[], title: string, year?: number): TmdbResult | undefined {
  const want = normTitle(title);
  if (!want) return undefined;
  const scored = results
    .map((r) => {
      const names = [r.title, r.original_title, r.name, r.original_name].filter(Boolean).map((n) => normTitle(n!));
      const exact = names.includes(want);
      const ry = resultYear(r);
      const yearDiff = year && ry ? Math.abs(year - ry) : undefined;
      let score = 0;
      if (exact) score += 10;
      if (yearDiff === 0) score += 5;
      else if (yearDiff === 1) score += 3;
      else if (yearDiff != null && yearDiff > 1) score -= 20; // same name, different film
      // Without a known year, only trust exact titles of older films (archive.org is mostly pre-1980).
      if (!year && !(exact && ry && ry < 1980)) score -= 20;
      return { r, score, votes: r.vote_count ?? 0 };
    })
    .filter((s) => s.score >= 13 || (s.score >= 10 && !year))
    .sort((a, b) => b.score - a.score || b.votes - a.votes);
  return scored[0]?.r;
}

const toArtwork = (r: TmdbResult): Artwork => ({
  source: 'tmdb',
  poster: r.poster_path ? `${IMG}/w342${r.poster_path}` : undefined,
  posterLarge: r.poster_path ? `${IMG}/w500${r.poster_path}` : undefined,
  backdrop: r.backdrop_path ? `${IMG}/w1280${r.backdrop_path}` : undefined,
});

export async function lookupTmdb(q: ArtworkQuery): Promise<Artwork | null> {
  if (q.imdbId) {
    const found = await api<{ movie_results: TmdbResult[]; tv_results: TmdbResult[] }>(`/find/${q.imdbId}`, {
      external_source: 'imdb_id',
    });
    const hit = found.movie_results[0] ?? found.tv_results[0];
    if (hit) return toArtwork(hit);
  }
  const cleaned = cleanTitle(q.title);
  const year = q.year ?? cleaned.year;
  const search = (params: Record<string, string | number | undefined>) =>
    api<{ results: TmdbResult[] }>('/search/movie', { query: cleaned.title, include_adult: 'false', ...params }).then((r) => r.results);
  let match = pickMatch(await search({ year }), cleaned.title, year);
  if (!match && year) match = pickMatch(await search({}), cleaned.title, year); // archive year may be off by one
  return match ? toArtwork(match) : null;
}
