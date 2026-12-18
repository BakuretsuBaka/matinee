export {};

export interface DownloadRecord {
  key: string; // "<identifier>/<file>"
  identifier: string;
  file: string;
  itemTitle: string;
  title: string;
  year?: number;
  durationSec?: number;
  sizeBytes: number;
  received: number;
  speed?: number; // bytes/s while downloading
  status: 'queued' | 'downloading' | 'paused' | 'done' | 'error';
  method?: 'http' | 'torrent';
  error?: string;
  subtitles: { file: string; label: string; lang?: string }[];
  addedAt: number;
  completedAt?: number;
}

export interface DownloadSettings {
  downloadDir: string;
  torrentMode: 'off' | 'fallback' | 'prefer';
  seed: boolean;
  /** BitTorrent is held off because traffic goes through Tor. */
  torBlocked?: boolean;
}

export interface DownloadState {
  records: DownloadRecord[];
  settings: DownloadSettings;
  seeding: { active: boolean; items: number; uploadSpeed: number; uploaded: number };
}

export interface DownloadRequest {
  identifier: string;
  itemTitle: string;
  year?: number;
  posterUrl?: string;
  video: { file: string; title: string; durationSec?: number; sizeBytes?: number; subtitles: { file: string; label: string; lang?: string }[] };
}

export interface PresenceSettings {
  /** Show what's playing on your Discord profile. */
  enabled: boolean;
  /** Say only "Watching a video": no title, uploader, picture or link. */
  hideTitle: boolean;
  /** Tor is on, which keeps this off. */
  torBlocked: boolean;
}
export interface PresenceState {
  id: string;
  title: string;
  by?: string;
  /** seconds into the video, and its length (0 when unknown) */
  pos: number;
  dur: number;
  playing: boolean;
}

export interface NetworkSettings {
  /** Send everything through a Tor SOCKS proxy on this computer. */
  tor: boolean;
  /** The proxy, "host:port" (Tor: 127.0.0.1:9050, Tor Browser: 127.0.0.1:9150). */
  socks: string;
  /** Reach archive.org through its onion address. */
  onion: boolean;
  onionHost: string;
}

export interface UploadJob {
  id: string;
  /** The archive.org item the video goes into (archive.org/details/<identifier>). */
  identifier: string;
  title: string;
  fileName: string;
  size: number;
  sent: number;
  status: 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
  error?: string;
  addedAt: number;
  finishedAt?: number;
}

export interface UploadRequest {
  token: string;
  /** The uploader confirms they may share the video. */
  rights: boolean;
  meta: { title: string; description?: string; subjects?: string[]; creator?: string; date?: string; license?: string };
}

export interface AccountStatus {
  loggedIn: boolean;
  screenname?: string;
  remembered: boolean; // false: kept only until the app quits (no system keychain)
}

export interface ReviewInput {
  title?: string;
  body: string;
  stars?: number;
}

export interface MediaTrack {
  /** ISO 639 code from the file ("jpn", "eng"), if it has one. */
  lang?: string;
  title?: string;
  codec: string;
  default: boolean;
  forced: boolean;
}
export interface MediaInfo {
  duration?: number;
  video?: { codec: string };
  audio: (MediaTrack & { channels?: string })[];
  /** text: can be shown as captions; otherwise pictures (DVD/Blu-ray), drawn into the video. */
  subtitles: (MediaTrack & { text: boolean })[];
}

export interface UpdateStatus {
  state: 'disabled' | 'idle' | 'checking' | 'none' | 'downloading' | 'ready' | 'error';
  current: string;
  version?: string;
  progress?: number;
  error?: string;
}

declare global {
  /** The app's version, set at build time (vite.config.ts). */
  const __APP_VERSION__: string;

  interface Window {
    /** Bridge exposed by electron/preload.cjs. Undefined when running in a plain browser. */
    native?: {
      platform: string;
      getJson: (url: string) => Promise<unknown>;
      getText: (url: string) => Promise<string>;
      wiki: (url: string, form?: Record<string, string>) => Promise<unknown>;
      tmdb: (path: string, params: Record<string, string | number | undefined>, key: string) => Promise<unknown>;
      updates: {
        get: () => Promise<UpdateStatus>;
        check: () => Promise<void>;
        install: () => Promise<void>;
        openReleases: () => Promise<void>;
        onStatus: (cb: (s: UpdateStatus) => void) => () => void;
      };
      /** On-the-fly conversion with the bundled ffmpeg (electron/transcode.cjs). */
      media?: {
        available: () => Promise<boolean>;
        probe: (src: string) => Promise<number | undefined>;
        /** Length and audio/subtitle tracks of a video file on archive.org. */
        info: (src: string) => Promise<MediaInfo | undefined>;
        /** Subtitle text a conversion (by its job id) has exported so far, from character `from` on. */
        cues: (job: string, track: number, from: number) => Promise<{ text: string; done: boolean; found: boolean }>;
        /** A full-size still from an archive.org video at `t` seconds (cached), as a matinee-media:// URL. */
        frame: (src: string, t: number) => Promise<string | undefined>;
      };
      downloads: {
        list: () => Promise<DownloadState>;
        add: (payload: DownloadRequest) => Promise<DownloadRecord>;
        pause: (key: string) => Promise<void>;
        resume: (key: string) => Promise<void>;
        remove: (key: string) => Promise<void>;
        setSettings: (patch: Partial<Pick<DownloadSettings, 'torrentMode' | 'seed'>>) => Promise<DownloadSettings>;
        chooseFolder: () => Promise<DownloadSettings>;
        openFolder: () => Promise<string>;
        /** Show one download's file in the system file manager (desktop only). */
        reveal?: (key: string) => Promise<boolean>;
        readSubtitle: (key: string, index: number) => Promise<string>;
        streamStop: (identifier: string) => Promise<void>;
        onChange: (cb: (s: DownloadState) => void) => () => void;
      };
      account: {
        status: () => Promise<AccountStatus>;
        login: (email: string, password: string) => Promise<AccountStatus>;
        logout: () => Promise<AccountStatus>;
        review: (identifier: string, review: ReviewInput) => Promise<{ screenname: string; title: string; body: string; stars?: number }>;
        /** The account's archive.org "Favorites" list (made, private, if it doesn't exist). */
        favorites: () => Promise<{ name: string; identifiers: string[] }>;
        addFavorite: (identifier: string) => Promise<void>;
        removeFavorite: (identifier: string) => Promise<void>;
        onChange: (cb: (s: AccountStatus) => void) => () => void;
      };
      upload: {
        list: () => Promise<UploadJob[]>;
        /** Opens the system file picker; `token` stands for the chosen file (the page never sees its path). */
        pick: () => Promise<{ token: string; name: string; size: number } | undefined>;
        start: (req: UploadRequest) => Promise<UploadJob>;
        cancel: (id: string) => Promise<void>;
        forget: (id: string) => Promise<void>;
        onChange: (cb: (jobs: UploadJob[]) => void) => () => void;
      };
      network: {
        get: () => Promise<NetworkSettings>;
        set: (patch: Partial<Pick<NetworkSettings, 'tor' | 'socks' | 'onion'>>) => Promise<NetworkSettings>;
        test: () => Promise<{ tor?: boolean; onion?: boolean; error?: string }>;
      };
      presence: {
        get: () => Promise<PresenceSettings>;
        set: (patch: Partial<Pick<PresenceSettings, 'enabled' | 'hideTitle'>>) => Promise<PresenceSettings>;
        update: (state: PresenceState) => Promise<void>;
        clear: () => Promise<void>;
      };
      openExternal: (url: string) => Promise<void>;
    };
  }
}
