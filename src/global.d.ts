export {};

declare global {
  interface Window {
    /** Bridge exposed by electron/preload.cjs. Undefined when running in a plain browser. */
    native?: {
      platform: string;
      getJson: (url: string) => Promise<unknown>;
      getText: (url: string) => Promise<string>;
      wiki: (url: string, form?: Record<string, string>) => Promise<unknown>;
      tmdb: (path: string, params: Record<string, string | number | undefined>, key: string) => Promise<unknown>;
      openExternal: (url: string) => Promise<void>;
    };
  }
}
