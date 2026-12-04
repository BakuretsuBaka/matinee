import { useEffect, useRef, useState } from 'react';
import { search, type SearchItem, type SortKey } from '../api/archive';
import PosterCard from './PosterCard';

const ROWS = 48;

/** Poster grid that pages through an archive.org search as you scroll. */
export default function InfiniteGrid({ query, sort }: { query: string; sort: SortKey }) {
  const [items, setItems] = useState<SearchItem[]>([]);
  const [total, setTotal] = useState<number>();
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0); // bumped by "Try again"
  const sentinel = useRef<HTMLDivElement>(null);

  // Reset when the query changes.
  useEffect(() => {
    setItems([]);
    setTotal(undefined);
    setPage(1);
    setError(undefined);
  }, [query, sort]);

  useEffect(() => {
    if (!query) return;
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
      .catch((e) => alive && setError(String(e.message ?? e)))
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
      <div className="grid">
        {items.map((it) => <PosterCard key={it.identifier} id={it.identifier} title={it.title} year={it.year} description={it.description} />)}
        {loading && Array.from({ length: 12 }, (_, i) => <div key={`s${i}`} className="poster skeleton" />)}
      </div>
      {error && (
        <div className="empty-state">
          <h2>archive.org didn't answer</h2>
          <p>{error}</p>
          <button className="btn" onClick={() => { setError(undefined); setAttempt((a) => a + 1); }}>Try again</button>
        </div>
      )}
      {total === 0 && !loading && (
        <div className="empty-state">
          <h2>Nothing found</h2>
          <p>Try fewer or different words.</p>
        </div>
      )}
      <div ref={sentinel} />
    </>
  );
}
