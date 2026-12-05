// The Android app's native side (android/app/src/main/java/org/matinee/app/MatineeNativePlugin.java):
//
// - a full-screen Media3 (ExoPlayer) player, which plays what the WebView can't (MPEG-2, AVI, WMV, MKV, …)
//   and lets you pick the audio track and subtitles of an uploaded original; it stands in for the desktop
//   app's ffmpeg converter;
// - downloads through Android's DownloadManager (keeps going in the background, shows progress in the
//   notification shade), offered to the rest of the app with the same interface as the desktop downloads.
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { DownloadRecord, DownloadRequest, DownloadSettings, DownloadState } from '../global';
import { isAndroid } from '../platform';

interface PlayResult {
  position: number;
  duration: number;
  ended: boolean;
  error?: string;
}
interface DmItem {
  id: string;
  status: 'queued' | 'downloading' | 'waiting' | 'done' | 'error';
  received: number;
  total: number;
  reason: number;
  uri?: string;
}
interface MatineeNative {
  play(o: {
    url: string;
    title?: string;
    startAt?: number;
    audioLang?: string;
    subLang?: string;
    subtitles?: { url: string; lang?: string; label?: string }[];
  }): Promise<PlayResult>;
  download(o: { url: string; path: string; title?: string }): Promise<{ id: string }>;
  downloadStatus(o: { ids: string[] }): Promise<{ items: DmItem[] }>;
  downloadRemove(o: { ids: string[] }): Promise<void>;
  readText(o: { uri: string }): Promise<{ text: string }>;
}

const plugin = registerPlugin<MatineeNative>('MatineeNative');

// ---------- player ----------

export const nativePlayer = isAndroid
  ? {
      play: (o: Parameters<MatineeNative['play']>[0]) => plugin.play(o),
    }
  : undefined;

// ---------- downloads ----------

/** A download as kept on the phone: the record the app shows, plus DownloadManager's ids and files. */
interface AndroidRecord extends DownloadRecord {
  dmId: string;
  subIds: string[];
  uri?: string;
  subUris?: (string | undefined)[];
}

const KEY = 'matinee.androidDownloads.v1';
const settings: DownloadSettings = { downloadDir: 'Android/data/org.matinee.app/files/Movies/matinee', torrentMode: 'off', seed: false };
const seeding = { active: false, items: 0, uploadSpeed: 0, uploaded: 0 };

let records: AndroidRecord[] = load();
const listeners = new Set<(s: DownloadState) => void>();
let pollTimer: ReturnType<typeof setTimeout> | undefined;
const lastSample = new Map<string, { t: number; bytes: number }>();

function load(): AndroidRecord[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as AndroidRecord[];
  } catch {
    return [];
  }
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(records));
  } catch {}
}
const state = (): DownloadState => ({ records: records.map(({ dmId, subIds, uri, subUris, ...r }) => r), settings, seeding });
function emit() {
  save();
  const s = state();
  listeners.forEach((l) => l(s));
}

// DownloadManager's reasons for a failed download (the ones worth telling apart)
function failure(reason: number): string {
  if (reason === 1006) return 'not enough storage space';
  if (reason === 1007) return 'storage not available';
  if (reason >= 400 && reason < 600) return `archive.org answered ${reason}`;
  return 'the download failed';
}

async function refresh() {
  const active = records.filter((r) => r.status !== 'done' && r.status !== 'error');
  const ids = [...new Set(records.flatMap((r) => (r.status === 'done' && r.uri ? r.subIds.filter((_, i) => !r.subUris?.[i]) : [r.dmId, ...r.subIds])))];
  if (ids.length) {
    const { items } = await plugin.downloadStatus({ ids }).catch(() => ({ items: [] as DmItem[] }));
    const byId = new Map(items.map((i) => [i.id, i]));
    const now = Date.now();
    for (const r of records) {
      r.subUris = r.subIds.map((id, i) => r.subUris?.[i] ?? (byId.get(id)?.status === 'done' ? byId.get(id)!.uri : undefined));
      if (r.status === 'done' || r.status === 'error') continue;
      const it = byId.get(r.dmId);
      if (!it) {
        // removed outside the app (e.g. from the system's Downloads)
        r.status = 'error';
        r.error = 'the download was removed';
        continue;
      }
      if (it.total > 0) r.sizeBytes = it.total;
      const prev = lastSample.get(r.key);
      r.speed = prev && now > prev.t ? Math.max(0, ((it.received - prev.bytes) * 1000) / (now - prev.t)) : undefined;
      lastSample.set(r.key, { t: now, bytes: it.received });
      r.received = it.received;
      if (it.status === 'done') {
        r.status = 'done';
        r.uri = it.uri;
        r.received = r.sizeBytes = it.total || it.received;
        r.completedAt = now;
        r.speed = undefined;
      } else if (it.status === 'error') {
        r.status = 'error';
        r.error = failure(it.reason);
      } else {
        r.status = it.status === 'queued' ? 'queued' : 'downloading';
      }
    }
  }
  emit();
  schedule(active.length > 0 && records.some((r) => r.status === 'queued' || r.status === 'downloading'));
}

function schedule(again: boolean) {
  clearTimeout(pollTimer);
  pollTimer = again && listeners.size ? setTimeout(() => void refresh(), 1500) : undefined;
}

/** Folder and file name inside the downloads folder (no "..", no leading slash). */
const safePath = (identifier: string, file: string) =>
  `${identifier}/${file}`
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/');
const fileUrl = (identifier: string, file: string) =>
  `https://archive.org/download/${encodeURIComponent(identifier)}/${file.split('/').map(encodeURIComponent).join('/')}`;

async function add(req: DownloadRequest): Promise<DownloadRecord> {
  const key = `${req.identifier}/${req.video.file}`;
  const old = records.find((r) => r.key === key);
  if (old && old.status !== 'error') return old;
  if (old) await remove(key);
  const label = req.video.title && req.video.title !== req.itemTitle ? `${req.itemTitle} · ${req.video.title}` : req.itemTitle;
  const { id } = await plugin.download({ url: fileUrl(req.identifier, req.video.file), path: safePath(req.identifier, req.video.file), title: label });
  const subIds: string[] = [];
  for (const s of req.video.subtitles) {
    const r = await plugin.download({ url: fileUrl(req.identifier, s.file), path: safePath(req.identifier, s.file), title: `${label} (subtitles)` }).catch(() => undefined);
    subIds.push(r?.id ?? '');
  }
  const rec: AndroidRecord = {
    key,
    identifier: req.identifier,
    file: req.video.file,
    itemTitle: req.itemTitle,
    title: req.video.title,
    year: req.year,
    durationSec: req.video.durationSec,
    sizeBytes: req.video.sizeBytes ?? 0,
    received: 0,
    status: 'queued',
    method: 'http',
    subtitles: req.video.subtitles,
    addedAt: Date.now(),
    dmId: id,
    subIds,
  };
  records = [...records, rec];
  emit();
  void refresh();
  return rec;
}

async function remove(key: string) {
  const r = records.find((x) => x.key === key);
  if (!r) return;
  await plugin.downloadRemove({ ids: [r.dmId, ...r.subIds].filter(Boolean) }).catch(() => undefined);
  records = records.filter((x) => x.key !== key);
  lastSample.delete(key);
  emit();
}

const unsupported = () => Promise.reject(new Error('Not available on Android.'));

/** Same interface as the desktop app's `window.native.downloads` (pause / folders / BitTorrent aren't offered). */
export const androidDownloads: NonNullable<Window['native']>['downloads'] | undefined = isAndroid
  ? {
      list: async () => {
        await refresh();
        return state();
      },
      add,
      pause: unsupported,
      // a failed download starts over
      resume: async (key) => {
        const r = records.find((x) => x.key === key);
        if (!r) return;
        await add({
          identifier: r.identifier,
          itemTitle: r.itemTitle,
          year: r.year,
          video: { file: r.file, title: r.title, durationSec: r.durationSec, sizeBytes: r.sizeBytes || undefined, subtitles: r.subtitles },
        });
      },
      remove,
      setSettings: async () => settings,
      chooseFolder: async () => settings,
      openFolder: unsupported,
      readSubtitle: async (key, index) => {
        const r = records.find((x) => x.key === key);
        const uri = r?.subUris?.[index];
        if (!uri) throw new Error('This subtitle file wasn’t downloaded.');
        return (await plugin.readText({ uri })).text;
      },
      streamStop: async () => undefined,
      onChange: (cb) => {
        listeners.add(cb);
        void refresh();
        return () => {
          listeners.delete(cb);
          if (!listeners.size) schedule(false);
        };
      },
    }
  : undefined;

/** A finished download's file, as a URL the WebView can play. */
export function androidFileUrl(key: string): string | undefined {
  const uri = records.find((r) => r.key === key)?.uri;
  return uri ? Capacitor.convertFileSrc(uri) : undefined;
}
/** A finished download's file (file://), for the native player. */
export const androidFileUri = (key: string) => records.find((r) => r.key === key)?.uri;
/** A finished download's subtitle files (file://), for the native player. */
export function androidSubtitleUris(key: string) {
  const r = records.find((x) => x.key === key);
  return (r?.subtitles ?? []).map((s, i) => ({ ...s, uri: r?.subUris?.[i] })).filter((s) => !!s.uri) as { label: string; lang?: string; uri: string }[];
}
