import { useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getItem, itemPageUrl, thumbUrl, type ItemDetails } from '../api/archive';
import DownloadButton from '../components/DownloadButton';
import ItemStats from '../components/ItemStats';
import { QueryRow } from '../components/Row';
import { formatDuration, useAsync } from '../hooks';
import { useArtworkResult } from '../api/artwork';
import { useFrameBackdrop } from '../api/frames';
import { displayTitle } from '../api/titles';
import { Comments } from '../components/CommentsPanel';
import { useReviews } from '../api/reviews';
import { library, useLibrary } from '../store/library';
import Icon from '../components/Icon';
import { openExternal } from '../platform';

const quote = (s: string) => `"${s.replace(/["\\]/g, ' ')}"`;

function similarQuery(item: ItemDetails) {
  const collection = item.collections.find((c) => !/^(moviesandfilms|movies|opensource_movies)$/i.test(c)) ?? 'feature_films';
  const subjects = item.subjects.slice(0, 3).map(quote).join(' OR ');
  return `collection:${quote(collection)}${subjects ? ` AND subject:(${subjects})` : ''} AND -identifier:${quote(item.identifier)}`;
}

export default function TitlePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: item, error, loading } = useAsync(() => getItem(id), [id]);
  const inList = useLibrary((s) => !!s.myList[id]);
  const progress = useLibrary((s) => s.progress[id]);
  const { art, done: artDone } = useArtworkResult(item && { identifier: id, title: item.title, year: item.year, imdbId: item.imdbId });
  const frame = useFrameBackdrop(id, !!item && artDone && !art?.backdrop);
  const backdrop = art?.backdrop ?? (frame?.sharp ? frame.url : undefined);
  const reviewCount = useReviews(id).reviews?.length;
  useEffect(() => {
    if (item) document.title = `${displayTitle(item.title)} · Matinee`;
  }, [item]);

  if (error)
    return (
      <main className="page">
        <div className="empty-state">
          <Icon name="film" size={40} />
          <h2>This title isn't available</h2>
          <p>{error.message}</p>
          <div className="actions">
            <button className="btn" onClick={() => navigate(-1)}><Icon name="chevronLeft" /> Go back</button>
            <button className="btn ghost" onClick={() => openExternal(itemPageUrl(id))}>
              View on archive.org <Icon name="external" size={16} />
            </button>
          </div>
        </div>
      </main>
    );
  if (loading || !item) return <main className="detail"><div className="detail-hero skeleton" /></main>;

  const main = item.videos[0];
  const runtime = item.runtime ?? formatDuration(main?.durationSec);
  const resume = progress && item.videos.find((v) => v.file === progress.file);
  const playTo = (file: string) => `/watch/${encodeURIComponent(id)}?f=${encodeURIComponent(file)}`;

  return (
    <main className="detail">
      <div className={`detail-hero ${backdrop ? 'has-backdrop' : ''}`}>
        {backdrop ? (
          <div className="hero-backdrop" style={{ backgroundImage: `url("${backdrop}")` }} />
        ) : (
          <div className="hero-bg" style={{ backgroundImage: `url("${frame?.url ?? thumbUrl(id)}")` }} />
        )}
        <div className="hero-shade" />
        <button className="back" onClick={() => navigate(-1)}><Icon name="chevronLeft" /> Back</button>
        <div className="detail-top">
          <img className="detail-poster" src={art?.posterLarge ?? thumbUrl(id)} alt="" />
          <div className="detail-info">
            <h1 title={item.title}>{displayTitle(item.title)}</h1>
            <div className="meta">
              {[item.year, runtime, item.videos.length > 1 ? `${item.videos.length} videos` : null, item.language].filter(Boolean).join(' · ')}
            </div>
            {item.creator && <div className="meta">By {item.creator}</div>}
            <ItemStats id={id} ratings={item.reviews.filter((r) => r.stars).length} />
            <div className="actions">
              {main ? (
                <>
                  {resume && <Link className="btn primary" to={playTo(resume.file)}><Icon name="play" size={20} /> Resume</Link>}
                  <Link className={`btn ${resume ? '' : 'primary'}`} to={playTo(main.file)}><Icon name="play" size={20} /> {resume ? 'Play from start' : 'Play'}</Link>
                </>
              ) : (
                <span className="notice">No browser-playable video in this item.</span>
              )}
              {main && item.videos.length === 1 && <DownloadButton item={item} video={main} />}
              <button className="btn" onClick={() => library.toggleMyList({ identifier: id, title: item.title, year: item.year })}>
                <Icon name={inList ? 'check' : 'plus'} /> {inList ? 'In My List' : 'My List'}
              </button>
              <button className="btn ghost" onClick={() => openExternal(itemPageUrl(id))}>
                archive.org <Icon name="external" size={16} />
              </button>
            </div>
            {item.subjects.length > 0 && (
              <div className="tags">
                {item.subjects.slice(0, 8).map((s) => (
                  <Link key={s} to={`/search?q=${encodeURIComponent(s)}`} className="tag">{s}</Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="detail-body">
        {item.description && <p className="description">{item.description}</p>}

        {item.videos.length > 1 && (
          <section className="episodes">
            <h2>Videos</h2>
            <ol>
              {item.videos.map((v, i) => (
                <li key={v.file}>
                  <Link to={playTo(v.file)}>
                    <span className="ep-num">{i + 1}</span>
                    <span className="ep-title">{v.title}</span>
                    <span className="ep-dur">{formatDuration(v.durationSec)}</span>
                  </Link>
                  <DownloadButton item={item} video={v} compact />
                </li>
              ))}
            </ol>
          </section>
        )}

        {item.license && <div className="license">License: <code>{item.license}</code></div>}

        <section className="detail-comments">
          <h2>Comments{reviewCount != null ? ` · ${reviewCount}` : ''}</h2>
          <Comments identifier={id} />
        </section>
      </div>

      <div className="rows">
        <QueryRow title="More like this" query={similarQuery(item)} sort="downloads desc" />
      </div>
    </main>
  );
}
