// Shown over the player when a video ends and another is about to start: a short countdown you can skip or cancel.
import { useEffect, useState } from 'react';
import { thumbUrl } from '../api/archive';
import { displayTitle } from '../api/titles';
import Icon from './Icon';

export default function NextUpOverlay({
  id,
  title,
  why,
  seconds = 5,
  onPlay,
  onCancel,
}: {
  id: string;
  title: string;
  /** "Next in your queue", "Next in <playlist>", "Up next" */
  why: string;
  seconds?: number;
  onPlay: () => void;
  onCancel: () => void;
}) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
    const t = setInterval(() => setLeft((n) => n - 1), 1000);
    return () => clearInterval(t);
  }, [id, seconds]);
  useEffect(() => {
    if (left <= 0) onPlay();
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="next-up" role="status">
      <div className="next-up-card">
        <img src={thumbUrl(id)} alt="" />
        <div className="next-up-info">
          <div className="next-up-why">{why} · in {Math.max(left, 0)}</div>
          <div className="next-up-title">{displayTitle(title)}</div>
          <div className="next-up-actions">
            <button className="btn primary" onClick={onPlay} autoFocus><Icon name="play" /> Play now</button>
            <button className="btn ghost" onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
