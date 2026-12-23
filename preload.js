const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lyricsFloatAPI', {
  getCurrentState: () => ipcRenderer.invoke('get-current-state'),
  onPlaybackState: (callback) => {
    ipcRenderer.on('playback-state', (_event, value) => callback(value));
  },
  onTrackChanging: (callback) => {
    ipcRenderer.on('track-changing', (_event, value) => callback(value));
  },
  onLyricsLoaded: (callback) => {
    ipcRenderer.on('lyrics-loaded', (_event, value) => callback(value));
  },
  onLyricsTranslationUpdated: (callback) => {
    ipcRenderer.on('lyrics-translation-updated', (_event, value) => callback(value));
  },
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (key, value) => ipcRenderer.invoke('save-config', { key, value }),
  setTargetLanguage: (targetLang) => ipcRenderer.invoke('set-target-language', targetLang),
  setEnabledLanguages: (langs) => ipcRenderer.invoke('set-enabled-languages', langs),

  minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
  closeWindow: () => ipcRenderer.invoke('close-window'),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('set-always-on-top', flag),
  setCompactMode: (enabled) => ipcRenderer.invoke('set-compact-mode', enabled),
  onCompactModeChanged: (callback) => {
    ipcRenderer.on('compact-mode-changed', (_event, value) => callback(value));
  },
  setTrackOffset: (trackKey, offsetMs) => ipcRenderer.invoke('set-track-offset', { trackKey, offsetMs }),
  setTrackLineOffset: (trackKey, lineIndex, offsetMs) => ipcRenderer.invoke('set-track-line-offset', { trackKey, lineIndex, offsetMs }),
  listMediaSessions: () => ipcRenderer.invoke('list-media-sessions'),
  setPreferredMediaApp: (appId) => ipcRenderer.invoke('set-preferred-media-app', appId),
  seekPlayback: (positionMs) => ipcRenderer.invoke('seek-playback', positionMs),
  controlPlayback: (action) => ipcRenderer.invoke('control-playback', action),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  retryLyrics: () => ipcRenderer.invoke('retry-lyrics'),
  clearCache: () => ipcRenderer.invoke('clear-cache'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  downloadAndInstallUpdate: (payload) => ipcRenderer.invoke('download-and-install-update', payload),
  onUpdateDownloadProgress: (callback) => {
    ipcRenderer.on('update-download-progress', (_event, value) => callback(value));
  }
});


