'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (ch) => async (...a) => {
  const r = await ipcRenderer.invoke(ch, ...a);
  if (r && r.__error) { const e = new Error(r.__error.message); throw Object.assign(e, { code: r.__error.code }); }
  return r;
};
const api = {};
for (const ch of ['state', 'connect', 'disconnect', 'cached', 'sync', 'people', 'faces', 'pauseFaces', 'places', 'setPlaces', 'scanPlaces', 'info', 'formats', 'probe', 'trashInfo', 'trash', 'restore', 'setFullScreen', 'quit', 'words', 'seen', 'placeCities', 'stopScan', 'rejectPlace', 'setOption',
  'pickMusic', 'clearMusic', 'saveCollage', 'makeMovie', 'cancelMovie', 'folders', 'setFolders', 'copyDirs', 'pickDir', 'copyTo', 'cancelCopy', 'openDir', 'showFile', 'openFile', 'cacheInfo', 'clearCache']) api[ch] = call(ch);
api.on = (ch, fn) => {
  if (!['libraryPart', 'fullscreen', 'facesProgress', 'peopleChanged', 'placesProgress', 'thingsProgress', 'movieProgress', 'downloadProgress'].includes(ch)) return;
  ipcRenderer.on(ch, (_e, d) => fn(d));
};
// Błędy przechodzą przez mostek bez pola `code`, więc zwracamy wynik opakowany.
for (const k of Object.keys(api)) if (k !== 'on') { const f = api[k]; api[k] = (...a) => f(...a).then((v) => ({ ok: v }), (e) => ({ error: { message: e.message, code: e.code } })); }
contextBridge.exposeInMainWorld('api', api);
