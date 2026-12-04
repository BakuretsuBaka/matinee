import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../api/archive';
import { loadMoreShorts, useShorts, type Short } from '../api/shorts';
import { displayTitle } from '../api/titles';
import { useInView } from '../hooks';
import { Shelf } from './Row';

export const shortLink = (s: Pick<Short, 'identifier' | 'video'>) =>
  `/shorts?id=${encodeURIComponent(s.identifier)}&f=${encodeURIComponent(s.video.file)}`;

const clock = (sec?: number) => {
  if (!sec) return '';
  const t = Math.round(sec);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** Home-page shelf of vertical short clips; clicking one opens the swipe feed there. */
export default function ShortsRow() {
  const [ref, inView] = useInView<HTMLDivElement>();
  const { shorts, loading, error } = useShorts();
  useEffect(() => {
    if (inView && !shorts.length && !loading && !error) loadMoreShorts();
  }, [inView, shorts.length, loading, error]);

  return (
    <div ref={ref} className="shorts-row">
      <Shelf title="Shorts" link="/shorts">
        {error && !shorts.length && <div className="row-error">Couldn't load shorts.</div>}
        {!shorts.length && !error && Array.from({ length: 8 }, (_, i) => <div key={i} className="short-card skeleton" />)}
        {shorts.slice(0, 30).map((s) => (
          <Link key={s.key} to={shortLink(s)} className="short-card" title={s.title}>
            <img src={thumbUrl(s.identifier)} alt="" loading="lazy" />
            <span className="short-dur">{clock(s.video.durationSec)}</span>
            <span className="short-card-title">{displayTitle(s.title)}</span>
          </Link>
        ))}
      </Shelf>
    </div>
  );
}
