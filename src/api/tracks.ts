// Audio tracks and subtitles. They come from two places:
//  - inside the video file: an uploaded MKV often has several audio tracks (original + dub) and subtitles,
//    which archive.org's MP4 copies leave out. Read with ffmpeg (media:info); picking one plays the
//    original through the converter, which exports text subtitles as WebVTT as it goes (media:cues) and
//    draws picture subtitles (DVD/Blu-ray) into the video.
//  - separate .srt/.vtt files next to the video on archive.org (or in its download).
// Either way the cues go into the <video>'s own caption track, so they show in fullscreen too.
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { MediaInfo } from '../global';
import type { Video } from './archive';
import type { Converted, TrackOptions } from './transcode';
import { getPrefs, setPref } from '../store/prefs';

// ---------- names ----------

const ISO2: Record<string, string> = {
  eng: 'en', jpn: 'ja', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', por: 'pt', rus: 'ru',
  chi: 'zh', zho: 'zh', kor: 'ko', dut: 'nl', nld: 'nl', swe: 'sv', nor: 'no', dan: 'da', fin: 'fi', pol: 'pl',
  tur: 'tr', ara: 'ar', hin: 'hi', heb: 'he', gre: 'el', ell: 'el', cze: 'cs', ces: 'cs', hun: 'hu', tha: 'th',
  vie: 'vi', ind: 'id', ukr: 'uk', rum: 'ro', ron: 'ro', fil: 'fil', may: 'ms', msa: 'ms', cat: 'ca',
};
let names: Intl.DisplayNames | undefined;
/** "jpn" → "Japanese". */
export function languageName(code?: string): string | undefined {
  if (!code) return undefined;
  const c = code.toLowerCase();
  try {
    names ??= new Intl.DisplayNames(['en'], { type: 'language' });
    const name = names.of(ISO2[c] ?? c);
    if (name && name.toLowerCase() !== c) return name;
  } catch {}
  return code.toUpperCase();
}
const sameLang = (a?: string, b?: string) => !!a && !!b && (ISO2[a.toLowerCase()] ?? a.toLowerCase()) === (ISO2[b.toLowerCase()] ?? b.toLowerCase());

// ---------- probing ----------

const infos = new Map<string, Promise<MediaInfo | undefined>>();
function mediaInfo(url: string) {
  if (!infos.has(url)) {
    const p = window.native!.media!.info(url).catch(() => undefined);
    infos.set(url, p);
    p.then((r) => r || infos.delete(url));
  }
  return infos.get(url)!;
}

/** Tracks of the file the converter would play (the original, if there's a separate one). */
export function useMediaInfo(video?: Video): MediaInfo | undefined {
  const url = window.native?.media && video ? video.source ?? (video.transcode ? video.url : undefined) : undefined;
  const [got, setGot] = useState<{ url: string; info?: MediaInfo }>({ url: '' });
  useEffect(() => {
    if (!url) return;
    let alive = true;
    mediaInfo(url).then((info) => alive && setGot({ url, info }));
    return () => {
      alive = false;
    };
  }, [url]);
  return url && got.url === url ? got.info : undefined;
}

// ---------- choices ----------

/** A subtitle file next to the video (archive.org) or in its download. */
export interface FileSub {
  label: string;
  lang?: string;
  text: () => Promise<string>;
}

export type SubChoice = { kind: 'embedded'; index: number } | { kind: 'file'; index: number } | null;

export interface TrackOption {
  label: string;
  detail?: string;
  on: boolean;
  pick: () => void;
}

export interface Tracks {
  audio: TrackOption[];
  subtitles: TrackOption[];
  /** What to ask the converter for. */
  convert: TrackOptions;
  sub: SubChoice;
  /** Something to choose at all (more than one audio track, or any subtitles). */
  any: boolean;
}

/** The audio track archive.org's playable copy has: the file's default one. */
const nativeAudio = (info?: MediaInfo) => Math.max(0, info?.audio.findIndex((a) => a.default) ?? 0);

export function useTracks(video: Video | undefined, fileSubs: FileSub[]): Tracks {
  const info = useMediaInfo(video);
  const file = video?.file ?? '';
  const [chosen, setChosen] = useState<{ file: string; audio?: number; sub?: SubChoice }>({ file: '' });
  const mine = chosen.file === file ? chosen : { file };

  // default: the languages you picked last time, if this video has them
  const prefs = getPrefs();
  const defaultAudio = useMemo(() => {
    if (!info?.audio.length) return 0;
    const i = prefs.audioLang ? info.audio.findIndex((a) => sameLang(a.lang, prefs.audioLang)) : -1;
    return i >= 0 ? i : nativeAudio(info);
  }, [info]); // eslint-disable-line react-hooks/exhaustive-deps
  const defaultSub = useMemo((): SubChoice => {
    const want = prefs.subLang;
    if (!want || want === 'off') return null;
    const subs = info?.subtitles ?? [];
    const text = subs.findIndex((s) => s.text && !s.forced && sameLang(s.lang, want));
    if (text >= 0) return { kind: 'embedded', index: text };
    const f = fileSubs.findIndex((s) => sameLang(s.lang, want));
    if (f >= 0) return { kind: 'file', index: f };
    const pic = subs.findIndex((s) => !s.forced && sameLang(s.lang, want));
    return pic >= 0 ? { kind: 'embedded', index: pic } : null;
  }, [info, fileSubs]); // eslint-disable-line react-hooks/exhaustive-deps

  const audio = mine.audio ?? defaultAudio;
  const sub = mine.sub !== undefined ? mine.sub : defaultSub;
  const embedded = sub?.kind === 'embedded' ? info?.subtitles[sub.index] : undefined;
  const needsConvert = !!info && (audio !== nativeAudio(info) || !!embedded);

  const setAudio = (i: number) => {
    setChosen({ ...mine, file, audio: i });
    const lang = info?.audio[i]?.lang;
    if (lang) setPref('audioLang', lang);
  };
  const setSub = (s: SubChoice, lang?: string) => {
    setChosen({ ...mine, file, sub: s });
    if (!s) setPref('subLang', 'off');
    else if (lang) setPref('subLang', lang);
  };

  const audioOptions: TrackOption[] =
    info && info.audio.length > 1
      ? info.audio.map((a, i) => ({
          label: a.title && !sameLang(a.lang, a.title) ? a.title : languageName(a.lang) ?? `Track ${i + 1}`,
          detail: [a.title && languageName(a.lang), a.channels, a.default ? 'original' : undefined].filter(Boolean).join(' · ') || undefined,
          on: i === audio,
          pick: () => setAudio(i),
        }))
      : [];
  const subOptions: TrackOption[] = [
    ...(info?.subtitles ?? []).map((s, i) => ({
      label: s.title || languageName(s.lang) || `Subtitles ${i + 1}`,
      detail: [s.title && languageName(s.lang), s.forced ? 'forced' : undefined, s.text ? undefined : 'drawn into the picture'].filter(Boolean).join(' · ') || undefined,
      on: sub?.kind === 'embedded' && sub.index === i,
      pick: () => setSub({ kind: 'embedded', index: i }, s.lang),
    })),
    ...fileSubs.map((s, i) => ({
      label: s.label,
      detail: 'subtitle file',
      on: sub?.kind === 'file' && sub.index === i,
      pick: () => setSub({ kind: 'file', index: i }, s.lang),
    })),
  ];
  if (subOptions.length) subOptions.unshift({ label: 'Off', on: !sub, pick: () => setSub(null) });

  return {
    audio: audioOptions,
    subtitles: subOptions,
    sub,
    any: audioOptions.length > 1 || subOptions.length > 0,
    convert: {
      force: needsConvert,
      audio: info && audio !== 0 ? audio : undefined,
      burn: embedded && !embedded.text && sub?.kind === 'embedded' ? sub.index : undefined,
      sub: embedded?.text && sub?.kind === 'embedded' ? sub.index : undefined,
    },
  };
}

// ---------- cues ----------

export interface Cue {
  start: number;
  end: number;
  text: string;
}

const time = (s: string) => {
  const p = s.replace(',', '.').split(':').map(Number);
  return p.reduce((acc, n) => acc * 60 + n, 0);
};

/** Cues in WebVTT or SRT text (tags stripped, line breaks kept); times shifted by `offset`. */
export function parseCues(text: string, offset = 0): Cue[] {
  const out: Cue[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const m = lines[at].match(/((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/);
    if (!m) continue;
    const body = lines
      .slice(at + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\{\\[^}]*\}/g, '') // leftover ASS override codes
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
      .trim();
    if (body) out.push({ start: time(m[1]) + offset, end: time(m[2]) + offset, text: body });
  }
  return out;
}

/**
 * The cues of the chosen subtitles, in video time. Embedded text tracks arrive while the conversion runs,
 * so they're fetched every second; cues already seen are kept across seeks.
 */
export function useSubtitleCues(sub: SubChoice, fileSubs: FileSub[], converted: Converted): Cue[] {
  const [state, setState] = useState<{ key: string; cues: Cue[] }>({ key: '', cues: [] });
  const fileSub = sub?.kind === 'file' ? fileSubs[sub.index] : undefined;
  const key = sub ? `${sub.kind}:${sub.index}:${sub.kind === 'file' ? fileSub?.label : ''}` : '';
  const store = useRef(new Map<string, Cue>());

  const add = (cues: Cue[], forKey: string) => {
    for (const c of cues) store.current.set(`${c.start.toFixed(2)}|${c.text}`, c);
    setState({ key: forKey, cues: [...store.current.values()].sort((a, b) => a.start - b.start) });
  };

  useEffect(() => {
    store.current = new Map();
    setState({ key, cues: [] });
  }, [key]);

  // a subtitle file: load it once
  useEffect(() => {
    if (!fileSub) return;
    let alive = true;
    fileSub.text().then((t) => alive && add(parseCues(t), key), () => undefined);
    return () => {
      alive = false;
    };
  }, [fileSub, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // embedded: collect what the conversion has exported (whole cues only; the last block may be partial)
  const { job, offset } = converted;
  useEffect(() => {
    if (sub?.kind !== 'embedded' || !job || !window.native?.media) return;
    let alive = true;
    let from = 0;
    let rest = '';
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const r = await window.native!.media!.cues(job, sub.index, from).catch(() => undefined);
      if (!alive) return;
      if (r?.text) {
        from += r.text.length;
        const all = rest + r.text;
        const cut = r.done ? all.length : all.lastIndexOf('\n\n');
        if (cut > 0) {
          add(parseCues(all.slice(0, cut), offset), key);
          rest = all.slice(cut);
        } else rest = all;
      }
      if (!r?.done) timer = setTimeout(poll, r?.found ? 1000 : 500);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [job, offset, sub?.kind, key]); // eslint-disable-line react-hooks/exhaustive-deps

  return state.key === key ? state.cues : [];
}

/**
 * Shows `cues` (video time) in the <video>'s own caption track; the converter's stream starts at `offset`.
 * `subKey` names the chosen subtitles (a change clears the track).
 */
export function useCaptionTrack(videoRef: RefObject<HTMLVideoElement>, cues: Cue[], offset: number, src: string | undefined, subKey: string) {
  const tracks = useRef(new WeakMap<HTMLVideoElement, { track: TextTrack; added: Set<string>; offset: number; subKey: string }>());
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    let t = tracks.current.get(el);
    if (!t) {
      t = { track: el.addTextTrack('subtitles', 'Subtitles', 'en'), added: new Set(), offset, subKey };
      tracks.current.set(el, t);
    }
    if (t.offset !== offset || t.subKey !== subKey || !cues.length) {
      for (const c of [...(t.track.cues ?? [])]) t.track.removeCue(c);
      t.added.clear();
      t.offset = offset;
      t.subKey = subKey;
    }
    if (!cues.length) {
      t.track.mode = 'disabled';
      return;
    }
    for (const c of cues) {
      const k = `${c.start}|${c.text}`;
      if (t.added.has(k) || c.end - offset <= 0) continue;
      t.added.add(k);
      const cue = new VTTCue(Math.max(0, c.start - offset), c.end - offset, c.text);
      cue.line = -2; // a little above the bottom, clear of the controls
      t.track.addCue(cue);
    }
    t.track.mode = 'showing';
  }, [videoRef, cues, offset, src, subKey]);
}
