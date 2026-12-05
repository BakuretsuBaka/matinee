import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Strict CSP for packaged builds only (the dev server needs inline scripts for HMR).
const CSP = [
  "default-src 'self'",
  // the Android app fetches these itself (the desktop app goes through its main process)
  "connect-src 'self' https://archive.org https://*.archive.org https://query.wikidata.org https://www.wikidata.org https://commons.wikimedia.org https://api.themoviedb.org https://api.github.com",
  "img-src 'self' data: matinee-media: https://archive.org https://*.archive.org https://image.tmdb.org https://*.wikimedia.org",
  "media-src blob: matinee-media: https://archive.org https://*.archive.org",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
].join('; ');

const cspPlugin: Plugin = {
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
};

export default defineConfig({
  plugins: [react(), cspPlugin],
  base: './', // loaded via file:// (desktop) or the app's own local server (Android) in production
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5173, strictPort: true },
});
