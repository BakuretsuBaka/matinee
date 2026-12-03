// Auto-updates from GitHub Releases.
//
//  - Windows (NSIS) and Linux (AppImage/deb): electron-updater, which reads the latest*.yml files
//    electron-builder publishes with each release.
//  - macOS: Apple's updater (Squirrel.Mac) refuses unsigned apps, so we do it ourselves: find the
//    latest release, download the right .zip for this CPU, unpack it, and on "Restart" swap the
//    .app bundle in place with a tiny shell script that runs after we quit, then relaunch.
//
// The renderer sees one status object over IPC ('update:status') and can call check/install.
const { app, BrowserWindow, ipcMain, net, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO = 'BakuretsuBaka/matinee'; // keep in sync with src/config.ts and package.json "build.publish"
const RELEASES_PAGE = `https://github.com/${REPO}/releases/latest`;
const CHECK_EVERY_MS = 6 * 3600 * 1000;

/** @type {{state: 'disabled'|'idle'|'checking'|'none'|'downloading'|'ready'|'error', current: string, version?: string, progress?: number, error?: string}} */
let status = { state: 'idle', current: app.getVersion() };

function send(patch) {
  status = { ...status, ...patch };
  if (patch.state && patch.state !== 'error') delete status.error;
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:status', status);
}

/** true if version a > b (plain x.y.z). */
function isNewer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

// ---------- Windows / Linux ----------

function electronUpdater() {
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // if you ignore the prompt, it installs next time you quit
  autoUpdater.on('checking-for-update', () => send({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => send({ state: 'downloading', version: i.version, progress: 0 }));
  autoUpdater.on('update-not-available', () => send({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', progress: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => send({ state: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => send({ state: 'error', error: String(e?.message ?? e) }));
  return {
    check: () => autoUpdater.checkForUpdates().catch(() => {}),
    install: () => autoUpdater.quitAndInstall(false, true),
  };
}

// ---------- macOS ----------

const run = (cmd, args) =>
  new Promise((resolve, reject) => execFile(cmd, args, (err, stdout) => (err ? reject(err) : resolve(stdout))));

async function download(url, file, total, onProgress) {
  const res = await net.fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const out = fs.createWriteStream(file);
  const reader = res.body.getReader();
  let got = 0;
  let last = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct !== last) onProgress((last = pct));
  }
  await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
}

/** The running .app bundle, e.g. /Applications/Matinee.app */
const currentBundle = () => path.resolve(app.getPath('exe'), '..', '..', '..');

function macUpdater() {
  let staged; // { version, appPath }

  async function check() {
    if (status.state === 'downloading') return;
    send({ state: 'checking' });
    try {
      const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Matinee/${app.getVersion()}` },
      });
      if (res.status === 404) return send({ state: 'none' }); // no releases yet
      if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
      const release = await res.json();
      const version = String(release.tag_name ?? '').replace(/^v/, '');
      if (!isNewer(version, app.getVersion())) return send({ state: 'none' });
      if (staged?.version === version) return send({ state: 'ready', version });

      const arm = process.arch === 'arm64';
      const asset = (release.assets ?? []).find((a) => /-mac\.zip$/.test(a.name) && arm === /arm64/.test(a.name));
      if (!asset) throw new Error('The latest release has no macOS download for this Mac');

      send({ state: 'downloading', version, progress: 0 });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matinee-update-'));
      const zip = path.join(dir, 'update.zip');
      await download(asset.browser_download_url, zip, asset.size, (progress) => send({ progress }));
      await run('/usr/bin/ditto', ['-x', '-k', zip, dir]);
      const name = fs.readdirSync(dir).find((n) => n.endsWith('.app'));
      if (!name) throw new Error('Update archive did not contain an app');
      staged = { version, appPath: path.join(dir, name) };
      send({ state: 'ready', version });
    } catch (e) {
      send({ state: 'error', error: String(e?.message ?? e) });
    }
  }

  function install() {
    if (!staged) return;
    const bundle = currentBundle();
    const movable =
      bundle.endsWith('.app') && !bundle.includes('/AppTranslocation/') && !bundle.startsWith('/Volumes/');
    try {
      if (!movable) throw new Error();
      fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    } catch {
      // Running from the disk image or a read-only folder: can't replace ourselves.
      send({ state: 'error', error: 'Move Matinee to your Applications folder to enable automatic updates.' });
      shell.openExternal(RELEASES_PAGE);
      return;
    }
    // Wait for this process to exit, swap bundles (restoring the old one if the move fails), relaunch.
    const script = [
      'while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done',
      'rm -rf "$OLD.previous"',
      'mv "$OLD" "$OLD.previous" || exit 1',
      'if mv "$NEW" "$OLD"; then rm -rf "$OLD.previous"; else mv "$OLD.previous" "$OLD"; fi',
      'xattr -dr com.apple.quarantine "$OLD" 2>/dev/null',
      'open "$OLD"',
    ].join('\n');
    spawn('/bin/sh', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PID: String(process.pid), OLD: bundle, NEW: staged.appPath },
    }).unref();
    app.quit();
  }

  return { check, install };
}

// ---------- Wiring ----------

function initUpdater() {
  const enabled = app.isPackaged || process.env.MATINEE_UPDATER_TEST === '1';
  let impl;
  if (enabled) impl = process.platform === 'darwin' ? macUpdater() : electronUpdater();
  else status = { state: 'disabled', current: app.getVersion() };

  ipcMain.handle('update:get', () => status);
  ipcMain.handle('update:check', () => impl?.check());
  ipcMain.handle('update:install', () => impl?.install());
  ipcMain.handle('update:openReleases', () => shell.openExternal(RELEASES_PAGE));

  if (impl) {
    setTimeout(() => impl.check(), 8000); // let the UI load first
    setInterval(() => impl.check(), CHECK_EVERY_MS);
  }
}

module.exports = { initUpdater, isNewer };
