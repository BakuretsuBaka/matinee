// Renderer side of uploading to archive.org (the work happens in electron/upload.cjs).
import { useEffect, useState } from 'react';
import type { UploadJob } from '../global';

export const uploadAvailable = !!window.native?.upload;

let jobs: UploadJob[] = [];
const listeners = new Set<(j: UploadJob[]) => void>();
let subscribed = false;

function ensureSubscribed() {
  const u = window.native?.upload;
  if (!u || subscribed) return;
  subscribed = true;
  const set = (j: UploadJob[]) => {
    jobs = j;
    listeners.forEach((l) => l(j));
  };
  u.list().then(set, () => undefined);
  u.onChange(set);
}

/** This computer's uploads, newest first, live. */
export function useUploads(): UploadJob[] {
  const [list, setList] = useState(jobs);
  useEffect(() => {
    ensureSubscribed();
    listeners.add(setList);
    setList(jobs);
    return () => {
      listeners.delete(setList);
    };
  }, []);
  return [...list].sort((a, b) => b.addedAt - a.addedAt);
}

/** "tag one, tag two" → ["tag one", "tag two"] */
export const parseTags = (s: string) => [...new Set(s.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))];

/** A title from a file name: "my_home-movie.final.mp4" → "my home movie final". */
export const titleFromFile = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim();
