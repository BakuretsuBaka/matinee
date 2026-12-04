// The Videos tab: archive.org's community uploads in a YouTube-style grid, with chips for "For you",
// Trending, New, Most viewed and your favourite tags.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { search, thumbUrl, type SearchItem, type SortKey } from '../api/archive';
import { displayTitle } from '../api/titles';
import { formatViews, timeAgo } from '../hooks';
import { isUnwanted, sampleTags, signals, tagQuery, topTags, useInterests } from '../store/interests';

/** Community Video: what people upload themselves, the closest thing archive.org has to YouTube. */
export const VIDEOS_BASE = 'collection:opensource_movies';
const ROWS = 24;

interface Chip {
  key: string;
  label: string;
  /** Items for page n (1-based). */
  load: (page: number) => Promise<SearchItem[]>;
}

const plain = (query: string, sort: SortKey) => async (page: number) =>
  (await search({ query, sort, rows: ROWS, page })).items;

export const quote = (s: string) => `"${s.replace(/["\\]/g, ' ')}"`;

export default function VideosPage() {
  const [params, setParams] = useSearchParams();
  const interestState = useInterests();
  const myTags = useMemo(() => topTags(interestState, 8), [interestState.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const chips = useMemo<Chip[]>(() => {
    const list: Chip[] = [];
    if (myTags.length) {
      list.push({
        key: 'foryou',
        label: 'For you',
        // two thirds from a fresh random mix of your tags, one third what's trending, interleaved
        load: async (page) => {
          const tags = tagQuery(sampleTags(4));
          const [mine, trending] = await Promise.all([
            search({ query: `${VIDEOS_BASE} AND ${tags}`, sort: page % 2 ? 'week desc' : 'downloads desc', rows: 16, page: Math.ceil(page / 2) }),
            search({ query: VIDEOS_BASE, sort: 'week desc', rows: 8, page }),
          ]);
          const out: SearchItem[] = [];
          for (let i = 0; i < Math.max(mine.items.length, trending.items.length * 2); i++) {
            if (mine.items[i]) out.push(mine.items[i]);
            if (i % 2 && trending.items[(i - 1) / 2]) out.push(trending.items[(i - 1) / 2]);
          }
          return out;
        },
      });
    }
    list.push(
      { key: 'trending', label: 'Trending', load: plain(VIDEOS_BASE, 'week desc') },
      { key: 'new', label: 'New', load: plain(VIDEOS_BASE, 'addeddate desc') },
      { key: 'popular', label: 'Most viewed', load: plain(VIDEOS_BASE, 'downloads desc') },
      ...myTags.map((t) => ({ key: `tag:${t.key}`, label: t.label, load: plain(`${VIDEOS_BASE} AND subject:${quote(t.label)}`, 'week desc') })),
    );
    return list;
  }, [myTags]);

  const chip = chips.find((c) => c.key === params.get('c')) ?? chips[0];

  return (
    <main className="page videos-page">
      <div className="chip-bar">
        {chips.map((c) => (
          <button key={c.key} className={`chip ${c === chip ? 'on' : ''}`} onClick={() => setParams({ c: c.key }, { replace: true })}>
            {c.label}
          </button>
        ))}
      </div>
      {!interestState.enabled && (
        <p className="setting-hint">
          Want a “For you” feed? Turn on recommendations in <Link className="link" to="/settings">Settings</Link>; it learns from what you watch, on this computer only.
        </p>
      )}
      <VideoGrid key={chip.key} load={chip.load} />
    </main>
  );
}

/** Grid of 16:9 video cards that loads more as you scroll. */
function VideoGrid({ load }: { load: (page: number) => Promise<SearchItem[]> }) {
  const [items, setItems] = useState<SearchItem[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [end, setEnd] = useState(false);
  const [error, setError] = useState<string>();
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    load(page)
      .then((got) => {
        if (!alive) return;
        if (!got.length) setEnd(true);
        setItems((prev) => {
          const seen = new Set(prev.map((i) => i.identifier));
          return [...prev, ...got.filter((i) => !seen.has(i.identifier) && !isUnwanted(i.identifier, signals(i.subject, i.creator)))];
        });
      })
      .catch((e) => alive && setError(String(e?.message ?? e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [load, page]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || loading || end || error || page >= 40) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setPage((p) => p + 1), { rootMargin: '900px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loading, end, error, page, items.length]);

  return (
    <>
      <div className="video-grid">
        {items.map((it) => <VideoCard key={it.identifier} item={it} />)}
        {loading && Array.from({ length: 8 }, (_, i) => <div key={`s${i}`} className="video-card skeleton-card"><div className="video-thumb skeleton" /></div>)}
      </div>
      {error && <div className="empty">Something went wrong: {error}</div>}
      {end && !items.length && !loading && <div className="empty">Nothing here yet.</div>}
      <div ref={sentinel} />
    </>
  );
}

export function VideoCard({ item, compact = false }: { item: SearchItem; compact?: boolean }) {
  return (
    <Link to={`/v/${encodeURIComponent(item.identifier)}`} className={`video-card ${compact ? 'compact' : ''}`} title={item.title}>
      <div className="video-thumb">
        <img src={thumbUrl(item.identifier)} alt="" loading="lazy" />
      </div>
      <div className="video-meta">
        <div className="video-title">{displayTitle(item.title)}</div>
        {item.creator && <div className="video-by">{item.creator}</div>}
        <div className="video-by">
          {formatViews(item.downloads)}
          {item.addeddate ? ` · ${timeAgo(item.addeddate)}` : ''}
        </div>
      </div>
    </Link>
  );
}
