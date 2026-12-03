const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  platform: process.platform,
  getJson: (url) => ipcRenderer.invoke('ia:json', url),
  getText: (url) => ipcRenderer.invoke('ia:text', url),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
});
