'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dash', {
  getAll: () => ipcRenderer.invoke('get-all'),
  onUpdate: (cb) => ipcRenderer.on('update', (_e, msg) => cb(msg)),
  refresh: () => ipcRenderer.invoke('refresh'),
  nextWallpaper: () => ipcRenderer.invoke('next-wallpaper'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  toggleFullscreen: () => ipcRenderer.invoke('toggle-fullscreen'),
  quit: () => ipcRenderer.invoke('quit'),
});
