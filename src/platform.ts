// Where the app runs: the Electron desktop app (window.native), the Android app (Capacitor), or a plain
// browser (development).
import { Capacitor } from '@capacitor/core';

export const isAndroid = Capacitor.getPlatform() === 'android';

/** This build's version ("0.1.42"; CI sets it). */
export const APP_VERSION = __APP_VERSION__;

/** Open a web page outside the app (the system browser). */
export function openExternal(url: string) {
  if (window.native) window.native.openExternal(url);
  // in the Android app, leaving the app's own pages hands the link to the system browser
  else if (isAndroid) window.location.href = url;
  else window.open(url, '_blank', 'noopener');
}
