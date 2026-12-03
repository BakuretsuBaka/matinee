# Matinee

A streaming-style desktop app (Electron + React + TypeScript) for browsing and watching the
public-domain films, cartoons and classic TV on the [Internet Archive](https://archive.org/details/movies).

Runs on macOS (Intel + Apple Silicon), Windows and Linux.

## Features (v0.1)

- Home screen with a featured banner and lazily loaded rows (trending, all-time favourites, sci-fi & horror,
  film noir, comedy, silent films, westerns, cartoons, classic TV, shorts, Prelinger ephemeral films…)
- Browse pages with infinite scroll and sorting (trending, most watched, recently added, newest/oldest, A–Z)
- Search-as-you-type across titles, subjects, creators and descriptions
- Title pages with description, tags, episode/part lists for multi-video items and "More like this"
- Player: picks the best browser-playable rendition (H.264 MP4), converts `.srt` subtitles to WebVTT,
  resumes where you left off, auto-advances to the next part, keyboard shortcuts (space/k, ←/→, f, m, Esc)
- "My List" and "Continue watching", stored locally
- Posters and backdrops with **no setup**, from Wikidata + Wikimedia Commons: films are matched by IMDb ID when
  the archive.org description links one, otherwise by exact title + release year (±1). Portrait images become
  poster cards, wide stills become banner backdrops; anything uncertain keeps the archive.org thumbnail.
  Optionally add a [TMDb](https://www.themoviedb.org) key in **Settings (⚙)** for better coverage (TMDb first,
  Wikidata as fallback). Matches are cached locally.

## TMDb token (optional)

Builds can include a TMDb API Read Access Token so TMDb artwork is on by default (Wikidata fills gaps):

- Local builds: put `VITE_TMDB_TOKEN=...` in `.env.local` (git-ignored).
- GitHub builds: store it as the repo secret `TMDB_READ_TOKEN`.

The token is readable by anyone who has the built app, so only use a read-only token you're happy to share
that way. A key pasted in Settings overrides the built-in one.

## Develop

Requires Node.js 20+.

```bash
npm install
npm run dev        # Vite dev server + Electron with hot reload
```

`npm run build && npm start` runs the production bundle.

## Download builds

Every push to `main` builds the app on GitHub Actions for macOS (Intel + Apple Silicon), Windows and Linux.
Open the **Actions** tab → latest **Build** run → **Artifacts** to download installers.
Pushing a tag like `v0.1.0` also creates a draft GitHub Release with the installers attached.

## Package locally

```bash
npm run dist:mac    # .dmg + .zip for x64 and arm64
npm run dist:win    # NSIS installer + portable .exe
npm run dist:linux  # AppImage + .deb
```

Build each platform on that platform (or in CI) for best results; macOS builds are unsigned until you add
a Developer ID certificate.

## How it works

| Piece | File |
| --- | --- |
| archive.org API client (search, metadata, file selection, subtitles) | `src/api/archive.ts` |
| Home-screen rows / browse categories (each is a saved search) | `src/api/catalog.ts` |
| My List + watch progress | `src/store/library.ts` |
| Artwork cache + source selection | `src/api/artwork.ts` |
| Wikidata / Commons artwork (default, keyless) | `src/api/wikidata.ts` |
| TMDb artwork (optional key) | `src/api/tmdb.ts` |
| Electron main process; all network calls go through it, restricted to `*.archive.org` | `electron/main.cjs` |

APIs used: `advancedsearch.php` (search), `/metadata/{id}` (files + details), `/services/img/{id}` (thumbnails),
`/download/{id}/{file}` (streaming).

Debug helper: `MATINEE_ROUTE=/title/<id> MATINEE_SCREENSHOT=out.png npx electron .` opens a route,
saves a screenshot after a few seconds and quits.

## Roadmap ideas

- libmpv playback (as in [Plezy](https://github.com/edde746/plezy)) for MPEG-2/Theora/AVI originals Chromium can't decode
- Artwork for items TMDb doesn't know (frame grabs from `*.thumbs/`)
- Gamepad / TV-remote (D-pad) navigation and a 10-foot UI mode
- Downloads for offline viewing, archive.org account login for favourites sync
- Auto-update via electron-updater, GitHub Actions release matrix

---

Artwork from Wikimedia Commons is used under each file's licence (mostly public domain).
This product uses the TMDB API but is not endorsed or certified by TMDB.
