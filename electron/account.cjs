// archive.org account: log in, and post reviews ("comments") as that account.
//
// Logging in uses archive.org's own login service (the one the official `ia` command-line tool uses). It
// answers with the account's screen name and its S3-style API keys. The password is sent once, straight
// to archive.org, and never stored; the keys are kept in userData/account.json, encrypted with the
// operating system's keychain (Electron safeStorage). Without a keychain (some Linux setups) the keys are
// only kept in memory until Matinee quits.
//
// The renderer never sees the keys: it only learns the screen name, and asks this process to post.
const { app, ipcMain, net, safeStorage, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const LOGIN_URL = 'https://archive.org/services/xauthn/?op=login';
const REVIEWS_URL = 'https://archive.org/services/reviews.php';
const IDENTIFIER = /^[A-Za-z0-9._-]{1,100}$/;

/** @type {{ screenname: string, access: string, secret: string } | undefined} */
let account;
let persisted = false;

const file = () => path.join(app.getPath('userData'), 'account.json');

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!raw.enc || !safeStorage.isEncryptionAvailable()) return;
    const keys = JSON.parse(safeStorage.decryptString(Buffer.from(raw.enc, 'base64')));
    if (keys.access && keys.secret) {
      account = { screenname: raw.screenname, access: keys.access, secret: keys.secret };
      persisted = true;
    }
  } catch {
    // no saved account, or it can't be decrypted on this machine: stay logged out
  }
}

function save() {
  try {
    if (!account) {
      fs.rmSync(file(), { force: true });
      persisted = false;
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      persisted = false; // keep it in memory only
      return;
    }
    const enc = safeStorage.encryptString(JSON.stringify({ access: account.access, secret: account.secret })).toString('base64');
    fs.writeFileSync(file(), JSON.stringify({ screenname: account.screenname, enc }), { mode: 0o600 });
    persisted = true;
  } catch {
    persisted = false;
  }
}

const status = () => ({ loggedIn: !!account, screenname: account?.screenname, remembered: persisted });

function broadcast() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('account:changed', status());
}

const LOGIN_ERRORS = {
  account_not_found: 'No archive.org account uses that email address.',
  account_bad_password: 'That password is wrong.',
  account_not_verified: 'This account isn’t verified yet. Check your email for archive.org’s verification link.',
  account_locked: 'This archive.org account is locked.',
};

async function login(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
    throw new Error('Enter your email address and password.');
  }
  const res = await net.fetch(LOGIN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: email.trim(), password }).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  const j = await res.json().catch(() => ({}));
  const v = j.values ?? {};
  if (!j.success || !v.s3?.access || !v.s3?.secret) {
    const reason = v.reason ?? j.error;
    throw new Error(LOGIN_ERRORS[reason] ?? `archive.org didn’t accept the login${reason ? ` (${reason})` : ''}.`);
  }
  account = { screenname: v.screenname || email.trim(), access: v.s3.access, secret: v.s3.secret };
  save();
  broadcast();
  return status();
}

function logout() {
  account = undefined;
  save();
  broadcast();
  return status();
}

/** Post (or replace) this account's review of an item. archive.org keeps one review per account per item. */
async function postReview(identifier, review) {
  if (!account) throw new Error('Log in to your archive.org account in Settings first.');
  if (!IDENTIFIER.test(String(identifier))) throw new Error('Invalid item.');
  const body = String(review?.body ?? '').trim();
  const title = String(review?.title ?? '').trim() || body.slice(0, 60);
  if (!body) throw new Error('Write something first.');
  const payload = { title: title.slice(0, 255), body: body.slice(0, 5000) };
  const stars = Number(review?.stars);
  if (stars >= 1 && stars <= 5) payload.stars = Math.round(stars);

  const url = new URL(REVIEWS_URL);
  url.searchParams.set('identifier', identifier);
  const res = await net.fetch(url.toString(), {
    method: 'POST',
    headers: { Authorization: `LOW ${account.access}:${account.secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    throw new Error('archive.org didn’t accept your login for this. Try logging out and in again in Settings.');
  }
  if (!res.ok || j.success === false) throw new Error(j.error || `archive.org couldn’t save the comment (HTTP ${res.status}).`);
  return { screenname: account.screenname, title: payload.title, body: payload.body, stars: payload.stars };
}

function initAccount() {
  load();
  ipcMain.handle('account:status', () => status());
  ipcMain.handle('account:login', (_e, email, password) => login(email, password));
  ipcMain.handle('account:logout', () => logout());
  ipcMain.handle('account:review', (_e, identifier, review) => postReview(identifier, review));
}

module.exports = { initAccount };
