// Network privacy: optionally send everything through Tor.
//
// With "Route through Tor" on, all of the app's traffic (the window's pictures and video, the API calls in
// this process, the converter's input, update checks) goes through a Tor SOCKS5 proxy on this computer:
// the `tor` daemon (127.0.0.1:9050) or Tor Browser (127.0.0.1:9150). Matinee doesn't bundle Tor. Chromium
// hands the proxy host names rather than resolving them, so there are no DNS leaks, and with only the
// proxy configured nothing falls back to a direct connection: if Tor isn't running, requests fail.
//
// "Use archive.org's onion address" additionally sends requests for archive.org itself to its hidden
// service, so they never leave the Tor network. (Other hosts, e.g. the ia800000.us.archive.org file
// servers, have no onion address and are reached through a Tor exit as usual.)
//
// BitTorrent connects peers directly, which Tor can't carry, so it's off while this is on
// (downloads.cjs asks `torOn()`).
const { app, ipcMain, net, session } = require('electron');
const fs = require('node:fs');
const https = require('node:https');
const nodeNet = require('node:net');
const path = require('node:path');
const tls = require('node:tls');

const ONION = 'archivep75mbjunhxc6x4j5mwjmomyxb573v42baldlqu56ruil2oiad.onion';
const SOCKS = /^(\[[0-9a-f:]+\]|[A-Za-z0-9.-]+):\d{1,5}$/i;
const DEFAULTS = { tor: false, socks: '127.0.0.1:9050', onion: true };

let settings = { ...DEFAULTS };
const file = () => path.join(app.getPath('userData'), 'network.json');

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (typeof raw.tor === 'boolean') settings.tor = raw.tor;
    if (typeof raw.onion === 'boolean') settings.onion = raw.onion;
    if (typeof raw.socks === 'string' && SOCKS.test(raw.socks)) settings.socks = raw.socks;
  } catch {
    // first run
  }
}

const changed = [];
/** Call `fn` after the settings changed. */
const onChange = (fn) => changed.push(fn);
const torOn = () => settings.tor;
const onionOn = () => settings.tor && settings.onion;

/** What a request for `url` should use instead: archive.org's own host, as its onion address (https only). */
function onionUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && (u.hostname === 'archive.org' || u.hostname === 'www.archive.org')) {
      u.hostname = ONION;
      u.port = '';
      return u.toString();
    }
  } catch {}
  return undefined;
}

async function apply() {
  const ses = session.defaultSession;
  await ses.setProxy(
    settings.tor
      ? { mode: 'fixed_servers', proxyRules: `socks5://${settings.socks}`, proxyBypassRules: '<local>' } // <local>: 127.0.0.1 (the converter's relay) stays direct
      : { mode: 'system' },
  );
  await ses.closeAllConnections();
  await ses.clearHostResolverCache();
}

/** A SOCKS5 connection to host:port through `proxy` ("host:port"); the proxy resolves the name. */
function socks5(proxy, host, port) {
  return new Promise((resolve, reject) => {
    const i = proxy.lastIndexOf(':');
    const sock = nodeNet.connect(Number(proxy.slice(i + 1)), proxy.slice(0, i).replace(/^\[|\]$/g, ''));
    const fail = (e) => {
      sock.destroy();
      reject(e);
    };
    sock.setTimeout(60_000, () => fail(new Error('The Tor proxy didn’t answer.')));
    sock.once('error', fail);
    let buf = Buffer.alloc(0);
    let stage = 0;
    const need = () => (stage === 0 ? 2 : buf.length < 4 ? 4 : 4 + (buf[3] === 1 ? 4 : buf[3] === 4 ? 16 : 1 + (buf[4] ?? 0)) + 2);
    sock.on('data', function onData(d) {
      buf = Buffer.concat([buf, d]);
      if (buf.length < need()) return;
      if (stage === 0) {
        if (buf[0] !== 5 || buf[1] !== 0) return fail(new Error('The proxy isn’t a SOCKS5 proxy.'));
        stage = 1;
        buf = Buffer.alloc(0);
        const h = Buffer.from(host);
        sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
      } else {
        sock.removeListener('data', onData);
        sock.removeListener('error', fail);
        sock.setTimeout(0);
        if (buf[1] !== 0) return fail(new Error(`Tor couldn’t connect to ${host} (SOCKS error ${buf[1]}).`));
        resolve(sock);
      }
    });
    sock.once('connect', () => sock.write(Buffer.from([5, 1, 0])));
  });
}

class SocksAgent extends https.Agent {
  constructor(proxy) {
    super({ keepAlive: false });
    this.proxy = proxy;
  }
  createConnection(opts, cb) {
    socks5(this.proxy, opts.host || opts.hostname, Number(opts.port) || 443)
      .then((sock) => {
        const t = tls.connect({ socket: sock, servername: opts.servername || opts.host });
        t.once('secureConnect', () => cb(null, t));
        t.once('error', cb);
      })
      .catch(cb);
  }
}

/** For code that uses Node's https directly (big uploads): an agent that goes through Tor, or undefined for a direct connection. */
const httpsAgent = () => (settings.tor ? new SocksAgent(settings.socks) : undefined);

function initNetwork() {
  load();
  // redirect archive.org to its hidden service (the request is re-issued, so this covers net.fetch here and
  // the window's own requests alike)
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://archive.org/*', 'https://www.archive.org/*'] }, (details, cb) => {
    const to = onionOn() ? onionUrl(details.url) : undefined;
    cb(to ? { redirectURL: to } : {});
  });
  ipcMain.handle('network:get', () => ({ ...settings, onionHost: ONION }));
  ipcMain.handle('network:set', async (_e, patch) => {
    const next = { ...settings };
    if (typeof patch?.tor === 'boolean') next.tor = patch.tor;
    if (typeof patch?.onion === 'boolean') next.onion = patch.onion;
    if (typeof patch?.socks === 'string') {
      const s = patch.socks.trim();
      if (!SOCKS.test(s)) throw new Error('Enter the proxy as host:port, for example 127.0.0.1:9050.');
      next.socks = s;
    }
    settings = next;
    fs.writeFileSync(file(), JSON.stringify(settings), { mode: 0o600 });
    await apply();
    changed.forEach((fn) => fn());
    return { ...settings, onionHost: ONION };
  });
  // "Test": is the proxy there, is it Tor, and (with the onion address on) can archive.org's hidden service be reached
  ipcMain.handle('network:test', async () => {
    const out = { tor: undefined, onion: undefined, error: undefined };
    try {
      const res = await net.fetch('https://check.torproject.org/api/ip', { signal: AbortSignal.timeout(60_000), headers: { Accept: 'application/json' } });
      out.tor = !!(await res.json()).IsTor;
    } catch (e) {
      out.error = settings.tor
        ? `Couldn’t reach Tor at ${settings.socks}. Is Tor (or Tor Browser) running?`
        : String(e?.message ?? e);
      return out;
    }
    if (onionOn()) {
      try {
        const res = await net.fetch('https://archive.org/advancedsearch.php?q=identifier:night_of_the_living_dead&rows=1&output=json', { signal: AbortSignal.timeout(90_000) });
        out.onion = res.ok;
        if (!res.ok) out.error = `archive.org’s onion address answered HTTP ${res.status}.`;
      } catch (e) {
        out.onion = false;
        out.error = `Tor works, but archive.org’s onion address didn’t answer (${String(e?.message ?? e).replace(/^net::/, '')}).`;
      }
    }
    return out;
  });
  return apply();
}

module.exports = { initNetwork, onChange, httpsAgent, torOn, onionOn, ONION };
