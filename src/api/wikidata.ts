// Keyless artwork source: Wikidata + Wikimedia Commons.
//
// For each archive.org item we look for a Wikidata film entity, either
//   - by IMDb ID (Wikidata property P345) when the archive.org description links one, or
//   - by exact English label + release year within ±1 (P577), restricted to films (Q11424).
// Then we take its "film poster" (P3383) or "image" (P18) from Wikimedia Commons and use the image's
// shape to decide its role: portrait → poster card, wide → hero/detail backdrop.
//
// Lookups are queued and sent in batches (one SPARQL query + one Commons query per batch) so a
// screen full of posters costs two requests, not fifty.
import type { Artwork, ArtworkQuery } from './artwork';
import { cleanTitle, titleVariants } from './titles';

const SPARQL = 'https://query.wikidata.org/sparql';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const BATCH_SIZE = 25;
const BATCH_DELAY_MS = 250;

interface Job {
  q: ArtworkQuery;
  resolve: (a: Artwork | null) => void;
}

let queue: Job[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<void> = Promise.resolve(); // run batches one at a time (Wikidata asks for no parallel bursts)

export function lookupWikidata(q: ArtworkQuery): Promise<Artwork | null> {
  return new Promise((resolve) => {
    queue.push({ q, resolve });
    if (queue.length >= BATCH_SIZE) flush();
    else if (!timer) timer = setTimeout(flush, BATCH_DELAY_MS);
  });
}

function flush() {
  clearTimeout(timer);
  timer = undefined;
  while (queue.length) {
    const batch = queue.splice(0, BATCH_SIZE);
    chain = chain.then(() => runBatch(batch)).catch(() => batch.forEach((j) => j.resolve(null)));
  }
}

/** Without the desktop app (Android): ask Wikidata directly. */
async function wikiFetch<T>(url: string, form?: Record<string, string>): Promise<T> {
  const u = new URL(url);
  const res = await fetch(url, {
    method: form ? 'POST' : 'GET',
    body: form ? new URLSearchParams(form).toString() : undefined,
    headers: {
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      Accept: u.hostname === 'query.wikidata.org' ? 'application/sparql-results+json' : 'application/json',
      'Api-User-Agent': `Matinee/${__APP_VERSION__} (app for archive.org films)`,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function wiki<T>(url: string, form?: Record<string, string>, attempt = 0): Promise<T> {
  try {
    if (!window.native) return await wikiFetch<T>(url, form);
    return (await window.native.wiki(url, form)) as T;
  } catch (e) {
    // Rate limited (429) or briefly unavailable (5xx): back off and retry a couple of times.
    if (attempt < 2 && /HTTP (429|5\d\d)/.test(String(e))) {
      await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
      return wiki(url, form, attempt + 1);
    }
    throw e;
  }
}

const lit = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

interface Binding {
  key: { value: string };
  film: { value: string };
  via: { value: 'imdb' | 'label' };
  poster?: { value: string };
  img?: { value: string };
}

/** Build one SPARQL query covering every item in the batch. Exported for tests. */
export function buildQuery(batch: ArtworkQuery[]): string {
  const imdbRows: string[] = [];
  const labelRows: string[] = [];
  batch.forEach((q, i) => {
    if (q.imdbId) imdbRows.push(`(${lit(String(i))} ${lit(q.imdbId)})`);
    const { title, year: titleYear } = cleanTitle(q.title);
    const year = q.year ?? titleYear ?? 0; // 0 = unknown
    for (const v of titleVariants(title)) labelRows.push(`(${lit(String(i))} ${lit(v)}@en ${year})`);
  });
  const parts: string[] = [];
  if (imdbRows.length)
    parts.push(`{ VALUES (?key ?imdb) { ${imdbRows.join(' ')} } ?film wdt:P345 ?imdb . BIND("imdb" AS ?via) }`);
  if (labelRows.length)
    parts.push(`{
      VALUES (?key ?label ?year) { ${labelRows.join(' ')} }
      ?film rdfs:label ?label ; wdt:P31/wdt:P279* wd:Q11424 ; wdt:P577 ?date .
      FILTER(IF(?year = 0, YEAR(?date) < 1980, ABS(YEAR(?date) - ?year) <= 1))
      BIND("label" AS ?via)
    }`);
  return `SELECT DISTINCT ?key ?film ?via ?poster ?img WHERE {
    ${parts.join(' UNION ')}
    OPTIONAL { ?film wdt:P3383 ?poster }
    OPTIONAL { ?film wdt:P18 ?img }
  }`;
}

/** Commons file name from a Wikidata image value (".../Special:FilePath/Some%20File.jpg"). */
const fileName = (v: string) => decodeURIComponent(v.split('/Special:FilePath/')[1] ?? v.split('/').pop()!).replace(/_/g, ' ');
const fileUrl = (name: string, width: number) =>
  `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name.replace(/ /g, '_'))}?width=${width}`;

interface Candidate {
  poster?: string; // P3383 file name
  img?: string; // P18 file name
}

/** Choose one film per item; ambiguous label matches (several films) are dropped. Exported for tests. */
export function chooseFilms(bindings: Binding[]): Map<number, Candidate> {
  const byKey = new Map<number, { imdb: Map<string, Candidate>; label: Map<string, Candidate> }>();
  for (const b of bindings) {
    const k = Number(b.key.value);
    const entry = byKey.get(k) ?? { imdb: new Map(), label: new Map() };
    byKey.set(k, entry);
    const films = entry[b.via.value];
    const c = films.get(b.film.value) ?? {};
    if (b.poster && !c.poster) c.poster = fileName(b.poster.value);
    if (b.img && !c.img) c.img = fileName(b.img.value);
    films.set(b.film.value, c);
  }
  const out = new Map<number, Candidate>();
  for (const [k, { imdb, label }] of byKey) {
    if (imdb.size) out.set(k, [...imdb.values()][0]); // IMDb ID is exact
    else if (label.size === 1) out.set(k, [...label.values()][0]);
  }
  return out;
}

async function imageSizes(names: string[]): Promise<Map<string, { w: number; h: number; mime?: string }>> {
  const sizes = new Map<string, { w: number; h: number; mime?: string }>();
  for (let i = 0; i < names.length; i += 50) {
    const titles = names.slice(i, i + 50).map((n) => `File:${n}`).join('|');
    const params = new URLSearchParams({ action: 'query', prop: 'imageinfo', iiprop: 'size|mime', titles, format: 'json', formatversion: '2' });
    const data = await wiki<{
      query: { normalized?: { from: string; to: string }[]; pages: { title: string; imageinfo?: { width: number; height: number; mime?: string }[] }[] };
    }>(`${COMMONS_API}?${params}`);
    const back = new Map((data.query.normalized ?? []).map((n) => [n.to, n.from]));
    for (const p of data.query.pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const original = (back.get(p.title) ?? p.title).replace(/^File:/, '');
      sizes.set(original, { w: info.width, h: info.height, mime: info.mime });
      sizes.set(p.title.replace(/^File:/, ''), { w: info.width, h: info.height, mime: info.mime });
    }
  }
  return sizes;
}

/** Turn a film's Commons files into poster/backdrop URLs based on their shape. Exported for tests. */
export function classify(c: Candidate, sizes: Map<string, { w: number; h: number; mime?: string }>): Artwork | null {
  const art: Artwork = { source: 'wikidata' };
  for (const name of [c.poster, c.img]) {
    if (!name) continue;
    const s = sizes.get(name);
    if (!s || !/^image\/(jpeg|png|webp|gif)$/.test(s.mime ?? 'image/jpeg')) continue; // skip SVG logos, PDFs, video
    const ratio = s.h / s.w;
    if (!art.poster && ratio >= 1.2 && s.w >= 200) {
      art.poster = fileUrl(name, Math.min(342, s.w));
      art.posterLarge = fileUrl(name, Math.min(500, s.w));
    } else if (!art.backdrop && ratio <= 0.85 && s.w >= 640) {
      art.backdrop = fileUrl(name, Math.min(1280, s.w));
    }
  }
  return art.poster || art.backdrop ? art : null;
}

async function runBatch(batch: Job[]) {
  const sparql = buildQuery(batch.map((j) => j.q));
  const data = await wiki<{ results: { bindings: Binding[] } }>(SPARQL, { query: sparql, format: 'json' });
  const films = chooseFilms(data.results.bindings);
  const names = [...new Set([...films.values()].flatMap((c) => [c.poster, c.img].filter(Boolean) as string[]))];
  const sizes = names.length ? await imageSizes(names) : new Map();
  batch.forEach((job, i) => {
    const c = films.get(i);
    job.resolve(c ? classify(c, sizes) : null);
  });
}
