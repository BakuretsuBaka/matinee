// Uploading a video to archive.org (needs the logged-in account, see account.cjs).
//
// archive.org takes uploads through an S3-compatible API: `PUT https://s3.us.archive.org/<identifier>/<file>`
// with `authorization: LOW <access>:<secret>`; the headers `x-archive-meta-*` become the item's metadata
// and `x-archive-auto-make-bucket` creates the item. Afterwards archive.org makes its own streaming copies
// (the "derive" step), which takes from a few minutes to hours, then the video shows up in Matinee.
//
// The renderer can't read files (sandbox) and never sees the keys: it asks this process for a file picker,
// and may only upload files that were picked that way.
const { app, BrowserWindow, dialog, ipcMain, net } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const crypto = require('node:crypto');
const { accountKeys } = require('./account.cjs');
const { httpsAgent } = require('./network.cjs');

// MATINEE_S3_URL / MATINEE_META_URL are test hooks (a local fake of archive.org).
const S3 = process.env.MATINEE_S3_URL || 'https://s3.us.archive.org';
const META = process.env.MATINEE_META_URL || 'https://archive.org/metadata';
const VIDEO_EXT = ['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'mpg', 'mpeg', 'ogv', 'ogg', 'wmv', 'flv', '3gp', 'ts', 'm2ts', 'vob'];
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm', mov: 'video/quicktime', avi: 'video/x-msvideo', mpg: 'video/mpeg', mpeg: 'video/mpeg', ogv: 'video/ogg', ogg: 'video/ogg', wmv: 'video/x-ms-wmv', flv: 'video/x-flv', '3gp': 'video/3gpp' };
const LICENSES = {
  cc0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  pdm: 'https://creativecommons.org/publicdomain/mark/1.0/',
  'cc-by': 'https://creativecommons.org/licenses/by/4.0/',
  'cc-by-sa': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'cc-by-nc': 'https://creativecommons.org/licenses/by-nc/4.0/',
};
const MAX_ATTEMPTS = 3;

/** @typedef {{ id: string, identifier: string, title: string, fileName: string, size: number, sent: number, status: 'queued'|'uploading'|'done'|'error'|'cancelled', error?: string, addedAt: number, finishedAt?: number }} Job */
/** @type {Job[]} */
let jobs = [];
/** @type {Map<string, { path: string, name: string, size: number }>} */
const picked = new Map(); // what the file picker returned: the only files that may be uploaded
/** @type {Map<string, { abort: () => void, cancelled: boolean }>} */
const running = new Map();
let draining = false;

const store = () => path.join(app.getPath('userData'), 'uploads.json');
function load() {
  try {
    jobs = JSON.parse(fs.readFileSync(store(), 'utf8')).map((j) =>
      j.status === 'uploading' || j.status === 'queued' ? { ...j, status: 'error', error: 'Matinee was closed before this finished.' } : j,
    );
  } catch {}
}
function save() {
  try {
    fs.writeFileSync(store(), JSON.stringify(jobs.slice(-50)));
  } catch {}
}
function emit() {
  save();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('upload:changed', jobs);
}

/** A header value: plain ASCII as is, anything else as archive.org's `uri(…)` form. */
const header = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `uri(${encodeURIComponent(v)})`);

function slug(title) {
  const s = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return s || 'video';
}

async function identifierFree(identifier) {
  const res = await net.fetch(`${META}/${encodeURIComponent(identifier)}`, { signal: AbortSignal.timeout(30_000) });
  const j = await res.json().catch(() => undefined);
  return !!j && typeof j === 'object' && Object.keys(j).length === 0;
}

async function newIdentifier(title) {
  for (let i = 0; i < 4; i++) {
    const id = `${slug(title)}-${crypto.randomBytes(3).toString('hex')}`;
    try {
      if (await identifierFree(id)) return id;
    } catch {
      return id; // couldn't ask; six random hex digits make a clash very unlikely
    }
  }
  return `${slug(title)}-${crypto.randomBytes(6).toString('hex')}`;
}

function cleanMeta(m) {
  const title = String(m?.title ?? '').trim().slice(0, 200);
  if (!title) throw new Error('Give the video a title.');
  const description = String(m?.description ?? '').trim().slice(0, 20_000);
  const subjects = (Array.isArray(m?.subjects) ? m.subjects : [])
    .map((s) => String(s).trim().replace(/[;\n]/g, ' ').slice(0, 80))
    .filter(Boolean)
    .slice(0, 30);
  const creator = String(m?.creator ?? '').trim().slice(0, 200);
  const date = String(m?.date ?? '').trim();
  if (date && !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(date)) throw new Error('The date should look like 2024, 2024-05 or 2024-05-17.');
  const license = m?.license && m.license !== 'none' ? m.license : undefined;
  if (license && !LICENSES[license]) throw new Error('Unknown licence.');
  return { title, description, subjects, creator, date, license };
}

/** One PUT of the whole file, with progress. Resolves when archive.org has stored it. (Node's https rather than
 *  Electron's net: it needs an exact Content-Length, which net.request doesn't allow, and Tor goes through
 *  network.cjs's SOCKS agent.) */
function putFile(job, filePath, headers, handle) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${S3}/${encodeURIComponent(job.identifier)}/${encodeURIComponent(job.fileName)}`);
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request(url, { method: 'PUT', headers: { ...headers, 'content-length': String(job.size) }, agent: url.protocol === 'https:' ? httpsAgent() : undefined });
    const file = fs.createReadStream(filePath, { highWaterMark: 1 << 20 });
    handle.abort = () => {
      file.destroy();
      req.destroy(Object.assign(new Error('Cancelled.'), { cancelled: true }));
    };
    let lastEmit = 0;
    file.on('data', (c) => {
      job.sent += c.length;
      if (Date.now() - lastEmit > 400) {
        lastEmit = Date.now();
        emit();
      }
    });
    file.on('error', (e) => req.destroy(e)); // (the file vanished: not worth retrying)
    req.on('response', (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) return resolve();
        const msg = /<Message>([^<]*)<\/Message>/.exec(body)?.[1] ?? /<Code>([^<]*)<\/Code>/.exec(body)?.[1];
        const err = new Error(
          res.statusCode === 401 || res.statusCode === 403
            ? `archive.org didn’t accept your login for uploading${msg ? ` (${msg})` : ''}. Try logging out and in again in Settings.`
            : `archive.org refused the upload (HTTP ${res.statusCode}${msg ? `: ${msg}` : ''}).`,
        );
        err.retry = res.statusCode >= 500; // 503 SlowDown and friends
        reject(err);
      });
    });
    req.on('error', (e) => {
      if (e.cancelled) return reject(e);
      e.retry = e.code !== 'ENOENT' && e.code !== 'EACCES'; // a dropped connection, not a bad file
      reject(e);
    });
    file.pipe(req);
  });
}

async function runJob(job, filePath, meta) {
  const keys = accountKeys();
  if (!keys) throw new Error('Log in to your archive.org account in Settings first.');
  const headers = {
    authorization: `LOW ${keys.access}:${keys.secret}`,
    'x-archive-auto-make-bucket': '1',
    'x-archive-meta-mediatype': 'movies',
    'x-archive-meta-collection': 'opensource_movies', // the Community Video collection
    'x-archive-meta-title': header(meta.title),
    'x-archive-size-hint': String(job.size),
    'x-archive-queue-derive': '1',
    'content-type': MIME[path.extname(job.fileName).slice(1).toLowerCase()] || 'application/octet-stream',
  };
  if (meta.description) headers['x-archive-meta-description'] = header(meta.description.replace(/\r?\n/g, '<br>\n'));
  if (meta.subjects.length) headers['x-archive-meta-subject'] = header(meta.subjects.join(';'));
  if (meta.creator) headers['x-archive-meta-creator'] = header(meta.creator);
  if (meta.date) headers['x-archive-meta-date'] = meta.date;
  if (meta.license) headers['x-archive-meta-licenseurl'] = LICENSES[meta.license];
  headers['x-archive-meta-uploader'] = header(keys.screenname || 'Matinee');
  headers['x-archive-meta-scanner'] = `Matinee ${app.getVersion()}`;

  const handle = { abort: () => {}, cancelled: false };
  running.set(job.id, handle);
  try {
    for (let attempt = 1; ; attempt++) {
      job.sent = 0;
      job.status = 'uploading';
      job.error = undefined;
      emit();
      try {
        await putFile(job, filePath, headers, handle);
        return;
      } catch (e) {
        if (handle.cancelled || e.cancelled) throw Object.assign(new Error('Cancelled.'), { cancelled: true });
        if (!e.retry || attempt >= MAX_ATTEMPTS) throw e;
        job.error = `Trying again (${attempt}/${MAX_ATTEMPTS - 1}): ${String(e.message).replace(/^net::/, '')}`;
        emit();
        await new Promise((r) => setTimeout(r, 4000 * attempt));
      }
    }
  } finally {
    running.delete(job.id);
  }
}

/** @type {{ job: Job, path: string, meta: ReturnType<typeof cleanMeta> }[]} */
const queue = [];
async function drain() {
  if (draining) return;
  draining = true;
  try {
    for (let next; (next = queue.shift()); ) {
      const { job } = next;
      if (job.status === 'cancelled') continue;
      try {
        await runJob(job, next.path, next.meta);
        job.status = 'done';
        job.sent = job.size;
        job.error = undefined;
      } catch (e) {
        job.status = e.cancelled ? 'cancelled' : 'error';
        job.error = e.cancelled ? undefined : String(e.message ?? e).replace(/^net::/, '');
      }
      job.finishedAt = Date.now();
      emit();
    }
  } finally {
    draining = false;
  }
}

async function pick(win) {
  const r = await dialog.showOpenDialog(win ?? undefined, {
    title: 'Choose a video to upload',
    properties: ['openFile'],
    filters: [{ name: 'Video', extensions: VIDEO_EXT }, { name: 'All files', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePaths[0]) return undefined;
  const p = r.filePaths[0];
  const st = fs.statSync(p);
  if (!st.isFile() || st.size === 0) throw new Error('That file is empty.');
  const token = crypto.randomUUID();
  picked.set(token, { path: p, name: path.basename(p), size: st.size });
  return { token, name: path.basename(p), size: st.size };
}

async function start(req) {
  const keys = accountKeys();
  if (!keys) throw new Error('Log in to your archive.org account in Settings first.');
  if (!req?.rights) throw new Error('Confirm that you have the right to share this video.');
  const file = picked.get(req?.token);
  if (!file) throw new Error('Choose the file again.');
  const meta = cleanMeta(req.meta);
  const identifier = await newIdentifier(meta.title);
  /** @type {Job} */
  const job = { id: crypto.randomUUID(), identifier, title: meta.title, fileName: file.name.replace(/[^\w.\- ()]+/g, '_'), size: file.size, sent: 0, status: 'queued', addedAt: Date.now() };
  jobs.push(job);
  picked.delete(req.token);
  queue.push({ job, path: file.path, meta });
  emit();
  void drain();
  return job;
}

function cancel(id) {
  const job = jobs.find((j) => j.id === id);
  if (!job || (job.status !== 'queued' && job.status !== 'uploading')) return;
  job.status = 'cancelled';
  const h = running.get(id);
  if (h) {
    h.cancelled = true;
    h.abort();
  }
  emit();
}

function initUpload() {
  load();
  ipcMain.handle('upload:list', () => jobs);
  ipcMain.handle('upload:pick', (e) => pick(BrowserWindow.fromWebContents(e.sender)));
  ipcMain.handle('upload:start', (_e, req) => start(req));
  ipcMain.handle('upload:cancel', (_e, id) => cancel(id));
  ipcMain.handle('upload:forget', (_e, id) => {
    jobs = jobs.filter((j) => j.id !== id || j.status === 'uploading' || j.status === 'queued');
    emit();
  });
}

module.exports = { initUpload, cleanMeta, slug, header };
