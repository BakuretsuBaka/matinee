// Video lengths for the "11:03" badge on thumbnails, like YouTube's.
//
// archive.org's search almost never has a length (`runtime` is rarely filled in), so a card that comes on
// screen asks for the item's file list and takes the length of its first video file. A few at a time, and
// remembered on this device (lengths don't change).
import { useEffect, useRef, useState } from 'react';
import { getItemFiles } from './archive';

const KEY = 'matinee.durations.v1';
const MAX_SAVED = 4000;
const PARALLEL = 4;
const VIDEO = /\.(mp4|m4v|ogv|mkv|webm|avi|mpe?g|mov|wmv|flv|mpeg4|3gp|ts)$/i;

let saved: Record<string, number> = {};
try {
  saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
} catch {}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function remember(id: string, sec: number) {
  saved[id] = sec;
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

const pending = new Map<string, Promise<number | undefined>>();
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

function lookUp(id: string): Promise<number | undefined> {
  let p = pending.get(id);
  if (!p) {
    p = slot(() => getItemFiles(id))
      .then((files) => {
        const videos = files
          .filter((f) => VIDEO.test(f.name) && parseLength(f.length))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const sec = parseLength(videos[0]?.length);
        if (sec) remember(id, sec);
        return sec;
      })
      .catch(() => undefined);
    pending.set(id, p);
  }
  return p;
}

/** The length of `id`'s video once the returned ref's element has come on screen. */
export function useVideoLength<T extends Element>(id: string, runtime?: string) {
  const ref = useRef<T>(null);
  const known = saved[id] ?? parseLength(runtime);
  const [sec, setSec] = useState<number | undefined>(known);
  useEffect(() => {
    setSec(saved[id] ?? parseLength(runtime));
    if (saved[id] || parseLength(runtime)) return;
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        lookUp(id).then((s) => alive && s && setSec(s));
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [id, runtime]);
  return { ref, sec };
}
