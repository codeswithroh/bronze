// Bundled by esbuild into dist/preload.cjs (sandboxed preloads can't require
// files from node_modules at runtime). Two bridges:
//   window.__smartspectraBridge — the SDK's own MessagePort bridge
//   window.bronze               — a narrow API for the few things Bronze stores
'use strict';

require('@smartspectra/node-sdk/preload');
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bronze', {
  getKey: () => ipcRenderer.invoke('bronze:key:get'),
  saveKey: (k) => ipcRenderer.invoke('bronze:key:save', k),
  getSettings: () => ipcRenderer.invoke('bronze:settings:get'),
  setSettings: (s) => ipcRenderer.invoke('bronze:settings:set', s),
  getBest: () => ipcRenderer.invoke('bronze:best:get'),
  offerBest: (t) => ipcRenderer.invoke('bronze:best:offer', t),
  deleteAll: () => ipcRenderer.invoke('bronze:deleteAll'),
  savePostcard: (dataUrl) => ipcRenderer.invoke('bronze:postcard:save', dataUrl),
  open: (which) => ipcRenderer.invoke('bronze:open', which),
  capture: (name) => ipcRenderer.invoke('bronze:capture', name),
  flags: () => ipcRenderer.invoke('bronze:flags'),
  askCamera: () => ipcRenderer.invoke('bronze:camera:ask'),
  quit: () => ipcRenderer.send('bronze:quit'),
  onStop: (fn) => ipcRenderer.on('bronze:stop', async () => { try { await fn(); } finally { ipcRenderer.send('bronze:stopped'); } }),
});
