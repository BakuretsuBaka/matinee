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
- **Downloads** for offline viewing (title page → ⬇ Download, or per episode): direct downloads resume after
  pauses and restarts; downloaded titles play from disk (with subtitles) even with no internet.
  Optional **BitTorrent** in Settings (off / fallback if a direct download fails / prefer), using the `.torrent`
  archive.org publishes for each item (archive.org's servers are web seeds, so it works without other peers),
  plus **Seed downloaded files** to share finished downloads while the app is open. Torrents download
  sequentially (a partial download plays from the start).
- **Streaming fallback:** with BitTorrent enabled, if streaming from archive.org fails or stalls for 20 s,
  the player switches to streaming the same file over BitTorrent (seeking works; temporary cache is deleted
  when you stop watching).
- Posters and backdrops with **no setup**, from Wikidata + Wikimedia Commons: films are matched by IMDb ID when
  the archive.org description links one, otherwise by exact title + release year (±1). Portrait images become
  poster cards, wide stills become banner backdrops; anything uncertain keeps the archive.org thumbnail.
  Optionally add a [TMDb](https://www.themoviedb.org) key in **Settings (⚙)** for better coverage (TMDb first,
  Wikidata as fallback). Matches are cached locally.

## TMDb token

A read-only TMDb API Read Access Token is built in (`src/config.ts`), so TMDb artwork works with no setup
(Wikidata fills the gaps). It is public in this repo and in every build; if TMDb ever revokes it, put a new
one in `src/config.ts`. A `VITE_TMDB_TOKEN` build variable or a key pasted in Settings overrides it.

## Develop

Requires Node.js 20+.

```bash
npm install
npm run dev        # Vite dev server + Electron with hot reload
```

`npm run build && npm start` runs the production bundle.

## Download & updates

Every push to `main` builds the app on GitHub Actions for macOS (Intel + Apple Silicon), Windows and Linux and
publishes it as a GitHub Release (`v0.1.<build number>`). Download installers from the
[latest release](https://github.com/BakuretsuBaka/matinee/releases/latest).

Installed apps update themselves: they check on launch and every 6 hours, download in the background and show a
"Restart now" prompt (Settings → Updates has a manual check).

- **Windows / Linux (AppImage, .deb):** electron-updater.
- **macOS:** a small built-in updater (`electron/updater.cjs`) that swaps the app bundle in place, because Apple's
  updater only works with signed apps. Keep Matinee in your Applications folder (not running from the .dmg).

The macOS builds are unsigned: the first time, right-click → Open to get past Gatekeeper.

If an update doesn't arrive, open Settings → Updates → **Check for updates**; any error is shown there.
You can always download the latest version manually from the releases page.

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
| Downloads, BitTorrent, seeding, `matinee-media://` local playback | `electron/downloads.cjs` |
| Auto-updater | `electron/updater.cjs` |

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
