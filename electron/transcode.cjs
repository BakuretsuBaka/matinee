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

const running = new Map(); // source → { start, proc }: one conversion per video, a seek replaces it

function killAll() {
  for (const r of running.values()) r.proc.kill('SIGKILL');
  running.clear();
}

/** A streaming MP4 Response converted from `src` (https URL on archive.org, or local path), from `start` s. */
async function transcodeResponse(src, start) {
  const bin = ffmpegPath();
  if (!bin) return new Response('ffmpeg is missing from this build', { status: 501 });
  const input = await inputFor(src);
  // a seek: stop converting from the old position (a repeat request for the same start keeps both)
  const prev = running.get(src);
  if (prev && prev.start !== start) prev.proc.kill('SIGKILL');

  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (start > 0) args.push('-ss', String(start)); // before -i: jumps in the source (Range requests), then exact
  args.push(
    '-i', input,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
    // square pixels at most 1280 wide (DVD-style anamorphic video gets its proper shape), even sizes for x264
    '-vf', `scale=w='trunc(min(${MAX_WIDTH},iw*sar)/2)*2':h='trunc(min(${MAX_WIDTH},iw*sar)/dar/2)*2',setsar=1`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-g', '48',
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    // fragmented MP4 can be played while it's still being written
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', 'pipe:1',
  );
  const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  running.set(src, { start, proc });
  let log = '';
  proc.stderr.on('data', (d) => (log = (log + d).slice(-2000)));
  proc.on('exit', (code) => {
    if (running.get(src)?.proc === proc) running.delete(src);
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

/** Length of a video in seconds (for the seek bar), read by ffmpeg from the file's header. */
async function probeDuration(src) {
  const bin = ffmpegPath();
  if (!bin) return undefined;
  const input = await inputFor(src);
  return new Promise((resolve) => {
    const proc = spawn(bin, ['-hide_banner', '-nostdin', '-i', input], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let log = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), 20_000);
    proc.stderr.on('data', (d) => (log += d));
    proc.on('close', () => {
      clearTimeout(timer);
      const m = log.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
      resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : undefined);
    });
    proc.on('error', () => resolve(undefined));
  });
}

function initTranscode() {
  ipcMain.handle('media:available', () => !!ffmpegPath());
  ipcMain.handle('media:probe', (_e, src) => {
    const u = new URL(String(src));
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.test(u.hostname)) throw new Error('Blocked host');
    return probeDuration(u.toString());
  });
  app.on('will-quit', killAll);
}

module.exports = { initTranscode, transcodeResponse };
