import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CHANNELS } from '../api/catalog';
import { downloadsApi, useDownloads } from '../api/downloads';
import { uploadAvailable } from '../api/upload';
import { useAccount } from '../api/account';
import { getStartPage } from '../store/startPage';
import Icon from './Icon';

/**
 * How results look for a search typed on this page: as videos (YouTube-style list) from the For you side, as
 * posters from the TV side, and elsewhere (Settings, History…) like the start page.
 */
function searchView(pathname: string, params: URLSearchParams): 'videos' | 'posters' {
  if (pathname.startsWith('/search')) return params.get('view') === 'videos' ? 'videos' : 'posters';
  if (/^\/(videos|v|creator|shorts)(\/|$)/.test(pathname)) return 'videos';
  if (/^\/(tv|browse|title|watch|my-list|downloads)(\/|$)/.test(pathname)) return 'posters';
  return getStartPage() === 'tv' ? 'posters' : 'videos';
}

export default function NavBar() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [scrolled, setScrolled] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // "/" or Ctrl/Cmd+F jumps to the search box from anywhere (except while typing somewhere else)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === '/' && !typing) || (e.key === 'f' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const downloads = useDownloads();
  const me = useAccount();
  const activeDownloads = downloads?.records.filter((r) => r.status === 'downloading' || r.status === 'queued').length ?? 0;

  // Browse menu: opens on hover or click; closes after a short grace period so moving the mouse
  // from the button into the list (or briefly off it) doesn't snap it shut.
  const [menuOpen, setMenuOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const openMenu = () => {
    clearTimeout(closeTimer.current);
    setMenuOpen(true);
  };
  const closeMenuSoon = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setMenuOpen(false), 250);
  };
  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', onScroll);
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Search as you type (debounced).
  useEffect(() => {
    const current = params.get('q') ?? '';
    if (q.trim() === current.trim()) return;
    const t = setTimeout(() => {
      if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}${searchView(pathname, params) === 'videos' ? '&view=videos' : ''}`, { replace: location.hash.startsWith('#/search') });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <header className={`navbar ${scrolled ? 'solid' : ''}`}>
      <Link to="/" className="logo">MATINEE</Link>
      <nav>
        <NavLink to="/videos" className={({ isActive }) => (isActive || pathname.startsWith('/v/') ? 'active' : '')}>For you</NavLink>
        <NavLink to="/tv">TV</NavLink>
        <div className={`dropdown ${menuOpen ? 'open' : ''}`} onMouseEnter={openMenu} onMouseLeave={closeMenuSoon}>
          <button
            type="button"
            className={`dropdown-trigger ${pathname.startsWith('/browse/') ? 'active' : ''}`}
            aria-haspopup="true"
            aria-expanded={menuOpen}
            onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
          >
            Browse ▾
          </button>
          {menuOpen && (
            <div className="dropdown-menu" role="menu">
              {CHANNELS.map((c) => (
                <Link key={c.slug} role="menuitem" to={`/browse/${c.slug}`} onClick={() => setMenuOpen(false)}>
                  {c.title}
                </Link>
              ))}
            </div>
          )}
        </div>
        <NavLink to="/shorts">Shorts</NavLink>
        <NavLink to="/my-list">My List</NavLink>
        {uploadAvailable && me.loggedIn && <NavLink to="/upload">Upload</NavLink>}
        {downloadsApi && (
          <NavLink to="/downloads">
            Downloads{activeDownloads > 0 && <span className="nav-badge">{activeDownloads}</span>}
          </NavLink>
        )}
      </nav>
      <label className="search">
        <Icon name="search" size={16} />
        <input
          ref={searchRef}
          type="text"
          placeholder="Search archive.org videos"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
            if (e.key === 'Escape') {
              setQ('');
              e.currentTarget.blur();
            }
          }}
          aria-label="Search"
        />
        {q ? (
          <button type="button" className="search-clear" onClick={() => { setQ(''); searchRef.current?.focus(); }} aria-label="Clear search">
            <Icon name="close" size={14} />
          </button>
        ) : (
          <kbd title="Press / to search">/</kbd>
        )}
      </label>
      <NavLink to="/history" className="settings-link" title="History" aria-label="History"><Icon name="history" size={22} /></NavLink>
      <NavLink to="/settings" className="settings-link" title="Settings" aria-label="Settings"><Icon name="settings" size={22} /></NavLink>
    </header>
  );
}
