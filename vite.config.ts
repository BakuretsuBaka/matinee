import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Strict CSP for packaged builds only (the dev server needs inline scripts for HMR).
const CSP = [
  "default-src 'self'",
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
  base: './', // loaded via file:// in production
  server: { port: 5173, strictPort: true },
});
