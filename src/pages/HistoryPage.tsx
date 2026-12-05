// What you've opened, newest first and grouped by day, like YouTube's watch history. Stays on this computer.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../api/archive';
import { displayTitle } from '../api/titles';
import { library, useLibrary, type HistoryEntry } from '../store/library';
import { setPref, usePrefs } from '../store/prefs';
import Icon from '../components/Icon';

const DAY = 86_400_000;
const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);

function dayLabel(t: number) {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(t)) / DAY);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Date(t).toLocaleDateString(undefined, { weekday: 'long' });
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: days > 300 ? 'numeric' : undefined });
}

const href = (e: HistoryEntry) => (e.kind === 'video' ? `/v/${encodeURIComponent(e.identifier)}` : `/title/${encodeURIComponent(e.identifier)}`);

export default function HistoryPage() {
  const history = useLibrary((s) => s.history);
  const progress = useLibrary((s) => s.progress);
  const { keepHistory } = usePrefs();
  const [filter, setFilter] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const entries = Object.values(history)
      .filter((e) => !f || e.title.toLowerCase().includes(f) || e.creator?.toLowerCase().includes(f))
      .sort((a, b) => b.watchedAt - a.watchedAt);
    const out: { label: string; items: HistoryEntry[] }[] = [];
    for (const e of entries) {
      const label = dayLabel(e.watchedAt);
      if (out.at(-1)?.label === label) out.at(-1)!.items.push(e);
      else out.push({ label, items: [e] });
    }
    return out;
  }, [history, filter]);
  const count = Object.keys(history).length;

  return (
    <main className="page history-page">
      <div className="page-head">
        <h1>History</h1>
        <div className="history-tools">
          {count > 0 && (
            <label className="search small">
              <Icon name="search" size={16} />
              <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search history" />
            </label>
          )}
          <button className="btn ghost" onClick={() => setPref('keepHistory', !keepHistory)}>
            <Icon name={keepHistory ? 'pause' : 'play'} size={16} /> {keepHistory ? 'Pause history' : 'Turn history on'}
          </button>
          {count > 0 && (
            <button
              className={`btn ghost ${confirmClear ? 'danger' : ''}`}
              onClick={() => (confirmClear ? (library.clearHistory(), setConfirmClear(false)) : setConfirmClear(true))}
            >
              <Icon name="close" size={16} /> {confirmClear ? 'Click again to clear' : 'Clear all'}
            </button>
          )}
        </div>
      </div>
      {!keepHistory && <p className="setting-hint">History is paused: what you watch now isn't added.</p>}

      {count === 0 ? (
        <div className="empty-state">
          <Icon name="history" size={40} />
          <h2>Nothing watched yet</h2>
          <p>Films and videos you open show up here, on this computer only.</p>
          <div className="actions">
            <Link className="btn" to="/videos">Go to For you</Link>
          </div>
        </div>
      ) : groups.length === 0 ? (
        <div className="empty-state"><h2>Nothing in your history matches “{filter}”</h2></div>
      ) : (
        groups.map((g) => (
          <section key={g.label} className="history-day">
            <h2>{g.label}</h2>
            {g.items.map((e) => {
              const p = progress[e.identifier];
              return (
                <div key={e.identifier} className="history-row">
                  <Link to={href(e)} className="history-link">
                    <div className="video-thumb">
                      <img src={thumbUrl(e.identifier)} alt="" loading="lazy" />
                      {p && p.duration > 0 && <span className="progress-line" style={{ width: `${Math.min(100, (p.position / p.duration) * 100)}%` }} />}
                    </div>
                    <div className="video-meta">
                      <div className="video-title">{displayTitle(e.title)}</div>
                      {e.creator && <div className="video-by">{e.creator}</div>}
                      <div className="video-by">
                        {e.kind === 'film' ? 'Film' : 'Video'} · {new Date(e.watchedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </Link>
                  <button className="icon-btn" title="Remove from history" aria-label="Remove from history" onClick={() => library.removeHistory(e.identifier)}>
                    <Icon name="close" />
                  </button>
                </div>
              );
            })}
          </section>
        ))
      )}
    </main>
  );
}
