// A backdrop for items no artwork source knows: a still from the film itself.
//
// archive.org makes small frame grabs (160 px wide, about one a minute) of every video. They're too small
// to show as a backdrop, but good for choosing a moment: skip the opening and end credits, and take the
// busiest frame (biggest JPEG), which is rarely a black or title card. The desktop app then grabs that
// moment at full size with ffmpeg (electron/transcode.cjs); elsewhere the small frame is shown blurred.
import { useEffect, useState } from 'react';
import { getItem, type FrameGrab, type ItemDetails } from './archive';

export interface FrameBackdrop {
  url: string;
  /** Full-size (show sharp) or archive.org's small grab (show blurred). */
  sharp: boolean;
}

/** The most interesting frame between 10% and 85% of the way through the item's first video. */
export function pickFrame(item: Pick<ItemDetails, 'frames' | 'videos'>): FrameGrab | undefined {
  if (!item.frames.length) return undefined;
  const first = item.videos[0];
  const base = first?.file.replace(/\.[^.]+$/, '');
  const ofVideo = item.frames.filter((f) => f.video === base);
  const frames = ofVideo.length ? ofVideo : item.frames.filter((f) => f.video === item.frames[0].video);
  const end = Math.max(first?.durationSec ?? 0, ...frames.map((f) => f.t));
  const middle = frames.filter((f) => f.t >= end * 0.1 && f.t <= end * 0.85);
  return (middle.length ? middle : frames).reduce((a, b) => (b.size > a.size ? b : a));
}

const naturalWidth = (url: string) =>
  new Promise<number>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth);
    img.onerror = () => resolve(0);
    img.src = url;
  });

const memo = new Map<string, Promise<FrameBackdrop | undefined>>();

export function frameBackdrop(identifier: string): Promise<FrameBackdrop | undefined> {
  let p = memo.get(identifier);
  if (!p) {
    p = (async () => {
      const item = await getItem(identifier);
      const frame = pickFrame(item);
      if (!frame) return undefined;
      // the frame's own video, or a better-quality copy of it (same length, bigger file)
      const own = item.videos.find((v) => v.file.replace(/\.[^.]+$/, '') === frame.video) ?? item.videos[0];
      const sameLength = (v: (typeof item.videos)[number]) =>
        !own?.durationSec || !v.durationSec || Math.abs(v.durationSec - own.durationSec) <= own.durationSec * 0.03;
      const video = item.videos.filter(sameLength).reduce<typeof own>((a, b) => ((b.sizeBytes ?? 0) > (a?.sizeBytes ?? 0) ? b : a), own);
      // the uploaded original is often bigger than the copy archive.org streams
      const src = video?.source ?? video?.url;
      const full = src && /^https:/.test(src) ? await window.native?.media?.frame?.(src, frame.t).catch(() => undefined) : undefined;
      // too small to show sharp across the screen: blur it like the thumbnail
      const width = full ? await naturalWidth(full) : 0;
      return full ? { url: full, sharp: width >= 600 } : { url: frame.url, sharp: false };
    })().catch(() => undefined);
    memo.set(identifier, p);
  }
  return p;
}

/** A frame backdrop for `identifier`, looked up only while `enabled` (i.e. once there's no real artwork). */
export function useFrameBackdrop(identifier: string | undefined, enabled: boolean): FrameBackdrop | undefined {
  const [frame, setFrame] = useState<{ id: string; f?: FrameBackdrop }>();
  useEffect(() => {
    if (!identifier || !enabled) return;
    let alive = true;
    frameBackdrop(identifier).then((f) => alive && setFrame({ id: identifier, f }));
    return () => {
      alive = false;
    };
  }, [identifier, enabled]);
  return frame && frame.id === identifier ? frame.f : undefined;
}
