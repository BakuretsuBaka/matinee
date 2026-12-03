import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getItem, subtitleBlobUrl } from '../api/archive';
import { useAsync } from '../hooks';
import { library } from '../store/library';

export default function WatchPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data: item, error } = useAsync(() => getItem(id), [id]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [chrome, setChrome] = useState(true);
  const [subs, setSubs] = useState<{ label: string; src: string; lang?: string }[]>([]);
  const [playError, setPlayError] = useState<string>();

  const index = Math.max(0, item?.videos.findIndex((v) => v.file === params.get('f')) ?? 0);
  const video = item?.videos[index];
  const next = item?.videos[index + 1];

  // Load subtitles (converted to WebVTT blobs).
  useEffect(() => {
    if (!video?.subtitles.length) return setSubs([]);
    let alive = true;
    const urls: string[] = [];
    Promise.all(
      video.subtitles.map(async (s) => {
        const src = await subtitleBlobUrl(s.url);
        urls.push(src);
        return { label: s.label, lang: s.lang, src };
      }),
    )
      .then((t) => alive && setSubs(t))
      .catch(() => alive && setSubs([]));
    return () => {
      alive = false;
      urls.forEach(URL.revokeObjectURL);
    };
  }, [video]);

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
  }, [item, video, next, id, navigate]);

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
      {video && (
        <video ref={videoRef} key={video.url} src={video.url} controls autoPlay preload="auto">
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
