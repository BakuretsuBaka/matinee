// On-the-fly conversion with the bundled ffmpeg, for videos in formats Chromium can't play (MPEG-2, AVI,
// WMV, MKV, MOV, Ogg, FLV, …). Served as matinee-media://transcode/?src=…&t=… (see downloads.cjs):
// ffmpeg reads the file from archive.org (or the download folder), converts to H.264/AAC in fragmented
// MP4 and streams it straight to the player. Seeking restarts the conversion at the new time (t=…); the
// player keeps track of that offset itself.
//
// archive.org is read through a tiny local proxy (127.0.0.1, random port, secret path) that forwards Range
// requests with Electron's own networking, so ffmpeg needs no TLS support and seeking in the source is
// fast.
const { app, ipcMain, net } = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { Readable } = require('node:stream');

const ALLOWED_HOSTS = /(^|\.)archive\.org$/;
const MAX_WIDTH = 1280; // converting above 720p costs a lot of CPU for little gain on archive.org material

function ffmpegPath() {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    path.join(process.resourcesPath, 'ffmpeg', exe), // packaged app (electron-builder extraResources)
    path.join(__dirname, '..', 'vendor', 'ffmpeg', `${process.platform}-${process.arch}`, exe), // npm run dev
  ];
  return candidates.find((p) => fs.existsSync(p));
}

// ---------- local proxy to archive.org ----------

const secret = crypto.randomBytes(16).toString('hex');
let proxyPort;

function proxy() {
  proxyPort ??= new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const ac = new AbortController();
      res.on('close', () => ac.abort());
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== `/${secret}`) throw Object.assign(new Error('Not found'), { status: 404 });
        const target = new URL(u.searchParams.get('u') ?? '');
        if (target.protocol !== 'https:' || !ALLOWED_HOSTS.test(target.hostname)) throw new Error('Blocked host');
        const upstream = await net.fetch(target.toString(), {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: req.headers.range ? { Range: req.headers.range } : {},
          signal: ac.signal,
        });
        const headers = {};
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
          const v = upstream.headers.get(h);
          if (v) headers[h] = v;
        }
        res.writeHead(upstream.status, headers);
        if (!upstream.body || req.method === 'HEAD') return res.end();
        Readable.fromWeb(upstream.body)
          .on('error', () => res.destroy())
          .pipe(res);
      } catch (e) {
        if (res.headersSent) return res.destroy();
        res.writeHead(e.status ?? 502);
        res.end(String(e.message));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  return proxyPort;
}

/** What ffmpeg should open: a local proxy URL for archive.org, or a downloaded file's path. */
async function inputFor(src) {
  if (!/^https:/.test(src)) return src; // local path (checked by the caller)
  const u = new URL(src);
  if (!ALLOWED_HOSTS.test(u.hostname)) throw new Error('Blocked host');
  return `http://127.0.0.1:${await proxy()}/${secret}?u=${encodeURIComponent(src)}`;
}

// ---------- conversion ----------

// src → { start, opts, proc, job, cues }: one conversion per video, a seek or a track change replaces it
const running = new Map();
// job id (chosen by the player) → that conversion's subtitle text so far, per exported track
const jobs = new Map();

function killAll() {
  for (const r of running.values()) r.proc.kill('SIGKILL');
  running.clear();
}

const int = (v) => (v == null || v === '' || !Number.isInteger(Number(v)) || Number(v) < 0 ? undefined : Number(v));

/**
 * A streaming MP4 Response converted from `src` (https URL on archive.org, or local path), from `start` s.
 * opts.audio: which audio track (0 = first); opts.burn: a picture-based subtitle track (DVD/Blu-ray) to draw
 * into the picture; opts.subs: text subtitle tracks to export as WebVTT alongside, collected under opts.job
 * for the player to fetch (media:cues). Their times count from `start`, like the stream's.
 */
async function transcodeResponse(src, start, opts = {}) {
  const bin = ffmpegPath();
  if (!bin) return new Response('ffmpeg is missing from this build', { status: 501 });
  const input = await inputFor(src);
  const audio = int(opts.audio) ?? 0;
  const burn = int(opts.burn);
  const subs = [...new Set((opts.subs ?? []).map(int).filter((n) => n != null))].slice(0, 8);
  const sig = `${audio}|${burn ?? ''}|${subs.join(',')}`;
  // a seek or another track: stop the old conversion (a repeat request for the same one keeps both)
  const prev = running.get(src);
  if (prev && (prev.start !== start || prev.sig !== sig)) prev.proc.kill('SIGKILL');

  const scale = `scale=w='trunc(min(${MAX_WIDTH},iw*sar)/2)*2':h='trunc(min(${MAX_WIDTH},iw*sar)/dar/2)*2',setsar=1`;
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (start > 0) args.push('-ss', String(start)); // before -i: jumps in the source (Range requests), then exact
  args.push('-i', input);
  if (burn != null) args.push('-filter_complex', `[0:v:0][0:s:${burn}]overlay=eof_action=pass,${scale}[v]`, '-map', '[v]');
  else args.push('-map', '0:v:0', '-vf', scale); // square pixels at most 1280 wide, even sizes for x264
  args.push(
    '-map', `0:a:${audio}?`, '-sn', '-dn', '-map_chapters', '-1',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-g', '48',
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    // fragmented MP4 can be played while it's still being written
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', 'pipe:1',
  );
  // each text subtitle track as WebVTT on its own pipe (fd 3, 4, …), written as the conversion goes.
  // Times must count from `start` exactly like the video's: by default a line that began just before
  // `start` would shift the whole file later to avoid a negative time (that one line comes out
  // unreadable instead, and is skipped).
  subs.forEach((n, i) =>
    args.push('-map', `0:s:${n}`, '-c:s', 'webvtt', '-avoid_negative_ts', 'disabled', '-flush_packets', '1', '-f', 'webvtt', `pipe:${3 + i}`),
  );
  const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe', ...subs.map(() => 'pipe')], windowsHide: true });
  const job = typeof opts.job === 'string' && opts.job.length < 100 ? opts.job : undefined;
  const cues = new Map(subs.map((n) => [n, { text: '', done: false }]));
  subs.forEach((n, i) => {
    const out = proc.stdio[3 + i];
    const c = cues.get(n);
    out.setEncoding('utf8');
    out.on('data', (d) => (c.text += d));
    out.on('close', () => (c.done = true));
    out.on('error', () => (c.done = true));
  });
  if (job) {
    jobs.set(job, cues);
    if (jobs.size > 20) jobs.delete(jobs.keys().next().value);
  }
  running.set(src, { start, sig, proc });
  let log = '';
  proc.stderr.on('data', (d) => (log = (log + d).slice(-2000)));
  proc.on('exit', (code) => {
    if (running.get(src)?.proc === proc) running.delete(src);
    for (const c of cues.values()) c.done = true;
    if (code && process.env.MATINEE_DEBUG) console.log('[transcode]', code, log);
  });

  let closed = false;
  const body = new ReadableStream({
    start(controller) {
      const finish = (fn) => {
        if (closed) return;
        closed = true;
        try {
          fn();
        } catch {}
      };
      proc.stdout.on('data', (chunk) => {
        if (closed) return;
        controller.enqueue(new Uint8Array(chunk));
        if (controller.desiredSize <= 0) proc.stdout.pause(); // the player has enough buffered for now
      });
      proc.stdout.on('end', () => finish(() => controller.close()));
      proc.on('error', (e) => finish(() => controller.error(e)));
    },
    pull() {
      proc.stdout.resume();
    },
    cancel() {
      closed = true;
      proc.kill('SIGKILL');
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } });
}

// ---------- probing ----------

// subtitle codecs that are text (exported as WebVTT); the rest are pictures (burned in)
const TEXT_SUBS = /^(subrip|srt|ass|ssa|webvtt|mov_text|text|microdvd|subviewer1?|sami|realtext|stl|jacosub|mpl2|pjs|vplayer)$/;

/**
 * What's inside a video file, read by ffmpeg from its header: length and the audio and subtitle tracks
 * (numbered per kind, as ffmpeg's 0:a:N / 0:s:N).
 */
function parseProbe(log) {
  const m = log.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const info = { duration: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined, audio: [], subtitles: [] };
  let last;
  for (const line of log.split(/\r?\n/)) {
    const st = line.match(/^\s*Stream #\d+:\d+(?:\[0x[0-9a-f]+\])?(?:\(([a-z]{2,3})\))?: (Video|Audio|Subtitle): ([\w-]+)(.*)$/i);
    if (st) {
      const [, lang, kind, codec, rest] = st;
      const track = { lang: lang && lang !== 'und' ? lang : undefined, codec, default: /\(default\)/.test(rest), forced: /\(forced\)/.test(rest) };
      last = undefined;
      if (kind === 'Audio') {
        const ch = rest.match(/\b(mono|stereo|[1-7]\.[01](?:\(\w+\))?|\d+ channels)\b/);
        info.audio.push((last = { ...track, channels: ch?.[1] }));
      } else if (kind === 'Subtitle') {
        info.subtitles.push((last = { ...track, text: TEXT_SUBS.test(codec) }));
      } else if (kind === 'Video' && !info.video) {
        info.video = { codec };
      }
      continue;
    }
    if (/^\s*Stream #/.test(line)) last = undefined; // data, attachment
    const t = last && line.match(/^\s{6,}title\s*:\s*(.+)$/);
    if (t) last.title = t[1].trim();
  }
  return info;
}

const probes = new Map(); // src → Promise<info>

/** Length and tracks of a video file (cached per file). */
async function probeMedia(src) {
  if (probes.has(src)) return probes.get(src);
  const bin = ffmpegPath();
  if (!bin) return undefined;
  const p = inputFor(src).then(
    (input) =>
      new Promise((resolve) => {
        const proc = spawn(bin, ['-hide_banner', '-nostdin', '-i', input], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
        let log = '';
        const timer = setTimeout(() => proc.kill('SIGKILL'), 20_000);
        proc.stderr.on('data', (d) => (log += d));
        proc.on('close', () => {
          clearTimeout(timer);
          resolve(log.includes('Input #0') ? parseProbe(log) : undefined);
        });
        proc.on('error', () => resolve(undefined));
      }),
  );
  probes.set(src, p);
  if (probes.size > 200) probes.delete(probes.keys().next().value);
  p.then((r) => r || probes.delete(src)); // don't remember failures
  return p;
}

// ---------- frame grabs (artwork for items with no poster or backdrop anywhere) ----------
// One full-size still from the film, at a moment the renderer picked from archive.org's small frame grabs.
// Kept in userData/frames (newest FRAMES_KEEP) and served as matinee-media://frame/<name>.

const FRAMES_KEEP = 400;
const FRAME_NAME = /^[a-f0-9]{24}\.jpg$/;
const framesDir = () => path.join(app.getPath('userData'), 'frames');
const frameJobs = new Map();

/** Path of a saved frame, or undefined for a bad name. */
function framePath(name) {
  return FRAME_NAME.test(name) ? path.join(framesDir(), name) : undefined;
}

function pruneFrames() {
  try {
    const files = fs.readdirSync(framesDir()).filter((f) => FRAME_NAME.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(framesDir(), f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(FRAMES_KEEP)) fs.rmSync(path.join(framesDir(), f), { force: true });
  } catch {}
}

/** Grab the frame at `t` seconds of `src` (an archive.org video URL); resolves to its file name. */
function grabFrame(src, t) {
  const ff = ffmpegPath();
  if (!ff) return Promise.resolve(undefined);
  const at = Math.max(0, Math.round(Number(t) || 0));
  const name = `${crypto.createHash('sha1').update(`${src}#${at}`).digest('hex').slice(0, 24)}.jpg`;
  const out = path.join(framesDir(), name);
  if (fs.existsSync(out)) return Promise.resolve(name);
  if (frameJobs.has(name)) return frameJobs.get(name);
  const job = (async () => {
    fs.mkdirSync(framesDir(), { recursive: true });
    const tmp = `${out}.part`;
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-ss', String(at), '-i', await inputFor(src),
      '-frames:v', '1', '-an', '-sn',
      // square pixels (many archive.org MPEG-2/DVD rips are anamorphic), at most 1920 wide
      '-vf', "scale=trunc(iw*sar/2)*2:ih,setsar=1,scale='min(1920,iw)':-2",
      '-c:v', 'mjpeg', '-q:v', '3', '-f', 'image2', '-y', tmp,
    ];
    await new Promise((resolve, reject) => {
      const proc = spawn(ff, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let err = '';
      proc.stderr.on('data', (d) => (err = (err + d).slice(-500)));
      const timer = setTimeout(() => proc.kill('SIGKILL'), 45_000);
      proc.on('error', reject);
      proc.on('close', (code) => {
        clearTimeout(timer);
        const ok = code === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 1000;
        ok ? resolve() : reject(new Error(err.trim() || `ffmpeg exited with ${code}`));
      });
    });
    fs.renameSync(tmp, out);
    pruneFrames();
    return name;
  })()
    .catch(() => undefined)
    .finally(() => frameJobs.delete(name));
  frameJobs.set(name, job);
  return job;
}

function initTranscode() {
  const checked = (src) => {
    const u = new URL(String(src));
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.test(u.hostname)) throw new Error('Blocked host');
    return u.toString();
  };
  ipcMain.handle('media:available', () => !!ffmpegPath());
  ipcMain.handle('media:probe', async (_e, src) => (await probeMedia(checked(src)))?.duration);
  ipcMain.handle('media:info', (_e, src) => probeMedia(checked(src)));
  ipcMain.handle('media:frame', async (_e, src, t) => {
    const name = await grabFrame(checked(src), t);
    return name ? `matinee-media://frame/${name}` : undefined;
  });
  // subtitle text a conversion has written so far, from character `from` on
  ipcMain.handle('media:cues', (_e, job, track, from = 0) => {
    const c = jobs.get(String(job))?.get(Number(track));
    if (!c) return { text: '', done: false, found: false };
    return { text: c.text.slice(Number(from) || 0), done: c.done, found: true };
  });
  app.on('will-quit', killAll);
}

module.exports = { initTranscode, transcodeResponse, probeMedia, parseProbe, framePath };
