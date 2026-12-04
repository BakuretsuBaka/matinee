// The logged-in archive.org account, as the screens see it. The keys themselves stay in the desktop
// app's main process (electron/account.cjs); this only knows the screen name.
import { useSyncExternalStore } from 'react';
import type { AccountStatus } from '../global';

let status: AccountStatus = { loggedIn: false, remembered: false };
const listeners = new Set<() => void>();

function set(next: AccountStatus) {
  status = next;
  listeners.forEach((l) => l());
}

window.native?.account?.status().then(set, () => undefined);
window.native?.account?.onChange(set);

export const account = {
  available: !!window.native?.account,
  get: () => status,
  login: async (email: string, password: string) => set(await window.native!.account.login(email, password)),
  logout: async () => set(await window.native!.account.logout()),
};

export function useAccount(): AccountStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

/** archive.org's IPC errors arrive wrapped ("Error invoking remote method …"): keep just the message. */
export const cleanError = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
