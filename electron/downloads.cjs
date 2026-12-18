// Offline downloads, with optional BitTorrent via the .torrent archive.org publishes for each item.
//
//  - Direct (HTTP) downloads stream to "<file>.part" and resume with Range requests.
//  - BitTorrent uses archive.org's "<id>_archive.torrent", which lists archive.org's own servers as web
//    seeds, so it works even with no other peers. Only the wanted file is selected.
//  - Torrent mode (Settings): off | fallback (direct first, torrent if that fails) | prefer (torrent first).
//  - "Seed downloaded files": keeps finished downloads shared over BitTorrent while the app runs.
//  - Finished files play through the matinee-media:// protocol (with Range support for seeking).
//
// Files live in <download folder>/<identifier>/<file>. State is kept in userData/downloads.json.
const { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { Readable } = require('node:stream');
const { transcodeResponse, framePath } = require('./transcode.cjs');
const { torOn, onChange: onNetworkChange } = require('./network.cjs');

const IA = 'https://archive.org';
const MAX_HTTP = 6; // direct downloads at once (archive.org throttles a single client that opens many); BitTorrent isn't capped
const STALL_MS = 90_000; // torrent with no progress for this long counts as failed (lets "prefer" fall back)
const t0 = Date.now();
const debug = (...a) => process.env.MATINEE_DEBUG && console.log(`[dl +${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

protocol.registerSchemesAsPrivileged([
  { scheme: 'matinee-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

// ---------- Persistence ----------

const userFile = (name) => path.join(app.getPath('userData'), name);
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1));
  fs.renameSync(`${file}.tmp`, file);
};

/** @type {{downloadDir: string, torrentMode: 'off'|'fallback'|'prefer', seed: boolean}} */
let settings;
/** @type {Record<string, any>} key "<identifier>/<file>" → download record */
let index = {};

function loadState() {
  settings = {
    downloadDir: path.join(app.getPath('videos'), 'Matinee'),
    torrentMode: 'off',
    seed: false,
    ...readJson(userFile('downloads-settings.json'), {}),
  };
  index = readJson(userFile('downloads.json'), {});
  for (const rec of Object.values(index)) {
    delete rec.speed;
    if (rec.status === 'downloading') rec.status = 'queued'; // interrupted by quit: resume
  }
}

let saveTimer;
function saveIndex(now = false) {
  clearTimeout(saveTimer);
  if (now) return writeJson(userFile('downloads.json'), index);
  saveTimer = setTimeout(() => writeJson(userFile('downloads.json'), index), 1000);
}

// ---------- Paths ----------

const SAFE_ID = /^[A-Za-z0-9._-]+$/;
function safeRel(rel) {
  const norm = path.posix.normalize(String(rel).replace(/\\/g, '/'));
  if (!norm || norm.startsWith('..') || path.posix.isAbsolute(norm) || norm.includes('/../')) throw new Error('Bad file path');
  return norm;
}
const absPath = (rec, rel = rec.file) => {
  const root = path.resolve(rec.root, rec.identifier);
  const p = path.resolve(root, ...safeRel(rel).split('/'));
  if (!p.startsWith(root + path.sep)) throw new Error('Path escapes download folder');
  return p;
};

// ---------- Change notifications ----------

let emitTimer;
function emit() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = undefined;
    const snapshot = listState();
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('downloads:changed', snapshot);
  }, 300);
}

const torrentMode = () => (torOn() ? 'off' : settings.torrentMode);

function listState() {
  return {
    records: Object.values(index).sort((a, b) => b.addedAt - a.addedAt),
    // BitTorrent can't go through Tor, so it's off while Tor is on (the saved choice comes back after)
    settings: { ...settings, torrentMode: torrentMode(), torBlocked: torOn() },
    seeding: seedingStats(),
  };
}

// ---------- Queue ----------

const active = new Map(); // key → AbortController

const methodOrder = () => (torrentMode() === 'prefer' ? ['torrent', 'http'] : torrentMode() === 'fallback' ? ['http', 'torrent'] : ['http']);

function pump() {
  let http = [...active.keys()].filter((k) => index[k]?.method !== 'torrent').length;
  for (const rec of Object.values(index).sort((a, b) => a.addedAt - b.addedAt)) {
    if (rec.status !== 'queued' || active.has(rec.key)) continue;
    // only direct downloads wait for a slot; one that starts as a torrent goes straight away
    if (methodOrder()[0] === 'http') {
      if (http >= MAX_HTTP) continue;
      http++;
    }
    run(rec);
  }
}

async function run(rec) {
  const ctrl = new AbortController();
  active.set(rec.key, ctrl);
  rec.status = 'downloading';
  delete rec.error;
  emit();
  const order = methodOrder();
  let lastErr;
  try {
    for (const method of order) {
      if (ctrl.signal.aborted) return;
      rec.method = method;
      debug('try', method, rec.key);
      emit();
      try {
        if (method === 'http') await httpDownload(rec, ctrl.signal);
        else await torrentDownload(rec, ctrl.signal);
        if (ctrl.signal.aborted) return; // paused or removed mid-download
        await finish(rec);
        return;
      } catch (e) {
        if (ctrl.signal.aborted) return;
        lastErr = e;
        console.warn(`[downloads] ${method} failed for ${rec.key}:`, e.message);
      }
    }
    rec.status = 'error';
    rec.error = lastErr?.message ?? 'Download failed';
  } finally {
    debug('run end', rec.key, rec.status);
    active.delete(rec.key);
    delete rec.speed;
    saveIndex(true);
    emit();
    pump();
  }
}

/** Tracks bytes/second for the UI. */
function speedMeter(rec) {
  let lastBytes = rec.received ?? 0;
  let lastTime = Date.now();
  return () => {
    const now = Date.now();
    if (now - lastTime >= 1000) {
      rec.speed = Math.max(0, Math.round(((rec.received - lastBytes) * 1000) / (now - lastTime)));
      lastBytes = rec.received;
      lastTime = now;
    }
  };
}

// ---------- Direct (HTTP) ----------

async function httpDownload(rec, signal) {
  const dest = absPath(rec);
  const part = `${dest}.part`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  let start = fs.existsSync(part) ? fs.statSync(part).size : 0;
  debug('http fetch start', rec.key, 'from', start);
  const res = await net.fetch(`${IA}/download/${encodeURIComponent(rec.identifier)}/${rec.file.split('/').map(encodeURIComponent).join('/')}`, {
    headers: start ? { Range: `bytes=${start}-` } : {},
    signal,
  });
  if (res.status === 416 && start) {
    // Already have everything.
    fs.renameSync(part, dest);
    return;
  }
  debug('http response', res.status);
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  if (res.status === 200) start = 0; // server ignored the Range header: start over
  const length = Number(res.headers.get('content-length')) || 0;
  if (length) rec.sizeBytes = start + length;
  rec.received = start;
  const out = fs.createWriteStream(part, { flags: start ? 'a' : 'w' });
  const tick = speedMeter(rec);
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
      rec.received += value.length;
      tick();
      emit();
      saveIndex();
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (rec.sizeBytes && rec.received < rec.sizeBytes) throw new Error('Connection closed early');
  fs.renameSync(part, dest);
}

// ---------- BitTorrent ----------

let clientPromise;
/** "Seed downloaded files" off means we don't share at all, streaming included: upload is held to 1 B/s. */
function limitUpload(client) {
  client.throttleUpload(settings.seed ? -1 : 1);
}
function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      // fs-native-extensions (an optional add-on used only for file locking) crashes under Electron's
      // V8 memory cage. Its users already work without it, so make it look absent.
      const load = Module._load;
      Module._load = function (request, ...rest) {
        if (request === 'fs-native-extensions') throw new Error('fs-native-extensions disabled under Electron');
        return load.call(this, request, ...rest);
      };
      if (process.env.MATINEE_TEST_TORRENT_BROKEN) throw new Error('dlopen: incompatible architecture (simulated)');
      const { default: WebTorrent } = await import('webtorrent');
      const client = new WebTorrent({ natUpnp: settings.seed, natPmp: settings.seed });
      client.on('error', (e) => console.warn('[torrent]', e.message));
      limitUpload(client);
      return client;
    })();
  }
  return clientPromise;
}

const torrents = new Map(); // identifier → Promise<Torrent>
const streaming = new Set(); // identifiers currently being streamed over BitTorrent by the player
/** Temporary storage for torrents used only for streaming (deleted when playback stops / on quit). */
const streamRoot = () => path.join(app.getPath('temp'), 'matinee-stream');

async function torrentFile(identifier) {
  const cache = path.join(userFile('torrents'), `${identifier}.torrent`);
  if (fs.existsSync(cache)) return fs.readFileSync(cache);
  const res = await net.fetch(`${IA}/download/${encodeURIComponent(identifier)}/${encodeURIComponent(identifier)}_archive.torrent`);
  if (res.status === 404) throw new Error('archive.org has no torrent for this item');
  if (!res.ok) throw new Error(`Torrent file: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, buf);
  return buf;
}

/** Get (or add) the torrent for an item. Files land in <root>/<identifier>/… (the torrent's name). */
function getTorrent(identifier, root, { sequential = false } = {}) {
  if (!torrents.has(identifier)) {
    const p = (async () => {
      const client = await getClient();
      const buf = await torrentFile(identifier);
      return new Promise((resolve, reject) => {
        // Streaming asks for sequential pieces (playback reads ahead of the playhead; seeks get priority
        // automatically). Plain downloads use rarest-first, which is faster and healthier for the swarm.
        const t = client.add(buf, { path: root, deselect: true, strategy: sequential ? 'sequential' : 'rarest' });
        t.once('ready', () => resolve(t));
        t.once('error', reject);
      });
    })();
    p.catch(() => torrents.delete(identifier));
    torrents.set(identifier, p);
  }
  return torrents.get(identifier);
}

const torrentFileFor = (t, rec) => t.files.find((f) => f.path.replace(/\\/g, '/') === `${t.name}/${rec.file}`);

async function torrentDownload(rec, signal) {
  const t = await getTorrent(rec.identifier, rec.root);
  const f = torrentFileFor(t, rec);
  if (!f) throw new Error('File is not in the torrent');
  rec.sizeBytes = f.length;
  f.select();
  const tick = speedMeter(rec);
  await new Promise((resolve, reject) => {
    let lastProgress = Date.now();
    let lastBytes = -1;
    const iv = setInterval(() => {
      rec.received = f.downloaded;
      tick();
      emit();
      if (f.downloaded !== lastBytes) {
        lastBytes = f.downloaded;
        lastProgress = Date.now();
      }
      if (f.progress >= 1) {
        clearInterval(iv);
        resolve();
      } else if (Date.now() - lastProgress > STALL_MS) {
        clearInterval(iv);
        f.deselect();
        reject(new Error('Torrent stalled'));
      }
    }, 500);
    signal.addEventListener('abort', () => {
      clearInterval(iv);
      f.deselect();
      resolve();
    });
  });
  if (signal.aborted) return releaseTorrentIfIdle(rec.identifier, rec.key);
  // Wait until the file's bytes are flushed to disk before treating it as done.
  await new Promise((r) => setTimeout(r, 500));
  // The torrent may have been started by the player (stored in the streaming cache): copy it over.
  if (path.resolve(t.path) !== path.resolve(rec.root)) {
    const dest = absPath(rec);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(t.path, ...f.path.split(/[/\\]/)), dest);
  }
}

/** Drop the torrent from the client when nothing in it is downloading or seeding (ignoring `exceptKey`). */
async function releaseTorrentIfIdle(identifier, exceptKey) {
  const p = torrents.get(identifier);
  if (!p) return;
  const busy = Object.values(index).some(
    (r) =>
      r.identifier === identifier &&
      r.key !== exceptKey &&
      ((active.has(r.key) && r.method === 'torrent') || (r.status === 'done' && shouldSeed())),
  );
  if (busy || streaming.has(identifier)) return;
  torrents.delete(identifier);
  try {
    const t = await p;
    const client = await getClient();
    // Only a streaming-cache torrent may delete its data; download folders are never touched here.
    const isCache = path.resolve(t.path) === path.resolve(streamRoot());
    await new Promise((r) => client.remove(t, { destroyStore: isCache }, r));
  } catch {}
  cleanupTorrentLeftovers(identifier);
}

/**
 * After a torrent is released: delete everything in the item folder that isn't one of our downloads.
 * Torrent pieces straddle file boundaries, so BitTorrent also writes fragments of neighbouring files
 * (and BEP 47 padding files). They're needed while seeding, but are just clutter afterwards.
 */
function cleanupTorrentLeftovers(identifier) {
  const recs = Object.values(index).filter((r) => r.identifier === identifier);
  for (const root of new Set(recs.map((r) => r.root))) {
    const dir = path.join(root, identifier);
    const keep = new Set([path.join(dir, 'poster.jpg')]);
    for (const r of recs.filter((x) => x.root === root)) {
      keep.add(absPath(r));
      keep.add(`${absPath(r)}.part`);
      for (const sub of r.subtitles ?? []) keep.add(absPath(r, sub.file));
    }
    const walk = (d) => {
      for (const ent of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) {
          walk(p);
          if (!fs.readdirSync(p).length) fs.rmdirSync(p);
        } else if (!keep.has(p)) fs.rmSync(p, { force: true });
      }
    };
    walk(dir);
  }
}

const shouldSeed = () => torrentMode() !== 'off' && settings.seed;

async function startSeeding() {
  if (!shouldSeed()) return;
  const done = Object.values(index).filter((r) => r.status === 'done');
  for (const identifier of new Set(done.map((r) => r.identifier))) {
    try {
      const recs = done.filter((r) => r.identifier === identifier);
      const t = await getTorrent(identifier, recs[0].root);
      for (const r of recs) torrentFileFor(t, r)?.select(); // complete files: verified, then shared
    } catch (e) {
      console.warn('[seed]', identifier, e.message);
    }
  }
  emit();
}

async function stopSeeding() {
  for (const identifier of [...torrents.keys()]) await releaseTorrentIfIdle(identifier);
  sweepLeftovers();
  emit();
}

/** Clean torrent fragments for every item that isn't in a torrent right now (also covers past sessions). */
function sweepLeftovers() {
  if (shouldSeed()) return;
  for (const identifier of new Set(Object.values(index).map((r) => r.identifier))) {
    if (torrents.has(identifier)) continue;
    try {
      cleanupTorrentLeftovers(identifier);
    } catch (e) {
      console.warn('[downloads] cleanup', identifier, e.message);
    }
  }
}

function seedingStats() {
  if (!clientPromise || !shouldSeed()) return { active: false, items: 0, uploadSpeed: 0, uploaded: 0 };
  const stats = { active: true, items: torrents.size, uploadSpeed: 0, uploaded: 0 };
  // Filled in by the poller below (client is async).
  return { ...stats, ...lastSeedStats };
}
let lastSeedStats = {};
setInterval(async () => {
  if (!clientPromise || !shouldSeed()) return;
  const client = await getClient();
  lastSeedStats = { uploadSpeed: Math.round(client.uploadSpeed), uploaded: client.torrents.reduce((n, t) => n + t.uploaded, 0) };
  if (lastSeedStats.uploadSpeed > 0) emit();
}, 2000).unref();

// ---------- Extras (subtitles, poster) ----------

const POSTER_HOSTS = /(^|\.)(archive\.org|image\.tmdb\.org|wikimedia\.org)$/;

async function fetchToFile(url, dest) {
  const res = await net.fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function finish(rec) {
  debug('finish', rec.key);
  for (const s of rec.subtitles ?? []) {
    const dest = absPath(rec, s.file);
    if (!fs.existsSync(dest)) {
      await fetchToFile(`${IA}/download/${encodeURIComponent(rec.identifier)}/${s.file.split('/').map(encodeURIComponent).join('/')}`, dest).catch(() => {});
    }
  }
  const poster = path.join(rec.root, rec.identifier, 'poster.jpg');
  if (!fs.existsSync(poster)) {
    const url = rec.posterUrl && POSTER_HOSTS.test(new URL(rec.posterUrl).hostname) ? rec.posterUrl : `${IA}/services/img/${encodeURIComponent(rec.identifier)}`;
    await fetchToFile(url, poster).catch(() => fetchToFile(`${IA}/services/img/${encodeURIComponent(rec.identifier)}`, poster).catch(() => {}));
  }
  rec.status = 'done';
  rec.received = rec.sizeBytes = fs.statSync(absPath(rec)).size;
  rec.completedAt = Date.now();
  if (shouldSeed()) startSeeding();
  else if (rec.method === 'torrent') releaseTorrentIfIdle(rec.identifier, rec.key);
}

// ---------- Actions ----------

function add(payload) {
  const { identifier, itemTitle, year, video, posterUrl } = payload ?? {};
  if (!SAFE_ID.test(identifier ?? '')) throw new Error('Bad identifier');
  const file = safeRel(video?.file);
  const key = `${identifier}/${file}`;
  const existing = index[key];
  if (existing && existing.status !== 'error') return existing;
  index[key] = {
    key,
    identifier,
    file,
    root: settings.downloadDir,
    itemTitle: String(itemTitle ?? identifier),
    title: String(video.title ?? file),
    year: Number(year) || undefined,
    durationSec: Number(video.durationSec) || undefined,
    sizeBytes: Number(video.sizeBytes) || 0,
    received: 0,
    subtitles: (video.subtitles ?? [])
      .filter((s) => s.file)
      .map((s) => ({ file: safeRel(s.file), label: String(s.label ?? 'Subtitles'), lang: s.lang ? String(s.lang) : undefined })),
    posterUrl: typeof posterUrl === 'string' ? posterUrl : undefined,
    status: 'queued',
    addedAt: Date.now(),
  };
  saveIndex(true);
  emit();
  pump();
  return index[key];
}

function pause(key) {
  const rec = index[key];
  if (!rec || !['queued', 'downloading'].includes(rec.status)) return;
  active.get(key)?.abort();
  rec.status = 'paused';
  saveIndex(true);
  emit();
}

function resume(key) {
  const rec = index[key];
  if (!rec || !['paused', 'error'].includes(rec.status)) return;
  rec.status = 'queued';
  emit();
  pump();
}

async function remove(key) {
  const rec = index[key];
  if (!rec) return;
  active.get(key)?.abort();
  delete index[key];
  saveIndex(true);
  const t = torrents.get(rec.identifier);
  if (t) t.then((tt) => torrentFileFor(tt, rec)?.deselect()).catch(() => {});
  await releaseTorrentIfIdle(rec.identifier, key);
  for (const p of [absPath(rec), `${absPath(rec)}.part`, ...(rec.subtitles ?? []).map((s) => absPath(rec, s.file))]) {
    fs.rmSync(p, { force: true });
  }
  // Last download of this item: remove its folder (poster, torrent leftovers) too.
  if (!Object.values(index).some((r) => r.identifier === rec.identifier && r.root === rec.root)) {
    fs.rmSync(path.join(rec.root, rec.identifier), { recursive: true, force: true });
  }
  emit();
}

async function updateSettings(patch) {
  const before = shouldSeed();
  if (patch.torrentMode && ['off', 'fallback', 'prefer'].includes(patch.torrentMode)) settings.torrentMode = patch.torrentMode;
  if (typeof patch.seed === 'boolean') settings.seed = patch.seed;
  writeJson(userFile('downloads-settings.json'), settings);
  if (clientPromise) clientPromise.then(limitUpload).catch(() => {});
  if (!before && shouldSeed()) startSeeding();
  if (before && !shouldSeed()) stopSeeding();
  emit();
  return settings;
}

async function chooseFolder() {
  const win = BrowserWindow.getFocusedWindow() ?? undefined;
  const res = await dialog.showOpenDialog(win, {
    title: 'Choose download folder',
    defaultPath: settings.downloadDir,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths[0]) return settings;
  settings.downloadDir = res.filePaths[0]; // new downloads go here; existing ones stay where they are
  writeJson(userFile('downloads-settings.json'), settings);
  emit();
  return settings;
}

// ---------- matinee-media:// (local playback) ----------

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

function serveFile(file, request) {
  const size = fs.statSync(file).size;
  const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const range = request.headers.get('range');
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (m) {
    let start = m[1] ? Number(m[1]) : 0;
    let end = m[2] ? Number(m[2]) : size - 1;
    if (!m[1] && m[2]) {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    end = Math.min(end, size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' },
  });
}

/** Stream a file straight out of an item's torrent (player fallback when archive.org streaming fails). */
async function serveTorrentStream(identifier, file, request) {
  if (torrentMode() === 'off') return new Response('BitTorrent is off', { status: 403 });
  if (!SAFE_ID.test(identifier)) return new Response('Bad identifier', { status: 400 });
  streaming.add(identifier);
  const t = await getTorrent(identifier, streamRoot(), { sequential: true });
  const f = t.files.find((x) => x.path.replace(/\\/g, '/') === `${t.name}/${safeRel(file)}`);
  if (!f) return new Response('File is not in the torrent', { status: 404 });
  f.select();
  const size = f.length;
  const type = MIME[path.extname(f.name).toLowerCase()] ?? 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') ?? '');
  let start = 0;
  let end = size - 1;
  if (m) {
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  debug('torrent stream', identifier, file, start, end);
  return new Response(f.stream({ start, end }), {
    status: m ? 206 : 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      ...(m ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    },
  });
}

/** Player left a torrent stream: drop the torrent (and its cache) unless a download/seed still uses it. */
async function stopStream(identifier) {
  if (!streaming.delete(identifier)) return;
  await releaseTorrentIfIdle(identifier);
  emit();
}

function registerProtocol() {
  // matinee-media://video/<encoded key>   matinee-media://poster/<identifier>
  protocol.handle('matinee-media', (request) => {
    try {
      const u = new URL(request.url);
      const name = decodeURIComponent(u.pathname.slice(1));
      let file;
      if (u.hostname === 'transcode') {
        // ?src=<archive.org URL> or ?key=<finished download>, &t=<start seconds>
        const key = u.searchParams.get('key');
        const rec = key ? index[key] : undefined;
        const src = key ? (rec?.status === 'done' ? absPath(rec) : undefined) : u.searchParams.get('src');
        if (!src) return new Response('Not found', { status: 404 });
        const opts = {
          audio: u.searchParams.get('a'),
          burn: u.searchParams.get('burn'),
          subs: (u.searchParams.get('subs') ?? '').split(',').filter(Boolean),
          job: u.searchParams.get('job') ?? undefined,
        };
        return transcodeResponse(src, Math.max(0, Number(u.searchParams.get('t')) || 0), opts).catch(
          (e) => new Response(String(e.message), { status: 502 }),
        );
      }
      if (u.hostname === 'torrent') {
        const [identifier, ...rest] = name.split('/');
        return serveTorrentStream(identifier, rest.join('/'), request).catch((e) => new Response(String(e.message), { status: 502 }));
      }
      if (u.hostname === 'video') {
        const rec = index[name];
        if (rec?.status === 'done') file = absPath(rec);
      } else if (u.hostname === 'frame') {
        file = framePath(name);
      } else if (u.hostname === 'poster') {
        const rec = Object.values(index).find((r) => r.identifier === name);
        if (rec) file = path.join(rec.root, rec.identifier, 'poster.jpg');
      }
      if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
      return serveFile(file, request);
    } catch (e) {
      return new Response(String(e.message), { status: 400 });
    }
  });
}

// ---------- Wiring ----------

function initDownloads() {
  loadState();
  onNetworkChange(() => emit()); // the BitTorrent settings change with Tor
  fs.rmSync(streamRoot(), { recursive: true, force: true }); // leftovers from a crash
  registerProtocol();
  ipcMain.handle('downloads:list', () => listState());
  ipcMain.handle('downloads:add', (_e, payload) => add(payload));
  ipcMain.handle('downloads:pause', (_e, key) => pause(key));
  ipcMain.handle('downloads:resume', (_e, key) => resume(key));
  ipcMain.handle('downloads:remove', (_e, key) => remove(key));
  ipcMain.handle('downloads:settings', (_e, patch) => updateSettings(patch ?? {}));
  ipcMain.handle('downloads:chooseFolder', () => chooseFolder());
  ipcMain.handle('downloads:openFolder', () => {
    fs.mkdirSync(settings.downloadDir, { recursive: true });
    return shell.openPath(settings.downloadDir);
  });
  // reveal one finished (or partial) download in Finder / Explorer / the file manager
  ipcMain.handle('downloads:reveal', (_e, key) => {
    const rec = index[String(key)];
    if (!rec) return false;
    const file = absPath(rec);
    if (fs.existsSync(file)) shell.showItemInFolder(file);
    else if (fs.existsSync(file + '.part')) shell.showItemInFolder(file + '.part');
    else if (fs.existsSync(path.dirname(file))) shell.openPath(path.dirname(file));
    else return false;
    return true;
  });
  ipcMain.handle('downloads:streamStop', (_e, identifier) => stopStream(String(identifier)));
  ipcMain.handle('downloads:readSubtitle', (_e, key, i) => {
    const rec = index[key];
    const s = rec?.subtitles?.[i];
    if (!s) throw new Error('No such subtitle');
    return fs.readFileSync(absPath(rec, s.file), 'utf8');
  });
  pump();
  sweepLeftovers();
  setTimeout(startSeeding, 5000);
}

async function shutdownDownloads() {
  saveIndex(true);
  if (clientPromise) {
    const client = await clientPromise.catch(() => null);
    await new Promise((r) => (client ? client.destroy(r) : r()));
  }
  fs.rmSync(streamRoot(), { recursive: true, force: true });
}

module.exports = { initDownloads, shutdownDownloads };
