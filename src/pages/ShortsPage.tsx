import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { itemPageUrl, thumbUrl } from '../api/archive';
import { ensureShort, isLandscape, loadMoreShorts, markWatched, pruneUnwanted, setShortsPlayhead, shortSignals, useShorts, type Short } from '../api/shorts';
import { displayTitle } from '../api/titles';
import { interests, useInterests, useWatchTime, type Reaction } from '../store/interests';
import CommentsPanel from '../components/CommentsPanel';
import { useReviews } from '../api/reviews';
import { library, useLibrary } from '../store/library';
import Icon from '../components/Icon';

// kept across visits, like the feed itself
let mutedPref = false;
let hintShown = false; // "turn on recommendations" tip, once per app run
let lastClip: { id: string; f: string } | undefined; // where you were, for coming back to the tab

/**
 * The Shorts tab, like instagram.com/reels: you land straight on a clip that plays on a loop, and scroll
 * down for the next. One scroll gesture, swipe, ↑/↓ or the side buttons moves exactly one clip.
 * ?id=&f= picks the clip; without it the tab resumes where you left off.
 */
export default function ShortsPage() {
  const [params, setParams] = useSearchParams();
  const { shorts, loading, done, error } = useShorts();
  const feed = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [muted, setMutedState] = useState(mutedPref);
  const setMuted = (f: (m: boolean) => boolean) =>
    setMutedState((m) => {
      mutedPref = f(m);
      return mutedPref;
    });
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [hint, setHint] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);

  // like / dislike: shape what comes next (with recommendations on); a dislike also skips ahead
  const react = (s: Short, index: number, r: Reaction | undefined) => {
    interests.react(s.key, shortSignals(s), r);
    if (r && !interests.get().enabled && !hintShown) {
      hintShown = true;
      setHint(true);
    }
    if (r === 'dislike') {
      pruneUnwanted(index);
      setTimeout(() => goRef.current(1), 350);
    }
  };

  // jump to the clip we were opened on (loading it first if the feed doesn't have it yet)
  useEffect(() => {
    let alive = true;
    const id = params.get('id') ?? lastClip?.id;
    const f = params.get('id') ? params.get('f') ?? undefined : lastClip?.f;
    const start = id ? ensureShort(id, f) : Promise.resolve(0);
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

  // keep the current clip in the address, so coming back from Details (or anywhere) lands on it again
  const current = shorts[active];
  useEffect(() => {
    if (!ready || !current) return;
    lastClip = { id: current.identifier, f: current.video.file };
    if (params.get('id') === current.identifier && params.get('f') === current.video.file) return;
    setParams({ id: current.identifier, f: current.video.file }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, current?.key]);

  // always fetch fresh clips on open, even when last visit's leftovers fill the start of the feed
  useEffect(() => {
    loadMoreShorts();
  }, []);

  useEffect(() => setShortsPlayhead(active), [active]);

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

  const anim = useRef<{ target: number } | undefined>(undefined);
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
        // while scrolling to a clip, it becomes active when it lands (see below), not half-way
        if (anim.current) return;
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('.short-slide[data-index]').forEach((c) => io.observe(c));
    return () => io.disconnect();
  }, [ready, shorts.length]);

  // Moving one clip uses the browser's smooth scrolling (it runs off the main thread). The next clip starts
  // when the scroll lands rather than half-way, so starting a video doesn't stutter the animation.
  const go = (delta: number) => {
    const from = anim.current?.target ?? active;
    const i = Math.min(Math.max(from + delta, 0), shorts.length - 1);
    if (i === from) return;
    anim.current = { target: i };
    slide(i)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  // the landing point, after our own scroll or a swipe
  useEffect(() => {
    const root = feed.current;
    if (!root || !ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const land = () => {
      clearTimeout(timer);
      const h = (slide(0) as HTMLElement | undefined)?.offsetHeight;
      if (h) setActive(Math.round(root.scrollTop / h));
      anim.current = undefined;
    };
    // browsers without a scrollend event: land once scrolling has been quiet for a moment
    const onScroll = () => {
      if ('onscrollend' in window) return;
      clearTimeout(timer);
      timer = setTimeout(land, 120);
    };
    root.addEventListener('scrollend', land);
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      root.removeEventListener('scrollend', land);
      root.removeEventListener('scroll', onScroll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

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
      if (document.fullscreenElement) return; // the fullscreen video handles its own keys; Esc just exits it
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return; // typing in the search box
      if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); go(1); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); go(-1); }
      else if (e.key === 'm') setMuted((m) => !m);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const showSlides = ready && shorts.length > 0;
  return (
    <main className={`shorts-page ${commentsOpen && current ? 'with-comments' : ''}`}>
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
              onReact={(r) => react(s, i, r)}
              onComments={() => setCommentsOpen((o) => !o)}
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
      {hint && (
        <div className="shorts-hint">
          Likes and dislikes only change your feed with recommendations on.
          <button className="btn small primary" onClick={() => { interests.setEnabled(true); setHint(false); }}>Turn on</button>
          <button className="btn small ghost" onClick={() => setHint(false)}>Not now</button>
        </div>
      )}
      {commentsOpen && current && (
        <CommentsPanel identifier={current.identifier} title={current.title} onClose={() => setCommentsOpen(false)} />
      )}
      <div className="shorts-nav">
        <button className="btn icon" onClick={() => go(-1)} disabled={active === 0} aria-label="Previous (↑)"><Icon name="chevronUp" size={22} /></button>
        <button className="btn icon" onClick={() => go(1)} disabled={active >= shorts.length - 1} aria-label="Next (↓)"><Icon name="chevronDown" size={22} /></button>
      </div>
    </main>
  );
}

function ShortSlide({
  short, index, active, load, muted, onToggleMute, onReact, onComments,
}: {
  short: Short;
  index: number;
  active: boolean;
  load?: 'auto' | 'metadata';
  muted: boolean;
  onToggleMute: () => void;
  onReact: (r: Reaction | undefined) => void;
  onComments: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const landscape = isLandscape(short.video);
  const inList = useLibrary((s) => !!s.myList[short.identifier]);
  const reaction = useInterests().reactions[short.key];
  const sig = useMemo(() => shortSignals(short), [short]);
  useWatchTime(ref, sig, short.key);
  const comments = useReviews(load ? short.identifier : undefined).reviews; // only for clips near the screen
  const [copied, setCopied] = useState(false);
  // the clip's archive.org page: the one link that opens for anyone, with or without Matinee
  const copyLink = () =>
    navigator.clipboard.writeText(itemPageUrl(short.identifier)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, () => undefined);

  // play when on screen; count it as seen after a couple of seconds
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (!active) {
      v.pause();
      if (document.fullscreenElement === v) document.exitFullscreen().catch(() => undefined);
      return;
    }
    v.currentTime = 0;
    v.play().then(() => setPaused(false), () => setPaused(true));
    // shown at all = don't show again, and one impression for its signals
    const seen = setTimeout(() => {
      markWatched(short.key);
      interests.impression(sig);
    }, 600);
    // swiped away within 2 s (and not liked) = a small minus (watching to the end is counted by useWatchTime)
    const shownAt = Date.now();
    return () => {
      clearTimeout(seen);
      if (Date.now() - shownAt < 2000 && !interests.get().reactions[short.key]) interests.skipped(sig);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, short.key]);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().then(() => setPaused(false), () => undefined);
    else { v.pause(); setPaused(true); }
  };

  // temporary fullscreen for landscape clips, like Reels; Esc or the button in the player leaves it
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const enterFullscreen = () => ref.current?.requestFullscreen().catch(() => undefined);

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
        <div className={`short-frame ${landscape ? 'landscape' : ''}`}>
          {/* blurred copy fills the space around clips that aren't 9:16 (landscape ones especially) */}
          <div className="short-frame-blur" style={{ backgroundImage: `url(${thumbUrl(short.identifier)})` }} />
          {/* only clips near the screen get a source, so scrolling stays light */}
          <video
            ref={ref}
            src={load ? short.video.url : undefined}
            poster={thumbUrl(short.identifier)}
            preload={load ?? 'none'}
            loop
            playsInline
            controls={fullscreen}
            muted={muted}
            onClick={fullscreen ? undefined : toggle} // in fullscreen the native controls handle clicks
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onCanPlay={() => setBuffering(false)}
            onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
          />
          {active && buffering && !paused && <div className="spinner short-spinner" />}
          {paused && active && <button className="short-play" onClick={toggle} aria-label="Play"><Icon name="play" size={34} /></button>}
          <div className="short-info">
            <div className="short-title">{displayTitle(short.title)}</div>
            {short.creator && <div className="short-creator">{short.creator}</div>}
          </div>
          {landscape && (
            <button className="short-fullscreen" onClick={enterFullscreen} aria-label="Fullscreen" title="Fullscreen">
              <Icon name="maximize" />
            </button>
          )}
          <div className="short-progress" onClick={seek}><div style={{ width: `${progress * 100}%` }} /></div>
        </div>
        <div className="short-actions">
          <button
            className={`short-action ${reaction === 'like' ? 'on like' : ''}`}
            onClick={() => onReact(reaction === 'like' ? undefined : 'like')}
            aria-label={reaction === 'like' ? 'Remove like' : 'Like: more like this'}
            title="More like this"
          >
            <span><Icon name="heart" size={24} filled={reaction === 'like'} /></span>
            <small>Like</small>
          </button>
          <button
            className={`short-action ${reaction === 'dislike' ? 'on dislike' : ''}`}
            onClick={() => onReact(reaction === 'dislike' ? undefined : 'dislike')}
            aria-label={reaction === 'dislike' ? 'Remove dislike' : 'Dislike: less like this'}
            title="Less like this"
          >
            <span><Icon name="thumbUp" className="flip" size={22} filled={reaction === 'dislike'} /></span>
            <small>Dislike</small>
          </button>
          <button
            className={`short-action ${inList ? 'on save' : ''}`}
            onClick={() => library.toggleMyList({ identifier: short.identifier, title: short.title })}
            aria-label={inList ? 'Remove from My List' : 'Save to My List'}
          >
            <span><Icon name="bookmark" size={22} filled={inList} /></span>
            <small>{inList ? 'Saved' : 'Save'}</small>
          </button>
          <button className="short-action" onClick={onToggleMute} aria-label={muted ? 'Unmute (M)' : 'Mute (M)'}>
            <span><Icon name={muted ? 'volumeOff' : 'volume'} size={22} /></span>
            <small>{muted ? 'Muted' : 'Sound'}</small>
          </button>
          <button className="short-action" onClick={onComments} aria-label="Comments">
            <span><Icon name="comment" size={22} /></span>
            <small>{comments ? comments.length : '…'}</small>
          </button>
          <button className={`short-action ${copied ? 'on save' : ''}`} onClick={copyLink} aria-label="Copy link" title="Copy the archive.org link">
            <span><Icon name={copied ? 'check' : 'link'} size={22} /></span>
            <small>{copied ? 'Copied' : 'Link'}</small>
          </button>
          <Link className="short-action" to={`/title/${encodeURIComponent(short.identifier)}`} aria-label="Details">
            <span><Icon name="info" size={22} /></span>
            <small>Details</small>
          </Link>
        </div>
      </div>
    </section>
  );
}
