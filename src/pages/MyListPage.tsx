import { useMemo } from 'react';
import PosterCard from '../components/PosterCard';
import { library, useLibrary } from '../store/library';
import Icon from '../components/Icon';
import { Link } from 'react-router-dom';

export default function MyListPage() {
  const map = useLibrary((s) => s.myList);
  const items = useMemo(() => Object.values(map).sort((a, b) => b.addedAt - a.addedAt), [map]);
  return (
    <main className="page">
      <div className="page-head">
        <h1>My List</h1>
        {items.length > 0 && <span className="page-count">{items.length} saved</span>}
      </div>
      {items.length === 0 ? (
        <div className="empty-state">
          <Icon name="bookmark" size={40} />
          <h2>Nothing saved yet</h2>
          <p>Save films and videos with <strong>+ My List</strong> or <strong>Save</strong>, and they'll wait for you here.</p>
          <div className="actions">
            <Link className="btn primary" to="/videos">Browse For you</Link>
            <Link className="btn" to="/tv">Go to TV</Link>
          </div>
        </div>
      ) : (
        <div className="grid">
          {items.map((m) => (
            <PosterCard
              key={m.identifier}
              id={m.identifier}
              title={m.title}
              year={m.year}
              onRemove={() => library.toggleMyList({ identifier: m.identifier, title: m.title, year: m.year })}
            />
          ))}
        </div>
      )}
    </main>
  );
}
