'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const { Library } = require('../src/core/library');
const { Builder } = require('../src/core/builder');
const { Typesetter } = require('../src/core/typst');
const { importFile } = require('../src/core/importer');
const updater = require('./updater');

app.setName('Bokverkstaden');

protocol.registerSchemesAsPrivileged([{ scheme: 'bokbilete', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const RES = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const TYPST = app.isPackaged ? path.join(RES, 'typst', 'typst') : path.join(RES, 'vendor', 'typst', 'typst');
const FONTS = app.isPackaged ? path.join(RES, 'fonts') : path.join(RES, 'assets', 'fonts');

const ICLOUD = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
const mirrorRoot = fs.existsSync(ICLOUD) ? path.join(ICLOUD, 'Bokverkstaden (tryggleikskopi)') : null;

let lib;
let builder;

// Innstillingar som skal hugsast (t.d. kor stort alt er på skjermen).
const ZOOMS = [0.7, 0.75, 0.8, 0.85, 0.9, 1, 1.1, 1.2, 1.3];
const DEFAULT_ZOOM = 0.85;
function settingsFile() {
  return path.join(app.getPath('userData'), 'innstillingar.json');
}
function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch (e) {
    return {};
  }
}
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  return s;
}
function currentZoom() {
  const z = Number(readSettings().zoom);
  return ZOOMS.includes(z) ? z : DEFAULT_ZOOM;
}
function setZoom(z) {
  const v = ZOOMS.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a), DEFAULT_ZOOM);
  writeSettings({ zoom: v });
  if (win && !win.isDestroyed()) {
    win.webContents.setZoomFactor(v);
    win.webContents.send('zoom:changed', v);
  }
  return v;
}
function stepZoom(d) {
  const i = ZOOMS.indexOf(currentZoom());
  return setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + d))]);
}
let win;
let quitting = false;
const touched = new Set();

function libRoot() {
  return path.join(app.getPath('documents'), 'Bokverkstaden');
}

// Éin byggjejobb om gongen per bok, så førehandsvising og eksport ikkje kolliderer.
const queues = new Map();
function queued(id, fn) {
  const prev = queues.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(id, next);
  return next;
}

function dataUrl(file) {
  return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
}

function friendly(e) {
  const msg = String((e && e.message) || e);
  if (/ENOENT/.test(msg) && /typst/i.test(msg)) return 'Fann ikkje setjeprogrammet (Typst). Installer Bokverkstaden på nytt.';
  return msg;
}

function handle(name, fn) {
  ipcMain.handle(name, async (ev, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      console.error(name, e);
      return { ok: false, error: friendly(e) };
    }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    title: 'Bokverkstaden',
    backgroundColor: '#DCE3DF',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true
    }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(currentZoom()));
  // Hindre at kniping på styreflata endrar storleiken utan at det blir hugsa.
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});

  // Stavekontroll: høgreklikk viser forslag.
  win.webContents.on('context-menu', (ev, params) => {
    const items = [];
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 5)) items.push({ label: `Byt til «${s}»`, click: () => win.webContents.replaceMisspelling(s) });
      if (!params.dictionarySuggestions.length) items.push({ label: 'Ingen forslag', enabled: false });
      items.push({ label: 'Legg til i ordboka', click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
      items.push({ type: 'separator' });
    }
    if (params.isEditable) {
      items.push({ label: 'Klipp ut', role: 'cut' }, { label: 'Kopier', role: 'copy' }, { label: 'Lim inn', role: 'paste' });
    } else if (params.selectionText) items.push({ label: 'Kopier', role: 'copy' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    flushAndQuit();
  });
}

async function flushRenderer() {
  if (!win || win.isDestroyed()) return;
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 3000);
    ipcMain.once('app:flushed', () => {
      clearTimeout(t);
      resolve();
    });
    win.webContents.send('app:flush');
  });
  for (const id of touched) {
    try {
      await lib.snapshot(id, 'ved avslutting', true);
    } catch (e) {
      /* ignorer */
    }
  }
  lib.flushMirrors();
}

async function flushAndQuit() {
  await flushRenderer();
  quitting = true;
  app.quit();
}

function buildMenu() {
  const tpl = [
    {
      label: 'Bokverkstaden',
      submenu: [
        { label: 'Om Bokverkstaden', role: 'about' },
        { label: 'Sjå etter oppdatering', click: () => win && win.webContents.send('ui:checkUpdate') },
        { type: 'separator' },
        { label: 'Gøym Bokverkstaden', role: 'hide' },
        { label: 'Avslutt Bokverkstaden', accelerator: 'Cmd+Q', click: () => flushAndQuit() }
      ]
    },
    {
      label: 'Rediger',
      submenu: [
        { label: 'Angre', role: 'undo' },
        { label: 'Gjer om', role: 'redo' },
        { type: 'separator' },
        { label: 'Klipp ut', role: 'cut' },
        { label: 'Kopier', role: 'copy' },
        { label: 'Lim inn', role: 'paste' },
        { label: 'Merk alt', role: 'selectAll' }
      ]
    },
    {
      label: 'Vis',
      submenu: [
        { label: 'Større', accelerator: 'CmdOrCtrl+Plus', click: () => stepZoom(1) },
        { label: 'Større', accelerator: 'CmdOrCtrl+=', visible: false, acceleratorWorksWhenHidden: true, click: () => stepZoom(1) },
        { label: 'Mindre', accelerator: 'CmdOrCtrl+-', click: () => stepZoom(-1) },
        { label: 'Vanleg storleik', accelerator: 'CmdOrCtrl+0', click: () => setZoom(DEFAULT_ZOOM) },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools' }, { role: 'reload' }])
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

function registerIpc() {
  handle('app:version', () => app.getVersion());
  handle('zoom:get', () => currentZoom());
  handle('zoom:step', (d) => stepZoom(d));
  handle('lib:list', () => lib.list());
  handle('lib:create', (data) => {
    const id = lib.create(data);
    lib.addChapter(id, { title: 'Kapittel 1' });
    touched.add(id);
    return id;
  });
  handle('lib:load', (id) => {
    touched.add(id);
    return lib.load(id);
  });
  handle('lib:saveMeta', (id, patch) => lib.saveMeta(id, patch));
  handle('lib:saveChapter', (id, file, md) => lib.saveChapter(id, file, md));
  handle('lib:addChapter', (id, opts) => lib.addChapter(id, opts));
  handle('lib:moveChapter', (id, file, delta) => lib.moveChapter(id, file, delta));
  handle('lib:deleteChapter', (id, file) => lib.deleteChapter(id, file));
  handle('lib:setKind', (id, file, kind) => lib.setChapterKind(id, file, kind));
  handle('lib:getAuthor', () => lib.getAuthor());
  handle('lib:saveAuthor', (data) => lib.saveAuthor(data));
  handle('lib:removeBook', (id) => {
    touched.delete(id);
    return lib.removeBook(id);
  });
  handle('lib:versions', (id) => lib.listVersions(id));
  handle('lib:restore', (id, name) => lib.restoreVersion(id, name));
  handle('lib:backupStatus', () => lib.backupStatus());
  handle('lib:openFolder', (id) => shell.openPath(id ? lib.dirOf(id) : libRoot()));
  handle('lib:openExports', (id) => {
    const d = path.join(lib.dirOf(id), 'Ferdige bøker');
    fs.mkdirSync(d, { recursive: true });
    return shell.openPath(d);
  });

  handle('img:choose', async (id) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Vel eit bilete',
      buttonLabel: 'Bruk dette biletet',
      properties: ['openFile'],
      filters: [{ name: 'Bilete', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return lib.addImage(id, r.filePaths[0]);
  });

  // Hent inn i to steg: først ei oversikt over kva som vart funne, så sjølve innhentinga.
  // Utan id = ny bok, med id = nye kapittel i boka.
  const pendingImports = new Map();
  handle('import:preview', async (id) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Hent inn ei Word-fil, Markdown-fil eller e-bok',
      buttonLabel: 'Hent inn',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Word, Markdown og e-bøker', extensions: ['docx', 'md', 'markdown', 'txt', 'epub'] }]
    });
    if (r.canceled || !r.filePaths.length) return null;
    const parts = [];
    for (const file of r.filePaths) {
      const images = [];
      const res = await importFile(file, (name, buf) => {
        images.push({ name, buf });
        return 'bilete/' + name;
      });
      parts.push({ file, res, images });
    }
    const token = String(Date.now()) + Math.random().toString(16).slice(2);
    pendingImports.set(token, { id, parts });
    const front = (parts.find((p) => p.res.front) || {}).res;
    const f = front ? front.front : null;
    const words = (md) => (md.match(/[\p{L}\p{N}]+/gu) || []).length;
    return {
      token,
      intoBook: !!id,
      title: parts[0].res.title,
      files: parts.map((p) => path.basename(p.file)),
      front: f
        ? {
            tittel: f.tittel,
            undertittel: f.undertittel,
            forfattar: f.forfattar,
            isbn: f.isbn,
            kolofon: f.kolofon,
            boker: (f.bibliografi || []).length,
            forord: f.forord ? f.forord.title : null
          }
        : null,
      chapters: parts.flatMap((p, pi) => p.res.chapters.map((c) => ({ title: c.title, raw: c.raw || c.title, via: c.via || null, words: words(c.md), part: pi }))),
      warnings: parts.flatMap((p) => p.res.warnings || [])
    };
  });

  handle('import:commit', async (token, opts = {}) => {
    const job = pendingImports.get(token);
    if (!job) throw new Error('Innhentinga er gått ut. Prøv på nytt.');
    pendingImports.delete(token);
    const skip = new Set(opts.skip || []);
    const useFront = opts.front !== false;
    let bookId = job.id;
    let added = 0;
    let k = 0; // løpenummer for kapittel på tvers av filer
    for (const { res, images } of job.parts) {
      const front = useFront ? res.front : null;
      if (!bookId) {
        bookId = lib.create({ tittel: res.title, forfattar: (front && front.forfattar) || lib.getAuthor().namn || '' });
        touched.add(bookId);
        if (front) lib.saveMeta(bookId, { undertittel: front.undertittel || '', isbn: front.isbn || '', forlag: front.forlag || '', kolofon: (front.kolofon || []).join('\n') });
      } else await lib.snapshot(bookId, 'før innhenting', true);
      if (front && front.bibliografi && front.bibliografi.length) {
        const a = lib.mergeAuthorBooks(front.bibliografi);
        if (!a.namn && front.forfattar) lib.saveAuthor({ ...a, namn: front.forfattar });
      }
      for (const p of images) {
        const rel = lib.addImageBuffer(bookId, p.name, p.buf);
        if (rel !== 'bilete/' + p.name) for (const c of res.chapters) c.md = c.md.split('bilete/' + p.name).join(rel);
      }
      if (front && front.forord) {
        lib.addChapter(bookId, { title: front.forord.title, md: front.forord.md, kind: 'forord' });
        added++;
      }
      for (const c of res.chapters) {
        if (!skip.has(k++)) {
          lib.addChapter(bookId, { title: c.title || 'Kapittel', md: c.md, kind: c.kind || null });
          added++;
        }
      }
    }
    return { id: bookId, added };
  });

  handle('build:preview', (id, from, to) =>
    queued(id, async () => {
      const book = lib.load(id);
      const r = await builder.preview(book, { from, to });
      if (r.pages && r.pages !== book.meta.sisteSidetal) lib.saveMeta(id, { sisteSidetal: r.pages });
      return { pages: r.pages, geometry: r.geometry, marks: r.marks, images: r.files.map((f) => ({ page: f.page, src: fs.existsSync(f.file) ? dataUrl(f.file) : null })) };
    })
  );
  handle('build:cover', (id) =>
    queued(id, async () => {
      const book = lib.load(id);
      const pages = book.meta.sisteSidetal || (await builder.interior(book, 'trykk')).pages;
      const r = await builder.coverPreview(book, pages);
      return { src: dataUrl(r.file), size: r.size, pages };
    })
  );
  handle('build:preflight', (id) =>
    queued(id, async () => {
      const book = lib.load(id);
      return builder.preflight(book);
    })
  );
  handle('build:export', (id, kinds) =>
    queued(id, async () => {
      const book = lib.load(id);
      const r = await builder.export(book, kinds, (step) => win && win.webContents.send('build:step', step));
      if (r.pages) lib.saveMeta(id, { sisteSidetal: r.pages });
      return r;
    })
  );

  handle('shell:kdp', () => shell.openExternal('https://kdp.amazon.com/'));
  handle('spell:add', (w) => win.webContents.session.addWordToSpellCheckerDictionary(String(w)));

  handle('update:check', () => updater.check());
  handle('update:install', (info) =>
    updater.install(
      info,
      (p) => win && win.webContents.send('update:progress', p),
      async () => {
        await flushRenderer();
        quitting = true;
      }
    )
  );
}

app.whenReady().then(async () => {
  lib = new Library(libRoot(), { mirrorRoot });
  builder = new Builder(new Typesetter({ bin: TYPST, fontDir: FONTS }));

  // Bilete i boka: bokbilete://bok/<bok-id>/bilete/fil.jpg
  protocol.handle('bokbilete', (req) => {
    const u = new URL(req.url);
    const parts = u.pathname.replace(/^\/+/, '').split('/');
    const id = decodeURIComponent(parts.shift() || '');
    const rel = parts.map((p) => decodeURIComponent(p)).join('/');
    const dir = lib.dirOf(id);
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return new Response('Nei', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  registerIpc();
  buildMenu();

  // Første gong: flytt appen til Programmer, så oppdateringar fungerer.
  if (app.isPackaged && process.platform === 'darwin' && !app.isInApplicationsFolder()) {
    const r = dialog.showMessageBoxSync({
      type: 'question',
      buttons: ['Flytt til Programmer', 'Ikkje no'],
      defaultId: 0,
      message: 'Skal Bokverkstaden flyttast til Programmer-mappa?',
      detail: 'Då kan Bokverkstaden oppdatere seg sjølv seinare.'
    });
    if (r === 0) {
      try {
        app.moveToApplicationsFolder();
      } catch (e) {
        /* held fram der appen er */
      }
    }
  }

  createWindow();

  // Sjå etter oppdatering litt etter oppstart, og så kvar sjette time.
  const checkUpdate = async () => {
    try {
      const info = await updater.check();
      if (info.available && win) win.webContents.send('update:available', info);
    } catch (e) {
      /* utan nett: prøv seinare */
    }
  };
  setTimeout(checkUpdate, 5000);
  setInterval(checkUpdate, 6 * 3600 * 1000);
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (!quitting) {
    e.preventDefault();
    flushAndQuit();
  }
});
