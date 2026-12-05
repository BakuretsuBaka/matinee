import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ItemDetails, Video } from '../api/archive';
import { downloadKey, downloadsApi, progressOf, startDownload, useDownloadMap } from '../api/downloads';
import { isAndroid } from '../platform';
import Icon from './Icon';

/** Download / progress / pause / resume control for one video. `compact` = icon-sized for episode rows. */
export default function DownloadButton({ item, video, compact }: { item: ItemDetails; video: Video; compact?: boolean }) {
  const map = useDownloadMap();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!downloadsApi) return null;
  const rec = map.get(downloadKey(item.identifier, video.file));
  const d = downloadsApi;

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await startDownload(item, video);
    } catch (e) {
      setError(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    } finally {
      setBusy(false);
    }
  };

  let label: ReactNode;
  let title: string;
  let onClick: (() => void) | undefined;
  const pct = rec ? Math.round(progressOf(rec) * 100) : 0;
  if (!rec) {
    label = compact ? <Icon name="download" size={16} /> : <><Icon name="download" /> Download</>;
    title = 'Download to watch offline';
    onClick = start;
  } else if (rec.status === 'done') {
    return compact ? (
      <Link className="dl-btn compact done" to="/downloads" title="Downloaded"><Icon name="check" size={16} /></Link>
    ) : (
      <Link className="btn dl-btn done" to="/downloads"><Icon name="check" /> Downloaded</Link>
    );
  } else if (rec.status === 'downloading' || rec.status === 'queued') {
    label = rec.status === 'queued' ? (compact ? '…' : 'Queued') : compact ? `${pct}%` : <>{!isAndroid && <Icon name="pause" />} {pct}%{rec.method === 'torrent' ? ' · torrent' : ''}</>;
    // (Android's DownloadManager can't pause; the Downloads page can cancel)
    title = isAndroid ? 'Downloading' : 'Pause download';
    onClick = isAndroid ? undefined : () => d.pause(rec.key);
  } else {
    label = compact ? (
      <Icon name={rec.status === 'error' ? 'retry' : 'play'} size={16} />
    ) : rec.status === 'error' ? (
      <><Icon name="retry" /> Retry download</>
    ) : (
      <><Icon name="play" /> Resume ({pct}%)</>
    );
    title = rec.error ? `Download failed: ${rec.error}` : 'Resume download';
    onClick = () => d.resume(rec.key);
  }

  const showBar = rec && (rec.status === 'downloading' || rec.status === 'paused');
  return (
    <button
      className={compact ? `dl-btn compact ${rec?.status ?? ''}` : `btn dl-btn ${rec?.status ?? ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick?.();
      }}
      disabled={busy}
      title={error ?? title}
    >
      {label}
      {showBar && <span className="dl-bar" style={{ width: `${pct}%` }} />}
    </button>
  );
}
