import { useState } from 'react';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../api/archive';
import { displayTitle } from '../api/titles';
import { useArtwork } from '../api/artwork';
import { useInView } from '../hooks';
import Icon from './Icon';

interface Props {
  id: string;
  title: string;
  year?: number;
  description?: string; // raw archive.org description; may contain an IMDb link used for artwork matching
  progress?: number; // 0..1
  to?: string;
  onRemove?: () => void; // shows an × on hover (e.g. to drop a title from "Continue watching")
}

export default function PosterCard({ id, title, year, description, progress, to, onRemove }: Props) {
  const [failed, setFailed] = useState(false);
  const [artFailed, setArtFailed] = useState(false);
  const [ref, inView] = useInView<HTMLAnchorElement>('600px');
  const art = useArtwork({ identifier: id, title, year, description }, inView);
  const artPoster = art?.poster && !artFailed ? art.poster : undefined;

  return (
    <Link ref={ref} to={to ?? `/title/${encodeURIComponent(id)}`} className="poster" title={title}>
      <div className="poster-img">
        {artPoster ? (
          <img key="art" src={artPoster} alt="" loading="lazy" onError={() => setArtFailed(true)} />
        ) : !failed ? (
          <img key="ia" src={thumbUrl(id)} alt="" loading="lazy" onError={() => setFailed(true)} />
        ) : (
          <div className="poster-fallback">{displayTitle(title)}</div>
        )}
        {onRemove && (
          <button
            className="poster-remove"
            aria-label="Remove"
            title="Remove"
            onClick={(e) => {
              e.preventDefault(); // the card is a link
              e.stopPropagation();
              onRemove();
            }}
          >
            <Icon name="close" size={14} />
          </button>
        )}
        {progress != null && (
          <div className="progress"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
        )}
      </div>
      <div className="poster-meta">
        <span className="poster-title" title={title}>{displayTitle(title)}</span>
        {year ? <span className="poster-year">{year}</span> : null}
      </div>
    </Link>
  );
}
