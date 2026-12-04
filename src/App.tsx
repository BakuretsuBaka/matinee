import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { startPath, useStartPage } from './store/startPage';
import NavBar from './components/NavBar';
import UpdateBanner from './components/UpdateBanner';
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
import VideoPage from './pages/VideoPage';

export default function App() {
  const { pathname } = useLocation();
  const isPlayer = pathname.startsWith('/watch/');
  const start = useStartPage();
  return (
    <div className={`app ${window.native?.platform === 'darwin' ? 'mac' : ''}`}>
      {!isPlayer && <NavBar />}
      <Routes>
        {/* "/" opens whichever mode is the start page (Settings) */}
        <Route path="/" element={<Navigate to={startPath(start)} replace />} />
        <Route path="/tv" element={<Home />} />
        <Route path="/browse/:slug" element={<ChannelPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/my-list" element={<MyListPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/downloads" element={<DownloadsPage />} />
        <Route path="/title/:id" element={<TitlePage />} />
        <Route path="/watch/:id" element={<WatchPage />} />
        <Route path="/shorts" element={<ShortsPage />} />
        <Route path="/videos" element={<VideosPage />} />
        <Route path="/v/:id" element={<VideoPage />} />
      </Routes>
      {!isPlayer && <UpdateBanner />}
    </div>
  );
}
