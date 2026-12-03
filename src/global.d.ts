export {};

declare global {
  interface Window {
    /** Bridge exposed by electron/preload.cjs. Undefined when running in a plain browser. */
    native?: {
      platform: string;
      getJson: (url: string) => Promise<unknown>;
      getText: (url: string) => Promise<string>;
      openExternal: (url: string) => Promise<void>;
    };
  }
}
