import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import { CHANNELS } from '../api/catalog';

export default function NavBar() {
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [scrolled, setScrolled] = useState(false);
  const navigate = useNavigate();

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
        <div className="dropdown">
          <span>Browse ▾</span>
          <div className="dropdown-menu">
            {CHANNELS.map((c) => (
              <Link key={c.slug} to={`/browse/${c.slug}`}>{c.title}</Link>
            ))}
          </div>
        </div>
        <NavLink to="/my-list">My List</NavLink>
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
