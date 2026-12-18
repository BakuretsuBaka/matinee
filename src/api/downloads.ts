// Renderer side of offline downloads (the work happens in electron/downloads.cjs, or on Android in
// android/native.ts with the system's DownloadManager).
import { useEffect, useMemo, useState } from 'react';
import type { DownloadRecord, DownloadRequest, DownloadState } from '../global';
import { getArtwork } from './artwork';
import type { ItemDetails, Video } from './archive';
import { androidDownloads, androidFileUrl } from '../android/native';
import { isAndroid } from '../platform';

/** The downloads backend: the desktop app's, Android's, or none (plain browser). */
export const downloadsApi = window.native?.downloads ?? androidDownloads;

let state: DownloadState | undefined;
const listeners = new Set<(s: DownloadState) => void>();
let subscribed = false;

function ensureSubscribed() {
  const d = downloadsApi;
  if (!d || subscribed) return;
  subscribed = true;
  d.list().then(set);
  d.onChange(set);
}
function set(s: DownloadState) {
  state = s;
  listeners.forEach((l) => l(s));
}

/** Live download list + settings (undefined outside the desktop app / until loaded). */
export function useDownloads(): DownloadState | undefined {
  const [s, setS] = useState(state);
  useEffect(() => {
    ensureSubscribed();
    listeners.add(setS);
    if (state) setS(state);
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}

export const downloadKey = (identifier: string, file: string) => `${identifier}/${file}`;

/** Lookup map key → record. */
export function useDownloadMap() {
  const s = useDownloads();
  return useMemo(() => new Map((s?.records ?? []).map((r) => [r.key, r])), [s]);
}

export const localVideoUrl = (key: string) =>
  isAndroid ? (androidFileUrl(key) ?? '') : `matinee-media://video/${encodeURIComponent(key)}`;
/** Stream a file straight from the item's torrent (only works when BitTorrent is enabled in Settings). */
export const torrentStreamUrl = (identifier: string, file: string) =>
  `matinee-media://torrent/${encodeURIComponent(identifier)}/${file.split('/').map(encodeURIComponent).join('/')}`;
export const localPosterUrl = (identifier: string) => `matinee-media://poster/${encodeURIComponent(identifier)}`;

export async function startDownload(item: ItemDetails, video: Video) {
  // Artwork is only a nicer poster: never make the download wait on that lookup (it can be slow when nothing is
  // cached). Past 700 ms we go without, and the desktop app falls back to archive.org's own thumbnail.
  const art = await Promise.race([
    getArtwork({ identifier: item.identifier, title: item.title, year: item.year, imdbId: item.imdbId }).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 700)),
  ]);
  const req: DownloadRequest = {
    identifier: item.identifier,
    itemTitle: item.title,
    year: item.year,
    posterUrl: art?.posterLarge,
    video: {
      file: video.file,
      title: video.title,
      durationSec: video.durationSec,
      sizeBytes: video.sizeBytes,
      subtitles: video.subtitles.map((s) => ({ file: s.file, label: s.label, lang: s.lang })),
    },
  };
  return downloadsApi!.add(req);
}

export function formatBytes(n?: number) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 3 ? 2 : i ? 1 : 0)} ${units[i]}`;
}

export const progressOf = (r: DownloadRecord) => (r.sizeBytes ? Math.min(1, r.received / r.sizeBytes) : 0);
