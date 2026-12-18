import { useState } from 'react';
import { useEffect } from 'react';
import type { NetworkSettings, PresenceSettings, UpdateStatus } from '../global';
import { artworkCacheStats, clearArtworkCache } from '../api/artwork';
import { useUpdateStatus } from '../updates';
import { formatBytes, useDownloads } from '../api/downloads';
import { hasBuiltInTmdbKey, testTmdbKey, tmdbSettings, useTmdbKey } from '../api/tmdb';
import { dislikedTags, interests, topTags, useInterests } from '../store/interests';
import { setStartPage, useStartPage, type StartPage } from '../store/startPage';
import { setPref, usePrefs } from '../store/prefs';
import { library, useLibrary } from '../store/library';
import { Link } from 'react-router-dom';
import { account, cleanError, useAccount } from '../api/account';
import { syncNow, useFavoritesSync } from '../api/favoritesSync';
import Icon from '../components/Icon';
import { APP_VERSION, isAndroid, openExternal } from '../platform';
import { useAndroidUpdate } from '../api/androidUpdate';
import { looksLikeTv } from '../tv/remoteNav';

function updateText(u?: UpdateStatus) {
  if (!u) return 'Updates are only available in the desktop app.';
  const v = `Version ${u.current}`;
  switch (u.state) {
    case 'disabled': return `${v} (development build; updates off)`;
    case 'checking': return `${v}. Checking…`;
    case 'none': return `${v}. You're up to date.`;
    case 'downloading': return `${v}. Downloading ${u.version ?? 'update'}… ${u.progress ?? 0}%`;
    case 'ready': return `${v}. Version ${u.version} is ready to install.`;
    case 'error': return `${v}. Update check failed: ${u.error ?? 'unknown error'}`;
    default: return v;
  }
}

const TMDB_SIGNUP = 'https://www.themoviedb.org/settings/api';
const IA_SIGNUP = 'https://archive.org/account/signup';

const RELEASES_PAGE = 'https://github.com/BakuretsuBaka/matinee/releases';

/** Android: no self-updating, so offer the latest release's APK. */
function AndroidUpdatesCard() {
  const { update, checking, recheck } = useAndroidUpdate();
  return (
    <section className="settings-card">
      <h2>Updates</h2>
      <p>
        Matinee checks for a new version when it starts. Installing one downloads the new APK; open it and
        Android updates the app, keeping your lists, history and settings.
      </p>
      <div className="cache-row">
        <span>
          Version {APP_VERSION}.{' '}
          {checking ? 'Checking…' : update ? `Version ${update.version} is available.` : "You're up to date."}
        </span>
        <span className="row-actions">
          {update ? (
            <button className="btn primary small" onClick={() => openExternal(update.apkUrl)}>Download {update.version}</button>
          ) : (
            <button className="btn ghost small" disabled={checking} onClick={recheck}>Check for updates</button>
          )}
          <button className="btn ghost small" onClick={() => openExternal(RELEASES_PAGE)}>Release notes</button>
        </span>
      </div>
    </section>
  );
}

/** TV mode: the 10-foot UI, moved around with a remote, gamepad or arrow keys. */
function TvCard() {
  const prefs = usePrefs();
  const auto = looksLikeTv();
  return (
    <section className="settings-card">
      <h2>TV &amp; remote</h2>
      <label className="setting-row">
        <div>
          <div className="setting-label">TV mode</div>
          <div className="setting-hint">
            Bigger text and cards for watching on a TV from across the room. Move around with the arrow keys, a TV
            remote or a gamepad: arrows/D-pad move, Enter/A opens, Esc/B goes back, Start plays or pauses, and the
            shoulder buttons skip 10 s in the player.{auto ? ' On because this looks like a TV.' : ''}
            {!isAndroid && ' A gamepad works in any mode as soon as you press a button.'}
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={prefs.tvMode ?? auto} onChange={(e) => setPref('tvMode', e.target.checked)} />
      </label>
    </section>
  );
}

/** What happens when a video ends. */
function PlaybackCard() {
  const prefs = usePrefs();
  return (
    <section className="settings-card">
      <h2>Playback</h2>
      <label className="setting-row">
        <div>
          <div className="setting-label">Autoplay</div>
          <div className="setting-hint">
            When a video ends, play the next suggestion after a short countdown (you can cancel it). Videos you queued
            with “Play next” and the playlist you’re playing always continue, whatever this says.
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={prefs.autoplay !== false} onChange={(e) => setPref('autoplay', e.target.checked)} />
      </label>
    </section>
  );
}

/** Show what's playing on your Discord profile (desktop app). */
function DiscordCard() {
  const [p, setP] = useState<PresenceSettings>();
  useEffect(() => {
    window.native?.presence?.get().then(setP, () => undefined);
  }, []);
  if (!window.native?.presence || !p) return null;
  const change = (patch: Partial<Pick<PresenceSettings, 'enabled' | 'hideTitle'>>) =>
    window.native!.presence.set(patch).then(setP, () => undefined);
  return (
    <section className="settings-card">
      <h2>Discord</h2>
      <label className="setting-row">
        <div>
          <div className="setting-label">Show what I’m watching on Discord</div>
          <div className="setting-hint">
            While a video plays, your Discord profile says “Watching Matinee” with its title, uploader, a progress bar
            and a link to it on archive.org, and clears when you stop. Needs the Discord app running on this computer.
            Anyone who can see your Discord activity can see it.
            {p.torBlocked && ' Switched off while Tor is on.'}
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={p.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
      </label>
      <label className={`setting-row sub ${p.enabled ? '' : 'disabled'}`}>
        <div>
          <div className="setting-label">Hide the title</div>
          <div className="setting-hint">Only say “Watching a video”, without what it is.</div>
        </div>
        <input type="checkbox" className="toggle" checked={p.hideTitle} disabled={!p.enabled} onChange={(e) => change({ hideTitle: e.target.checked })} />
      </label>
    </section>
  );
}

/** Route everything through Tor (desktop app). */
function PrivacyCard() {
  const [net, setNet] = useState<NetworkSettings>();
  const [socks, setSocks] = useState('');
  const [error, setError] = useState<string>();
  const [test, setTest] = useState<{ kind: 'ok' | 'error' | 'busy'; text: string }>();
  useEffect(() => {
    window.native?.network?.get().then((n) => {
      setNet(n);
      setSocks(n.socks);
    }, () => undefined);
  }, []);
  if (!window.native?.network || !net) return null;

  const change = async (patch: Partial<Pick<NetworkSettings, 'tor' | 'socks' | 'onion'>>) => {
    setError(undefined);
    setTest(undefined);
    try {
      const n = await window.native!.network.set(patch);
      setNet(n);
      setSocks(n.socks);
    } catch (e) {
      setError(cleanError(e));
      setSocks(net.socks);
    }
  };
  const runTest = async () => {
    setTest({ kind: 'busy', text: net.onion ? 'Connecting through Tor to archive.org’s onion address… (this can take a minute)' : 'Connecting through Tor…' });
    const r = await window.native!.network.test().catch((e) => ({ error: cleanError(e) }) as { tor?: boolean; onion?: boolean; error?: string });
    if (r.error) setTest({ kind: 'error', text: r.error });
    else if (net.tor && !r.tor) setTest({ kind: 'error', text: 'That proxy works but isn’t Tor (torproject.org says this connection doesn’t come from Tor).' });
    else setTest({ kind: 'ok', text: net.tor ? `Working: you’re on Tor${r.onion ? ' and archive.org’s onion address answers' : ''}.` : 'Connected directly.' });
  };

  return (
    <section className="settings-card">
      <h2>Privacy</h2>
      <label className="setting-row">
        <div>
          <div className="setting-label">Route through Tor</div>
          <div className="setting-hint">
            Sends everything Matinee does online (browsing, video, downloads, uploads, update checks) through the Tor
            network, so archive.org and your network can’t see your address. Needs Tor running on this computer: the{' '}
            <strong>tor</strong> service, or Tor Browser left open. If Tor isn’t there, nothing connects (it never falls
            back to a direct connection). Slower. BitTorrent is switched off while this is on, and links that open in
            your web browser aren’t covered.
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={net.tor} onChange={(e) => change({ tor: e.target.checked })} />
      </label>
      <div className={`setting-row sub ${net.tor ? '' : 'disabled'}`}>
        <div>
          <div className="setting-label">Tor proxy</div>
          <div className="setting-hint">The tor service listens on 127.0.0.1:9050; Tor Browser on 127.0.0.1:9150.</div>
        </div>
        <input
          className="text-input"
          list="tor-proxies"
          value={socks}
          disabled={!net.tor}
          spellCheck={false}
          onChange={(e) => setSocks(e.target.value)}
          onBlur={() => socks !== net.socks && change({ socks })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <datalist id="tor-proxies">
          <option value="127.0.0.1:9050" label="Tor service" />
          <option value="127.0.0.1:9150" label="Tor Browser" />
        </datalist>
      </div>
      <label className={`setting-row sub ${net.tor ? '' : 'disabled'}`}>
        <div>
          <div className="setting-label">Use archive.org’s onion address</div>
          <div className="setting-hint">
            Reaches archive.org through its hidden service ({net.onionHost.slice(0, 12)}….onion), so those requests never leave the Tor
            network. Video files and uploads come from other archive.org servers, which have no onion address, and go through a Tor exit
            as usual.
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={net.onion} disabled={!net.tor} onChange={(e) => change({ onion: e.target.checked })} />
      </label>
      <div className="cache-row">
        <span>{net.tor ? 'Check that Tor is reachable.' : 'Tor is off.'}</span>
        <button className="btn ghost small" onClick={runTest} disabled={!net.tor || test?.kind === 'busy'}>Test connection</button>
      </div>
      {test && <div className={`status ${test.kind}`}>{test.text}</div>}
      {error && <div className="status error">{error}</div>}
    </section>
  );
}

/** Mature-content filter and watch history. */
function ContentCard() {
  const prefs = usePrefs();
  const historyCount = useLibrary((s) => Object.keys(s.history).length);
  return (
    <section className="settings-card">
      <h2>Content &amp; history</h2>
      <label className="setting-row">
        <div>
          <div className="setting-label">Hide mature content</div>
          <div className="setting-hint">
            archive.org lets anyone upload, and some of its most-viewed videos are porn or spam. This leaves out
            anything whose title, tags or collection mark it as such, everywhere in the app.
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={prefs.hideMature} onChange={(e) => setPref('hideMature', e.target.checked)} />
      </label>
      <label className="setting-row">
        <div>
          <div className="setting-label">Keep watch history</div>
          <div className="setting-hint">
            Lists what you open on the <Link className="link" to="/history">History</Link> page ({historyCount} item{historyCount === 1 ? '' : 's'}), on this
            computer only. Doesn't affect Continue watching or recommendations.
          </div>
        </div>
        <input type="checkbox" className="toggle" checked={prefs.keepHistory} onChange={(e) => setPref('keepHistory', e.target.checked)} />
      </label>
      {historyCount > 0 && (
        <div className="setting-row">
          <div className="setting-hint">Remove every entry from History.</div>
          <button className="btn ghost" onClick={() => library.clearHistory()}>Clear history</button>
        </div>
      )}
    </section>
  );
}

function timeAgo(t?: number) {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(t).toLocaleString();
}

/** My List <-> archive.org Favorites. */
function FavoritesSyncRow() {
  const prefs = usePrefs();
  const sync = useFavoritesSync();
  const on = prefs.syncFavorites !== false;
  return (
    <>
      <label className="setting-row">
        <div>
          <div className="setting-label">Sync My List with archive.org Favorites</div>
          <div className="setting-hint">
            Keeps My List the same as the Favorites list on your archive.org account (Matinee makes a private one if
            you don’t have it), so it follows you to archive.org and other computers. Books, audio and other
            non-video items in it are left alone.
          </div>
        </div>
        <input
          type="checkbox"
          className="toggle"
          checked={on}
          onChange={(e) => {
            setPref('syncFavorites', e.target.checked);
            if (e.target.checked) void syncNow();
          }}
        />
      </label>
      {on && (
        <div className="cache-row">
          <span>
            {sync.state === 'syncing'
              ? 'Syncing…'
              : sync.state === 'error'
                ? <span className="status error">{sync.error}</span>
                : sync.at
                  ? `Synced ${timeAgo(sync.at)}${sync.listName ? ` with “${sync.listName}”` : ''} · ${sync.count ?? 0} item${sync.count === 1 ? '' : 's'}`
                  : 'Not synced yet.'}
          </span>
          <button className="btn ghost small" disabled={sync.state === 'syncing'} onClick={() => void syncNow()}>Sync now</button>
        </div>
      )}
    </>
  );
}

/** Log in to archive.org, so you can comment (post reviews) in Shorts. */
function AccountCard() {
  const me = useAccount();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!account.available) return null;

  const logIn = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await account.login(email, password);
      setPassword('');
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-card">
      <h2>archive.org account</h2>
      {me.loggedIn ? (
        <>
          <div className="cache-row">
            <span>
              Logged in as <strong>{me.screenname}</strong>.
              {!me.remembered && ' This computer has no keychain, so you’ll need to log in again after quitting Matinee.'}
            </span>
            <button className="btn ghost small" onClick={() => account.logout()}>Log out</button>
          </div>
          {window.native?.upload && (
            <div className="cache-row">
              <span>Share your own videos on archive.org.</span>
              <Link className="btn ghost small" to="/upload">Upload a video</Link>
            </div>
          )}
          <FavoritesSyncRow />
        </>
      ) : (
        <>
          <p>
            Log in to comment on clips in Shorts and to sync My List with your archive.org Favorites. Comments are archive.org reviews, so they appear on archive.org
            under your name too. Your password goes straight to archive.org and isn’t saved; Matinee keeps only the
            access keys archive.org gives back, encrypted with your system keychain.
          </p>
          <form
            className="login-form"
            onSubmit={(e) => {
              e.preventDefault();
              logIn();
            }}
          >
            <input type="email" placeholder="Email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
            <input
              type="password"
              placeholder="Password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button className="btn primary" type="submit" disabled={busy || !email || !password}>
              {busy ? 'Logging in…' : 'Log in'}
            </button>
          </form>
          {error && <div className="status error">{error}</div>}
          <p className="setting-hint">
            No account?{' '}
            <a className="link" href={IA_SIGNUP} onClick={(e) => { e.preventDefault(); openExternal(IA_SIGNUP); }}>
              Sign up at archive.org
            </a>
            .
          </p>
        </>
      )}
    </section>
  );
}

export default function SettingsPage() {
  const savedKey = useTmdbKey();
  const [draft, setDraft] = useState(savedKey ?? '');
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error' | 'busy'; text: string }>();
  const [cacheInfo, setCacheInfo] = useState(artworkCacheStats);
  const update = useUpdateStatus();
  const dl = useDownloads();
  const dls = dl?.settings;
  const interestState = useInterests();
  const startPage = useStartPage();
  const myTags = topTags(interestState, 12);
  const lessTags = dislikedTags(interestState, 12);

  const save = async () => {
    tmdbSettings.setKey(draft);
    setCacheInfo(artworkCacheStats());
    if (!draft.trim())
      return setStatus({ kind: 'ok', text: hasBuiltInTmdbKey ? 'Key removed. Using the built-in TMDb key.' : 'Key removed. Using Wikidata artwork.' });
    setStatus({ kind: 'busy', text: 'Checking key…' });
    try {
      await testTmdbKey();
      setStatus({ kind: 'ok', text: 'Key works. Posters and backdrops will load as you browse.' });
    } catch (e) {
      setStatus({ kind: 'error', text: (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') });
    }
  };

  return (
    <main className="page settings">
      <div className="page-head"><h1>Settings</h1></div>

      <section className="settings-card">
        <h2>Start page</h2>
        <div className="setting-row">
          <div>
            <div className="setting-label">Open Matinee in</div>
            <div className="setting-hint">
              Also where the Matinee logo takes you. <strong>For you</strong>: one feed of videos picked for you.{' '}
              <strong>TV</strong>: rows of channels, Continue watching and My List.
            </div>
          </div>
          <select value={startPage} onChange={(e) => setStartPage(e.target.value as StartPage)}>
            <option value="foryou">For you</option>
            <option value="tv">TV</option>
          </select>
        </div>
      </section>

      <ContentCard />
      <PlaybackCard />
      <PrivacyCard />
      <DiscordCard />
      <TvCard />

      <section className="settings-card">
        <h2>Artwork</h2>
        <p>
          Posters and backdrops come from <strong>Wikidata and Wikimedia Commons</strong> automatically, with no setup.
          Films are matched by IMDb ID when the archive.org page links one, otherwise by exact title and year; anything
          uncertain keeps the archive.org thumbnail.
        </p>
        <h3>{hasBuiltInTmdbKey ? 'TMDb' : 'Optional: TMDb'}</h3>
        {hasBuiltInTmdbKey && (
          <p className="status ok">
            This build includes a TMDb key, so TMDb artwork is already on (Wikidata fills the gaps). You only need the
            field below to use a different key.
          </p>
        )}
        <p>
          For better coverage you can add a key from The Movie Database (TMDb). Matinee then tries TMDb first and
          falls back to Wikidata. Get a key at{' '}
          <a className="link" href={TMDB_SIGNUP} onClick={(e) => { e.preventDefault(); openExternal(TMDB_SIGNUP); }}>
            themoviedb.org → Settings → API
          </a>
          . Either the “API Key” or the “API Read Access Token” works.
        </p>
        <div className="key-row">
          <input
            type={show ? 'text' : 'password'}
            placeholder="TMDb API key or read access token"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
            spellCheck={false}
            autoComplete="off"
          />
          <button className="btn ghost" onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'}</button>
          <button className="btn primary" onClick={save} disabled={status?.kind === 'busy'}>Save</button>
        </div>
        {status && <div className={`status ${status.kind}`}>{status.text}</div>}
        <div className="cache-row">
          <span>
            {cacheInfo.total
              ? `${cacheInfo.matched} of ${cacheInfo.total} titles have ${cacheInfo.source === 'tmdb' ? 'TMDb' : 'Wikidata'} artwork so far.`
              : 'No titles looked up yet.'}
          </span>
          <button className="btn ghost small" onClick={() => { clearArtworkCache(); setCacheInfo(artworkCacheStats()); }}>
            Clear artwork cache
          </button>
        </div>
        <p className="attribution">
          Images from Wikimedia Commons are used under their individual licences (mostly public domain).
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </p>
      </section>

      {window.native?.downloads && dls && (
        <section className="settings-card">
          <h2>Downloads</h2>
          <p>Downloaded titles play offline from your computer.</p>
          <div className="setting-row">
            <div>
              <div className="setting-label">Download folder</div>
              <div className="setting-value mono">{dls.downloadDir}</div>
            </div>
            <span className="row-actions">
              <button className="btn ghost small" onClick={() => window.native!.downloads.chooseFolder()}>Change…</button>
              <button className="btn ghost small" onClick={() => window.native!.downloads.openFolder()}>Open</button>
            </span>
          </div>
          <div className="setting-row">
            <div>
              <div className="setting-label">BitTorrent</div>
              <div className="setting-hint">
                archive.org publishes a torrent for most items, with its own servers as seeds, so it works even when
                nobody else is sharing.
              </div>
            </div>
            <select
              value={dls.torrentMode}
              disabled={dls.torBlocked}
              title={dls.torBlocked ? 'BitTorrent can’t go through Tor, so it’s off while Tor is on' : undefined}
              onChange={(e) => window.native!.downloads.setSettings({ torrentMode: e.target.value as typeof dls.torrentMode })}
            >
              <option value="off">Off (direct downloads only)</option>
              <option value="fallback">Fallback if a direct download fails</option>
              <option value="prefer">Prefer BitTorrent</option>
            </select>
          </div>
          <label className={`setting-row sub ${dls.torrentMode === 'off' ? 'disabled' : ''}`}>
            <div>
              <div className="setting-label">Seed downloaded files</div>
              <div className="setting-hint">
                Share finished downloads with other BitTorrent users while Matinee is open. (A video you only stream is shared just while it's playing, then dropped. With this off, nothing is uploaded, streaming included.) Uses some upload bandwidth.
                {dl?.seeding.active &&
                  ` Seeding ${dl.seeding.items} item${dl.seeding.items === 1 ? '' : 's'}, ${formatBytes(dl.seeding.uploaded)} shared so far.`}
              </div>
            </div>
            <input
              type="checkbox"
              className="toggle"
              checked={dls.seed}
              disabled={dls.torrentMode === 'off'}
              onChange={(e) => window.native!.downloads.setSettings({ seed: e.target.checked })}
            />
          </label>
        </section>
      )}

      <AccountCard />

      <section className="settings-card">
        <h2>Recommendations</h2>
        <label className="setting-row">
          <div>
            <div className="setting-label">Learn from what I watch</div>
            <div className="setting-hint">
              Learns, on this computer only, from how long you watch videos (by tag, uploader and collection), what
              you watch to the end, likes, dislikes and quick skips, weighed against how often you were shown each
              tag, so a tag that's on everything you scroll past counts less than one you watch whenever it comes
              up. What you watched in the last few hours counts extra. Each video is weighed on all its tags together:
              the more it matches what you watch, the more often it comes up in Videos, Shorts and “Recommended for
              you” on TV; the more it leans towards what you skip or dislike, the rarer it gets, but it never
              disappears for good (only videos you disliked yourself do). Older viewing slowly fades out.
            </div>
          </div>
          <input
            type="checkbox"
            className="toggle"
            checked={interestState.enabled}
            onChange={(e) => interests.setEnabled(e.target.checked)}
          />
        </label>
        {interestState.enabled && (
          <div className="interest-tags">
            {myTags.length ? (
              myTags.map((t) => (
                <span key={t.key} className="tag-chip" title={`About ${t.minutes} min watched`}>
                  {t.label}
                  <button onClick={() => interests.forget(t.key)} aria-label={`Forget ${t.label}`}><Icon name="close" size={12} /></button>
                </span>
              ))
            ) : (
              <span className="setting-hint">No favourite tags yet. Watch a few things and they'll show up here.</span>
            )}
          </div>
        )}
        {interestState.enabled && lessTags.length > 0 && (
          <>
            <div className="setting-label">Showing less of</div>
            <div className="interest-tags">
              {lessTags.map((t) => (
                <span key={t.key} className="tag-chip less">
                  {t.label}
                  <button onClick={() => interests.forget(t.key)} aria-label={`Stop showing less of ${t.label}`}><Icon name="close" size={12} /></button>
                </span>
              ))}
            </div>
          </>
        )}
        {(Object.keys(interestState.tags).length > 0 || Object.keys(interestState.reactions).length > 0) && (
          <div className="cache-row">
            <span>Your viewing history for recommendations is stored only on this computer.</span>
            <button className="btn ghost small" onClick={() => interests.clear()}>Forget everything</button>
          </div>
        )}
      </section>

      {isAndroid ? <AndroidUpdatesCard /> : (
      <section className="settings-card">
        <h2>Updates</h2>
        <p>
          Matinee checks for new versions on launch and every few hours, downloads them in the background and asks
          you to restart.
        </p>
        <div className="cache-row">
          <span>{updateText(update)}</span>
          <span className="row-actions">
            {update?.state === 'ready' ? (
              <button className="btn primary small" onClick={() => window.native?.updates.install()}>Restart to update</button>
            ) : (
              <button
                className="btn ghost small"
                disabled={!update || update.state === 'disabled' || update.state === 'checking' || update.state === 'downloading'}
                onClick={() => window.native?.updates.check()}
              >
                Check for updates
              </button>
            )}
            <button className="btn ghost small" onClick={() => window.native?.updates.openReleases()}>Release notes</button>
          </span>
        </div>
      </section>
      )}

      {!isAndroid && (
      <section className="settings-card">
        <h2>Keyboard shortcuts</h2>
        <dl className="shortcuts">
          {[
            ['/', 'Search (anywhere)'],
            ['Space / K', 'Play or pause'],
            ['← / →', 'Back or forward 10 seconds (J / L work too)'],
            ['F', 'Fullscreen'],
            ['M', 'Mute'],
            ['↑ / ↓', 'Previous or next clip in Shorts'],
            ['Esc', 'Leave the player'],
            ['Ctrl / ⌘ + Enter', 'Post a comment'],
          ].map(([keys, what]) => (
            <div key={keys}>
              <dt>{keys.split(' / ').map((k, i) => <span key={k}>{i > 0 && ' / '}<kbd>{k}</kbd></span>)}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
      )}

      <section className="settings-card">
        <h2>About</h2>
        <p>
          Films, cartoons and TV are streamed from the Internet Archive (archive.org). Matinee isn't affiliated with the
          Internet Archive. Please consider supporting them.
        </p>
      </section>
    </main>
  );
}
