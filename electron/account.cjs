// archive.org account: log in, and post reviews ("comments") as that account.
//
// Logging in uses archive.org's own login service (the one the official `ia` command-line tool uses). It
// answers with the account's screen name and its S3-style API keys. The password is sent once, straight
// to archive.org, and never stored; the keys are kept in userData/account.json, encrypted with the
// operating system's keychain (Electron safeStorage). Without a keychain (some Linux setups) the keys are
// only kept in memory until Matinee quits.
//
// The renderer never sees the keys: it only learns the screen name, and asks this process to post.
//
// My List syncs with a list called "Favorites" in the account's archive.org lists (the user lists service
// archive.org's own site uses, /services/users/me/lists). If there's no such list, a private one is made.
const { app, ipcMain, net, safeStorage, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const LOGIN_URL = 'https://archive.org/services/xauthn/?op=login';
const REVIEWS_URL = 'https://archive.org/services/reviews.php';
const LISTS_URL = 'https://archive.org/services/users/me/lists';
const IDENTIFIER = /^[A-Za-z0-9._-]{1,100}$/;
const FAVORITES = /^\s*favou?rites\s*$/i;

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
  favorites = undefined;
  save();
  broadcast();
  return status();
}

/** Post (or replace) this account's review of an item. archive.org keeps one review per account per item. */
async function postReview(identifier, review) {
  if (!account) throw new Error('Log in to your archive.org account in Settings first.');
  if (!IDENTIFIER.test(String(identifier))) throw new Error('Invalid item.');
  const body = String(review?.body ?? '').trim();
  const title = String(review?.title ?? '').trim();
  if (!title) throw new Error('Give your comment a subject.');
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

// ---------- Favorites list (My List sync) ----------

/** @type {{ id: string|number, name: string, members: Map<string, string|number> } | undefined} */
let favorites;

async function lists(suffix = '', init = {}) {
  if (!account) throw new Error('Log in to your archive.org account in Settings first.');
  const res = await net.fetch(LISTS_URL + suffix, {
    ...init,
    headers: {
      Authorization: `LOW ${account.access}:${account.secret}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403 || j.error === 'Unauthorized') {
    throw new Error('archive.org didn’t accept your login for your lists. Try logging out and in again in Settings.');
  }
  if (!res.ok || j.success === false) {
    throw new Error(`archive.org couldn’t ${init.method === 'DELETE' ? 'update' : 'read'} your Favorites list (${j.error || `HTTP ${res.status}`}).`);
  }
  return j.value;
}

/** The account's Favorites list (made if missing), with its members. */
async function favoritesList() {
  const all = (await lists()) ?? [];
  let list = all.find((l) => FAVORITES.test(String(l.list_name ?? '')));
  if (!list) {
    list = await lists('', {
      method: 'POST',
      body: JSON.stringify({ list_name: 'Favorites', description: 'Saved in Matinee', is_private: true }),
    });
  }
  if (!Array.isArray(list?.members)) list = await lists(`/${encodeURIComponent(list.id)}`);
  favorites = {
    id: list.id,
    name: list.list_name,
    members: new Map((list.members ?? []).filter((m) => m.identifier).map((m) => [m.identifier, m.member_id])),
  };
  return { name: favorites.name, identifiers: [...favorites.members.keys()] };
}

async function favoritesAdd(identifier) {
  if (!IDENTIFIER.test(String(identifier))) throw new Error('Invalid item.');
  if (!favorites) await favoritesList();
  if (favorites.members.has(identifier)) return;
  const member = await lists(`/${encodeURIComponent(favorites.id)}/members`, { method: 'POST', body: JSON.stringify({ identifier }) });
  if (member?.member_id != null) favorites.members.set(identifier, member.member_id);
  else await favoritesList(); // learn the new member's id
}

async function favoritesRemove(identifier) {
  if (!IDENTIFIER.test(String(identifier))) throw new Error('Invalid item.');
  if (!favorites) await favoritesList();
  const memberId = favorites.members.get(identifier);
  if (memberId == null) return;
  await lists(`/${encodeURIComponent(favorites.id)}/members/${encodeURIComponent(memberId)}`, { method: 'DELETE' });
  favorites.members.delete(identifier);
}

function initAccount() {
  load();
  ipcMain.handle('account:status', () => status());
  ipcMain.handle('account:login', (_e, email, password) => login(email, password));
  ipcMain.handle('account:logout', () => logout());
  ipcMain.handle('account:review', (_e, identifier, review) => postReview(identifier, review));
  ipcMain.handle('favorites:list', () => favoritesList());
  ipcMain.handle('favorites:add', (_e, identifier) => favoritesAdd(identifier));
  ipcMain.handle('favorites:remove', (_e, identifier) => favoritesRemove(identifier));
}

/** The logged-in account's keys, for other main-process modules (uploads). Never sent to the renderer. */
const accountKeys = () => (account ? { ...account } : undefined);

module.exports = { initAccount, accountKeys };
