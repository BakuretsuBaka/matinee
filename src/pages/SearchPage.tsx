import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SORT_OPTIONS, textQuery, type SortKey } from '../api/archive';
import InfiniteGrid from '../components/InfiniteGrid';

export default function SearchPage() {
  const [params] = useSearchParams();
  const q = params.get('q') ?? '';
  const [sort, setSort] = useState<SortKey>('downloads desc');
  const query = textQuery(q);
  return (
    <main className="page">
      <div className="page-head">
        <h1>{q ? <>Results for “{q}”</> : 'Search'}</h1>
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </div>
      {query ? <InfiniteGrid query={query} sort={sort} /> : <div className="empty">Type in the search box to find films.</div>}
    </main>
  );
}
