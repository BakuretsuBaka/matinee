const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  platform: process.platform,
  getJson: (url) => ipcRenderer.invoke('ia:json', url),
  getText: (url) => ipcRenderer.invoke('ia:text', url),
  wiki: (url, form) => ipcRenderer.invoke('wiki:json', url, form),
  tmdb: (path, params, key) => ipcRenderer.invoke('tmdb:json', path, params, key),
  updates: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install'),
    openReleases: () => ipcRenderer.invoke('update:openReleases'),
    onStatus: (cb) => {
      const listener = (_e, s) => cb(s);
      ipcRenderer.on('update:status', listener);
      return () => ipcRenderer.removeListener('update:status', listener);
    },
  },
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
});
