import { Route, Routes, useLocation } from 'react-router-dom';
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

export default function App() {
  const { pathname } = useLocation();
  const isPlayer = pathname.startsWith('/watch/') || pathname.startsWith('/shorts');
  return (
    <div className={`app ${window.native?.platform === 'darwin' ? 'mac' : ''}`}>
      {!isPlayer && <NavBar />}
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/browse/:slug" element={<ChannelPage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/my-list" element={<MyListPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/downloads" element={<DownloadsPage />} />
        <Route path="/title/:id" element={<TitlePage />} />
        <Route path="/watch/:id" element={<WatchPage />} />
        <Route path="/shorts" element={<ShortsPage />} />
      </Routes>
      {!isPlayer && <UpdateBanner />}
    </div>
  );
}
