import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getItem, subtitleBlobUrl, vttBlobUrl, type ItemDetails } from '../api/archive';
import { downloadKey, localVideoUrl, useDownloadMap, useDownloads } from '../api/downloads';
import { useAsync } from '../hooks';
import { library } from '../store/library';

/** Item details from archive.org, or, when offline, rebuilt from this item's finished downloads. */
async function loadItem(id: string): Promise<ItemDetails> {
  try {
    return await getItem(id);
  } catch (e) {
    const state = await window.native?.downloads?.list().catch(() => undefined);
    const recs = state?.records.filter((r) => r.identifier === id && r.status === 'done') ?? [];
    if (!recs.length) throw e;
    return {
      identifier: id,
      title: recs[0].itemTitle,
      year: recs[0].year,
      subjects: [],
      collections: [],
      videos: recs
        .sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true }))
        .map((r) => ({ file: r.file, url: localVideoUrl(r.key), title: r.title, durationSec: r.durationSec, subtitles: [] })),
    };
  }
}

export default function WatchPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data: item, error } = useAsync(() => loadItem(id), [id]);
  const downloads = useDownloadMap();
  const downloadsLoaded = !!useDownloads() || !window.native?.downloads; // pick the source only once we know
  const videoRef = useRef<HTMLVideoElement>(null);
  const [chrome, setChrome] = useState(true);
  const [subs, setSubs] = useState<{ label: string; src: string; lang?: string }[]>([]);
  const [playError, setPlayError] = useState<string>();

  const index = Math.max(0, item?.videos.findIndex((v) => v.file === params.get('f')) ?? 0);
  const video = item?.videos[index];
  const next = item?.videos[index + 1];
  // Play the downloaded copy when there is one (works offline, no buffering).
  const local = video ? downloads.get(downloadKey(id, video.file)) : undefined;
  const localDone = local?.status === 'done' ? local : undefined;
  const src = video && downloadsLoaded ? (localDone ? localVideoUrl(localDone.key) : video.url) : undefined;

  // Load subtitles (converted to WebVTT blobs).
  useEffect(() => {
    const tracks = localDone
      ? localDone.subtitles.map((s, i) => ({ label: s.label, lang: s.lang, load: () => window.native!.downloads.readSubtitle(localDone.key, i).then(vttBlobUrl) }))
      : (video?.subtitles ?? []).map((s) => ({ label: s.label, lang: s.lang, load: () => subtitleBlobUrl(s.url) }));
    if (!tracks.length) return setSubs([]);
    let alive = true;
    const urls: string[] = [];
    Promise.all(
      tracks.map(async (t) => {
        const src = await t.load();
        urls.push(src);
        return { label: t.label, lang: t.lang, src };
      }),
    )
      .then((t) => alive && setSubs(t))
      .catch(() => alive && setSubs([]));
    return () => {
      alive = false;
      urls.forEach(URL.revokeObjectURL);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video, localDone?.key]);

  // Resume + periodic progress saving.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item || !video) return;
    setPlayError(undefined);
    const saved = library.get().progress[id];
    const onLoaded = () => {
      if (saved && saved.file === video.file && saved.position < el.duration - 30) el.currentTime = saved.position;
      el.play().catch(() => {});
    };
    const save = () => {
      if (!el.duration || !Number.isFinite(el.duration)) return;
      library.saveProgress({ identifier: id, title: item.title, file: video.file, position: el.currentTime, duration: el.duration });
    };
    const timer = setInterval(() => !el.paused && save(), 5000);
    const onEnded = () => {
      save();
      if (next) navigate(`/watch/${encodeURIComponent(id)}?f=${encodeURIComponent(next.file)}`, { replace: true });
    };
    const onError = () => setPlayError('This video could not be played. The file may be in a format Chromium cannot decode.');
    el.addEventListener('loadedmetadata', onLoaded);
    el.addEventListener('pause', save);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);
    return () => {
      save();
      clearInterval(timer);
      el.removeEventListener('loadedmetadata', onLoaded);
      el.removeEventListener('pause', save);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };
  }, [item, video, next, id, navigate, src]);

  // Auto-hide the overlay after the mouse stops moving.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setChrome(true);
      clearTimeout(t);
      t = setTimeout(() => setChrome(false), 2500);
    };
    wake();
    window.addEventListener('mousemove', wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousemove', wake);
    };
  }, []);

  // Keyboard shortcuts (when the <video> itself doesn't have focus).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = videoRef.current;
      if (!el) return;
      if (e.key === 'Escape' && !document.fullscreenElement) navigate(-1);
      if (document.activeElement === el) return; // native controls handle the rest
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); el.paused ? el.play() : el.pause(); }
      if (e.key === 'ArrowRight' || e.key === 'l') el.currentTime += 10;
      if (e.key === 'ArrowLeft' || e.key === 'j') el.currentTime -= 10;
      if (e.key === 'f') document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen();
      if (e.key === 'm') el.muted = !el.muted;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  if (error) return <div className="player-msg">Couldn't load: {error.message} <button className="btn" onClick={() => navigate(-1)}>Back</button></div>;
  if (item && !video) return <div className="player-msg">No playable video in this item. <button className="btn" onClick={() => navigate(-1)}>Back</button></div>;

  return (
    <div className={`player ${chrome ? '' : 'idle'}`}>
      {video && src && (
        <video ref={videoRef} key={src} src={src} controls autoPlay preload="auto">
          {subs.map((s) => <track key={s.src} kind="subtitles" src={s.src} label={s.label} srcLang={s.lang} />)}
        </video>
      )}
      <div className="player-top">
        <button className="btn ghost" onClick={() => navigate(-1)}>‹ Back</button>
        <div className="player-title">
          {item?.title}
          {item && item.videos.length > 1 && video && <span className="player-sub"> — {video.title}</span>}
        </div>
        {next && (
          <button className="btn" onClick={() => navigate(`/watch/${encodeURIComponent(id)}?f=${encodeURIComponent(next.file)}`, { replace: true })}>
            Next ›
          </button>
        )}
      </div>
      {playError && <div className="player-error">{playError}</div>}
    </div>
  );
}
