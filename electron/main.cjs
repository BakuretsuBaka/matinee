// Electron main process: owns the window and does all network I/O to archive.org
// (several archive.org endpoints don't send CORS headers, so the renderer can't call them directly).
const { app, BrowserWindow, ipcMain, net, shell } = require('electron');
const path = require('node:path');
const { initUpdater } = require('./updater.cjs');
const { initDownloads, shutdownDownloads } = require('./downloads.cjs'); // also registers matinee-media://
const { initAccount } = require('./account.cjs');
const { initTranscode } = require('./transcode.cjs');
const { initNetwork } = require('./network.cjs');
const { initUpload } = require('./upload.cjs');
const { initPresence, shutdownPresence } = require('./presence.cjs');

const ALLOWED_HOSTS = /(^|\.)archive\.org$/;

// Test hooks: a throwaway profile folder, and pretending archive.org is unreachable.
if (process.env.MATINEE_USER_DATA) app.setPath('userData', process.env.MATINEE_USER_DATA);

function assertAllowed(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.test(u.hostname)) {
    throw new Error(`Blocked request to ${u.hostname}`);
  }
}

async function fetchArchive(url, as) {
  assertAllowed(url);
  if (process.env.MATINEE_SIMULATE_OFFLINE) throw new Error('net::ERR_INTERNET_DISCONNECTED (simulated)');
  // archive.org's search is often slow or drops connections: give up after 30 s, and retry once on a
  // dropped connection or a 5xx, instead of hanging forever
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await net.fetch(url, {
        headers: { Accept: as === 'json' ? 'application/json' : '*/*' },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status >= 500 && attempt === 0) continue;
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return as === 'json' ? await res.json() : await res.text();
    } catch (e) {
      const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      if (attempt > 0 || timedOut || /^HTTP 4/.test(e?.message)) throw e;
    }
  }
}

ipcMain.handle('ia:json', (_e, url) => fetchArchive(url, 'json'));

// Wikidata / Wikimedia Commons (keyless artwork lookup). Wikimedia asks API clients to send a
// descriptive User-Agent.
const WIKI_HOSTS = new Set(['query.wikidata.org', 'commons.wikimedia.org']);
ipcMain.handle('wiki:json', async (_e, url, form) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !WIKI_HOSTS.has(u.hostname)) throw new Error(`Blocked request to ${u.hostname}`);
  const body = form ? new URLSearchParams(form).toString() : undefined; // long SPARQL queries go as POST
  const res = await net.fetch(u.toString(), {
    method: body ? 'POST' : 'GET',
    body,
    headers: {
      ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      Accept: u.hostname === 'query.wikidata.org' ? 'application/sparql-results+json' : 'application/json',
      'User-Agent': `Matinee/${app.getVersion()} (desktop app for archive.org films; Electron)`,
    },
  });
  if (!res.ok) {
    if (process.env.MATINEE_DEBUG) console.log("[wiki]", res.status, u.hostname, res.headers.get("retry-after"), (await res.text()).slice(0, 300));
    throw new Error(`Wikimedia HTTP ${res.status}`);
  }
  return res.json();
});

// TMDb (artwork lookup). The renderer passes only an API path + params; the host is fixed here.
// Accepts either a v3 API key or a v4 read-access token (JWT, starts with "eyJ").
ipcMain.handle('tmdb:json', async (_e, apiPath, params, key) => {
  if (typeof apiPath !== 'string' || !/^\/[\w/.-]+$/.test(apiPath)) throw new Error('Bad TMDb path');
  if (typeof key !== 'string' || !key.trim()) throw new Error('No TMDb key');
  const url = new URL(`https://api.themoviedb.org/3${apiPath}`);
  for (const [k, v] of Object.entries(params ?? {})) if (v != null && v !== '') url.searchParams.set(k, String(v));
  const headers = { Accept: 'application/json' };
  const k = key.trim();
  if (k.startsWith('eyJ')) headers.Authorization = `Bearer ${k}`;
  else url.searchParams.set('api_key', k);
  const res = await net.fetch(url.toString(), { headers });
  if (res.status === 401) throw new Error('TMDb rejected the API key (401)');
  if (res.status === 429) throw new Error('TMDb rate limit (429)');
  if (!res.ok) throw new Error(`TMDb HTTP ${res.status}`);
  return res.json();
});
ipcMain.handle('ia:text', (_e, url) => fetchArchive(url, 'text'));
ipcMain.handle('app:openExternal', (_e, url) => {
  assertAllowed(url);
  return shell.openExternal(url);
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0b0b0f',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Links that would open new windows go to the system browser instead (known hosts only).
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' && (ALLOWED_HOSTS.test(u.hostname) || /(^|\.)themoviedb\.org$/.test(u.hostname))) {
        shell.openExternal(url);
      }
    } catch {}
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const route = process.env.MATINEE_ROUTE; // e.g. "/title/night_of_the_living_dead"
  if (devUrl) win.loadURL(devUrl + (route ? `#${route}` : ''));
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), route ? { hash: route } : undefined);

  // Dev/CI helper: MATINEE_SCREENSHOT=out.png captures the window after a delay, then quits.
  const shot = process.env.MATINEE_SCREENSHOT;
  if (shot) {
    win.webContents.on('console-message', (_e, level, msg) => level >= 2 && console.log('[renderer]', msg));
    setTimeout(async () => {
      // MATINEE_PREPARE runs before the capture (e.g. scroll something into view); MATINEE_EVAL runs after.
      if (process.env.MATINEE_PREPARE) {
        await win.webContents.executeJavaScript(process.env.MATINEE_PREPARE);
        await new Promise((r) => setTimeout(r, 500));
      }
      const img = await win.webContents.capturePage();
      require('node:fs').writeFileSync(shot, img.toPNG());
      if (process.env.MATINEE_EVAL) console.log('[eval]', await win.webContents.executeJavaScript(process.env.MATINEE_EVAL));
      app.quit();
    }, Number(process.env.MATINEE_SCREENSHOT_DELAY ?? 6000));
  }
}

app.whenReady().then(async () => {
  // packaged apps get their icon from electron-builder; in `npm run dev` show it in the Dock too
  if (!app.isPackaged && process.platform === 'darwin') app.dock.setIcon(path.join(__dirname, '../build/icon.png'));
  await initNetwork(); // the proxy (Tor) is in place before anything connects
  initUpdater();
  initDownloads();
  initAccount();
  initTranscode();
  initUpload();
  initPresence();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

// Let torrents close cleanly and flush download state before quitting.
let shuttingDown = false;
app.on('before-quit', (e) => {
  if (shuttingDown) return;
  shuttingDown = true;
  e.preventDefault();
  shutdownPresence();
  Promise.race([shutdownDownloads(), new Promise((r) => setTimeout(r, 3000))]).finally(() => app.quit());
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
