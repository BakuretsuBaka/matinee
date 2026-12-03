import { useMemo } from 'react';
import PosterCard from '../components/PosterCard';
import { useLibrary } from '../store/library';

export default function MyListPage() {
  const map = useLibrary((s) => s.myList);
  const items = useMemo(() => Object.values(map).sort((a, b) => b.addedAt - a.addedAt), [map]);
  return (
    <main className="page">
      <div className="page-head"><h1>My List</h1></div>
      {items.length === 0 ? (
        <div className="empty">Nothing here yet. Use the + button on any title to save it.</div>
      ) : (
        <div className="grid">
          {items.map((m) => <PosterCard key={m.identifier} id={m.identifier} title={m.title} year={m.year} />)}
        </div>
      )}
    </main>
  );
}
