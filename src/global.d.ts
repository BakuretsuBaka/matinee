export {};

export interface UpdateStatus {
  state: 'disabled' | 'idle' | 'checking' | 'none' | 'downloading' | 'ready' | 'error';
  current: string;
  version?: string;
  progress?: number;
  error?: string;
}

declare global {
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
      openExternal: (url: string) => Promise<void>;
    };
  }
}
