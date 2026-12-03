import { useState } from 'react';
import { artworkCacheSize, clearArtworkCache, testTmdbKey, tmdbSettings, useTmdbKey } from '../api/tmdb';

const TMDB_SIGNUP = 'https://www.themoviedb.org/settings/api';

export default function SettingsPage() {
  const savedKey = useTmdbKey();
  const [draft, setDraft] = useState(savedKey ?? '');
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'error' | 'busy'; text: string }>();
  const [cacheInfo, setCacheInfo] = useState(artworkCacheSize);

  const save = async () => {
    tmdbSettings.setKey(draft);
    setCacheInfo(artworkCacheSize());
    if (!draft.trim()) return setStatus({ kind: 'ok', text: 'Key removed. Using archive.org thumbnails.' });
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
        <h2>Artwork from TMDb</h2>
        <p>
          Matinee can show proper posters and wide backdrops from The Movie Database (TMDb) instead of archive.org
          thumbnails. It matches films by IMDb ID when the archive.org page has one, otherwise by title and year, and
          keeps the archive.org image when it isn't sure.
        </p>
        <p>
          Get a free API key at{' '}
          <a className="link" href={TMDB_SIGNUP} onClick={(e) => { e.preventDefault(); window.open(TMDB_SIGNUP); }}>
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
          <span>{cacheInfo.total ? `${cacheInfo.matched} of ${cacheInfo.total} looked-up titles matched.` : 'No titles looked up yet.'}</span>
          <button className="btn ghost small" onClick={() => { clearArtworkCache(); setCacheInfo(artworkCacheSize()); }}>
            Clear artwork cache
          </button>
        </div>
        <p className="attribution">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      </section>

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
