import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Converted } from '../api/transcode';

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/**
 * Seek bar for a converted video. The player's own timeline only knows the stream since the last seek, so
 * it's hidden (video.converted in CSS) and this one shows the real position and jumps by restarting the
 * conversion there.
 */
export default function ConvertedBar({ videoRef, converted }: { videoRef: RefObject<HTMLVideoElement>; converted: Converted }) {
  const { offset, duration, seek, src } = converted;
  const [now, setNow] = useState(offset);
  const [drag, setDrag] = useState<number>();
  const commit = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    setNow(offset);
    const el = videoRef.current;
    if (!el) return;
    const tick = () => setNow(offset + el.currentTime);
    el.addEventListener('timeupdate', tick);
    return () => el.removeEventListener('timeupdate', tick);
  }, [videoRef, offset, src]);
  useEffect(() => () => clearTimeout(commit.current), []);

  const shown = drag ?? now;
  return (
    <div className="converted-bar" onKeyDown={(e) => e.stopPropagation()}>
      <span>{clock(shown)}</span>
      {duration ? (
        <input
          type="range"
          min={0}
          max={Math.floor(duration)}
          step={1}
          value={Math.min(shown, duration)}
          aria-label="Seek"
          onChange={(e) => {
            const t = Number(e.target.value);
            setDrag(t);
            // jump once the slider stops moving, not on every pixel (each jump restarts the conversion)
            clearTimeout(commit.current);
            commit.current = setTimeout(() => {
              setDrag(undefined);
              seek(t);
            }, 350);
          }}
        />
      ) : (
        <span className="converted-flex" />
      )}
      <span>{duration ? clock(duration) : '--:--'}</span>
      <span className="converted-note" title="This video's format can't play directly, so it's converted while you watch. Jumping takes a moment.">
        converted
      </span>
    </div>
  );
}
