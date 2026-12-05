// Artwork for archive.org items, from the best available source:
//   - TMDb, if the user saved an API key in Settings (best posters + backdrops)
//   - otherwise Wikidata / Wikimedia Commons (keyless; posters and stills for many classic films)
// Anything without a confident match keeps the archive.org thumbnail.
// Results (including misses) are cached in localStorage so each item is looked up once per source.
import { useEffect, useState } from 'react';
import { findImdbId } from './archive';
import { effectiveTmdbKey, lookupTmdb, useTmdbKey } from './tmdb';
import { lookupWikidata } from './wikidata';
import { isAndroid } from '../platform';

export interface Artwork {
  source: 'tmdb' | 'wikidata';
  poster?: string; // card-size poster URL
  posterLarge?: string; // detail-page poster URL
  backdrop?: string; // wide image for the hero / detail header
}

export interface ArtworkQuery {
  identifier: string;
  title: string;
  year?: number;
  description?: string; // raw archive.org description (may contain an IMDb link)
  imdbId?: string;
}

// ---------- Cache ----------

const CACHE_KEY = 'matinee.artwork.v2';
const MISS_TTL = 14 * 24 * 3600 * 1000; // retry misses after two weeks
type CacheEntry = { a: Artwork | null; t: number };
let cache: Record<string, CacheEntry> = (() => {
  try {
    localStorage.removeItem('matinee.tmdb.v1'); // old TMDb-only cache format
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

const pending = new Map<string, Promise<Artwork | null>>();

/** Cache entries are per source, so adding/removing a TMDb key doesn't reuse the other source's misses. */
const currentSource = () => (effectiveTmdbKey() ? 'tmdb' : 'wikidata');
const cacheKey = (id: string) => `${currentSource()}:${id}`;

export function clearArtworkCache() {
  cache = {};
  pending.clear();
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {}
}

export function artworkCacheStats() {
  const prefix = `${currentSource()}:`;
  const entries = Object.entries(cache).filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
  return { source: currentSource(), total: entries.length, matched: entries.filter((e) => e.a).length };
}

function cached(id: string): Artwork | null | undefined {
  const e = cache[cacheKey(id)];
  if (!e) return undefined;
  if (!e.a && Date.now() - e.t > MISS_TTL) return undefined;
  return e.a;
}

// ---------- Lookup ----------

async function lookup(q: ArtworkQuery): Promise<Artwork | null> {
  const query = { ...q, imdbId: q.imdbId ?? findImdbId(q.description) };
  if (currentSource() === 'tmdb') {
    const art = await lookupTmdb(query).catch(() => null);
    if (art) return art;
  }
  return lookupWikidata(query);
}

export function getArtwork(q: ArtworkQuery): Promise<Artwork | null> {
  const hit = cached(q.identifier);
  if (hit !== undefined) return Promise.resolve(hit);
  const key = cacheKey(q.identifier);
  let p = pending.get(key);
  if (!p) {
    p = lookup(q)
      .then((a) => {
        cache[key] = { a, t: Date.now() };
        persist();
        return a;
      })
      .catch(() => null) // network errors: don't cache, just fall back for now
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

/** Artwork lookups need the desktop app's or Android's networking (the browser dev build can't reach these APIs). */
const canLookUp = () => !!window.native || isAndroid;

/**
 * Artwork for an archive.org item (`art`), and whether the lookup has finished (`done`; with no `art`, there's
 * none). Pass `enabled: false` to defer the lookup (e.g. until a card scrolls into view).
 */
export function useArtworkResult(q: ArtworkQuery | undefined, enabled = true): { art?: Artwork; done: boolean } {
  const tmdbKey = useTmdbKey(); // re-run when the source changes
  const id = q?.identifier;
  const [result, setResult] = useState<{ id?: string; art?: Artwork; done: boolean }>(() => {
    const hit = id ? cached(id) : undefined;
    return { id, art: hit ?? undefined, done: hit !== undefined };
  });
  useEffect(() => {
    if (!q || !enabled) return;
    if (!canLookUp()) return setResult({ id: q.identifier, done: true });
    const hit = cached(q.identifier);
    if (hit !== undefined) return setResult({ id: q.identifier, art: hit ?? undefined, done: true });
    let alive = true;
    getArtwork(q).then((a) => alive && setResult({ id: q.identifier, art: a ?? undefined, done: true }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tmdbKey, id, enabled]);
  return result.id === id ? { art: result.art, done: result.done } : { done: false };
}

/** Artwork for an archive.org item, or undefined while loading / when there is none. */
export function useArtwork(q: ArtworkQuery | undefined, enabled = true): Artwork | undefined {
  return useArtworkResult(q, enabled).art;
}
