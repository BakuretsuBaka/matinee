import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SORT_OPTIONS, textQuery, type SortKey } from '../api/archive';
import InfiniteGrid from '../components/InfiniteGrid';
import Icon from '../components/Icon';

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [sort, setSort] = useState<SortKey>('downloads desc');
  const query = textQuery(q);
  return (
    <main className="page">
      <div className="page-head">
        <h1>{q ? <>Results for “{q}”</> : 'Search'}</h1>
        {query && <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>}
      </div>
      {query ? (
        <InfiniteGrid query={query} sort={sort} />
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
