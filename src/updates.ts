import { useEffect, useState } from 'react';
import type { UpdateStatus } from './global';

/** Live auto-update status from the main process (undefined outside the desktop app). */
export function useUpdateStatus(): UpdateStatus | undefined {
  const [status, setStatus] = useState<UpdateStatus>();
  useEffect(() => {
    const u = window.native?.updates;
    if (!u) return;
    u.get().then(setStatus);
    return u.onStatus(setStatus);
  }, []);
  return status;
}
