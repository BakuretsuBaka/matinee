// Bottom tab bar for phones (shown by CSS on narrow screens, where the top bar keeps only the logo,
// search, History and Settings). Browse opens a sheet with the channels.
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { CHANNELS } from '../api/catalog';
import { downloadsApi } from '../api/downloads';
import Icon from './Icon';

export default function TabBar() {
  const { pathname } = useLocation();
  const [browse, setBrowse] = useState(false);
  useEffect(() => setBrowse(false), [pathname]);
  return (
    <>
      {browse && (
        <div className="browse-sheet" onClick={() => setBrowse(false)}>
          <div className="browse-sheet-body" onClick={(e) => e.stopPropagation()} role="menu">
            <div className="browse-sheet-head">Browse</div>
            <Link role="menuitem" to="/playlists">Playlists</Link>
            {downloadsApi && <Link role="menuitem" to="/downloads">Downloads</Link>}
            {CHANNELS.map((c) => (
              <Link key={c.slug} role="menuitem" to={`/browse/${c.slug}`}>{c.title}</Link>
            ))}
          </div>
        </div>
      )}
      <nav className="tabbar" aria-label="Sections">
        <NavLink to="/videos" className={({ isActive }) => (isActive || pathname.startsWith('/v/') ? 'active' : '')}>
          <Icon name="sparkle" size={22} />For you
        </NavLink>
        <NavLink to="/shorts"><Icon name="shorts" size={22} />Shorts</NavLink>
        <NavLink to="/tv"><Icon name="tv" size={22} />TV</NavLink>
        <button type="button" className={browse || pathname.startsWith('/browse/') ? 'active' : ''} onClick={() => setBrowse(!browse)}>
          <Icon name="film" size={22} />Browse
        </button>
        <NavLink to="/my-list"><Icon name="bookmark" size={22} />My List</NavLink>
      </nav>
    </>
  );
}
