// Playing videos through the converter: the main process converts them with ffmpeg as they play
// (electron/transcode.cjs). That's needed for formats Chromium can't decode, and for a dub or subtitles that
// only the uploaded original has (see Video.source). The stream always starts at 0 and can't be seeked in,
// so this keeps the real position as `offset` + the player's currentTime, and seeking restarts the
// conversion at the new spot.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Video } from './archive';

export interface Converted {
  /** This video is played through the converter. */
  active: boolean;
  src?: string;
  /** Where in the video the current stream starts, in seconds. */
  offset: number;
  duration?: number;
  seek: (seconds: number) => void;
  /** Collects the exported subtitle text of the current conversion (window.native.media.cues). */
  job?: string;
  /**
   * Switching from the converter back to the plain file mid-video: the player jumps here itself, so the
   * page shouldn't apply its own resume position.
   */
  handoff?: number;
}

/** Which tracks to play; anything but the playable copy's own makes the converter play `source`. */
export interface TrackOptions {
  /** Play through the converter even though the file itself would play. */
  force?: boolean;
  audio?: number;
  /** Picture subtitle track to draw into the video. */
  burn?: number;
  /** Text subtitle track to export alongside. */
  sub?: number;
}

let jobCounter = 0;

/**
 * @param localKey a finished download to convert instead of streaming from archive.org
 * @param startAt where to start when this video is first opened (e.g. resume position)
 */
export function useConverted(
  videoRef: RefObject<HTMLVideoElement>,
  video: Video | undefined,
  localKey: string | undefined,
  startAt = 0,
  tracks: TrackOptions = {},
): Converted {
  const active = !!window.native?.media && !!video && (!!video.transcode || !!tracks.force);
  // a dub or subtitles from the original: convert that file instead of the playable copy (or its download)
  const fromSource = active && !video.transcode && !!video.source;
  const input = fromSource ? video.source! : video?.url ?? '';
  const key = fromSource ? undefined : localKey;
  const trackSig = active ? `${tracks.audio ?? ''}|${tracks.burn ?? ''}|${tracks.sub ?? ''}` : 'native';
  const id = video ? `${key ?? ''}|${input}|${trackSig}` : '';

  // the real position, so a switch of tracks carries on from the same moment
  const pos = useRef({ file: '', t: 0 });
  const [seekTo, setSeekTo] = useState({ id: '', offset: 0 });
  const [probed, setProbed] = useState<{ id: string; duration?: number }>({ id: '' });
  // the start point is taken once per video and track choice (the resume position keeps moving as you watch)
  const start = useRef<{ id: string; at: number; handoff?: number }>({ id: '', at: 0 });
  if (start.current.id !== id) {
    const carry = video && pos.current.file === video.file && pos.current.t > 1 ? pos.current.t : undefined;
    start.current = { id, at: carry ?? startAt, handoff: !active ? carry : undefined };
  }
  const offset = !active ? 0 : seekTo.id === id ? seekTo.offset : Math.floor(start.current.at);
  const duration = video?.durationSec ?? (probed.id === input ? probed.duration : undefined);
  const job = useMemo(() => (active && tracks.sub != null ? `j${Date.now().toString(36)}${++jobCounter}` : undefined), [id, offset]); // eslint-disable-line react-hooks/exhaustive-deps

  const params = new URLSearchParams(key ? { key } : { src: input });
  params.set('t', String(offset));
  if (tracks.audio != null) params.set('a', String(tracks.audio));
  if (tracks.burn != null) params.set('burn', String(tracks.burn));
  if (tracks.sub != null && job) {
    params.set('subs', String(tracks.sub));
    params.set('job', job);
  }
  const src = active ? `matinee-media://transcode/?${params}` : video?.url;

  // keep track of where we are, and when switching back to the plain file, jump to that moment
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !video) return;
    const tick = () => (pos.current = { file: video.file, t: offset + el.currentTime });
    const handoff = start.current.handoff;
    const onMeta = () => {
      if (handoff != null && handoff < el.duration - 2) el.currentTime = handoff;
    };
    el.addEventListener('timeupdate', tick);
    if (handoff != null) el.addEventListener('loadedmetadata', onMeta, { once: true });
    return () => {
      el.removeEventListener('timeupdate', tick);
      el.removeEventListener('loadedmetadata', onMeta);
    };
  }, [videoRef, video, src, offset]);

  // archive.org doesn't always list a length; ask ffmpeg (needed for the seek bar)
  useEffect(() => {
    if (!active || !video || video.durationSec || !/^https:/.test(input)) return;
    let alive = true;
    window.native?.media?.probe(input).then(
      (d) => alive && setProbed({ id: input, duration: d }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [active, input]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    active,
    src: active ? src : undefined,
    offset,
    duration,
    job,
    handoff: start.current.handoff,
    seek: (t) => setSeekTo({ id, offset: Math.floor(Math.max(0, duration ? Math.min(t, duration - 2) : t)) }),
  };
}
