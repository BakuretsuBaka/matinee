import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getItem, subtitleText, type ItemDetails } from '../api/archive';
import { downloadKey, downloadsApi, localVideoUrl, torrentStreamUrl, useDownloadMap, useDownloads } from '../api/downloads';
import { androidFileUri, androidSubtitleUris, nativePlayer } from '../android/native';
import { getPrefs } from '../store/prefs';
import { useAsync } from '../hooks';
import { library } from '../store/library';
import { displayTitle } from '../api/titles';
import { signals, useWatchTime } from '../store/interests';
import { useConverted } from '../api/transcode';
import { usePresence } from '../api/presence';
import ConvertedBar from '../components/ConvertedBar';
import TrackMenu from '../components/TrackMenu';
import { useCaptionTrack, useSubtitleCues, useTracks, type FileSub } from '../api/tracks';
import Icon from '../components/Icon';

/** Item details from archive.org, or, when offline, rebuilt from this item's finished downloads. */
async function loadItem(id: string): Promise<ItemDetails> {
  try {
    return await getItem(id);
  } catch (e) {
    const state = await downloadsApi?.list().catch(() => undefined);
    const recs = state?.records.filter((r) => r.identifier === id && r.status === 'done') ?? [];
    if (!recs.length) throw e;
    return {
      identifier: id,
      title: recs[0].itemTitle,
      year: recs[0].year,
      subjects: [],
      collections: [],
      reviews: [],
      frames: [],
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
  const dlState = useDownloads();
  const downloadsLoaded = !!dlState || !downloadsApi; // pick the source only once we know
  const torrentEnabled = !!dlState && dlState.settings.torrentMode !== 'off';
  const videoRef = useRef<HTMLVideoElement>(null);
  const [chrome, setChrome] = useState(true);
  const [playError, setPlayError] = useState<string>();
  const [viaTorrent, setViaTorrent] = useState(false);
  const [notice, setNotice] = useState<string>();

  const index = Math.max(0, item?.videos.findIndex((v) => v.file === params.get('f')) ?? 0);
  const video = item?.videos[index];
  const next = item?.videos[index + 1];
  // Play the downloaded copy when there is one (works offline, no buffering).
  const local = video ? downloads.get(downloadKey(id, video.file)) : undefined;
  const localDone = local?.status === 'done' ? local : undefined;
  // formats Chromium can't play go through the converter, starting where you left off
  const saved = library.get().progress[id];
  const resumeAt = saved && video && saved.file === video.file && saved.position < saved.duration - 30 ? saved.position : 0;
  // audio tracks and subtitles: subtitle files (from archive.org or the download), and what's inside the
  // uploaded original (a dub, embedded subtitles), which plays it through the converter
  const fileSubs = useMemo<FileSub[]>(
    () =>
      localDone
        ? localDone.subtitles.map((s, i) => ({ label: s.label, lang: s.lang, text: () => downloadsApi!.readSubtitle(localDone.key, i) }))
        : (video?.subtitles ?? []).map((s) => ({ label: s.label, lang: s.lang, text: () => subtitleText(s.url) })),
    [video, localDone?.key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const tracks = useTracks(video, fileSubs);
  const converted = useConverted(videoRef, video, localDone?.key, resumeAt, tracks.convert);
  const convertedRef = useRef(converted);
  convertedRef.current = converted;
  // Android: formats the WebView can't play, and the dubs / subtitles of an uploaded original, play in the
  // native (Media3) player instead, which stands in for the desktop app's converter
  const nativeTag = video ? `${id}|${video.file}` : '';
  const [nativeFor, setNativeFor] = useState<string>();
  const nativeOn = !!nativePlayer && !!video && (!!video.transcode || nativeFor === nativeTag);
  const nativeLaunched = useRef('');
  const openNative = async (useSource: boolean) => {
    if (!nativePlayer || !item || !video) return;
    const tag = `${id}|${video.file}`;
    nativeLaunched.current = tag;
    setNativeFor(tag);
    setPlayError(undefined);
    const el = videoRef.current;
    const startAt = el && el.currentTime > 1 ? el.currentTime : resumeAt;
    el?.pause();
    const file = localDone && !useSource ? androidFileUri(localDone.key) : undefined;
    const subtitles = localDone
      ? androidSubtitleUris(localDone.key).map((s) => ({ url: s.uri, lang: s.lang, label: s.label }))
      : video.subtitles.map((s) => ({ url: s.url, lang: s.lang, label: s.label }));
    const prefs = getPrefs();
    try {
      const r = await nativePlayer.play({
        url: file ?? (useSource && video.source ? video.source : video.url),
        title: displayTitle(item.title) + (item.videos.length > 1 ? ` — ${video.title}` : ''),
        startAt,
        audioLang: prefs.audioLang,
        subLang: prefs.subLang,
        subtitles,
      });
      if (r.duration > 0) library.saveProgress({ identifier: id, title: item.title, file: video.file, position: r.ended ? r.duration : r.position, duration: r.duration });
      if (r.error) throw new Error(r.error);
      if (r.ended && next) navigate(`/watch/${encodeURIComponent(id)}?f=${encodeURIComponent(next.file)}`, { replace: true });
      else navigate(-1);
    } catch (e) {
      if (!video.transcode) setNativeFor(undefined);
      setPlayError(`The Android player couldn't play this video: ${(e as Error).message}`);
    }
  };
  useEffect(() => {
    if (!nativePlayer || !video?.transcode || !downloadsLoaded || nativeLaunched.current === nativeTag) return;
    void openNative(false);
  }, [nativeTag, downloadsLoaded, item]); // eslint-disable-line react-hooks/exhaustive-deps
  const src =
    video && downloadsLoaded && !nativeOn
      ? converted.active
        ? converted.src
        : localDone
          ? localVideoUrl(localDone.key)
          : viaTorrent
            ? torrentStreamUrl(id, video.file)
            : video.url
      : undefined;
  const cues = useSubtitleCues(tracks.sub, fileSubs, converted);
  useCaptionTrack(videoRef, cues, converted.offset, src, JSON.stringify(tracks.sub));
  // Streaming from archive.org can fall back to BitTorrent (if enabled) when it fails or stalls.
  const canFallback = torrentEnabled && !localDone && !viaTorrent && !converted.active;
  const canFallbackRef = useRef(canFallback);
  canFallbackRef.current = canFallback;

  useEffect(() => {
    setViaTorrent(false);
    setNotice(undefined);
  }, [id, video?.file]);

  // Leaving a BitTorrent stream: let the main process drop the torrent and its temporary cache.
  useEffect(() => {
    if (!viaTorrent) return;
    return () => {
      window.native?.downloads?.streamStop(id);
    };
  }, [viaTorrent, id]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), 7000);
    return () => clearTimeout(t);
  }, [notice]);

  // Watch the archive.org stream: error, no start within 20 s, or buffering for 20 s → BitTorrent.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !src || !canFallback) return;
    let started = false;
    let waitingSince: number | undefined;
    const fallback = (why: string) => {
      setPlayError(undefined);
      setNotice(`archive.org ${why}, so this is now streaming via BitTorrent.`);
      setViaTorrent(true);
    };
    const onError = () => fallback('streaming failed');
    const onPlaying = () => {
      started = true;
      waitingSince = undefined;
    };
    const onWaiting = () => {
      waitingSince ??= Date.now();
    };
    const startTimer = setTimeout(() => !started && el.readyState < 3 && fallback("didn't start"), 20000);
    const stallTimer = setInterval(() => {
      if (waitingSince && !el.paused && Date.now() - waitingSince > 20000) fallback('kept buffering');
    }, 2000);
    el.addEventListener('error', onError);
    el.addEventListener('playing', onPlaying);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('stalled', onWaiting);
    return () => {
      clearTimeout(startTimer);
      clearInterval(stallTimer);
      el.removeEventListener('error', onError);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('stalled', onWaiting);
    };
  }, [src, canFallback]);

  // Resume + periodic progress saving.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !item || !video) return;
    setPlayError(undefined);
    const saved = library.get().progress[id];
    const conv = convertedRef.current;
    const onLoaded = () => {
      // (a converted stream already starts at the resume point)
      if (!conv.active && conv.handoff == null && saved && saved.file === video.file && saved.position < el.duration - 30) el.currentTime = saved.position;
      el.play().catch(() => {});
    };
    const save = () => {
      const duration = conv.active ? conv.duration : el.duration;
      if (!duration || !Number.isFinite(duration)) return;
      const position = (conv.active ? conv.offset : 0) + el.currentTime;
      library.saveProgress({ identifier: id, title: item.title, file: video.file, position, duration });
    };
    const timer = setInterval(() => !el.paused && save(), 5000);
    const onEnded = () => {
      save();
      if (next) navigate(`/watch/${encodeURIComponent(id)}?f=${encodeURIComponent(next.file)}`, { replace: true });
    };
    const onError = () => {
      if (canFallbackRef.current) return; // the fallback watcher switches to BitTorrent instead
      setPlayError(
        conv.active
          ? 'This video could not be converted for playback.'
          : viaTorrent
            ? 'This video could not be played over BitTorrent either.'
            : 'This video could not be played. The file may be in a format Chromium cannot decode.',
      );
    };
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, video, next, id, navigate, src, converted.duration]);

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

  useEffect(() => {
    if (!item) return;
    document.title = `${displayTitle(item.title)} · Matinee`;
    library.addHistory({ identifier: id, title: item.title, creator: item.creator, kind: 'film' });
  }, [item]); // eslint-disable-line react-hooks/exhaustive-deps

  // On-device recommendations (opt-in): credit playing time to this item's tags.
  useWatchTime(videoRef, item && signals(item.subjects, item.creator, item.collections), src);
  const presence = useMemo(() => (item ? { id: item.identifier, title: displayTitle(item.title), by: item.creator || item.publisher } : undefined), [item]);
  usePresence(videoRef, presence, converted, src);

  // Keyboard shortcuts (when the <video> itself doesn't have focus).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = videoRef.current;
      if (!el) return;
      if (e.key === 'Escape' && !document.fullscreenElement) navigate(-1);
      if (document.activeElement === el) return; // native controls handle the rest
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); el.paused ? el.play() : el.pause(); }
      const conv = convertedRef.current;
      const jump = (d: number) => (conv.active ? conv.seek(conv.offset + el.currentTime + d) : (el.currentTime += d));
      if (e.key === 'ArrowRight' || e.key === 'l') jump(10);
      if (e.key === 'ArrowLeft' || e.key === 'j') jump(-10);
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
        <video ref={videoRef} key={src} src={src} className={converted.active ? 'converted' : undefined} controls autoPlay preload="auto" />
      )}
      <div className="player-top">
        <button className="btn ghost" onClick={() => navigate(-1)}><Icon name="chevronLeft" /> Back</button>
        <div className="player-title">
          {item && displayTitle(item.title)}
          {item && item.videos.length > 1 && video && <span className="player-sub"> — {video.title}</span>}
        </div>
        {nativePlayer && video?.source && !nativeOn ? (
          <button className="btn ghost" onClick={() => void openNative(true)} title="Play the original in the Android player, with its audio tracks and subtitles">
            <Icon name="captions" /> Dub & subtitles
          </button>
        ) : (
          <TrackMenu tracks={tracks} className="btn ghost" converting={converted.active} />
        )}
        {viaTorrent && <span className="via-torrent" title="Streaming over BitTorrent">via BitTorrent</span>}
        {next && (
          <button className="btn" onClick={() => navigate(`/watch/${encodeURIComponent(id)}?f=${encodeURIComponent(next.file)}`, { replace: true })}>
            Next <Icon name="chevronRight" />
          </button>
        )}
      </div>
      {converted.active && src && <ConvertedBar videoRef={videoRef} converted={converted} />}
      {nativeOn && !playError && <div className="player-error">Playing in the Android player…</div>}
      {playError && (
        <div className="player-error">
          {playError}
          {nativePlayer && video && (
            <button className="btn" onClick={() => void openNative(!!video.source && !localDone)}>
              <Icon name="play" /> {nativeOn ? 'Try again' : 'Try the Android player'}
            </button>
          )}
        </div>
      )}
      {notice && <div className="player-notice">{notice}</div>}
    </div>
  );
}
