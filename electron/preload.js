'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

async function call(name, ...args) {
  const r = await ipcRenderer.invoke(name, ...args);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Noko gjekk gale.');
  return r.value;
}

function on(channel, fn) {
  const h = (e, ...a) => fn(...a);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

contextBridge.exposeInMainWorld('bok', {
  version: () => call('app:version'),
  zoom: () => call('zoom:get'),
  zoomStep: (d) => call('zoom:step', d),
  list: () => call('lib:list'),
  create: (data) => call('lib:create', data),
  load: (id) => call('lib:load', id),
  saveMeta: (id, patch) => call('lib:saveMeta', id, patch),
  saveChapter: (id, file, md) => call('lib:saveChapter', id, file, md),
  addChapter: (id, opts) => call('lib:addChapter', id, opts),
  moveChapter: (id, file, delta) => call('lib:moveChapter', id, file, delta),
  deleteChapter: (id, file) => call('lib:deleteChapter', id, file),
  setKind: (id, file, kind) => call('lib:setKind', id, file, kind),
  getAuthor: () => call('lib:getAuthor'),
  saveAuthor: (data) => call('lib:saveAuthor', data),
  removeBook: (id) => call('lib:removeBook', id),
  versions: (id) => call('lib:versions', id),
  restore: (id, name) => call('lib:restore', id, name),
  backupStatus: () => call('lib:backupStatus'),
  openFolder: (id) => call('lib:openFolder', id),
  openExports: (id) => call('lib:openExports', id),
  chooseImage: (id) => call('img:choose', id),
  importPreview: (id) => call('import:preview', id),
  importCommit: (token, opts) => call('import:commit', token, opts),
  preview: (id, from, to) => call('build:preview', id, from, to),
  cover: (id) => call('build:cover', id),
  preflight: (id) => call('build:preflight', id),
  exportBook: (id, kinds) => call('build:export', id, kinds),
  openKdp: () => call('shell:kdp'),
  addWord: (w) => call('spell:add', w),
  checkUpdate: () => call('update:check'),
  installUpdate: (info) => call('update:install', info),
  on: (channel, fn) => {
    const allowed = ['zoom:changed', 'app:flush', 'build:step', 'update:available', 'update:progress', 'ui:checkUpdate'];
    if (!allowed.includes(channel)) throw new Error('Ukjend kanal');
    return on(channel, fn);
  },
  flushed: () => ipcRenderer.send('app:flushed'),
  spell: {
    misspelled: (word) => webFrame.isWordMisspelled(word),
    suggestions: (word) => webFrame.getWordSuggestions(word)
  }
});
