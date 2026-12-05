// The Android app (Capacitor): the same React app as the desktop one, in Android's WebView. There's no
// Electron main process there, so the app talks to archive.org itself; CapacitorHttp sends fetch()
// through Android's own networking, which isn't bound by the browser's cross-origin rules.
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.matinee.app',
  appName: 'Matinee',
  webDir: 'dist',
  backgroundColor: '#0b0b0f',
  android: {
    // videos and pictures come straight from archive.org (https), nothing over plain http
    allowMixedContent: false,
  },
  plugins: {
    CapacitorHttp: { enabled: true },
  },
};

export default config;
