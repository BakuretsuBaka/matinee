// App-wide configuration.

/**
 * Built-in TMDb API Read Access Token (read-only). Committed on purpose so every build has TMDb
 * artwork without setup. It is public in this repo and in the app; replace it if it gets revoked.
 * A VITE_TMDB_TOKEN build variable or a key saved in Settings overrides it.
 */
export const DEFAULT_TMDB_TOKEN =
  'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJkODE0ZjJjMjFjYjBiODQxOGE4MjliYzE0NGEyY2NhNiIsIm5iZiI6MTc5NjI4OTA0My42NDk5OTk5LCJzdWIiOiI2YjExMzIxMzMyN2U0ODY0ZTI5MjNmM2YiLCJzY29wZXMiOlsiYXBpX3JlYWQiXSwidmVyc2lvbiI6MX0.QRKdfgbd1GGa3EZHYrPGbRh2HTw9oLb8Rn7nmqNSOyg';

/** GitHub repo that publishes releases; the in-app updater checks it. */
export const RELEASES_REPO = 'BakuretsuBaka/matinee';
