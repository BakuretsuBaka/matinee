import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { SORT_OPTIONS, type SortKey } from '../api/archive';
import { channelBySlug } from '../api/catalog';
import InfiniteGrid from '../components/InfiniteGrid';

export default function ChannelPage() {
  const { slug = '' } = useParams();
  const channel = channelBySlug(slug);
  const [sort, setSort] = useState<SortKey | undefined>();
  if (!channel) return <main className="page"><div className="empty">Unknown category.</div></main>;
  const activeSort = sort ?? channel.sort;
  return (
    <main className="page">
      <div className="page-head">
        <h1>{channel.title}</h1>
        <select value={activeSort} onChange={(e) => setSort(e.target.value as SortKey)}>
          {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
        </select>
      </div>
      <InfiniteGrid query={channel.query} sort={activeSort} />
    </main>
  );
}
