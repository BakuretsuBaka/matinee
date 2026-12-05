// "A new version is available" strip in the Android app (the desktop app updates itself).
import { useState } from 'react';
import { useAndroidUpdate } from '../api/androidUpdate';
import { openExternal } from '../platform';
import Icon from './Icon';

export default function AndroidUpdateBanner() {
  const { update } = useAndroidUpdate();
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('matinee.updateDismissed'));
  if (!update || dismissed === update.version) return null;
  return (
    <div className="update-banner" role="status">
      <Icon name="download" size={18} />
      <span>Matinee {update.version} is available.</span>
      <button className="btn small" onClick={() => openExternal(update.apkUrl)}>Download</button>
      <button
        className="icon-btn"
        aria-label="Not now"
        onClick={() => {
          sessionStorage.setItem('matinee.updateDismissed', update.version);
          setDismissed(update.version);
        }}
      >
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}
