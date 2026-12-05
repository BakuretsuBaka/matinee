// "Audio & subtitles" button with a menu of the tracks a video has (see api/tracks.ts).
import { useEffect, useRef, useState } from 'react';
import type { TrackOption, Tracks } from '../api/tracks';
import Icon from './Icon';

function Section({ title, options, close }: { title: string; options: TrackOption[]; close: () => void }) {
  if (!options.length) return null;
  return (
    <div className="track-section">
      <div className="track-head">{title}</div>
      {options.map((o, i) => (
        <button
          key={i}
          role="menuitemradio"
          aria-checked={o.on}
          className={`track-option ${o.on ? 'on' : ''}`}
          onClick={() => {
            if (!o.on) o.pick();
            close();
          }}
        >
          <span className="track-check">{o.on && <Icon name="check" size={16} />}</span>
          <span>
            {o.label}
            {o.detail && <small>{o.detail}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}

/** `className` styles the button (e.g. "yt-pill" on the video page, "btn ghost" in the player). */
export default function TrackMenu({ tracks, className, converting }: { tracks: Tracks; className?: string; converting?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  if (!tracks.any) return null;
  const subsOn = tracks.subtitles.some((o) => o.on && o.label !== 'Off');
  const label = tracks.audio.length > 1 ? (tracks.subtitles.length ? 'Audio & subtitles' : 'Audio') : 'Subtitles';
  return (
    <div className="track-menu" ref={ref}>
      <button className={`${className ?? ''} ${subsOn ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} title={label}>
        <Icon name="captions" filled={false} /> {label}
      </button>
      {open && (
        <div className="track-popover" role="menu">
          <Section title="Audio" options={tracks.audio} close={() => setOpen(false)} />
          <Section title="Subtitles" options={tracks.subtitles} close={() => setOpen(false)} />
          {converting && <p className="track-note">Playing the uploaded original, converted as it plays: jumping around takes a moment.</p>}
        </div>
      )}
    </div>
  );
}
