const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  platform: process.platform,
  getJson: (url) => ipcRenderer.invoke('ia:json', url),
  getText: (url) => ipcRenderer.invoke('ia:text', url),
  tmdb: (path, params, key) => ipcRenderer.invoke('tmdb:json', path, params, key),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
});
