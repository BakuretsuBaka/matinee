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
  media: {
    available: () => ipcRenderer.invoke('media:available'),
    probe: (src) => ipcRenderer.invoke('media:probe', src),
    info: (src) => ipcRenderer.invoke('media:info', src),
    cues: (job, track, from) => ipcRenderer.invoke('media:cues', job, track, from),
    frame: (src, t) => ipcRenderer.invoke('media:frame', src, t),
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    add: (payload) => ipcRenderer.invoke('downloads:add', payload),
    pause: (key) => ipcRenderer.invoke('downloads:pause', key),
    resume: (key) => ipcRenderer.invoke('downloads:resume', key),
    remove: (key) => ipcRenderer.invoke('downloads:remove', key),
    setSettings: (patch) => ipcRenderer.invoke('downloads:settings', patch),
    chooseFolder: () => ipcRenderer.invoke('downloads:chooseFolder'),
    openFolder: () => ipcRenderer.invoke('downloads:openFolder'),
    reveal: (key) => ipcRenderer.invoke('downloads:reveal', key),
    readSubtitle: (key, i) => ipcRenderer.invoke('downloads:readSubtitle', key, i),
    streamStop: (identifier) => ipcRenderer.invoke('downloads:streamStop', identifier),
    onChange: (cb) => {
      const listener = (_e, s) => cb(s);
      ipcRenderer.on('downloads:changed', listener);
      return () => ipcRenderer.removeListener('downloads:changed', listener);
    },
  },
  account: {
    status: () => ipcRenderer.invoke('account:status'),
    login: (email, password) => ipcRenderer.invoke('account:login', email, password),
    logout: () => ipcRenderer.invoke('account:logout'),
    review: (identifier, review) => ipcRenderer.invoke('account:review', identifier, review),
    favorites: () => ipcRenderer.invoke('favorites:list'),
    addFavorite: (identifier) => ipcRenderer.invoke('favorites:add', identifier),
    removeFavorite: (identifier) => ipcRenderer.invoke('favorites:remove', identifier),
    onChange: (cb) => {
      const listener = (_e, s) => cb(s);
      ipcRenderer.on('account:changed', listener);
      return () => ipcRenderer.removeListener('account:changed', listener);
    },
  },
  upload: {
    list: () => ipcRenderer.invoke('upload:list'),
    pick: () => ipcRenderer.invoke('upload:pick'),
    start: (req) => ipcRenderer.invoke('upload:start', req),
    cancel: (id) => ipcRenderer.invoke('upload:cancel', id),
    forget: (id) => ipcRenderer.invoke('upload:forget', id),
    onChange: (cb) => {
      const listener = (_e, jobs) => cb(jobs);
      ipcRenderer.on('upload:changed', listener);
      return () => ipcRenderer.removeListener('upload:changed', listener);
    },
  },
  network: {
    get: () => ipcRenderer.invoke('network:get'),
    set: (patch) => ipcRenderer.invoke('network:set', patch),
    test: () => ipcRenderer.invoke('network:test'),
  },
  presence: {
    get: () => ipcRenderer.invoke('presence:get'),
    set: (patch) => ipcRenderer.invoke('presence:set', patch),
    update: (state) => ipcRenderer.invoke('presence:update', state),
    clear: () => ipcRenderer.invoke('presence:clear'),
  },
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
});
