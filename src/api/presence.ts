// Tells Discord (via the desktop app, see electron/presence.cjs) what's playing. Does nothing in the
// browser or on Android, or while the setting is off (the main process checks that).
import { useEffect, type RefObject } from 'react';

export interface PresenceInfo {
  id: string;
  title: string;
  /** creator, publisher or uploader */
  by?: string;
}

/**
 * Reports the <video>'s state on play, pause, seek and when its length is known, and clears it when the
 * video or page goes away. When the converter is playing, the real position is its offset plus the
 * player's own time, and the real length is the converter's.
 */
export function usePresence(
  ref: RefObject<HTMLVideoElement>,
  info: PresenceInfo | undefined,
  converted?: { active: boolean; offset: number; duration?: number },
  key?: string,
) {
  const active = converted?.active;
  const offset = converted?.offset ?? 0;
  const length = converted?.duration;
  useEffect(() => {
    const p = window.native?.presence;
    const el = ref.current;
    if (!p || !el || !info) return;
    const send = () => {
      const dur = active ? length ?? 0 : el.duration;
      p.update({
        id: info.id,
        title: info.title,
        by: info.by,
        pos: (active ? offset : 0) + el.currentTime,
        dur: Number.isFinite(dur) ? dur : 0,
        playing: !el.paused && !el.ended,
      }).catch(() => undefined);
    };
    const events = ['playing', 'pause', 'seeked', 'durationchange', 'ended'];
    events.forEach((e) => el.addEventListener(e, send));
    if (!el.paused) send();
    return () => {
      events.forEach((e) => el.removeEventListener(e, send));
      p.clear().catch(() => undefined);
    };
  }, [ref, info?.id, info?.title, info?.by, key, active, offset, length]); // eslint-disable-line react-hooks/exhaustive-deps
}
