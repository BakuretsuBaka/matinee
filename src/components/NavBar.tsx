import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CHANNELS } from '../api/catalog';
import { useDownloads } from '../api/downloads';

export default function NavBar() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [scrolled, setScrolled] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const downloads = useDownloads();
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
      if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`, { replace: location.hash.startsWith('#/search') });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <header className={`navbar ${scrolled ? 'solid' : ''}`}>
      <Link to="/" className="logo">MATINEE</Link>
      <nav>
        <NavLink to="/" end>Home</NavLink>
        <div className={`dropdown ${menuOpen ? 'open' : ''}`} onMouseEnter={openMenu} onMouseLeave={closeMenuSoon}>
          <button
            type="button"
            className={`dropdown-trigger ${/^\/(browse|videos$|v\/)/.test(pathname) ? 'active' : ''}`}
            aria-haspopup="true"
            aria-expanded={menuOpen}
            onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
          >
            Browse ▾
          </button>
          {menuOpen && (
            <div className="dropdown-menu" role="menu">
              <Link role="menuitem" to="/videos" className="dropdown-featured" onClick={() => setMenuOpen(false)}>
                For you
              </Link>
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
        {window.native?.downloads && (
          <NavLink to="/downloads">
            Downloads{activeDownloads > 0 && <span className="nav-badge">{activeDownloads}</span>}
          </NavLink>
        )}
      </nav>
      <input
        className="search"
        type="search"
        placeholder="Search titles, people, genres"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && q.trim() && navigate(`/search?q=${encodeURIComponent(q.trim())}`)}
      />
      <NavLink to="/settings" className="settings-link" title="Settings" aria-label="Settings">⚙</NavLink>
    </header>
  );
}
