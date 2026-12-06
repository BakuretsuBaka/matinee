// Views, favourites and the average star rating of an archive.org item.
import { getItemStats, type ItemStats as Stats } from '../api/archive';
import { formatViews, useAsync } from '../hooks';

const full = new Intl.NumberFormat('en');

/** Five stars filled up to `rating` out of 5 (partial stars included). */
export function Stars({ rating }: { rating: number }) {
  const pct = Math.max(0, Math.min(100, (rating / 5) * 100));
  return (
    <span className="stars" role="img" aria-label={`${rating.toFixed(1)} out of 5 stars`}>
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

/** "★★★★☆ 4.4/5 · 429,742 views · 630 favorites" (parts archive.org has no number for are left out). */
export default function ItemStats({ id, ratings, className, hideViews }: { id: string; /** how many reviews carry a star rating, if known */ ratings?: number; className?: string; hideViews?: boolean }) {
  const { data } = useAsync<Stats>(() => getItemStats(id).catch(() => ({})), [id]);
  if (!data) return null;
  const rated = data.rating != null && data.rating > 0;
  const parts = [
    rated && (
      <span key="r" className="stat-rating" title={ratings ? `Average of ${ratings} rating${ratings === 1 ? '' : 's'}` : 'Average rating'}>
        <Stars rating={data.rating!} /> <strong>{data.rating!.toFixed(1)}</strong>/5{ratings ? <span className="stat-count"> ({ratings})</span> : null}
      </span>
    ),
    data.views != null && !hideViews && <span key="v" title={`${full.format(data.views)} views`}>{formatViews(data.views)}</span>,
    data.favorites != null && <span key="f">{full.format(data.favorites)} favorite{data.favorites === 1 ? '' : 's'}</span>,
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <div className={`item-stats ${className ?? ''}`}>
      {parts.map((p, i) => (
        <span key={i} className="stat">{i > 0 && <span className="stat-dot">·</span>}{p}</span>
      ))}
    </div>
  );
}
