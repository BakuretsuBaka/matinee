import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { startPath, useStartPage } from './store/startPage';
import NavBar from './components/NavBar';
import UpdateBanner from './components/UpdateBanner';
import ErrorBoundary from './components/ErrorBoundary';
import TabBar from './components/TabBar';
import OfflineBanner from './components/OfflineBanner';
import AndroidUpdateBanner from './components/AndroidUpdateBanner';
import Home from './pages/Home';
import ChannelPage from './pages/ChannelPage';
import SearchPage from './pages/SearchPage';
import TitlePage from './pages/TitlePage';
import WatchPage from './pages/WatchPage';
import MyListPage from './pages/MyListPage';
import SettingsPage from './pages/SettingsPage';
import DownloadsPage from './pages/DownloadsPage';
import ShortsPage from './pages/ShortsPage';
import VideosPage from './pages/VideosPage';
import HistoryPage from './pages/HistoryPage';
import UploaderPage from './pages/UploaderPage';
import PlaylistsPage, { PlaylistPage } from './pages/PlaylistsPage';
import CreatorPage from './pages/CreatorPage';
import VideoPage from './pages/VideoPage';
import UploadPage from './pages/UploadPage';

/** Window title for the pages that don't set a more specific one themselves. */
const SECTION_TITLES: [RegExp, string][] = [
  [/^\/videos/, 'For you'],
  [/^\/tv/, 'TV'],
  [/^\/shorts/, 'Shorts'],
  [/^\/my-list/, 'My List'],
  [/^\/downloads/, 'Downloads'],
  [/^\/upload/, 'Upload'],
  [/^\/settings/, 'Settings'],
  [/^\/search/, 'Search'],
  [/^\/history/, 'History'],
];

export default function App() {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  const isPlayer = pathname.startsWith('/watch/');
  const start = useStartPage();

  // a new page starts at the top; going back keeps where you were
  useEffect(() => {
    if (navType === 'PUSH') window.scrollTo(0, 0);
  }, [pathname, navType]);

  useEffect(() => {
    const section = SECTION_TITLES.find(([re]) => re.test(pathname))?.[1];
    if (section) document.title = `${section} · Matinee`;
    else if (!/^\/(title|v|watch|creator|uploader|playlist)\//.test(pathname)) document.title = 'Matinee';
  }, [pathname]);

  return (
    <div className={`app ${window.native?.platform === 'darwin' ? 'mac' : ''}`}>
      {!isPlayer && <NavBar />}
      {!isPlayer && <TabBar />}
      <ErrorBoundary resetKey={pathname}>
        <div className="route" key={isPlayer ? 'player' : pathname}>
          <Routes>
            {/* "/" opens whichever mode is the start page (Settings) */}
            <Route path="/" element={<Navigate to={startPath(start)} replace />} />
            <Route path="/tv" element={<Home />} />
            <Route path="/browse/:slug" element={<ChannelPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/my-list" element={<MyListPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/downloads" element={<DownloadsPage />} />
            <Route path="/upload" element={<UploadPage />} />
            <Route path="/title/:id" element={<TitlePage />} />
            <Route path="/watch/:id" element={<WatchPage />} />
            <Route path="/shorts" element={<ShortsPage />} />
            <Route path="/videos" element={<VideosPage />} />
            <Route path="/v/:id" element={<VideoPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/playlists" element={<PlaylistsPage />} />
            <Route path="/playlist/:id" element={<PlaylistPage />} />
            <Route path="/creator/:name" element={<CreatorPage />} />
            <Route path="/uploader/:handle" element={<UploaderPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </ErrorBoundary>
      {!isPlayer && <UpdateBanner />}
      <OfflineBanner />
      <AndroidUpdateBanner />
    </div>
  );
}
