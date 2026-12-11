// Everything one uploader/creator has on archive.org, like a YouTube channel page.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { search, type SortKey } from '../api/archive';
import { useAsync } from '../hooks';
import { quote, VideoGrid, VIDEOS_BASE } from './VideosPage';

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'downloads desc', label: 'Popular' },
  { key: 'addeddate desc', label: 'Latest' },
];

export default function CreatorPage() {
  const { name = '' } = useParams();
  return <ChannelPage title={name} query={`${VIDEOS_BASE} AND (creator:${quote(name)} OR publisher:${quote(name)})`} />;
}

/** The videos behind one name, newest or most popular first. `query` is undefined while it's still being worked out. */
export function ChannelPage({ title, query, avatar }: { title: string; query?: string; avatar?: ReactNode }) {
  const [sort, setSort] = useState<SortKey>('downloads desc');
  const load = useMemo(
    () => (page: number) => (query ? search({ query, sort, rows: 24, page }).then((r) => r.items) : Promise.resolve([])),
    [query, sort],
  );
  // one tiny search for the totals in the header
  const { data: stats } = useAsync(() => (query ? search({ query, rows: 1 }).then((r) => r.total) : Promise.resolve(undefined)), [query]);

  useEffect(() => {
    document.title = `${title} · Matinee`;
  }, [title]);

  return (
    <main className="page">
      <header className="creator-head">
        {avatar}
        <div>
          <h1>{title}</h1>
          <div className="video-by">{stats != null ? `${stats.toLocaleString()} video${stats === 1 ? '' : 's'} on archive.org` : ' '}</div>
        </div>
      </header>
      <div className="chip-bar">
        {SORTS.map((s) => (
          <button key={s.key} className={`chip ${sort === s.key ? 'on' : ''}`} onClick={() => setSort(s.key)}>{s.label}</button>
        ))}
      </div>
      {query && <VideoGrid key={sort + query} load={load} />}
    </main>
  );
}
