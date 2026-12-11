import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { htmlToText, search, SORT_OPTIONS, textQuery, thumbUrl, type SearchItem, type SortKey } from '../api/archive';
import { displayTitle } from '../api/titles';
import InfiniteGrid from '../components/InfiniteGrid';
import { Stars } from '../components/ItemStats';
import LengthBadge from '../components/LengthBadge';
import UploaderLink from '../components/UploaderLink';
import AddToMenu from '../components/AddToMenu';
import Icon from '../components/Icon';
import { formatViews, timeAgo } from '../hooks';

const ROWS = 20;

/** One YouTube-style result: big thumbnail on the left, title, stats, uploader and the start of the description. */
function VideoResult({ item }: { item: SearchItem }) {
  const text = htmlToText(item.description)?.replace(/\s+/g, ' ').trim();
  const by = item.creator || item.publisher;
  return (
    <article className="video-result">
      <Link to={`/v/${encodeURIComponent(item.identifier)}`} className="video-thumb" tabIndex={-1} aria-hidden>
        <img src={thumbUrl(item.identifier)} alt="" loading="lazy" />
        <LengthBadge id={item.identifier} runtime={item.runtime} />
        <AddToMenu className="card-more" item={{ identifier: item.identifier, title: item.title, creator: by }} />
      </Link>
      <div className="video-result-info">
        <Link to={`/v/${encodeURIComponent(item.identifier)}`} className="video-result-title" title={item.title}>
          {displayTitle(item.title)}
        </Link>
        <div className="video-by">
          {formatViews(item.downloads)}
          {item.addeddate ? ` · ${timeAgo(item.addeddate)}` : ''}
          {item.rating ? (
            <span className="card-rating inline" title={`Average rating ${item.rating.toFixed(1)} out of 5`}>
              {' · '}
              <Stars rating={item.rating} /> {item.rating.toFixed(1)}
            </span>
          ) : null}
        </div>
        <div className="video-result-who">
          {by && <Link className="video-result-creator" to={`/creator/${encodeURIComponent(by)}`}>{by}</Link>}
          <UploaderLink id={item.identifier} size={20} label={by ? 'Uploaded by' : undefined} className="video-result-creator sub" />
        </div>
        {text && <p className="video-result-desc">{text}</p>}
      </div>
    </article>
  );
}

/** Search results as a list of videos, loading more as you scroll. */
function VideoResults({ query, sort }: { query: string; sort: SortKey }) {
  const [items, setItems] = useState<SearchItem[]>([]);
  const [total, setTotal] = useState<number>();
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    search({ query, sort, rows: ROWS, page })
      .then((r) => {
        if (!alive) return;
        setTotal(r.total);
        setItems((prev) => {
          const seen = new Set(prev.map((i) => i.identifier));
          return [...prev, ...r.items.filter((i) => !seen.has(i.identifier))];
        });
      })
      .catch((e) => alive && setError(String(e?.message ?? e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [query, sort, page, attempt]);

  const hasMore = total == null || page * ROWS < total;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || loading || !hasMore || error) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setPage((p) => p + 1), { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loading, hasMore, error, items.length]);

  return (
    <>
      {total != null && total > 0 && <div className="result-count">{total.toLocaleString()} results</div>}
      <div className="video-results">
        {items.map((it) => <VideoResult key={it.identifier} item={it} />)}
        {loading &&
          Array.from({ length: 4 }, (_, i) => (
            <div key={`s${i}`} className="video-result">
              <div className="video-thumb skeleton" />
            </div>
          ))}
      </div>
      {error && (
        <div className="empty-state">
          <h2>archive.org didn't answer</h2>
          <p>{error}</p>
          <button className="btn" onClick={() => { setError(undefined); setAttempt((a) => a + 1); }}>Try again</button>
        </div>
      )}
      {total === 0 && !loading && <div className="empty-state"><h2>No videos found</h2><p>Try other words.</p></div>}
      <div ref={sentinel} />
    </>
  );
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  // results show as a list of videos (like YouTube) unless posters were picked with the toggle
  const videos = params.get('view') !== 'posters';
  const [sort, setSort] = useState<SortKey>('downloads desc');
  const query = textQuery(q);
  const setView = (v: 'videos' | 'posters') =>
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (v === 'posters') next.set('view', 'posters');
      else next.delete('view');
      return next;
    }, { replace: true });
  return (
    <main className={`page ${videos ? 'search-videos' : ''}`}>
      <div className="page-head">
        <h1>{q ? <>Results for “{q}”</> : 'Search'}</h1>
        {query && (
          <div className="row-actions">
            <span className="view-toggle" role="radiogroup" aria-label="Show results as">
              <button type="button" className={videos ? 'on' : ''} aria-checked={videos} role="radio" onClick={() => setView('videos')} title="Videos">
                <Icon name="list" size={18} />
              </button>
              <button type="button" className={videos ? '' : 'on'} aria-checked={!videos} role="radio" onClick={() => setView('posters')} title="Posters">
                <Icon name="grid" size={18} />
              </button>
            </span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </div>
        )}
      </div>
      {query ? (
        videos ? <VideoResults key={`${query}|${sort}`} query={query} sort={sort} /> : <InfiniteGrid query={query} sort={sort} />
      ) : (
        <div className="empty-state">
          <Icon name="search" size={40} />
          <h2>Search archive.org</h2>
          <p>Films, cartoons, TV, newsreels, home videos: type in the search box above (or press <kbd>/</kbd>).</p>
        </div>
      )}
    </main>
  );
}
