// YouTube-style watch page for the Videos tab: player on the left with title, actions, description and
// comments underneath, "Up next" on the right.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getItem, itemPageUrl, search, subtitleText, thumbUrl } from '../api/archive';
import { displayTitle } from '../api/titles';
import { Comments } from '../components/CommentsPanel';
import UploaderLink from '../components/UploaderLink';
import { useReviews } from '../api/reviews';
import { usePresence } from '../api/presence';
import { formatDuration, formatViews, timeAgo, useAsync } from '../hooks';
import { interests, isUnwanted, signals, useInterests, useWatchTime, type Reaction } from '../store/interests';
import { library, useLibrary } from '../store/library';
import { markShown, quote, VideoCard, VIDEOS_BASE } from './VideosPage';
import { useConverted } from '../api/transcode';
import ConvertedBar from '../components/ConvertedBar';
import TrackMenu from '../components/TrackMenu';
import { useCaptionTrack, useSubtitleCues, useTracks, type FileSub } from '../api/tracks';
import Icon from '../components/Icon';
import { openExternal } from '../platform';
import { nativePlayer } from '../android/native';
import { getPrefs, setPref, usePrefs } from '../store/prefs';
import AddToMenu from '../components/AddToMenu';
import NextUpOverlay from '../components/NextUpOverlay';
import { playback, markPlayed, useLoop, wasPlayed } from '../store/playback';
import { playlists, usePlaylistStore, watchUrl, type QueueItem } from '../store/playlists';
import type { SearchItem } from '../api/archive';
import ItemStats from '../components/ItemStats';

export default function VideoPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data: item, error, loading } = useAsync(() => getItem(id), [id]);
  // the metadata API has no view count; one tiny search gets it
  const { data: views } = useAsync(
    () => search({ query: `identifier:${quote(id)}`, rows: 1 }).then((r) => r.items[0]?.downloads),
    [id],
  );
  const ref = useRef<HTMLVideoElement>(null);
  const inList = useLibrary((s) => !!s.myList[id]);
  const reaction = useInterests().reactions[id];
  const reviewCount = useReviews(id).reviews?.length;
  const [moreText, setMoreText] = useState(false);
  const [copied, setCopied] = useState(false);

  const video = item?.videos.find((v) => v.file === params.get('f')) ?? item?.videos[0];
  const by = item?.creator || item?.publisher;
  const sig = useMemo(() => (item ? signals(item.subjects, item.creator, item.collections) : undefined), [item]);
  // opening a video is an impression too; how long you then watch it is the engagement
  useEffect(() => {
    if (sig) interests.impression(sig);
    markShown(id, 2); // opened: don't suggest it again in For you
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  // formats Chromium can't play are converted as they play, starting where you left off
  const saved = library.get().progress[id];
  const resumeAt = saved && video && saved.file === video.file && saved.position < saved.duration - 10 ? saved.position : 0;
  // audio tracks and subtitles (other than the first audio track, these play the original, converted)
  const fileSubs = useMemo<FileSub[]>(
    () => (video?.subtitles ?? []).map((s) => ({ label: s.label, lang: s.lang, text: () => subtitleText(s.url) })),
    [video],
  );
  const tracks = useTracks(video, fileSubs);
  const converted = useConverted(ref, video, undefined, resumeAt, tracks.convert);
  const src = converted.active ? converted.src : video?.url;
  const cues = useSubtitleCues(tracks.sub, fileSubs, converted);
  useCaptionTrack(ref, cues, converted.offset, src, JSON.stringify(tracks.sub));
  useWatchTime(ref, sig, src);
  const presence = useMemo(() => (item ? { id, title: displayTitle(item.title), by } : undefined), [id, item, by]);
  usePresence(ref, presence, converted, src);

  // ---- what plays next: later parts of this item, the queue, the playlist you're in, then (with Autoplay) a suggestion ----
  const listId = params.get('list') ?? undefined;
  const liParam = Number(params.get('li'));
  const list = usePlaylistStore((s) => (listId ? s.lists[listId] : undefined));
  const queue = usePlaylistStore((s) => s.queue);
  const loop = useLoop();
  const autoplay = usePrefs().autoplay !== false;
  const upNext = useUpNextItems(id, item?.creator, item?.subjects);
  const [upcoming, setUpcoming] = useState<NextVideo>();
  // where you are in the playlist (a queued video played in between keeps the place it interrupted)
  const listPos = !list ? -1 : list.items[liParam]?.identifier === id ? liParam : list.items.findIndex((i) => i.identifier === id) >= 0 ? list.items.findIndex((i) => i.identifier === id) : Number.isInteger(liParam) ? liParam : -1;

  /** `auto`: asked because the video ended (then suggestions only follow when Autoplay is on). */
  const nextVideo = (auto: boolean): NextVideo | undefined => {
    const ctx = list ? { list: list.id, li: listPos } : undefined;
    if (item && video) {
      const i = item.videos.indexOf(video);
      const part = i >= 0 ? item.videos[i + 1] : undefined;
      if (part) {
        const q = new URLSearchParams(ctx ? { list: ctx.list, li: String(ctx.li) } : {});
        q.set('f', part.file);
        return { id, title: part.title, href: `/v/${encodeURIComponent(id)}?${q}`, why: 'Next part', part: true };
      }
    }
    const q = queue.find((i) => i.identifier !== id);
    if (q) return { id: q.identifier, title: q.title, href: watchUrl(q.identifier, ctx), why: 'Next in your queue', fromQueue: true };
    if (list) {
      const at = listPos + 1;
      const pick = (n: number, why: string): NextVideo | undefined => {
        const it = list.items[n];
        return it && { id: it.identifier, title: it.title, href: watchUrl(it.identifier, { list: list.id, li: n }), why };
      };
      if (at < list.items.length) return pick(at, `Next in ${list.name}`);
      return loop === 'all' && list.items.length ? pick(0, `${list.name} starts over`) : undefined;
    }
    if (auto && !autoplay) return undefined;
    const s = upNext.data?.id === id ? upNext.data.items.find((i) => !wasPlayed(i.identifier)) : undefined;
    return s && { id: s.identifier, title: s.title, href: watchUrl(s.identifier), why: 'Up next' };
  };
  const goNext = (n: NextVideo) => {
    if (n.fromQueue) playlists.unqueue(n.id);
    setUpcoming(undefined);
    navigate(n.href, n.part ? { replace: true } : undefined);
  };
  const latest = useRef({ loop, nextVideo, converted });
  latest.current = { loop, nextVideo, converted };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onEnded = () => {
      const { loop, nextVideo, converted } = latest.current;
      // the converter's stream can stop short of the real end
      if (converted.active && converted.duration && converted.offset + el.currentTime < converted.duration - 5) return;
      if (loop === 'one') {
        if (converted.active) converted.seek(0);
        else {
          el.currentTime = 0;
          void el.play();
        }
        return;
      }
      setUpcoming(nextVideo(true));
    };
    el.addEventListener('ended', onEnded);
    return () => el.removeEventListener('ended', onEnded);
  }, [src, id]);
  useEffect(() => {
    setUpcoming(undefined);
    markPlayed(id);
  }, [id, video?.file]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // "loop this video" ends with the video; "loop the playlist" needs a playlist
    const l = playback.loop();
    if (l === 'one' || (l === 'all' && !listId)) playback.setLoop('off');
  }, [id, listId]);
  const cycleLoop = () => playback.setLoop(loop === 'off' ? 'one' : loop === 'one' && list ? 'all' : 'off');

  // Android: formats the WebView can't play (or a video that fails in it), and the dubs / subtitles of an
  // uploaded original, play in the native (Media3) player
  const [webFailed, setWebFailed] = useState<string>();
  const [nativeError, setNativeError] = useState<string>();
  useEffect(() => {
    setWebFailed(undefined);
    setNativeError(undefined);
  }, [id, video?.file]);
  const nativeOnly = !!nativePlayer && !!video?.transcode;
  const playNative = async (useSource: boolean) => {
    if (!nativePlayer || !item || !video) return;
    const el = ref.current;
    const startAt = el && el.currentTime > 1 ? el.currentTime : resumeAt;
    el?.pause();
    setNativeError(undefined);
    const prefs = getPrefs();
    try {
      const r = await nativePlayer.play({
        url: useSource && video.source ? video.source : video.url,
        title: displayTitle(item.title),
        startAt,
        audioLang: prefs.audioLang,
        subLang: prefs.subLang,
        subtitles: video.subtitles.map((s) => ({ url: s.url, lang: s.lang, label: s.label })),
      });
      if (r.duration > 0) library.saveProgress({ identifier: id, title: item.title, file: video.file, position: r.ended ? r.duration : r.position, duration: r.duration });
      if (r.error) throw new Error(r.error);
      if (el && r.position > 0 && !r.ended) el.currentTime = r.position;
    } catch (e) {
      setNativeError(`The Android player couldn't play this video: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    if (!item) return;
    document.title = `${displayTitle(item.title)} · Matinee`;
    library.addHistory({ identifier: id, title: item.title, creator: item.creator, kind: 'video' });
  }, [item]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setMoreText(false);
    window.scrollTo(0, 0);
  }, [id]);

  // resume where you left off, and keep "Continue watching" on Home up to date
  useEffect(() => {
    const el = ref.current;
    if (!el || !item || !video) return;
    const saved = library.get().progress[id];
    const onMeta = () => {
      if (!converted.active && converted.handoff == null && saved?.file === video.file && saved.position < el.duration - 10) el.currentTime = saved.position;
    };
    let lastSave = 0;
    const save = () => {
      const duration = converted.active ? converted.duration : el.duration;
      if (!duration || !Number.isFinite(duration) || Date.now() - lastSave < 5000) return;
      lastSave = Date.now();
      const position = (converted.active ? converted.offset : 0) + el.currentTime;
      library.saveProgress({ identifier: id, title: item.title, file: video.file, position, duration });
    };
    el.addEventListener('loadedmetadata', onMeta, { once: true });
    el.addEventListener('timeupdate', save);
    el.addEventListener('pause', save);
    return () => {
      el.removeEventListener('loadedmetadata', onMeta);
      el.removeEventListener('timeupdate', save);
      el.removeEventListener('pause', save);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, item, video, src, converted.duration]);

  const react = (r: Reaction) => sig && interests.react(id, sig, reaction === r ? undefined : r);
  const copyLink = () =>
    navigator.clipboard.writeText(itemPageUrl(id)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }, () => undefined);

  if (error)
    return (
      <main className="page">
        <div className="empty-state">
          <Icon name="film" size={40} />
          <h2>This video isn't available</h2>
          <p>{error.message}</p>
          <div className="actions">
            <button className="btn" onClick={() => navigate(-1)}><Icon name="chevronLeft" /> Go back</button>
            <button className="btn ghost" onClick={() => openExternal(itemPageUrl(id))}>
              View on archive.org <Icon name="external" size={16} />
            </button>
          </div>
        </div>
      </main>
    );
  if (loading || !item) return <main className="page watch-yt"><div className="yt-player skeleton" /></main>;

  const date = item.addeddate ?? item.date;
  const description = item.description ?? '';
  const long = description.length > 280 || description.split('\n').length > 4;

  return (
    <main className="page watch-yt">
      <div className="yt-main">
        <div className="yt-player">
          {video && (nativeOnly || webFailed) ? (
            <div className="yt-noplay" style={{ backgroundImage: `linear-gradient(rgba(0,0,0,.6), rgba(0,0,0,.6)), url("${thumbUrl(id)}")`, backgroundSize: 'cover', backgroundPosition: 'center' }}>
              {(nativeError ?? webFailed) && <p>{nativeError ?? webFailed}</p>}
              <button className="btn primary" onClick={() => void playNative(!!video.source && !video.transcode)}>
                <Icon name="play" /> {nativeOnly ? 'Play' : 'Try the Android player'}
              </button>
            </div>
          ) : video ? (
            <>
              <video
                onError={nativePlayer ? () => setWebFailed('This video can’t be played here.') : undefined}
                ref={ref} key={src} src={src} className={converted.active ? 'converted' : undefined} poster={thumbUrl(id)} controls autoPlay playsInline />
              {converted.active && <ConvertedBar videoRef={ref} converted={converted} />}
              {upcoming && <NextUpOverlay id={upcoming.id} title={upcoming.title} why={upcoming.why} onPlay={() => goNext(upcoming)} onCancel={() => setUpcoming(undefined)} />}
            </>
          ) : (
            <div className="yt-noplay">
              <p>No browser-playable video in this item.</p>
              <button className="btn" onClick={() => openExternal(itemPageUrl(id))}>Open on archive.org <Icon name="external" size={16} /></button>
            </div>
          )}
        </div>

        <h1 className="yt-title" title={item.title}>{displayTitle(item.title)}</h1>
        <div className="yt-row">
          <div className="yt-channel">
            <div>
              <div className="yt-creator">
                {by ? <Link to={`/creator/${encodeURIComponent(by)}`}>{by}</Link> : null}
                <UploaderLink
                  id={id}
                  size={22}
                  label={by ? 'Uploaded by' : undefined}
                  className={by ? 'sub' : ''}
                  fallback={by ? null : 'Unknown uploader'}
                />
              </div>
              <div className="video-by">
                {views != null ? formatViews(views) : ''}
                {date ? `${views != null ? ' · ' : ''}${timeAgo(date)}` : ''}
              </div>
              <ItemStats id={id} ratings={item.reviews.filter((r) => r.stars).length} className="compact" hideViews />
            </div>
          </div>
          <div className="yt-actions">
            <span className="yt-pill">
              <button className={reaction === 'like' ? 'on' : ''} onClick={() => react('like')} title="Like (more like this)"><Icon name="thumbUp" filled={reaction === 'like'} /> Like</button>
              <button className={reaction === 'dislike' ? 'on' : ''} onClick={() => react('dislike')} title="Dislike (less like this)" aria-label="Dislike"><Icon name="thumbUp" className="flip" filled={reaction === 'dislike'} /></button>
            </span>
            <button className="yt-pill" onClick={() => library.toggleMyList({ identifier: id, title: item.title, year: item.year })}>
              <Icon name="bookmark" filled={inList} /> {inList ? 'Saved' : 'Save'}
            </button>
            <AddToMenu className="yt-pill" title="Play next, add to the queue or to a playlist" item={{ identifier: id, title: item.title, creator: by }}>
              <Icon name="playlistAdd" /> Add to
            </AddToMenu>
            <button
              className={`yt-pill ${loop !== 'off' ? 'on' : ''}`}
              onClick={cycleLoop}
              title={loop === 'off' ? 'Loop this video' : loop === 'one' ? (list ? 'Looping this video: click to loop the playlist' : 'Looping this video: click to stop') : 'Looping the playlist: click to stop'}
            >
              <Icon name={loop === 'one' ? 'loopOne' : 'loop'} /> {loop === 'off' ? 'Loop' : loop === 'one' ? 'Looping video' : 'Looping playlist'}
            </button>
            {(() => {
              const n = nextVideo(false);
              return n ? (
                <button className="yt-pill" onClick={() => goNext(n)} title={`${n.why}: ${displayTitle(n.title)}`}>
                  <Icon name="skipNext" /> Next
                </button>
              ) : null;
            })()}
            {nativePlayer && video?.source ? (
              <button className="yt-pill" onClick={() => void playNative(true)} title="Play the original in the Android player, with its audio tracks and subtitles">
                <Icon name="captions" /> Dub & subtitles
              </button>
            ) : (
              <TrackMenu tracks={tracks} className="yt-pill" converting={converted.active} />
            )}
            <button className="yt-pill" onClick={copyLink}><Icon name={copied ? 'check' : 'link'} /> {copied ? 'Copied' : 'Copy link'}</button>
            <Link className="yt-pill" to={`/title/${encodeURIComponent(id)}`}><Icon name="info" /> Details</Link>
          </div>
        </div>

        {item.videos.length > 1 && (
          <div className="chip-bar yt-parts">
            {item.videos.map((v, i) => (
              <button key={v.file} className={`chip ${v === video ? 'on' : ''}`} onClick={() => setParams({ f: v.file }, { replace: true })}>
                {i + 1}. {v.title}{v.durationSec ? ` · ${formatDuration(v.durationSec)}` : ''}
              </button>
            ))}
          </div>
        )}

        <div className={`yt-description ${moreText || !long ? 'open' : ''}`} onClick={() => long && setMoreText(true)}>
          {date && <strong>{date.slice(0, 10)}</strong>}
          {item.subjects.length > 0 && (
            <span className="yt-tags">
              {item.subjects.slice(0, 6).map((s) => (
                <Link key={s} to={`/search?q=${encodeURIComponent(s)}`} onClick={(e) => e.stopPropagation()}>#{s.replace(/\s+/g, '')}</Link>
              ))}
            </span>
          )}
          {description && <p>{description}</p>}
          {long && (
            <button className="link" onClick={(e) => { e.stopPropagation(); setMoreText(!moreText); }}>
              {moreText ? 'Show less' : '…more'}
            </button>
          )}
        </div>

        <section className="detail-comments">
          <h2>{reviewCount ?? ''} Comments</h2>
          <Comments identifier={id} />
        </section>
      </div>

      <aside className="yt-side">
        <UpNext id={id} suggestions={upNext} list={list} listPos={listPos} queue={queue} autoplay={autoplay} />
      </aside>
    </main>
  );
}

interface NextVideo {
  id: string;
  title: string;
  href: string;
  /** shown on the countdown: "Next in your queue", "Up next"… */
  why: string;
  fromQueue?: boolean;
  /** another part of the same item (replaces the page's address instead of adding to history) */
  part?: boolean;
}

/** Same uploader first, then videos sharing its tags. */
function useUpNextItems(id: string, creator: string | undefined, subjects: string[] | undefined) {
  const ready = !!subjects;
  return useAsync(async (): Promise<{ id: string; items: SearchItem[] }> => {
    if (!subjects) return { id, items: [] };
    const not = `AND -identifier:${quote(id)}`;
    const tags = subjects.slice(0, 4).map(quote).join(' OR ');
    const [same, related] = await Promise.all([
      creator ? search({ query: `${VIDEOS_BASE} AND creator:${quote(creator)} ${not}`, sort: 'downloads desc', rows: 6 }) : undefined,
      tags ? search({ query: `${VIDEOS_BASE} AND subject:(${tags}) ${not}`, sort: 'downloads desc', rows: 20 }) : undefined,
      // nothing to go on: what's trending
      !creator && !tags ? search({ query: VIDEOS_BASE, sort: 'week desc', rows: 20 }) : undefined,
    ]).then(([a, b, c]) => [a?.items ?? [], [...(b?.items ?? []), ...(c?.items ?? [])]]);
    const seen = new Set<string>();
    const items = [...same, ...related].filter((i) => {
      if (seen.has(i.identifier) || isUnwanted(i.identifier, signals(i.subject, i.creator, i.collection))) return false;
      seen.add(i.identifier);
      return true;
    });
    return { id, items };
  }, [id, ready]);
}

function MiniRow({ item, to, current, onOpen, onRemove }: { item: QueueItem; to: string; current?: boolean; onOpen?: () => void; onRemove?: () => void }) {
  return (
    <div className={`mini-row ${current ? 'current' : ''}`}>
      <Link to={to} onClick={onOpen} className="mini-link" title={item.title}>
        <span className="mini-thumb"><img src={thumbUrl(item.identifier)} alt="" loading="lazy" />{current && <Icon name="play" size={16} />}</span>
        <span className="mini-text">
          <span className="mini-title">{displayTitle(item.title)}</span>
          {item.creator && <span className="video-by">{item.creator}</span>}
        </span>
      </Link>
      {onRemove && (
        <button className="icon-btn" title="Remove" aria-label="Remove" onClick={onRemove}><Icon name="close" size={16} /></button>
      )}
    </div>
  );
}

function UpNext({
  id,
  suggestions,
  list,
  listPos,
  queue,
  autoplay,
}: {
  id: string;
  suggestions: { data?: { id: string; items: SearchItem[] }; loading: boolean };
  list?: { id: string; name: string; items: QueueItem[] };
  listPos: number;
  queue: QueueItem[];
  autoplay: boolean;
}) {
  const data = suggestions.data?.id === id ? suggestions.data.items : undefined;
  const loading = suggestions.loading && !data;
  return (
    <>
      {list && (
        <section className="side-section">
          <div className="side-section-head">
            <Link to={`/playlist/${list.id}`}>{list.name}</Link>
            <em>{listPos >= 0 ? `${listPos + 1} / ` : ''}{list.items.length}</em>
          </div>
          {list.items.map((it, i) => (
            <MiniRow key={it.identifier} item={it} current={i === listPos} to={watchUrl(it.identifier, { list: list.id, li: i })} />
          ))}
        </section>
      )}
      {queue.length > 0 && (
        <section className="side-section">
          <div className="side-section-head">
            <span>Queue</span>
            <button className="link" onClick={() => playlists.clearQueue()}>Clear</button>
          </div>
          {queue.map((q) => (
            <MiniRow
              key={q.identifier}
              item={q}
              to={watchUrl(q.identifier, list ? { list: list.id, li: listPos } : undefined)}
              onOpen={() => playlists.unqueue(q.identifier)}
              onRemove={() => playlists.unqueue(q.identifier)}
            />
          ))}
        </section>
      )}
      <div className="yt-side-top">
        <h2 className="yt-side-head">Up next</h2>
        <label className="autoplay-switch" title="When a video ends, play the next suggestion (queued videos and playlists always continue)">
          Autoplay
          <input type="checkbox" className="toggle" checked={autoplay} onChange={(e) => setPref('autoplay', e.target.checked)} />
        </label>
      </div>
      {loading && Array.from({ length: 6 }, (_, i) => <div key={i} className="video-card compact"><div className="video-thumb skeleton" /></div>)}
      {data?.map((it) => <VideoCard key={it.identifier} item={it} compact />)}
      {data?.length === 0 && <p className="setting-hint">Nothing related found.</p>}
    </>
  );
}
