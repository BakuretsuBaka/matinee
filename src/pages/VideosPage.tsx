// "For you" (its own nav tab; "Recommended for you" on TV links here too), like YouTube's home page: no categories or rows, just one endless grid of videos from
// anywhere on archive.org that the app thinks you'd like. Each page of the feed mixes
//  - popular videos (a random page of all-time or this-week popularity, leaning towards the top),
//  - with recommendations on, videos matching a weighted-random handful of your tags (and twice as many),
// then shuffles them, with popular videos and good matches for you more likely to come first.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { loadMoreShorts, useShorts } from '../api/shorts';
import { library, useLibrary } from '../store/library';
import { PLAYABLE_QUERY, search, thumbUrl, type SearchItem, type SortKey } from '../api/archive';
import { displayTitle } from '../api/titles';
import { formatViews, timeAgo } from '../hooks';
import { interests, isUnwanted, likeBoost, sampleTags, signals, tagQuery, topTags, useInterests } from '../store/interests';
import Icon from '../components/Icon';
import { Stars } from '../components/ItemStats';
import { UploaderText } from '../components/UploaderLink';
import LengthBadge from '../components/LengthBadge';
import AddToMenu from '../components/AddToMenu';
import { usePlaylistStore } from '../store/playlists';

/** Every video the app can actually play (search() also leaves out restricted items). */
export const VIDEOS_BASE = `mediatype:movies AND ${PLAYABLE_QUERY}`;

export const quote = (s: string) => `"${s.replace(/["\\]/g, ' ')}"`;

const itemSignals = (i: SearchItem) => signals(i.subject, i.creator, i.collection);

// How often each video has been in front of you in this feed (on this computer), so the feed keeps moving
// like YouTube's: a video you scrolled past gets one more chance another day, then it's left out; one you
// opened isn't suggested again.
const SHOWN_KEY = 'matinee.feed.shown.v1';
const SHOWN_MAX = 5000;
const shown: Record<string, number> = (() => {
  try {
    return JSON.parse(localStorage.getItem(SHOWN_KEY) ?? '{}');
  } catch {
    return {};
  }
})();
let shownTimer: ReturnType<typeof setTimeout> | undefined;
export function markShown(id: string, times = 1) {
  const before = shown[id] ?? 0;
  delete shown[id]; // re-insert, so the newest entries are the ones kept
  shown[id] = before + times;
  clearTimeout(shownTimer);
  shownTimer = setTimeout(() => {
    const keys = Object.keys(shown);
    keys.slice(0, Math.max(0, keys.length - SHOWN_MAX)).forEach((k) => delete shown[k]);
    try {
      localStorage.setItem(SHOWN_KEY, JSON.stringify(shown));
    } catch {}
  }, 2000);
}
const wornOut = (id: string) => (shown[id] ?? 0) >= 2;

const randomInt = (n: number) => Math.floor(Math.random() * n);
/** A page number from 1 to max, mostly near the top (the most popular), sometimes deep. */
const topHeavyPage = (max: number) => 1 + Math.floor(Math.random() ** 2 * max);

/** One page of the feed: popular videos and, if you have favourite tags, matches for you, in a weighted shuffle. */
async function feedPage(personal: boolean): Promise<SearchItem[]> {
  const popularSort: SortKey = Math.random() < 0.5 ? 'week desc' : 'downloads desc';
  const tags = personal ? tagQuery(sampleTags(4)) : undefined;
  const [popular, mine] = await Promise.all([
    search({ query: VIDEOS_BASE, sort: popularSort, rows: tags ? 8 : 24, page: topHeavyPage(popularSort === 'week desc' ? 30 : 120) }),
    tags
      ? search({ query: `${VIDEOS_BASE} AND ${tags}`, sort: (['downloads desc', 'week desc', 'addeddate desc'] as SortKey[])[randomInt(3)], rows: 16, page: topHeavyPage(10) })
      : undefined,
  ]);
  const items = [...popular.items, ...(mine?.items ?? [])];
  // weighted shuffle (Efraimidis–Spirakis): bigger weight, earlier on average, but never a fixed order
  const weight = (i: SearchItem) => (1 + Math.log10(1 + (i.downloads ?? 0)) / 3) * likeBoost(itemSignals(i));
  return items
    .map((i) => ({ i, k: Math.random() ** (1 / weight(i)) }))
    .sort((a, b) => b.k - a.k)
    .map((x) => x.i);
}

export default function VideosPage() {
  const interestState = useInterests();
  const myTags = useMemo(() => topTags(interestState, 8), [interestState.enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  const personal = myTags.length > 0;
  const load = useMemo(() => () => feedPage(personal), [personal]);

  return (
    <main className="page videos-page">
      <Guide tags={myTags} />
      <div className="videos-main">
        <h1 className="videos-head">For you</h1>
        {!interestState.enabled && (
          <p className="setting-hint">
            These are popular videos picked at random. Turn on recommendations in <Link className="link" to="/settings">Settings</Link> and
            this feed adapts to what you watch (it learns on this computer only).
          </p>
        )}
        <VideoGrid key={String(personal)} load={load} feed />
      </div>
    </main>
  );
}

/** YouTube's left "guide": where to go, then your topics. */
function Guide({ tags }: { tags: { key: string; label: string }[] }) {
  const saved = useLibrary((s) => Object.keys(s.myList).length);
  const watching = useLibrary((s) => Object.keys(s.progress).length);
  const playlistCount = Object.keys(usePlaylistStore((s) => s.lists)).length;
  return (
    <nav className="yt-guide">
      <NavLink to="/videos" end><Icon name="sparkle" size={20} />For you</NavLink>
      <NavLink to="/tv"><Icon name="tv" size={20} />TV</NavLink>
      <NavLink to="/shorts"><Icon name="shorts" size={20} />Shorts</NavLink>
      <hr />
      <div className="yt-guide-head">You</div>
      <NavLink to="/my-list"><Icon name="bookmark" size={20} />Saved{saved ? <em>{saved}</em> : null}</NavLink>
      <NavLink to="/playlists"><Icon name="list" size={20} />Playlists{playlistCount ? <em>{playlistCount}</em> : null}</NavLink>
      <NavLink to="/history"><Icon name="history" size={20} />History</NavLink>
      <Link to="/tv"><Icon name="play" size={20} />Continue watching{watching ? <em>{watching}</em> : null}</Link>
      <NavLink to="/settings"><Icon name="settings" size={20} />Settings</NavLink>
      {tags.length > 0 && (
        <>
          <hr />
          <div className="yt-guide-head">Your topics</div>
          {tags.map((t) => (
            <Link key={t.key} to={`/search?q=${encodeURIComponent(t.label)}`}>
              <span className="yt-hash">#</span>{t.label}
            </Link>
          ))}
        </>
      )}
    </nav>
  );
}

const SHELF_AFTER = 8; // YouTube puts its Shorts shelf after the first two rows or so

/** A shelf of vertical Shorts cards inside the video grid; each opens the Shorts feed on that clip. */
function ShortsShelf() {
  const { shorts, loading } = useShorts();
  useEffect(() => {
    if (shorts.length < 6 && !loading) loadMoreShorts();
  }, [shorts.length, loading]);
  if (!shorts.length && !loading) return null;
  return (
    <section className="yt-shorts-shelf">
      <h2><Icon name="shorts" size={24} /> Shorts</h2>
      <div className="yt-shorts-row">
        {shorts.slice(0, 6).map((s) => (
          <Link key={s.key} className="yt-short-card" to={`/shorts?id=${encodeURIComponent(s.identifier)}&f=${encodeURIComponent(s.video.file)}`} title={s.title}>
            <div className="yt-short-thumb"><img src={thumbUrl(s.identifier)} alt="" loading="lazy" /></div>
            <div className="video-title">{displayTitle(s.title)}</div>
          </Link>
        ))}
        {!shorts.length && Array.from({ length: 6 }, (_, i) => <div key={i} className="yt-short-thumb skeleton" />)}
      </div>
    </section>
  );
}

/**
 * Grid of 16:9 video cards that loads more as you scroll.
 * @param feed the For you feed: leaves out what you've already seen or are watching, adds a Shorts shelf and
 *   counts what's on screen as impressions
 */
export function VideoGrid({ load, feed = false }: { load: (page: number) => Promise<SearchItem[]>; feed?: boolean }) {
  const [items, setItems] = useState<SearchItem[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [end, setEnd] = useState(false);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    load(page)
      .then((got) => {
        if (!alive) return;
        if (!got.length) setEnd(true);
        setItems((prev) => {
          const seen = new Set(prev.map((i) => i.identifier));
          const progress = library.get().progress;
          return [
            ...prev,
            ...got.filter(
              (i) =>
                !seen.has(i.identifier) &&
                !(feed && (wornOut(i.identifier) || progress[i.identifier] || isUnwanted(i.identifier, itemSignals(i)))),
            ),
          ];
        });
      })
      .catch((e) => alive && setError(String(e?.message ?? e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [load, page, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = sentinel.current;
    if (!el || loading || end || error || page >= 40) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setPage((p) => p + 1), { rootMargin: '900px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loading, end, error, page, items.length]);

  return (
    <>
      <div className="video-grid">
        {items.map((it, i) => (
          <Fragment key={it.identifier}>
            {feed && i === SHELF_AFTER && <ShortsShelf />}
            <VideoCard item={it} track={feed} />
          </Fragment>
        ))}
        {loading && Array.from({ length: 8 }, (_, i) => <div key={`s${i}`} className="video-card skeleton-card"><div className="video-thumb skeleton" /></div>)}
      </div>
      {error && (
        <div className="empty-state">
          <h2>archive.org didn't answer</h2>
          <p>{error}</p>
          <button className="btn" onClick={() => { setError(undefined); setAttempt((a) => a + 1); }}>Try again</button>
        </div>
      )}
      {end && !items.length && !loading && <div className="empty-state"><h2>Nothing here yet</h2></div>}
      <div ref={sentinel} />
    </>
  );
}

export function VideoCard({ item, compact = false, track = false, href }: { item: SearchItem; compact?: boolean; track?: boolean; href?: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  // a card that stayed (mostly) on screen for a second counts as a light impression: scrolling past
  // things without opening them slowly teaches the feed what you don't go for
  useEffect(() => {
    const el = ref.current;
    if (!track || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        clearTimeout(timer);
        if (e.isIntersecting)
          timer = setTimeout(() => {
            io.disconnect();
            markShown(item.identifier);
            interests.impression(itemSignals(item), 0.35);
          }, 1000);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [track, item]);
  return (
    <Link ref={ref} to={href ?? `/v/${encodeURIComponent(item.identifier)}`} className={`video-card ${compact ? 'compact' : ''}`} title={item.title}>
      <div className="video-thumb">
        <img src={thumbUrl(item.identifier)} alt="" loading="lazy" />
        <LengthBadge id={item.identifier} runtime={item.runtime} />
        <AddToMenu className="card-more" item={{ identifier: item.identifier, title: item.title, creator: item.creator || item.publisher }} />
      </div>
      <div className="video-info">
        <div className="video-meta">
          <div className="video-title">{displayTitle(item.title)}</div>
          {item.creator || item.publisher ? <div className="video-by">{item.creator || item.publisher}</div> : <UploaderText id={item.identifier} />}
          <div className="video-by">
            {formatViews(item.downloads)}
            {item.addeddate ? ` · ${timeAgo(item.addeddate)}` : ''}
          </div>
          {item.rating ? (
            <div className="video-by card-rating" title={`Average rating ${item.rating.toFixed(1)} out of 5`}>
              <Stars rating={item.rating} /> {item.rating.toFixed(1)}
            </div>
          ) : null}
        </div>
      </div>
    </Link>
  );
}
