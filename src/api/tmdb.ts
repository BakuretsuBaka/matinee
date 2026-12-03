// Optional artwork from TMDb (https://www.themoviedb.org). Enabled when the user saves an API key
// in Settings. Matching strategy:
//   1. IMDb ID found in the archive.org metadata → exact TMDb /find lookup (movies or TV).
//   2. Otherwise search TMDb by cleaned-up title + year and accept only confident matches.
//   3. Anything else keeps the archive.org thumbnail.
// Results (including misses) are cached in localStorage so each item is looked up once.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { findImdbId } from './archive';

// ---------- Settings (API key) ----------

const SETTINGS_KEY = 'matinee.settings.v1';
interface Settings {
  tmdbKey?: string;
}
const settingsListeners = new Set<() => void>();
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
    settingsListeners.add(fn);
    return () => settingsListeners.delete(fn);
  },
  setKey(key: string | undefined) {
    const next = key?.trim() || undefined;
    if (next !== settings.tmdbKey) clearArtworkCache(); // misses under an old/absent key may now match
    settings = { ...settings, tmdbKey: next };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {}
    settingsListeners.forEach((l) => l());
  },
};

export function useTmdbKey() {
  return useSyncExternalStore(tmdbSettings.subscribe, () => settings.tmdbKey);
}

// ---------- Low-level API ----------

/** Max concurrent TMDb requests (TMDb allows ~50/s; stay polite). */
const MAX_IN_FLIGHT = 4;
let inFlight = 0;
const waiting: (() => void)[] = [];

async function api<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const key = settings.tmdbKey;
  if (!key) throw new Error('No TMDb API key set');
  if (!window.native) throw new Error('TMDb lookups need the desktop app');
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
  inFlight++;
  try {
    return (await window.native.tmdb(path, params, key)) as T;
  } finally {
    inFlight--;
    waiting.shift()?.();
  }
}

/** Used by Settings → "Test key". */
export async function testTmdbKey(): Promise<void> {
  await api('/configuration');
}

// ---------- Images ----------

const IMG = 'https://image.tmdb.org/t/p';
export const posterUrl = (path: string, size: 'w185' | 'w342' | 'w500' | 'w780' = 'w342') => `${IMG}/${size}${path}`;
export const backdropUrl = (path: string, size: 'w780' | 'w1280' | 'original' = 'w1280') => `${IMG}/${size}${path}`;

// ---------- Matching ----------

interface TmdbResult {
  id: number;
  title?: string; // movies
  original_title?: string;
  name?: string; // tv
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_count?: number;
}

export interface Artwork {
  tmdbId?: number;
  kind?: 'movie' | 'tv';
  poster?: string; // TMDb image path, e.g. "/abc.jpg"
  backdrop?: string;
}

export interface ArtworkQuery {
  identifier: string;
  title: string;
  year?: number;
  description?: string;
  imdbId?: string;
}

/** Strip archive.org title noise: "(1955)", "[HD]", "- Full Movie", underscores… */
export function cleanTitle(raw: string): { title: string; year?: number } {
  let t = raw.replace(/_/g, ' ');
  const yearMatch = t.match(/[([\s-]((?:18|19|20)\d{2})[)\]]?\s*$/) ?? t.match(/\(((?:18|19|20)\d{2})\)/);
  const year = yearMatch ? Number(yearMatch[1]) : undefined;
  t = t
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // anything in brackets
    .replace(/\s[-–—|:]\s*(full (length )?(movie|film)|public domain|hd|colou?rized|restored|remastered).*$/i, ' ')
    .replace(/\s[-–—]\s*(18|19|20)\d{2}\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: t || raw, year };
}

/** Normalise for comparison: lowercase, no accents/punctuation/leading article, "&" → "and". */
export function normTitle(s: string) {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/^(the|a|an) /, '')
    .replace(/\s+/g, ' ')
    .trim();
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
      else if (yearDiff != null && yearDiff > 1) score -= 20; // wrong film with the same name
      // Without a known year, only trust exact titles of older films (archive.org is mostly pre-1980).
      if (!year && !(exact && ry && ry < 1980)) score -= 20;
      return { r, score, votes: r.vote_count ?? 0 };
    })
    .filter((s) => s.score >= 13 || (s.score >= 10 && !year)) // exact title + year within ±1 (or exact old film)
    .sort((a, b) => b.score - a.score || b.votes - a.votes);
  return scored[0]?.r;
}

const toArtwork = (r: TmdbResult, kind: 'movie' | 'tv'): Artwork => ({
  tmdbId: r.id,
  kind,
  poster: r.poster_path ?? undefined,
  backdrop: r.backdrop_path ?? undefined,
});

async function lookup(q: ArtworkQuery): Promise<Artwork | null> {
  const imdbId = q.imdbId ?? findImdbId(q.description);
  if (imdbId) {
    const found = await api<{ movie_results: TmdbResult[]; tv_results: TmdbResult[]; tv_episode_results: TmdbResult[] }>(
      `/find/${imdbId}`,
      { external_source: 'imdb_id' },
    );
    if (found.movie_results[0]) return toArtwork(found.movie_results[0], 'movie');
    if (found.tv_results[0]) return toArtwork(found.tv_results[0], 'tv');
  }

  const cleaned = cleanTitle(q.title);
  const year = q.year ?? cleaned.year;
  const search = (params: Record<string, string | number | undefined>) =>
    api<{ results: TmdbResult[] }>('/search/movie', { query: cleaned.title, include_adult: 'false', ...params }).then((r) => r.results);

  let match = pickMatch(await search({ year }), cleaned.title, year);
  // TMDb's year filter uses any release date; retry without it in case the archive year is off by one.
  if (!match && year) match = pickMatch(await search({}), cleaned.title, year);
  return match ? toArtwork(match, 'movie') : null;
}

// ---------- Cache ----------

const CACHE_KEY = 'matinee.tmdb.v1';
const MISS_TTL = 14 * 24 * 3600 * 1000; // retry misses after two weeks
type CacheEntry = { a: Artwork | null; t: number };
let cache: Record<string, CacheEntry> = (() => {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}');
  } catch {
    return {};
  }
})();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {}
  }, 1000);
}

export function clearArtworkCache() {
  cache = {};
  pending.clear();
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {}
}

export function artworkCacheSize() {
  const entries = Object.values(cache);
  return { total: entries.length, matched: entries.filter((e) => e.a).length };
}

function cachedArtwork(id: string): Artwork | null | undefined {
  const e = cache[id];
  if (!e) return undefined;
  if (!e.a && Date.now() - e.t > MISS_TTL) return undefined;
  return e.a;
}

const pending = new Map<string, Promise<Artwork | null>>();

export function getArtwork(q: ArtworkQuery): Promise<Artwork | null> {
  const hit = cachedArtwork(q.identifier);
  if (hit !== undefined) return Promise.resolve(hit);
  let p = pending.get(q.identifier);
  if (!p) {
    p = lookup(q)
      .then((a) => {
        cache[q.identifier] = { a, t: Date.now() };
        persist();
        return a;
      })
      .catch(() => null) // network/key errors: don't cache, just fall back for now
      .finally(() => pending.delete(q.identifier));
    pending.set(q.identifier, p);
  }
  return p;
}

/**
 * TMDb artwork for an archive.org item, or undefined while loading / when unavailable.
 * Pass `enabled: false` to defer the lookup (e.g. until a card scrolls into view).
 */
export function useArtwork(q: ArtworkQuery | undefined, enabled = true): Artwork | undefined {
  const key = useTmdbKey();
  const id = q?.identifier;
  const [art, setArt] = useState<Artwork | undefined>(() => (key && id ? cachedArtwork(id) ?? undefined : undefined));
  useEffect(() => {
    if (!key || !q || !enabled) return setArt(undefined);
    const hit = cachedArtwork(q.identifier);
    if (hit !== undefined) return setArt(hit ?? undefined);
    let alive = true;
    getArtwork(q).then((a) => alive && setArt(a ?? undefined));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, id, enabled]);
  return art;
}
