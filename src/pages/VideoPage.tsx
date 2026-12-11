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
import { getPrefs } from '../store/prefs';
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
        <UpNext id={id} creator={item.creator} subjects={item.subjects} />
      </aside>
    </main>
  );
}

/** Same uploader first, then videos sharing its tags. */
function UpNext({ id, creator, subjects }: { id: string; creator?: string; subjects: string[] }) {
  const { data, loading } = useAsync(async () => {
    const not = `AND -identifier:${quote(id)}`;
    const tags = subjects.slice(0, 4).map(quote).join(' OR ');
    const [same, related] = await Promise.all([
      creator ? search({ query: `${VIDEOS_BASE} AND creator:${quote(creator)} ${not}`, sort: 'downloads desc', rows: 6 }) : undefined,
      tags ? search({ query: `${VIDEOS_BASE} AND subject:(${tags}) ${not}`, sort: 'downloads desc', rows: 20 }) : undefined,
      // nothing to go on: what's trending
      !creator && !tags ? search({ query: VIDEOS_BASE, sort: 'week desc', rows: 20 }) : undefined,
    ]).then(([a, b, c]) => [a?.items ?? [], [...(b?.items ?? []), ...(c?.items ?? [])]]);
    const seen = new Set<string>();
    return [...same, ...related].filter((i) => {
      if (seen.has(i.identifier) || isUnwanted(i.identifier, signals(i.subject, i.creator, i.collection))) return false;
      seen.add(i.identifier);
      return true;
    });
  }, [id]);
  return (
    <>
      <h2 className="yt-side-head">Up next</h2>
      {loading && Array.from({ length: 6 }, (_, i) => <div key={i} className="video-card compact"><div className="video-thumb skeleton" /></div>)}
      {data?.map((it) => <VideoCard key={it.identifier} item={it} compact />)}
      {data?.length === 0 && <p className="setting-hint">Nothing related found.</p>}
    </>
  );
}
