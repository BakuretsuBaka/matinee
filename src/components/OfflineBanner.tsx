import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { downloadsApi } from '../api/downloads';
import Icon from './Icon';

/** Shown while the computer has no internet connection; downloads still play. */
export default function OfflineBanner() {
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="offline-banner" role="status">
      <Icon name="wifiOff" size={16} />
      You're offline.{downloadsApi && <> <Link className="link" to="/downloads">Your downloads</Link> still play.</>}
    </div>
  );
}
