import { useState } from 'react';
import { useUpdateStatus } from '../updates';

/** Small bottom-right prompt once an update has been downloaded. */
export default function UpdateBanner() {
  const status = useUpdateStatus();
  const [dismissed, setDismissed] = useState<string>();
  if (status?.state !== 'ready' || dismissed === status.version) return null;
  return (
    <div className="update-banner" role="status">
      <div>
        <strong>Matinee {status.version} is ready</strong>
        <span>Restart to update. Otherwise it installs next time.</span>
      </div>
      <button className="btn primary small" onClick={() => window.native?.updates.install()}>Restart now</button>
      <button className="btn ghost small" onClick={() => setDismissed(status.version)}>Later</button>
    </div>
  );
}
