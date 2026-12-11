// Discord Rich Presence: "Watching <title>" on your Discord profile while a video plays.
//
// Off by default (it tells your friends what you watch). The player reports its state here; this module
// turns it into a Discord activity, at most one update every few seconds (Discord rate-limits them), and
// clears it when playback stops. Discord isn't required: if it isn't running nothing happens, and it's
// picked up as soon as it is. It's never used while Tor is on: the point of that is not to broadcast.
const { app, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { DiscordClient } = require('./discord-ipc.cjs');
const network = require('./network.cjs');

// the Discord application whose name ("Matinee") and icon show on the profile; public, not a secret
const CLIENT_ID = '1581071230054826046';
const MIN_GAP = 5000; // ms between updates
const RETRY = 30_000; // ms before looking for Discord again

const DEFAULTS = { enabled: false, hideTitle: false };
const settings = { ...DEFAULTS };
const file = () => path.join(app.getPath('userData'), 'presence.json');

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (typeof raw.enabled === 'boolean') settings.enabled = raw.enabled;
    if (typeof raw.hideTitle === 'boolean') settings.hideTitle = raw.hideTitle;
  } catch {
    // first run
  }
}
const save = () => {
  try {
    fs.writeFileSync(file(), JSON.stringify(settings));
  } catch {}
};

const clip = (s, n = 120) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The Discord activity for the player's `state`, or null when nothing should be shown. */
function buildActivity(state, opts = settings, now = Date.now()) {
  if (!state || !opts.enabled) return null;
  const hide = opts.hideTitle;
  const activity = {
    type: 3, // Watching
    details: hide ? 'Watching a video' : clip(state.title).padEnd(2, ' '),
    instance: false,
  };
  const status = [!state.playing && 'Paused', !hide && state.by && clip(state.by)].filter(Boolean).join(' · ');
  if (status) activity.state = status.padEnd(2, ' ');
  if (state.playing && state.dur > 0) {
    // the bar runs from where the video started (now minus the position) to where it will end
    const start = Math.round(state.at - state.pos * 1000);
    activity.timestamps = { start, end: Math.round(start + state.dur * 1000) };
  } else if (state.playing) {
    activity.timestamps = { start: Math.round(state.at - state.pos * 1000) };
  }
  if (!hide) {
    activity.assets = { large_image: `https://archive.org/services/img/${state.id}`, large_text: clip(state.title, 120).padEnd(2, ' ') };
    activity.buttons = [{ label: 'View on archive.org', url: `https://archive.org/details/${state.id}` }];
  }
  return activity;
}

let state; // what the player last reported
let client;
let timer;
let lastSent = 0;
let lastKey = '';

const wanted = () => (network.torOn() ? null : buildActivity(state));
const keyOf = (a) => (a ? JSON.stringify({ ...a, timestamps: a.timestamps && { s: Math.round(a.timestamps.start / 3000), e: !!a.timestamps.end } }) : '');

function schedule(delay) {
  clearTimeout(timer);
  timer = setTimeout(send, delay);
}

/** Make Discord match what's wanted now, soon (but not more often than it allows). */
function flush() {
  schedule(Math.max(0, lastSent + MIN_GAP - Date.now()));
}

async function send() {
  const activity = wanted();
  const key = keyOf(activity);
  if (key === lastKey && client?.connected) return;
  if (!activity && !client?.connected) {
    lastKey = '';
    return; // nothing shown and nothing to clear
  }
  try {
    if (!client?.connected) {
      client = new DiscordClient({ clientId: CLIENT_ID, onClose: () => { lastKey = ''; } });
      await client.connect();
    }
    lastSent = Date.now();
    await client.setActivity(activity);
    lastKey = key;
  } catch {
    client?.close();
    client = undefined;
    lastKey = '';
    if (wanted()) schedule(RETRY); // Discord isn't running (yet): look again later
  }
}

function sanitize(s) {
  if (!s || typeof s !== 'object') return undefined;
  const id = String(s.id ?? '');
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
  if (!/^[A-Za-z0-9._-]{1,200}$/.test(id)) return undefined;
  return {
    id,
    title: clip(s.title) || id,
    by: s.by ? clip(s.by) : undefined,
    pos: num(s.pos),
    dur: num(s.dur),
    playing: !!s.playing,
    at: Date.now(),
  };
}

const view = () => ({ ...settings, torBlocked: network.torOn() });

function initPresence() {
  load();
  ipcMain.handle('presence:get', () => view());
  ipcMain.handle('presence:set', (_e, patch = {}) => {
    if (typeof patch.enabled === 'boolean') settings.enabled = patch.enabled;
    if (typeof patch.hideTitle === 'boolean') settings.hideTitle = patch.hideTitle;
    save();
    flush();
    return view();
  });
  ipcMain.handle('presence:update', (_e, s) => {
    state = sanitize(s);
    if (settings.enabled && !network.torOn()) flush();
  });
  ipcMain.handle('presence:clear', () => {
    state = undefined;
    flush();
  });
  network.onChange(() => flush()); // Tor switched on: take it down
}

/** On quit: drop the connection (Discord then removes the activity). */
function shutdownPresence() {
  clearTimeout(timer);
  client?.close();
  client = undefined;
}

module.exports = { initPresence, shutdownPresence, buildActivity, CLIENT_ID };
