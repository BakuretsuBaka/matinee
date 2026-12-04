import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ensureShort, loadMoreShorts, useShorts, type Short } from '../api/shorts';
import { displayTitle } from '../api/titles';
import { useWatchTime } from '../store/interests';

/**
 * Full-screen vertical feed: one clip per screen, scroll / swipe / ↑↓ to move, the visible clip plays.
 * Opened from the Home row (?id=&f= picks the starting clip) or on its own at /shorts.
 */
export default function ShortsPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { shorts, loading, done, error } = useShorts();
  const feed = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);

  // jump to the clip we were opened on (loading it first if the feed doesn't have it yet)
  useEffect(() => {
    let alive = true;
    const id = params.get('id');
    const start = id ? ensureShort(id, params.get('f') ?? undefined) : Promise.resolve(0);
    start
      .catch(() => 0)
      .then((i) => {
        if (!alive) return;
        setActive(i);
        setReady(true);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!shorts.length && !loading && !done && !error) loadMoreShorts();
  }, [shorts.length, loading, done, error]);

  // keep a few clips ahead loaded
  useEffect(() => {
    if (ready && active >= shorts.length - 3 && !loading && !done && !error) loadMoreShorts();
  }, [ready, active, shorts.length, loading, done, error]);

  const slide = (i: number) => feed.current?.querySelectorAll('.short-slide')[i];

  // once the slides exist, jump to the starting clip (before the observer below starts watching)
  useEffect(() => {
    if (ready) slide(active)?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // the slide that fills most of the screen is the active one
  useEffect(() => {
    const root = feed.current;
    if (!root || !ready) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('.short-slide').forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [ready, shorts.length]);

  const go = (delta: number) => {
    const i = Math.min(Math.max(active + delta, 0), shorts.length - 1);
    slide(i)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); go(-1); }
      else if (e.key === 'm') setMuted((m) => !m);
      else if (e.key === 'Escape') navigate(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <main className="shorts-page">
      <div className="shorts-top">
        <button className="btn ghost" onClick={() => navigate(-1)}>‹ Back</button>
        <button className="btn ghost" onClick={() => setMuted((m) => !m)} title="Mute (M)">{muted ? '🔇' : '🔊'}</button>
      </div>
      <div className="shorts-feed" ref={feed}>
        {ready && shorts.map((s, i) => (
          <ShortSlide key={s.key} short={s} index={i} active={i === active} near={Math.abs(i - active) <= 1} muted={muted} />
        ))}
        {(!ready || loading) && <div className="shorts-status">Loading shorts…</div>}
        {error && <div className="shorts-status">Couldn't load more shorts. <button className="btn small" onClick={loadMoreShorts}>Retry</button></div>}
        {ready && done && !shorts.length && <div className="shorts-status">No shorts found.</div>}
      </div>
      <div className="shorts-nav">
        <button className="btn icon" onClick={() => go(-1)} disabled={active === 0} aria-label="Previous">↑</button>
        <button className="btn icon" onClick={() => go(1)} disabled={active >= shorts.length - 1} aria-label="Next">↓</button>
      </div>
    </main>
  );
}

function ShortSlide({ short, index, active, near, muted }: { short: Short; index: number; active: boolean; near: boolean; muted: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  useWatchTime(ref, short.subjects, short.key);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (active) {
      v.currentTime = 0;
      v.play().then(() => setPaused(false), () => setPaused(true));
    } else {
      v.pause();
    }
  }, [active]);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().then(() => setPaused(false), () => undefined);
    else { v.pause(); setPaused(true); }
  };

  return (
    <section className="short-slide" data-index={index}>
      <div className="short-frame">
        {/* only the current clip and its neighbours get a source, so scrolling stays light */}
        <video
          ref={ref}
          src={near ? short.video.url : undefined}
          preload={active ? 'auto' : 'metadata'}
          loop
          playsInline
          muted={muted}
          onClick={toggle}
          onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
        />
        {paused && active && <button className="short-play" onClick={toggle} aria-label="Play">▶</button>}
        <div className="short-info">
          <div className="short-title">{displayTitle(short.title)}</div>
          {short.creator && <div className="short-creator">{short.creator}</div>}
          <Link to={`/title/${encodeURIComponent(short.identifier)}`} className="short-more">Details ›</Link>
        </div>
        <div className="short-progress"><div style={{ width: `${progress * 100}%` }} /></div>
      </div>
    </section>
  );
}
