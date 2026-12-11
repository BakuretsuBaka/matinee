// Thin client for the Internet Archive public APIs.
//  - Search:   https://archive.org/advancedsearch.php  (Solr-style query)
//  - Metadata: https://archive.org/metadata/{identifier}
//  - Images:   https://archive.org/services/img/{identifier}
//  - Files:    https://archive.org/download/{identifier}/{filename}
// All requests go through the Electron main process (window.native) because not every
// endpoint sends CORS headers.

import { getPrefs } from '../store/prefs';

export const IA = 'https://archive.org';

export interface SearchItem {
  identifier: string;
  title: string;
  year?: number;
  description?: string;
  subject?: string[];
  downloads?: number;
  runtime?: string;
  creator?: string;
  /** shown in place of the creator when an item has none */
  publisher?: string;
  addeddate?: string; // ISO time it was uploaded to archive.org
  collection?: string[];
  /** Average of the 1–5 star ratings, when it has any. */
  rating?: number;
}

export interface SearchPage {
  items: SearchItem[];
  total: number;
  page: number;
  rows: number;
}

export type SortKey =
  | 'week desc' | 'downloads desc' | 'year desc' | 'year asc' | 'titleSorter asc' | 'addeddate desc'
  // extra orders the Shorts feed uses to reach different parts of large result sets
  | 'downloads asc' | 'addeddate asc' | 'identifier asc' | 'identifier desc';

export const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'week desc', label: 'Trending' },
  { key: 'downloads desc', label: 'Most watched' },
  { key: 'addeddate desc', label: 'Recently added' },
  { key: 'year desc', label: 'Newest' },
  { key: 'year asc', label: 'Oldest' },
  { key: 'titleSorter asc', label: 'A–Z' },
];

const SEARCH_FIELDS = ['identifier', 'title', 'year', 'description', 'subject', 'downloads', 'runtime', 'creator', 'publisher', 'addeddate', 'collection', 'avg_rating'];

/** Simple LRU-ish in-memory cache so browsing back and forth doesn't refetch. */
const cache = new Map<string, Promise<unknown>>();
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) return hit as Promise<T>;
  const p = fn().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, p);
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  return p;
}

export function getJson<T>(url: string): Promise<T> {
  if (window.native) return window.native.getJson(url) as Promise<T>;
  return fetch(url).then((r) => r.json()); // plain-browser fallback (search endpoint has CORS)
}
export function getText(url: string): Promise<string> {
  if (window.native) return window.native.getText(url);
  return fetch(url).then((r) => r.text());
}

const asArray = (v: unknown): string[] | undefined =>
  v == null ? undefined : Array.isArray(v) ? v.map(String) : String(v).split(/;\s*/);

const first = (v: unknown): string | undefined => (Array.isArray(v) ? v[0] : v == null ? undefined : String(v));

function normalizeDoc(d: Record<string, unknown>): SearchItem {
  return {
    identifier: String(d.identifier),
    title: first(d.title) ?? String(d.identifier),
    year: d.year ? Number(first(d.year)) : undefined,
    description: first(d.description),
    subject: asArray(d.subject),
    downloads: d.downloads ? Number(d.downloads) : undefined,
    runtime: first(d.runtime),
    creator: first(d.creator),
    publisher: first(d.publisher),
    addeddate: first(d.addeddate),
    collection: asArray(d.collection),
    rating: Number(d.avg_rating) > 0 ? Number(d.avg_rating) : undefined,
  };
}

export interface SearchOptions {
  query: string; // Solr query, e.g. 'collection:feature_films'
  sort?: SortKey;
  rows?: number;
  page?: number;
}

// Words that mark porn and similar spam uploads (popular on archive.org, unwanted in a film app). Kept to
// words that rarely appear in anything else, so classics like "Sex Hygiene" (1942) still show.
const MATURE_WORDS = ['porn', 'porno', 'xxx', 'nsfw', 'onlyfans', 'hentai', 'erotic', 'erotica', 'nude', 'nudes', 'naked', 'fetish', 'twerk', 'sexy', 'lingerie', 'camgirl', 'stripper', 'boobs', 'milf', '18+'];
const MATURE_RE = new RegExp(`(^|[^a-z0-9])(${MATURE_WORDS.map((w) => w.replace(/\+/g, '\\+')).join('|')})($|[^a-z0-9])`, 'i');
const MATURE_QUERY = MATURE_WORDS.filter((w) => /^[a-z]+$/.test(w)).join(' OR ');

/** Looks like porn/spam judging by its title, tags and collections. */
export function isMature(i: { title?: string; subject?: string[]; collection?: string[] }) {
  return MATURE_RE.test([i.title, ...(i.subject ?? []), ...(i.collection ?? [])].join(' | '));
}

/** Always restrict to video items and hide stream-only / access-restricted ones (and mature ones, if set). */
export function scopedQuery(q: string) {
  const mature = getPrefs().hideMature ? ` AND -subject:(${MATURE_QUERY}) AND -title:(${MATURE_QUERY})` : '';
  return `(${q}) AND mediatype:movies AND -collection:stream_only AND -access-restricted-item:true${mature}`;
}

export function search({ query, sort = 'downloads desc', rows = 30, page = 1 }: SearchOptions): Promise<SearchPage> {
  const params = new URLSearchParams({ q: scopedQuery(query), rows: String(rows), page: String(page), output: 'json' });
  SEARCH_FIELDS.forEach((f) => params.append('fl[]', f));
  params.append('sort[]', sort);
  const url = `${IA}/advancedsearch.php?${params}`;
  return cached(url, async () => {
    const data = await getJson<{ response: { numFound: number; docs: Record<string, unknown>[] } }>(url);
    const items = data.response.docs.map(normalizeDoc);
    return { items: getPrefs().hideMature ? items.filter((i) => !isMature(i)) : items, total: data.response.numFound, page, rows };
  });
}

/** Views, favourites and the average star rating archive.org shows on an item's page. */
export interface ItemStats {
  /** Plays (archive.org counts downloads). */
  views?: number;
  favorites?: number;
  /** Average of the 1–5 star ratings in the item's reviews. */
  rating?: number;
  /** All reviews (comments), rated or not. */
  reviews?: number;
}

/** The metadata API has none of these; one tiny search has all of them. */
export function getItemStats(identifier: string): Promise<ItemStats> {
  const params = new URLSearchParams({ q: `identifier:"${identifier.replace(/["\\]/g, ' ')}"`, rows: '1', output: 'json' });
  ['downloads', 'num_favorites', 'avg_rating', 'num_reviews'].forEach((f) => params.append('fl[]', f));
  const url = `${IA}/advancedsearch.php?${params}`;
  return cached(url, async () => {
    const data = await getJson<{ response: { docs: Record<string, unknown>[] } }>(url);
    const d = data.response.docs[0] ?? {};
    const n = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
    return { views: n(d.downloads), favorites: n(d.num_favorites), rating: n(d.avg_rating), reviews: n(d.num_reviews) };
  });
}

/** An item's file list only (about half the size of the full metadata): name, format and length. */
export interface ItemFile {
  name: string;
  format?: string;
  length?: string;
  /** 'original': uploaded; 'derivative': made by archive.org from `original`. */
  source?: string;
  original?: string;
}
export function getItemFiles(identifier: string): Promise<ItemFile[]> {
  const url = `${IA}/metadata/${encodeURIComponent(identifier)}/files`;
  return getJson<{ result?: ItemFile[] }>(url).then((j) => j.result ?? []);
}

/** Escape user input for a free-text Solr query. */
export function textQuery(input: string) {
  const cleaned = input.replace(/[\\+\-!(){}[\]^"~*?:/]|&&|\|\|/g, ' ').trim();
  if (!cleaned) return '';
  return `(title:(${cleaned}) OR subject:(${cleaned}) OR creator:(${cleaned}) OR description:(${cleaned}))`;
}

// ---------- Item metadata & playable files ----------

export interface IAFile {
  name: string;
  format?: string;
  source?: 'original' | 'derivative' | 'metadata';
  original?: string;
  size?: string;
  length?: string;
  height?: string;
  width?: string;
  title?: string;
  track?: string;
}

export interface Video {
  /** File name of the browser-playable rendition. */
  file: string;
  url: string;
  title: string;
  durationSec?: number;
  height?: number;
  width?: number;
  sizeBytes?: number;
  subtitles: { label: string; url: string; lang?: string; file: string }[];
  /** Not playable by Chromium as-is: converted on the fly by the bundled ffmpeg (see api/transcode.ts). */
  transcode?: boolean;
  /**
   * The uploaded original `url` was made from (often an MKV), when that's a different file. It can hold
   * more than the browser-playable copy: other audio tracks (dubs) and subtitles, which archive.org's
   * conversions leave out. Played through the converter when you pick one of those.
   */
  source?: string;
}

/** A review on archive.org; Matinee shows these as comments. */
export interface Review {
  reviewer: string;
  title: string;
  body: string;
  stars?: number;
  date?: string; // "2005-07-13 19:45:16"
}

export interface ItemDetails {
  identifier: string;
  title: string;
  imdbId?: string;
  description?: string; // plain text
  year?: number;
  date?: string;
  addeddate?: string; // "2015-03-02 12:00:00", when it was uploaded
  creator?: string;
  publisher?: string;
  runtime?: string;
  subjects: string[];
  collections: string[];
  language?: string;
  license?: string;
  videos: Video[];
  reviews: Review[]; // newest first
  /** archive.org's frame grabs (small JPEGs every minute or so), for artwork when there's nothing better. */
  frames: FrameGrab[];
}

export interface FrameGrab {
  url: string;
  /** Seconds into the video. */
  t: number;
  /** File size: busier frames compress worse, so bigger usually means more to look at. */
  size: number;
  /** The video it's from (its file name without extension). */
  video: string;
}

/** Frame grabs in `<video>.thumbs/<video>_000900.jpg` (the number is seconds). */
export function extractFrames(id: string, files: IAFile[]): FrameGrab[] {
  const out: FrameGrab[] = [];
  for (const f of files) {
    const m = /^(.*)\.thumbs\/.*?_(\d{6})\.jpg$/i.exec(f.name);
    if (m) out.push({ url: fileUrl(id, f.name), t: Number(m[2]), size: Number(f.size) || 0, video: m[1] });
  }
  return out;
}

// Formats Chromium (Electron) can decode natively. Everything else is converted (see CONVERTIBLE_FORMAT).
const PLAYABLE = /^(h\.264( IA| HD)?|MPEG4|512Kb MPEG4|h\.264 720P|WebM)$/i;
/** Video files in other formats, which the app converts with ffmpeg as you watch. */
const CONVERTIBLE_FORMAT =
  /^(MPEG1|MPEG2|MPEG-?TS|h\.264\/MPEG2-TS|Cinepack|Windows Media|QuickTime|Matroska|Ogg Video|Flash Video|AVI|DivX|Xvid|Motion JPEG|DV|3GP|Real ?Media|h\.265|HEVC|ProRes|VP8|VP9|AV1)/i;
const VIDEO_EXT = /\.(avi|mpe?g|mp[24]|m[12]v|m4v|vob|wmv|asf|mov|qt|mkv|webm|ogv|flv|f4v|ts|m2ts|mts|3gp|3g2|dv|rm|rmvb|divx|xvid|mxf)$/i;

/**
 * Search clauses for items with a video the app can play. mediatype:movies alone also matches items that
 * only hold an ISO, a torrent or a few pictures. NATIVE_*: plays directly (Shorts need instant starts);
 * PLAYABLE_*: also formats converted on the fly.
 */
const NATIVE_FORMATS = ['"h.264"', '"h.264 IA"', '"h.264 HD"', '"h.264 720P"', 'MPEG4', '"512Kb MPEG4"', 'WebM'];
export const NATIVE_QUERY = `format:(${NATIVE_FORMATS.join(' OR ')})`;
export const PLAYABLE_QUERY = `format:(${[
  ...NATIVE_FORMATS,
  'MPEG1', 'MPEG2', '"Cinepack"', '"Windows Media"', 'QuickTime', 'Matroska', '"Ogg Video"', '"Flash Video"', 'AVI',
  'DivX', '"h.264/MPEG2-TS"', '"Motion JPEG"',
].join(' OR ')})`;

/** Parse "1:23:45", "51:57" or "3117.52" into seconds. */
export function parseLength(len?: string): number | undefined {
  if (!len) return undefined;
  if (len.includes(':')) return len.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  const n = Number(len);
  return Number.isFinite(n) ? n : undefined;
}

const stripExt = (name: string) => name.replace(/\.[^./]+$/, '');
const prettyName = (name: string) =>
  stripExt(name.split('/').pop()!)
    .replace(/[_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function fileUrl(id: string, name: string) {
  return `${IA}/download/${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`;
}

export function thumbUrl(id: string) {
  return `${IA}/services/img/${encodeURIComponent(id)}`;
}

export function itemPageUrl(id: string) {
  return `${IA}/details/${encodeURIComponent(id)}`;
}

/** Pick one best playable rendition per source video, plus any matching subtitles. */
export function extractVideos(id: string, files: IAFile[]): Video[] {
  const playable = files.filter((f) => f.format && PLAYABLE.test(f.format) && !/\.(ia|thumbs)\//.test(f.name));
  // Group renditions by the original they were derived from (originals group by themselves).
  const groups = new Map<string, IAFile[]>();
  for (const f of playable) {
    const key = f.source === 'derivative' && f.original ? f.original : f.name;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const subtitleFiles = files.filter((f) => /\.(srt|vtt)$/i.test(f.name));

  const videos: Video[] = [];
  for (const [key, group] of groups) {
    // Prefer the highest resolution that isn't absurdly large; MP4 over WebM.
    const best = [...group].sort((a, b) => {
      const mp4 = Number(b.name.endsWith('.mp4')) - Number(a.name.endsWith('.mp4'));
      return mp4 || Number(b.height ?? 0) - Number(a.height ?? 0);
    })[0];
    const base = stripExt(key);
    const subs = subtitleFiles
      .filter((s) => s.name.startsWith(base))
      .map((s) => {
        const lang = s.name.slice(base.length).replace(/\.(srt|vtt)$/i, '').replace(/^\./, '');
        const auto = /asr/i.test(lang);
        return {
          file: s.name,
          url: fileUrl(id, s.name),
          lang: auto ? 'en' : lang || undefined,
          label: auto ? 'English (auto-generated)' : lang ? lang.toUpperCase() : 'Subtitles',
        };
      });
    const originalFile = files.find((f) => f.name === key);
    const isSource = originalFile && originalFile !== best && (CONVERTIBLE_FORMAT.test(originalFile.format ?? '') || VIDEO_EXT.test(originalFile.name));
    videos.push({
      file: best.name,
      url: fileUrl(id, best.name),
      title: originalFile?.title || best.title || prettyName(key),
      durationSec: parseLength(best.length ?? originalFile?.length),
      height: best.height ? Number(best.height) : undefined,
      width: best.width ? Number(best.width) : undefined,
      sizeBytes: best.size ? Number(best.size) : undefined,
      subtitles: subs,
      source: isSource ? fileUrl(id, originalFile.name) : undefined,
    });
  }
  // Videos with no playable rendition at all (no MP4/WebM derivative): play the original, converted.
  const covered = new Set(groups.keys());
  for (const f of files) {
    if (f.source === 'metadata' || /\.(ia|thumbs)\//.test(f.name) || PLAYABLE.test(f.format ?? '')) continue;
    if (!CONVERTIBLE_FORMAT.test(f.format ?? '') && !VIDEO_EXT.test(f.name)) continue;
    const key = f.source === 'derivative' && f.original ? f.original : f.name;
    if (covered.has(key)) continue;
    // prefer the original over other conversions of it (e.g. an Ogg derivative)
    const original = files.find((o) => o.name === key && o !== f && (CONVERTIBLE_FORMAT.test(o.format ?? '') || VIDEO_EXT.test(o.name)));
    const pick = original ?? f;
    covered.add(key);
    videos.push({
      file: pick.name,
      url: fileUrl(id, pick.name),
      title: pick.title || prettyName(key),
      durationSec: parseLength(pick.length ?? f.length),
      height: pick.height ? Number(pick.height) : undefined,
      width: pick.width ? Number(pick.width) : undefined,
      sizeBytes: pick.size ? Number(pick.size) : undefined,
      subtitles: [],
      transcode: true,
    });
  }
  // Natural sort so "Episode 2" comes before "Episode 10".
  return videos.sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true }));
}

/** IMDb title IDs (tt1234567) sometimes appear as links in archive.org descriptions. */
export function findImdbId(...texts: (string | undefined)[]): string | undefined {
  for (const t of texts) {
    const m = t?.match(/imdb\.com\/title\/(tt\d{7,9})/i) ?? t?.match(/\b(tt\d{7,9})\b/);
    if (m) return m[1];
  }
  return undefined;
}

export function htmlToText(html?: string): string | undefined {
  if (!html) return undefined;
  const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n'), 'text/html');
  return (
    (doc.body.textContent ?? '')
      .replace(/(^|\s)https?:\/\/\S+/g, '$1') // bare links (often IMDb) read badly in a blurb
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim() || undefined
  );
}

function parseReviews(raw: unknown): Review[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r: Record<string, unknown>) => ({
      reviewer: String(r.reviewer ?? 'Anonymous'),
      title: String(r.reviewtitle ?? ''),
      body: String(r.reviewbody ?? ''),
      stars: Number(r.stars) || undefined,
      date: r.reviewdate ? String(r.reviewdate) : r.createdate ? String(r.createdate) : undefined,
    }))
    .filter((r) => r.body || r.title)
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
}

/** Drop an item from the cache so the next getItem() sees fresh data (e.g. after posting a review). */
export function forgetItem(id: string) {
  cache.delete(`${IA}/metadata/${encodeURIComponent(id)}`);
}

export function getItem(id: string): Promise<ItemDetails> {
  const url = `${IA}/metadata/${encodeURIComponent(id)}`;
  return cached(url, async () => {
    const data = await getJson<{ metadata?: Record<string, unknown>; files?: IAFile[]; reviews?: unknown; error?: string; is_dark?: boolean }>(url);
    if (!data.metadata) {
      throw new Error(
        data.is_dark
          ? 'archive.org has taken this item down, so it can’t be played anymore.'
          : data.error || 'archive.org doesn’t have an item with this name.',
      );
    }
    const m = data.metadata;
    const date = first(m.date);
    const rawDescription = Array.isArray(m.description) ? m.description.join('\n\n') : first(m.description);
    return {
      identifier: id,
      title: first(m.title) ?? id,
      imdbId: findImdbId(rawDescription, first(m.imdb), ...(asArray(m['external-identifier']) ?? [])),
      description: htmlToText(rawDescription),
      year: m.year ? Number(first(m.year)) : date ? Number(date.slice(0, 4)) || undefined : undefined,
      date,
      addeddate: first(m.addeddate),
      creator: first(m.creator),
      publisher: first(m.publisher),
      runtime: first(m.runtime),
      subjects: (asArray(m.subject) ?? []).filter(Boolean),
      collections: asArray(m.collection) ?? [],
      language: first(m.language),
      license: first(m.licenseurl),
      videos: extractVideos(id, data.files ?? []),
      reviews: parseReviews(data.reviews),
      frames: extractFrames(id, data.files ?? []),
    };
  });
}

/** Fetch an .srt/.vtt file and return a blob: URL with WebVTT the <track> element can use. */
/** A subtitle file's text (.srt or .vtt). */
export const subtitleText = (url: string) => getText(url);

export async function subtitleBlobUrl(url: string): Promise<string> {
  return vttBlobUrl(await getText(url));
}

/** Turn .srt or .vtt text into a blob: URL with WebVTT. */
export function vttBlobUrl(text: string): string {
  if (!text.trimStart().startsWith('WEBVTT')) {
    text =
      'WEBVTT\n\n' +
      text
        .replace(/\r/g, '')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
        .replace(/^\d+\n(?=\d{2}:\d{2})/gm, '');
  }
  return URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
}
