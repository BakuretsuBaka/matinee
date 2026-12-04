// Playing videos Chromium can't decode: the main process converts them with ffmpeg as they play
// (electron/transcode.cjs). The stream always starts at 0 and can't be seeked in, so this keeps the real
// position as `offset` + the player's currentTime, and seeking restarts the conversion at the new spot.
import { useEffect, useRef, useState } from 'react';
import type { Video } from './archive';

export interface Converted {
  /** This video is played through the converter. */
  active: boolean;
  src?: string;
  /** Where in the video the current stream starts, in seconds. */
  offset: number;
  duration?: number;
  seek: (seconds: number) => void;
}

/**
 * @param localKey a finished download to convert instead of streaming from archive.org
 * @param startAt where to start when this video is first opened (e.g. resume position)
 */
export function useConverted(video: Video | undefined, localKey: string | undefined, startAt = 0): Converted {
  const active = !!video?.transcode && !!window.native?.media;
  const id = video ? `${localKey ?? ''}|${video.url}` : '';
  const [pos, setPos] = useState({ id: '', offset: 0 });
  const [probed, setProbed] = useState<{ id: string; duration?: number }>({ id: '' });
  // the start point is taken once per video (the caller's resume position keeps moving as you watch)
  const start = useRef({ id: '', at: 0 });
  if (start.current.id !== id) start.current = { id, at: startAt };
  const offset = pos.id === id ? pos.offset : Math.floor(start.current.at);
  const duration = video?.durationSec ?? (probed.id === id ? probed.duration : undefined);

  // archive.org doesn't always list a length; ask ffmpeg (needed for the seek bar)
  useEffect(() => {
    if (!active || !video || video.durationSec) return;
    let alive = true;
    window.native?.media?.probe(video.url).then(
      (d) => alive && setProbed({ id, duration: d }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [active, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const params = new URLSearchParams(localKey ? { key: localKey } : { src: video?.url ?? '' });
  params.set('t', String(offset));
  return {
    active,
    src: active ? `matinee-media://transcode/?${params}` : undefined,
    offset,
    duration,
    seek: (t) => setPos({ id, offset: Math.floor(Math.max(0, duration ? Math.min(t, duration - 2) : t)) }),
  };
}
