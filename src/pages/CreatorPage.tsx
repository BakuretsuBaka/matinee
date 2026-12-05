// Everything one uploader/creator has on archive.org, like a YouTube channel page.
import { useEffect, useMemo, useState } from 'react';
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
  const [sort, setSort] = useState<SortKey>('downloads desc');
  const query = `${VIDEOS_BASE} AND creator:${quote(name)}`;
  const load = useMemo(() => (page: number) => search({ query, sort, rows: 24, page }).then((r) => r.items), [query, sort]);
  // one tiny search for the totals in the header
  const { data: stats } = useAsync(
    () => search({ query, rows: 1 }).then((r) => r.total),
    [query],
  );

  useEffect(() => {
    document.title = `${name} · Matinee`;
  }, [name]);

  return (
    <main className="page">
      <header className="creator-head">
        <div className="yt-avatar large" aria-hidden>{name.trim()[0]?.toUpperCase()}</div>
        <div>
          <h1>{name}</h1>
          <div className="video-by">{stats != null ? `${stats.toLocaleString()} video${stats === 1 ? '' : 's'} on archive.org` : ' '}</div>
        </div>
      </header>
      <div className="chip-bar">
        {SORTS.map((s) => (
          <button key={s.key} className={`chip ${sort === s.key ? 'on' : ''}`} onClick={() => setSort(s.key)}>{s.label}</button>
        ))}
      </div>
      <VideoGrid key={sort + name} load={load} />
    </main>
  );
}
