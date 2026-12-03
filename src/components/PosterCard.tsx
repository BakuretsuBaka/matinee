import { useState } from 'react';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../api/archive';

interface Props {
  id: string;
  title: string;
  year?: number;
  progress?: number; // 0..1
  to?: string;
}

export default function PosterCard({ id, title, year, progress, to }: Props) {
  const [failed, setFailed] = useState(false);
  return (
    <Link to={to ?? `/title/${encodeURIComponent(id)}`} className="poster" title={title}>
      <div className="poster-img">
        {!failed ? (
          <img src={thumbUrl(id)} alt="" loading="lazy" onError={() => setFailed(true)} />
        ) : (
          <div className="poster-fallback">{title}</div>
        )}
        {progress != null && (
          <div className="progress"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
        )}
      </div>
      <div className="poster-meta">
        <span className="poster-title">{title}</span>
        {year ? <span className="poster-year">{year}</span> : null}
      </div>
    </Link>
  );
}
