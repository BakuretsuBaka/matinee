[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-bakubaka-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/bakubaka)

# Matinee

A streaming-style app (Electron + React + TypeScript) for browsing and watching the public-domain films,
cartoons, classic TV and videos on the [Internet Archive](https://archive.org/details/movies).

Runs on macOS (Intel + Apple Silicon), Windows, Linux and **Android**.

![The TV home screen](docs/screenshots/tv.png)

| Title page | Browsing a category |
| --- | --- |
| ![A film's title page](docs/screenshots/title.png) | ![The Film Noir category](docs/screenshots/browse.png) |

| Player | Android |
| --- | --- |
| ![Watching a film](docs/screenshots/player.png) | <img src="docs/screenshots/phone-tv.png" alt="The TV screen on a phone" width="200"> <img src="docs/screenshots/phone-title.png" alt="A title page on a phone" width="200"> |

## Features

**Watching**
- **For you** (the default start page): a YouTube-style feed of archive.org videos with a guide sidebar,
  topic chips and a Shorts shelf, ranked by on-device recommendations from what you watch (nothing leaves
  your computer). The start page can be changed in Settings.
- **TV**: a home screen with a featured banner and rows (trending, all-time favourites, sci-fi & horror,
  film noir, comedy, silent films, westerns, cartoons, classic TV, Prelinger ephemeral films…)
- **Shorts**: a vertical swipe feed of short clips from across archive.org; likes and dislikes shape it
- Browse categories with infinite scroll and sorting, plus search-as-you-type across titles, subjects,
  creators and descriptions
- Title pages with description, tags, episode/part lists and "More like this"; **creator pages** with
  everything an uploader has posted (popular or latest)
- **Plays any video format:** files Chromium can't decode (MPEG-2, AVI, WMV, MKV, …) are converted on the fly
  by a bundled ffmpeg, with seeking
- **Audio tracks and subtitles:** when an uploaded original (e.g. an MKV) has dubs or embedded subtitles that
  the archive.org MP4 copy lacks, pick them from the player's track menu. Text and picture subtitles both work,
  and your language choice is remembered for other videos. Separate `.srt` files are shown as well.
- Resumes where you left off, auto-advances to the next part, keyboard shortcuts (space/k, ←/→, f, m, Esc)
- **TV remotes and gamepads:** the arrow keys / D-pad move between buttons and cards, OK or A opens, Back or B
  goes back; shoulder buttons seek in the player. **TV mode** (Settings; on by itself on Android TV) makes
  everything bigger for watching from the sofa. The Android app also shows up in the Android TV launcher.

**Your stuff** (stored locally)
- My List, Continue watching and a **History** page (grouped by day, searchable; can be paused or cleared
  in Settings)
- **Comments**: read reviews on any item; sign in with an archive.org account (Settings) to post
- **Upload** (desktop, when signed in): share your own video on archive.org from the Upload page (title,
  description, tags, creator, date, licence). It goes to the Community Video collection under your account
  through archive.org's S3 API, with progress, cancel and automatic retries; archive.org then makes its streaming
  copies and the video appears in Matinee. You confirm you have the right to share it first.
- **Tor** (desktop, Settings → Privacy): route all of Matinee's traffic through a Tor SOCKS proxy on your computer
  (the `tor` service or Tor Browser; Matinee doesn't bundle Tor), optionally reaching archive.org through its
  onion address. It fails closed if Tor isn't running, and BitTorrent is turned off while it's on.
- **Playlists, queue, autoplay and loop**: make playlists from the ⋯ menu on any video (or "Add to" on its page) and
  play them in order from Playlists; "Play next" / "Add to queue" line videos up ahead of everything else. When a
  video ends, a 5-second countdown starts the next one (queue first, then your playlist, then a suggestion; Autoplay
  can be switched off in Settings → Playback). Loop repeats the video, or the whole playlist. Kept on this computer.
- **Discord Rich Presence** (desktop, Settings → Discord, off by default): shows "Watching Matinee" on your Discord
  profile with the title, uploader, a progress bar and a link to the item on archive.org, and clears when you stop.
  Optionally hides the title ("Watching a video"). Needs the Discord app running; never active while Tor is on.
- **Favourites sync** (desktop, when signed in): My List and your archive.org "Favorites" list are kept the
  same both ways; Matinee leaves books, audio and other non-video favourites alone. Can be turned off in Settings.
- **Mature filter**, on by default: keeps porn and similar spam out of feeds, search and suggestions

**Downloads**
- Title page → ⬇ Download, or per episode. Direct downloads resume after pauses and restarts; downloaded titles
  play from disk (with subtitles) with no internet.
- On Android, downloads go through the system's download manager (they keep going in the background, with
  progress in the notifications) into the app's own folder; Downloads is in the Browse menu.
- Optional **BitTorrent** in Settings (off / fallback / prefer), using the `.torrent` archive.org publishes for
  each item (archive.org's servers are web seeds, so it works without other peers), plus **Seed downloaded
  files**. Downloads fetch pieces in any order (fastest); only streaming over BitTorrent reads them in order.
- **Streaming fallback:** with BitTorrent on, if streaming from archive.org fails or stalls for 20 s the player
  switches to the same file over BitTorrent.

**Artwork** with no setup, from Wikidata + Wikimedia Commons: films are matched by IMDb ID when the description
links one, otherwise by exact title + year (±1). [TMDb](https://www.themoviedb.org) is used first when available
(see below). Matches are cached locally. For anything neither knows, the backdrop is a **still from the film
itself**: archive.org's frame grabs pick a busy moment away from the credits, and the desktop app grabs that
frame at full size with ffmpeg (elsewhere the small grab is shown blurred).

## Android

Every release includes an APK (`Matinee-<version>.apk`). On your phone, open the
[latest release](https://github.com/BakuretsuBaka/matinee/releases/latest), download the `.apk` and allow
installs from your browser when Android asks. The app checks for new releases and shows a banner to update.

The phone layout has a bottom tab bar; on Android TV the app opens in TV mode and is driven with the remote.
Formats the WebView can't play (MPEG-2, AVI, WMV, MKV, …) open in a full-screen native player (Media3 /
ExoPlayer) instead of going through ffmpeg, and **Dub & subtitles** plays an uploaded original there so you
can pick its audio track and subtitles. Not available on Android: BitTorrent, pausing downloads, favourites
sync and posting comments (both need the desktop app's sign-in).

The APK is a [Capacitor](https://capacitorjs.com) wrapper around the same web UI (`android/`,
`capacitor.config.ts`). Every release is signed with the same key, so updates install over the old version and
keep your data. CI reads the key from the `ANDROID_KEYSTORE` (base64 PKCS12, alias `matinee`) and
`ANDROID_KEYSTORE_PASSWORD` repository secrets; without them it signs with a throwaway key and warns.
**Keep a backup of the keystore**: if it's lost, new APKs can't update existing installs.

## TMDb token

A read-only TMDb API Read Access Token is built in (`src/config.ts`), so TMDb artwork works with no setup
(Wikidata fills the gaps). It is public in this repo and in every build; if TMDb ever revokes it, put a new
one in `src/config.ts`. A `VITE_TMDB_TOKEN` build variable or a key pasted in Settings overrides it.

## Develop

Requires Node.js 20+ (the Capacitor CLI for Android needs Node 24+).

```bash
npm install
npm run dev        # Vite dev server + Electron with hot reload
```

`npm run build && npm start` runs the production bundle. For local playback of formats Chromium can't decode,
put an ffmpeg binary at `vendor/ffmpeg/<platform>-<arch>/ffmpeg` (CI fetches these for releases).

Android (needs the Android SDK and JDK 21):

```bash
npm run build && npx cap sync android
cd android && ./gradlew assembleDebug
```

## Download & updates

Every push to `main` builds the app on GitHub Actions for macOS (Intel + Apple Silicon), Windows, Linux and
Android and publishes it as a GitHub Release (`v0.1.<build number>`). Download from the
[latest release](https://github.com/BakuretsuBaka/matinee/releases/latest).

Installed desktop apps update themselves: they check on launch and every 6 hours, download in the background and
show a "Restart now" prompt (Settings → Updates has a manual check).

- **Windows / Linux (AppImage, .deb):** electron-updater.
- **macOS:** a small built-in updater (`electron/updater.cjs`) that swaps the app bundle in place, because Apple's
  updater only works with signed apps. Keep Matinee in your Applications folder (not running from the .dmg).
- **Android:** an in-app banner links to the new APK.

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
| archive.org API client (search, metadata, file selection, subtitles, mature filter) | `src/api/archive.ts` |
| TV rows / browse categories (each is a saved search) | `src/api/catalog.ts` |
| My List, watch progress, History | `src/store/library.ts` |
| Preferences (mature filter, history, track languages) | `src/store/prefs.ts` |
| Playing through the converter; audio/subtitle track choice | `src/api/transcode.ts`, `src/api/tracks.ts` |
| Artwork cache + sources (Wikidata/Commons, TMDb) | `src/api/artwork.ts`, `wikidata.ts`, `tmdb.ts` |
| Android platform helpers and update check | `src/platform.ts`, `src/api/androidUpdate.ts` |
| Android native player and downloads (JS side / Java side) | `src/android/native.ts`, `android/app/src/main/java/org/matinee/app/` |
| TV remote / gamepad navigation and TV mode | `src/tv/remoteNav.ts` |
| Frame-grab backdrops | `src/api/frames.ts` |
| My List ↔ archive.org favourites sync | `src/api/favoritesSync.ts` |
| Electron main process; network calls go through it, restricted to `*.archive.org` | `electron/main.cjs` |
| Downloads, BitTorrent, seeding, `matinee-media://` local playback | `electron/downloads.cjs` |
| ffmpeg conversion, track probing, subtitle export | `electron/transcode.cjs` |
| archive.org sign-in, comments and favourites | `electron/account.cjs` |
| Uploading videos to archive.org (S3 API) | `electron/upload.cjs`, `src/pages/UploadPage.tsx` |
| Playlists, play queue, loop | `src/store/playlists.ts`, `src/store/playback.ts`, `src/pages/PlaylistsPage.tsx`, `src/components/AddToMenu.tsx` |
| Discord Rich Presence | `electron/presence.cjs`, `electron/discord-ipc.cjs`, `src/api/presence.ts` |
| Tor / proxy settings, onion address | `electron/network.cjs` |
| Auto-updater | `electron/updater.cjs` |

APIs used: `advancedsearch.php` (search), `/metadata/{id}` (files + details), `/services/img/{id}` (thumbnails),
`/download/{id}/{file}` (streaming).

Debug helper: `MATINEE_ROUTE=/title/<id> MATINEE_SCREENSHOT=out.png npx electron .` opens a route,
saves a screenshot after a few seconds and quits.

---

Artwork from Wikimedia Commons is used under each file's licence (mostly public domain).
This product uses the TMDB API but is not endorsed or certified by TMDB.
ffmpeg binaries come from the [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) project (GPL).
