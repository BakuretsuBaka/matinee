import { useState } from 'react';
import { Link } from 'react-router-dom';
import { thumbUrl } from '../api/archive';
import { downloadsApi, formatBytes, localPosterUrl, progressOf, useDownloads } from '../api/downloads';
import { isAndroid } from '../platform';
import type { DownloadRecord } from '../global';
import { formatDuration } from '../hooks';
import Icon from '../components/Icon';

function statusLine(r: DownloadRecord) {
  const pct = Math.round(progressOf(r) * 100);
  const via = r.method === 'torrent' ? ' · via BitTorrent' : '';
  switch (r.status) {
    case 'done':
      return [formatBytes(r.sizeBytes), formatDuration(r.durationSec)].filter(Boolean).join(' · ');
    case 'downloading':
      if (!r.received) return r.method === 'torrent' ? 'Finding peers…' : 'Connecting to archive.org…';
      return `${pct}% · ${formatBytes(r.received)} of ${formatBytes(r.sizeBytes)}${r.speed ? ` · ${formatBytes(r.speed)}/s` : ''}${via}`;
    case 'queued':
      return 'Waiting for a free slot (2 at a time)…';
    case 'paused':
      return `Paused at ${pct}%`;
    case 'error':
      return `Failed: ${r.error ?? 'unknown error'}`;
  }
}

function Row({ r }: { r: DownloadRecord }) {
  const d = downloadsApi!;
  const [confirm, setConfirm] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const pct = Math.round(progressOf(r) * 100);
  const poster = r.status === 'done' && !posterFailed && !isAndroid ? localPosterUrl(r.identifier) : thumbUrl(r.identifier);
  const watch = `/watch/${encodeURIComponent(r.identifier)}?f=${encodeURIComponent(r.file)}`;
  return (
    <li className={`dl-row ${r.status}`}>
      <Link to={r.status === 'done' ? watch : `/title/${encodeURIComponent(r.identifier)}`} className="dl-poster">
        <img src={poster} alt="" onError={() => setPosterFailed(true)} />
        {r.status === 'done' && <span className="dl-play"><Icon name="play" size={22} /></span>}
      </Link>
      <div className="dl-info">
        <div className="dl-title">
          {r.itemTitle}
          {r.title && r.title !== r.itemTitle && <span className="dl-sub"> · {r.title}</span>}
          {r.year ? <span className="dl-sub"> ({r.year})</span> : null}
        </div>
        <div className={`dl-status ${r.status}`}>{statusLine(r)}</div>
        {r.status !== 'done' && (
          <div className="dl-progress"><div style={{ width: `${pct}%` }} /></div>
        )}
      </div>
      <div className="dl-actions">
        {r.status === 'done' && <Link className="btn primary small" to={watch}><Icon name="play" size={16} /> Play</Link>}
        {!isAndroid && d.reveal && (
          <button className="btn ghost small" onClick={() => d.reveal!(r.key)} title="Show this file in your file manager">
            {navigator.platform.startsWith('Mac') ? 'Show in Finder' : 'Show in folder'}
          </button>
        )}
        {(r.status === 'downloading' || r.status === 'queued') && !isAndroid && (
          <button className="btn ghost small" onClick={() => d.pause(r.key)}>Pause</button>
        )}
        {(r.status === 'paused' || r.status === 'error') && (
          <button className="btn ghost small" onClick={() => d.resume(r.key)}>{r.status === 'error' ? 'Retry' : 'Resume'}</button>
        )}
        {confirm ? (
          <>
            <button className="btn small danger" onClick={() => d.remove(r.key)}>Delete file</button>
            <button className="btn ghost small" onClick={() => setConfirm(false)}>Keep</button>
          </>
        ) : (
          <button className="btn ghost small" onClick={() => setConfirm(true)} title="Delete download">
            {r.status === 'done' ? 'Delete' : 'Cancel'}
          </button>
        )}
      </div>
    </li>
  );
}

export default function DownloadsPage() {
  const state = useDownloads();
  if (!downloadsApi) return <main className="page"><div className="empty">Downloads are only available in the desktop app.</div></main>;
  const records = state?.records ?? [];
  const inProgress = records.filter((r) => r.status !== 'done');
  const done = records.filter((r) => r.status === 'done');
  const used = done.reduce((n, r) => n + (r.sizeBytes || 0), 0);
  const seeding = state?.seeding;

  return (
    <main className="page downloads">
      <div className="page-head">
        <h1>Downloads</h1>
        <div className="row-actions">
          {!isAndroid && <button className="btn ghost small" onClick={() => downloadsApi!.openFolder()}>Open folder</button>}
          {!isAndroid && <Link className="btn ghost small" to="/settings">Download settings</Link>}
        </div>
      </div>
      <div className="result-count">
        {done.length} downloaded · {formatBytes(used)} on disk
        {seeding?.active && ` · seeding ${seeding.items} item${seeding.items === 1 ? '' : 's'}${seeding.uploadSpeed ? ` at ${formatBytes(seeding.uploadSpeed)}/s` : ''} · ${formatBytes(seeding.uploaded)} shared`}
      </div>

      {!records.length && (
        <div className="empty">
          Nothing downloaded yet. Use <strong>⬇ Download</strong> on a title's page to watch it offline.
        </div>
      )}
      {inProgress.length > 0 && (
        <section>
          <h2 className="dl-heading">In progress</h2>
          <ul className="dl-list">{inProgress.map((r) => <Row key={r.key} r={r} />)}</ul>
        </section>
      )}
      {done.length > 0 && (
        <section>
          <h2 className="dl-heading">Ready to watch offline</h2>
          <ul className="dl-list">{done.map((r) => <Row key={r.key} r={r} />)}</ul>
        </section>
      )}
    </main>
  );
}
