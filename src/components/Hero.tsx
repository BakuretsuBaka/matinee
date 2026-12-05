import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { htmlToText, search, thumbUrl } from '../api/archive';
import { useAsync } from '../hooks';
import { useArtworkResult } from '../api/artwork';
import { useFrameBackdrop } from '../api/frames';
import { displayTitle } from '../api/titles';
import { library, useLibrary } from '../store/library';
import Icon from './Icon';

/** Big featured banner: a random pick from this week's trending feature films. */
export default function Hero() {
  const { data } = useAsync(() => search({ query: 'collection:feature_films', sort: 'week desc', rows: 20 }), []);
  const pick = useMemo(() => {
    const candidates = data?.items.filter((i) => i.description && i.description.length > 80) ?? [];
    return candidates[Math.floor(Math.random() * Math.min(candidates.length, 10))];
  }, [data]);
  const myList = useLibrary((s) => s.myList);
  const { art, done } = useArtworkResult(pick && { identifier: pick.identifier, title: pick.title, year: pick.year, description: pick.description });
  const frame = useFrameBackdrop(pick?.identifier, done && !art?.backdrop);
  const backdrop = art?.backdrop ?? (frame?.sharp ? frame.url : undefined);

  if (!pick) return <div className="hero hero-empty" />;
  const inList = !!myList[pick.identifier];
  const blurb = htmlToText(pick.description) ?? '';
  return (
    <div className={`hero ${backdrop ? 'has-backdrop' : ''}`}>
      {backdrop ? (
        <div className="hero-backdrop" style={{ backgroundImage: `url("${backdrop}")` }} />
      ) : (
        <div className="hero-bg" style={{ backgroundImage: `url("${frame?.url ?? thumbUrl(pick.identifier)}")` }} />
      )}
      <div className="hero-shade" />
      <div className="hero-content">
        <h1 title={pick.title}>{displayTitle(pick.title)}</h1>
        <div className="meta">{[pick.year, ...(pick.subject?.slice(0, 3) ?? [])].filter(Boolean).join(' · ')}</div>
        <p>{blurb.length > 320 ? blurb.slice(0, 320).trimEnd() + '…' : blurb}</p>
        <div className="actions">
          <Link className="btn primary" to={`/watch/${encodeURIComponent(pick.identifier)}`}><Icon name="play" size={20} /> Play</Link>
          <Link className="btn" to={`/title/${encodeURIComponent(pick.identifier)}`}><Icon name="info" size={20} /> More info</Link>
          <button className="btn icon" aria-label={inList ? 'Remove from My List' : 'Add to My List'} title={inList ? 'In My List' : 'Add to My List'} onClick={() => library.toggleMyList({ identifier: pick.identifier, title: pick.title, year: pick.year })}>
            <Icon name={inList ? 'check' : 'plus'} size={20} />
          </button>
        </div>
      </div>
      {!backdrop && (
        <img className="hero-poster" src={art?.posterLarge ?? thumbUrl(pick.identifier)} alt="" />
      )}
    </div>
  );
}
