// What happens when a video ends: loop settings for this session, and which videos autoplay has just
// shown (so it doesn't bounce between two related ones).
import { useSyncExternalStore } from 'react';

export type LoopMode = 'off' | 'one' | 'all';

let loop: LoopMode = 'off';
const listeners = new Set<() => void>();

export const playback = {
  loop: () => loop,
  setLoop(mode: LoopMode) {
    if (mode === loop) return;
    loop = mode;
    listeners.forEach((l) => l());
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export const useLoop = (): LoopMode => useSyncExternalStore(playback.subscribe, playback.loop);

const recent: string[] = [];
/** Remember that `id` played, so autoplay won't pick it again soon. */
export function markPlayed(id: string) {
  const i = recent.indexOf(id);
  if (i >= 0) recent.splice(i, 1);
  recent.push(id);
  if (recent.length > 40) recent.shift();
}
export const wasPlayed = (id: string) => recent.includes(id);
