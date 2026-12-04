import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { thumbUrl } from '../api/archive';
import { ensureShort, loadMoreShorts, markWatched, useShorts, type Short } from '../api/shorts';
import { displayTitle } from '../api/titles';
import { useWatchTime } from '../store/interests';
import { library, useLibrary } from '../store/library';

/**
 * Full-screen vertical feed like TikTok / Reels: one clip per screen, the visible clip plays on a loop.
 * One scroll gesture, swipe, ↑/↓ or the side buttons moves exactly one clip.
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
  const [slow, setSlow] = useState(false);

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

  // keep several clips ahead loaded (the first ones arrive one by one)
  useEffect(() => {
    if (active >= shorts.length - 5 && !loading && !done) loadMoreShorts();
  }, [active, shorts.length, loading, done]);

  // tell the viewer when archive.org is being slow, instead of a spinner forever
  useEffect(() => {
    if (shorts.length) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [shorts.length]);

  const slide = (i: number) => feed.current?.querySelectorAll('.short-slide[data-index]')[i];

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
    root.querySelectorAll('.short-slide[data-index]').forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [ready, shorts.length]);

  const go = (delta: number) => {
    const i = Math.min(Math.max(active + delta, 0), shorts.length - 1);
    if (i !== active) slide(i)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const goRef = useRef(go);
  goRef.current = go;

  // one wheel / trackpad gesture = one clip (a trackpad flick otherwise skips several)
  useEffect(() => {
    const root = feed.current;
    if (!root) return;
    let lockedUntil = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (Math.abs(e.deltaY) < 12 || Date.now() < lockedUntil) {
        if (Math.abs(e.deltaY) >= 12) lockedUntil = Date.now() + 450; // still the same gesture: keep it locked
        return;
      }
      lockedUntil = Date.now() + 700;
      goRef.current(e.deltaY > 0 ? 1 : -1);
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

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

  const showSlides = ready && shorts.length > 0;
  return (
    <main className="shorts-page">
      <div className="shorts-top">
        <button className="btn ghost" onClick={() => navigate(-1)}>‹ Back</button>
      </div>
      <div className="shorts-feed" ref={feed}>
        {showSlides &&
          shorts.map((s, i) => (
            <ShortSlide
              key={s.key}
              short={s}
              index={i}
              active={i === active}
              // the clip on screen and the next one load fully; the ones around them just get ready
              load={i === active || i === active + 1 ? 'auto' : i >= active - 1 && i <= active + 2 ? 'metadata' : undefined}
              muted={muted}
              onToggleMute={() => setMuted((m) => !m)}
            />
          ))}
        {!showSlides && (
          <section className="short-slide">
            <div className="short-frame short-placeholder">
              {error ? (
                <div className="shorts-msg">
                  {error}
                  <button className="btn small" onClick={() => loadMoreShorts()}>Try again</button>
                </div>
              ) : done ? (
                <div className="shorts-msg">No shorts found.</div>
              ) : (
                <div className="shorts-msg">
                  <div className="spinner" />
                  {slow ? 'archive.org is slow right now. Still looking…' : 'Finding shorts…'}
                </div>
              )}
            </div>
          </section>
        )}
        {showSlides && loading && active >= shorts.length - 1 && (
          <section className="short-slide"><div className="short-frame short-placeholder"><div className="spinner" /></div></section>
        )}
      </div>
      <div className="shorts-nav">
        <button className="btn icon" onClick={() => go(-1)} disabled={active === 0} aria-label="Previous (↑)">↑</button>
        <button className="btn icon" onClick={() => go(1)} disabled={active >= shorts.length - 1} aria-label="Next (↓)">↓</button>
      </div>
    </main>
  );
}

function ShortSlide({
  short, index, active, load, muted, onToggleMute,
}: { short: Short; index: number; active: boolean; load?: 'auto' | 'metadata'; muted: boolean; onToggleMute: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [progress, setProgress] = useState(0);
  const inList = useLibrary((s) => !!s.myList[short.identifier]);
  useWatchTime(ref, short.subjects, short.key);

  // play when on screen; count it as seen after a couple of seconds
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!active) {
      v.pause();
      return;
    }
    v.currentTime = 0;
    v.play().then(() => setPaused(false), () => setPaused(true));
    const seen = setTimeout(() => markWatched(short.key), 2000);
    return () => clearTimeout(seen);
  }, [active, short.key]);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().then(() => setPaused(false), () => undefined);
    else { v.pause(); setPaused(true); }
  };

  const seek = (e: MouseEvent<HTMLDivElement>) => {
    const v = ref.current;
    if (!v?.duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    v.currentTime = ((e.clientX - r.left) / r.width) * v.duration;
  };

  return (
    <section className="short-slide" data-index={index}>
      <div className="short-backdrop" style={{ backgroundImage: `url(${thumbUrl(short.identifier)})` }} />
      <div className="short-stage">
        <div className="short-frame">
          {/* only clips near the screen get a source, so scrolling stays light */}
          <video
            ref={ref}
            src={load ? short.video.url : undefined}
            poster={thumbUrl(short.identifier)}
            preload={load ?? 'none'}
            loop
            playsInline
            muted={muted}
            onClick={toggle}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onCanPlay={() => setBuffering(false)}
            onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
          />
          {active && buffering && !paused && <div className="spinner short-spinner" />}
          {paused && active && <button className="short-play" onClick={toggle} aria-label="Play">▶</button>}
          <div className="short-info">
            <div className="short-title">{displayTitle(short.title)}</div>
            {short.creator && <div className="short-creator">{short.creator}</div>}
          </div>
          <div className="short-progress" onClick={seek}><div style={{ width: `${progress * 100}%` }} /></div>
        </div>
        <div className="short-actions">
          <button
            className={`short-action ${inList ? 'on' : ''}`}
            onClick={() => library.toggleMyList({ identifier: short.identifier, title: short.title })}
            aria-label={inList ? 'Remove from My List' : 'Add to My List'}
          >
            <span>{inList ? '♥' : '♡'}</span>
            <small>{inList ? 'Saved' : 'Save'}</small>
          </button>
          <button className="short-action" onClick={onToggleMute} aria-label={muted ? 'Unmute (M)' : 'Mute (M)'}>
            <span>{muted ? '🔇' : '🔊'}</span>
            <small>{muted ? 'Muted' : 'Sound'}</small>
          </button>
          <Link className="short-action" to={`/title/${encodeURIComponent(short.identifier)}`} aria-label="Details">
            <span>ⓘ</span>
            <small>Details</small>
          </Link>
        </div>
      </div>
    </section>
  );
}
