// Your playlists (and the play queue), and one playlist's videos.
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { thumbUrl } from '../api/archive';
import { displayTitle } from '../api/titles';
import Icon from '../components/Icon';
import { playlists, sortedLists, usePlaylistStore, watchUrl } from '../store/playlists';

function Row({ id, title, creator, to, children }: { id: string; title: string; creator?: string; to: string; children?: React.ReactNode }) {
  return (
    <div className="pl-row">
      <Link to={to} className="pl-thumb"><img src={thumbUrl(id)} alt="" loading="lazy" /></Link>
      <div className="pl-info">
        <Link to={to} className="pl-title">{displayTitle(title)}</Link>
        {creator && <div className="video-by">{creator}</div>}
      </div>
      <div className="pl-actions">{children}</div>
    </div>
  );
}

export default function PlaylistsPage() {
  const lists = sortedLists(usePlaylistStore((s) => s.lists));
  const queue = usePlaylistStore((s) => s.queue);
  const navigate = useNavigate();
  const [name, setName] = useState('');
  useEffect(() => {
    document.title = 'Playlists · Matinee';
  }, []);

  return (
    <main className="page playlists-page">
      <div className="page-head">
        <h1>Playlists</h1>
        <form
          className="pl-new"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            navigate(`/playlist/${playlists.create(name)}`);
          }}
        >
          <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New playlist" maxLength={80} />
          <button className="btn primary" type="submit" disabled={!name.trim()}><Icon name="plus" /> Create</button>
        </form>
      </div>

      {queue.length > 0 && (
        <section className="pl-section">
          <div className="pl-section-head">
            <h2>Queue <em>{queue.length}</em></h2>
            <div>
              <Link className="btn" to={watchUrl(queue[0].identifier)} onClick={() => playlists.unqueue(queue[0].identifier)}><Icon name="play" /> Play</Link>{' '}
              <button className="btn ghost" onClick={() => playlists.clearQueue()}>Clear</button>
            </div>
          </div>
          {queue.map((q) => (
            <Row key={q.identifier} id={q.identifier} title={q.title} creator={q.creator} to={watchUrl(q.identifier)}>
              <button className="icon-btn" title="Remove from the queue" aria-label="Remove from the queue" onClick={() => playlists.unqueue(q.identifier)}><Icon name="close" size={18} /></button>
            </Row>
          ))}
        </section>
      )}

      {lists.length === 0 ? (
        <div className="empty-state">
          <Icon name="list" size={40} />
          <h2>No playlists yet</h2>
          <p>Make one above, or use <strong>⋯</strong> on any video, then “New playlist”.</p>
        </div>
      ) : (
        <div className="pl-grid">
          {lists.map((p) => (
            <Link key={p.id} to={`/playlist/${p.id}`} className="pl-card">
              <div className="video-thumb">
                {p.items[0] ? <img src={thumbUrl(p.items[0].identifier)} alt="" loading="lazy" /> : <div className="pl-empty"><Icon name="list" size={32} /></div>}
                <span className="pl-count"><Icon name="list" size={14} /> {p.items.length}</span>
              </div>
              <div className="video-title">{p.name}</div>
              <div className="video-by">{p.items.length} video{p.items.length === 1 ? '' : 's'}</div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}

export function PlaylistPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const p = usePlaylistStore((s) => s.lists[id]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    if (p) document.title = `${p.name} · Matinee`;
  }, [p?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!confirmDelete) return;
    const t = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(t);
  }, [confirmDelete]);
  if (!p) return <Navigate to="/playlists" replace />;

  const commitName = () => {
    playlists.rename(p.id, name);
    setEditing(false);
  };

  return (
    <main className="page playlists-page">
      <div className="page-head">
        {editing ? (
          <form onSubmit={(e) => { e.preventDefault(); commitName(); }} className="pl-new">
            <input className="text-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={commitName} maxLength={80} />
          </form>
        ) : (
          <h1 title="Rename" onClick={() => { setName(p.name); setEditing(true); }} style={{ cursor: 'text' }}>{p.name}</h1>
        )}
        <div className="pl-tools">
          {p.items.length > 0 && (
            <button className="btn primary" onClick={() => navigate(watchUrl(p.items[0].identifier, { list: p.id, li: 0 }))}><Icon name="play" /> Play all</button>
          )}
          <button className="btn ghost" onClick={() => (confirmDelete ? (playlists.remove(p.id), navigate('/playlists')) : setConfirmDelete(true))}>
            <Icon name="trash" /> {confirmDelete ? 'Click again to delete' : 'Delete'}
          </button>
        </div>
      </div>
      <div className="video-by" style={{ marginBottom: 18 }}>{p.items.length} video{p.items.length === 1 ? '' : 's'}</div>

      {p.items.length === 0 && (
        <div className="empty-state">
          <Icon name="list" size={40} />
          <h2>This playlist is empty</h2>
          <p>Use <strong>⋯</strong> on a video, or “Add to” on its page, and pick this playlist.</p>
        </div>
      )}
      {p.items.map((it, i) => (
        <Row key={it.identifier} id={it.identifier} title={it.title} creator={it.creator} to={watchUrl(it.identifier, { list: p.id, li: i })}>
          <button className="icon-btn" disabled={i === 0} title="Move up" aria-label="Move up" onClick={() => playlists.move(p.id, i, i - 1)}><Icon name="chevronUp" size={18} /></button>
          <button className="icon-btn" disabled={i === p.items.length - 1} title="Move down" aria-label="Move down" onClick={() => playlists.move(p.id, i, i + 1)}><Icon name="chevronDown" size={18} /></button>
          <button className="icon-btn" title="Remove from the playlist" aria-label="Remove from the playlist" onClick={() => playlists.drop(p.id, it.identifier)}><Icon name="close" size={18} /></button>
        </Row>
      ))}
    </main>
  );
}
