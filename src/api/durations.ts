// What the corner of a video thumbnail shows, like YouTube: the length ("11:03"), or for an item with
// several videos (a series, a film in parts) a stack symbol and how many there are.
//
// archive.org's search almost never has a length (`runtime` is rarely filled in), so a card that comes on
// screen asks for the item's file list. A few at a time, and remembered on this device.
import { useEffect, useRef, useState } from 'react';
import { getItemFiles, type ItemFile } from './archive';

const KEY = 'matinee.durations.v2';
const MAX_SAVED = 4000;
const PARALLEL = 4;
const VIDEO = /\.(mp4|m4v|ogv|mkv|webm|avi|mpe?g|mov|wmv|flv|3gp|ts|vob)$/i;

/** Length of the first video (seconds) and how many separate videos the item holds. */
export interface VideoLength {
  sec?: number;
  parts: number;
}

let saved: Record<string, [number, number]> = {};
try {
  saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
} catch {}
const fromSaved = (id: string): VideoLength | undefined => (saved[id] ? { sec: saved[id][0] || undefined, parts: saved[id][1] } : undefined);
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function remember(id: string, v: VideoLength) {
  saved[id] = [v.sec ?? 0, v.parts];
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const keys = Object.keys(saved);
    if (keys.length > MAX_SAVED) for (const k of keys.slice(0, keys.length - MAX_SAVED)) delete saved[k];
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {}
  }, 1000);
}

/** "664.03", "11:03" or "1:08:00" → seconds. */
export function parseLength(v?: string): number | undefined {
  if (!v) return undefined;
  const s = v.trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) || undefined;
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.\d+)?$/.exec(s);
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) || undefined;
  const min = /^(\d+)\s*min/i.exec(s);
  return min ? Number(min[1]) * 60 : undefined;
}

/** "11:03", "1:08:00" (YouTube's style). */
export function formatLength(sec: number) {
  const t = Math.round(sec);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A file name without folder, extension or encoding suffix: "Film_512kb.mp4" and "Film.avi" are one video. */
function baseName(name: string) {
  let b = name.split('/').pop()!.replace(/\.[^.]+$/, '').toLowerCase();
  for (;;) {
    const next = b.replace(/[_. -](edit|\d+kb|hq|lq|ia|h264|mpeg4|\d{3,4}p)$/, '');
    if (next === b) return b;
    b = next;
  }
}

/**
 * How many separate videos an item holds. Counted from what was uploaded (archive.org's own copies in other
 * formats don't count), with the same film uploaded in several formats counted once.
 */
export function countParts(files: ItemFile[]): number {
  let names = files.filter((f) => f.source === 'original' && VIDEO.test(f.name)).map((f) => f.name);
  if (!names.length) names = files.filter((f) => f.source === 'derivative' && VIDEO.test(f.name) && f.original && VIDEO.test(f.original)).map((f) => f.original!);
  return Math.max(1, new Set(names.map(baseName)).size);
}

const pending = new Map<string, Promise<VideoLength | undefined>>();
const queue: (() => void)[] = [];
let active = 0;
function slot<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      active++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          active--;
          queue.shift()?.();
        });
    };
    if (active < PARALLEL) run();
    else queue.push(run);
  });
}

function lookUp(id: string): Promise<VideoLength | undefined> {
  let p = pending.get(id);
  if (!p) {
    p = slot(() => getItemFiles(id))
      .then((files) => {
        const videos = files
          .filter((f) => VIDEO.test(f.name) && parseLength(f.length))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const v = { sec: parseLength(videos[0]?.length), parts: countParts(files) };
        if (v.sec || v.parts > 1) remember(id, v);
        return v;
      })
      .catch(() => undefined);
    pending.set(id, p);
  }
  return p;
}

/** The item's length / number of videos, once the returned ref's element has come on screen. */
export function useVideoLength<T extends Element>(id: string, runtime?: string) {
  const ref = useRef<T>(null);
  const initial = () => fromSaved(id);
  const [info, setInfo] = useState<VideoLength | undefined>(initial);
  useEffect(() => {
    const known = fromSaved(id);
    setInfo(known);
    if (known) return;
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        lookUp(id).then((v) => alive && v && setInfo(v));
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [id]);
  // search's own runtime, when it has one, while the file list hasn't been read
  return { ref, info: info ?? (parseLength(runtime) ? { sec: parseLength(runtime), parts: 1 } : undefined) };
}
