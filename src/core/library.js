'use strict';
// Bøkene ligg som vanlege filer: éi mappe per bok, eitt Markdown-dokument per kapittel.
// Dei kan opnast i Obsidian eller eit kva som helst tekstprogram, og blir aldri låste inne.
//
//   Dokument/Bokverkstaden/<Tittel>/
//     bok.json             tittel, forfattar, utforming og omslag
//     kapittel/*.md        kapitla, i rekkjefølgja som står i bok.json
//     bilete/              bilete brukte i boka og på omslaget
//     Ferdige bøker/       PDF og EPUB som er laga
//     .versjonar/          automatiske tryggleikskopiar (zip)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const JSZip = require('jszip');
const { parseChapter, countWords, setFrontmatter } = require('./markdown');
const { safeName } = require('./builder');

const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;
const MIRROR_EVERY_MS = 60 * 1000;

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function defaultMeta(tittel, forfattar) {
  return {
    format: 1,
    id: crypto.randomUUID(),
    tittel: tittel || 'Ny bok',
    undertittel: '',
    forfattar: forfattar || '',
    isbn: '',
    forlag: '',
    aar: String(new Date().getFullYear()),
    kolofon: '',
    spraak: 'nn',
    kapittel: [],
    utforming: {
      mal: 'roman',
      storleik: '6x9',
      skriftstorleik: 11.5,
      hogreside: true,
      innhald: true,
      kapittelnummer: true,
      papir: 'kvitt',
      utfallande: false,
      forbokstav: false,
      andreBoker: 'fremst'
    },
    omslag: { farge: '#1E4D3F', baksidetekst: '', bilete: '' },
    oppretta: new Date().toISOString(),
    endra: new Date().toISOString()
  };
}

function slug(s) {
  return (
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/æ/g, 'ae')
      .replace(/ø/g, 'o')
      .replace(/å/g, 'a')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'kapittel'
  );
}

class Library {
  constructor(root, { mirrorRoot = null } = {}) {
    this.root = root;
    this.mirrorRoot = mirrorRoot;
    this.lastSnapshot = new Map();
    this.lastMirror = new Map();
    this.mirrorTimers = new Map();
    fs.mkdirSync(root, { recursive: true });
  }

  dirOf(id) {
    const d = path.resolve(this.root, id);
    if (path.dirname(d) !== path.resolve(this.root)) throw new Error('Ugyldig bok.');
    return d;
  }

  list() {
    const out = [];
    for (const name of fs.readdirSync(this.root)) {
      if (name.startsWith('.')) continue;
      const f = path.join(this.root, name, 'bok.json');
      if (!fs.existsSync(f)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(f, 'utf8'));
        out.push({
          id: name,
          tittel: meta.tittel,
          forfattar: meta.forfattar,
          sider: meta.sisteSidetal || null,
          endra: meta.endra,
          farge: (meta.omslag || {}).farge || '#1E4D3F'
        });
      } catch (e) {
        /* hopp over øydelagde mapper */
      }
    }
    out.sort((a, b) => String(b.endra).localeCompare(String(a.endra)));
    return out;
  }

  create({ tittel, forfattar }) {
    let base = safeName(tittel || 'Ny bok');
    let id = base;
    let k = 2;
    while (fs.existsSync(path.join(this.root, id))) id = `${base} (${k++})`;
    const dir = path.join(this.root, id);
    fs.mkdirSync(path.join(dir, 'kapittel'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'bilete'), { recursive: true });
    const meta = defaultMeta(tittel, forfattar);
    writeAtomic(path.join(dir, 'bok.json'), JSON.stringify(meta, null, 2));
    return id;
  }

  readMeta(id) {
    return JSON.parse(fs.readFileSync(path.join(this.dirOf(id), 'bok.json'), 'utf8'));
  }

  writeMeta(id, meta) {
    meta.endra = new Date().toISOString();
    writeAtomic(path.join(this.dirOf(id), 'bok.json'), JSON.stringify(meta, null, 2));
  }

  load(id) {
    const dir = this.dirOf(id);
    const meta = this.readMeta(id);
    // Ta med kapittelfiler som ligg i mappa men manglar i lista (t.d. lagt til frå Obsidian).
    const kdir = path.join(dir, 'kapittel');
    fs.mkdirSync(kdir, { recursive: true });
    const onDisk = fs.readdirSync(kdir).filter((f) => f.toLowerCase().endsWith('.md')).sort();
    const listed = (meta.kapittel || []).filter((f) => onDisk.includes(f));
    for (const f of onDisk) if (!listed.includes(f)) listed.push(f);
    meta.kapittel = listed;
    const chapters = listed.map((file) => {
      const md = fs.readFileSync(path.join(kdir, file), 'utf8');
      const p = parseChapter(md, '');
      return { file, md, title: p.title, kind: p.kind, words: countWords(md) };
    });
    return { id, dir, meta, chapters, author: this.getAuthor() };
  }

  saveMeta(id, patch) {
    const meta = this.readMeta(id);
    const merged = { ...meta, ...patch };
    if (patch.utforming) merged.utforming = { ...meta.utforming, ...patch.utforming };
    if (patch.omslag) merged.omslag = { ...meta.omslag, ...patch.omslag };
    this.writeMeta(id, merged);
    this.afterChange(id);
    return merged;
  }

  saveChapter(id, file, md) {
    const f = path.join(this.dirOf(id), 'kapittel', path.basename(file));
    writeAtomic(f, md);
    const meta = this.readMeta(id);
    this.writeMeta(id, meta);
    this.afterChange(id);
    return { words: countWords(md) };
  }

  addChapter(id, { title = 'Nytt kapittel', md = '', after = null, kind = null, first = false } = {}) {
    const meta = this.readMeta(id);
    const kdir = path.join(this.dirOf(id), 'kapittel');
    const existing = fs.existsSync(kdir) ? fs.readdirSync(kdir) : [];
    let nr = existing.length + 1;
    let file;
    do {
      file = `${String(nr).padStart(3, '0')}-${slug(title)}.md`;
      nr++;
    } while (existing.includes(file));
    const body = md || '';
    let content = `# ${title}\n\n${body.replace(/^\s+/, '')}`;
    if (kind && kind !== 'kapittel') content = setFrontmatter(content, 'slag', kind);
    writeAtomic(path.join(kdir, file), content);
    const list = meta.kapittel || [];
    const pos = first ? 0 : after ? list.indexOf(after) + 1 : list.length;
    list.splice(first ? 0 : pos > 0 ? pos : list.length, 0, file);
    meta.kapittel = list;
    this.writeMeta(id, meta);
    this.afterChange(id);
    return file;
  }

  moveChapter(id, file, delta) {
    const meta = this.load(id).meta;
    const list = meta.kapittel;
    const i = list.indexOf(file);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return list;
    [list[i], list[j]] = [list[j], list[i]];
    this.writeMeta(id, meta);
    this.afterChange(id);
    return list;
  }

  // Forord, vanleg kapittel eller etterord (lagra som frontmatter i Markdown-fila).
  setChapterKind(id, file, kind) {
    const f = path.join(this.dirOf(id), 'kapittel', path.basename(file));
    const md = fs.readFileSync(f, 'utf8');
    writeAtomic(f, setFrontmatter(md, 'slag', kind === 'kapittel' ? null : kind));
    this.afterChange(id);
    return fs.readFileSync(f, 'utf8');
  }

  // ---------- forfattaren (felles for alle bøkene) ----------

  authorFile() {
    return path.join(this.root, 'forfattar.json');
  }

  getAuthor() {
    try {
      return JSON.parse(fs.readFileSync(this.authorFile(), 'utf8'));
    } catch (e) {
      return { namn: '', boker: [] };
    }
  }

  saveAuthor(data) {
    const clean = {
      namn: String((data && data.namn) || ''),
      boker: ((data && data.boker) || [])
        .map((b) => ({ gruppe: String(b.gruppe || '').trim(), tittel: String(b.tittel || '').trim(), om: String(b.om || '').trim(), aar: String(b.aar || '').trim() }))
        .filter((b) => b.tittel)
    };
    writeAtomic(this.authorFile(), JSON.stringify(clean, null, 2));
    return clean;
  }

  // Legg til bøker som ikkje alt står på lista.
  mergeAuthorBooks(list) {
    const a = this.getAuthor();
    const have = new Set(a.boker.map((b) => b.tittel.toLowerCase()));
    for (const b of list || []) if (b.tittel && !have.has(b.tittel.toLowerCase())) a.boker.push(b);
    return this.saveAuthor(a);
  }

  // Ei bok blir aldri sletta: mappa blir flytta til «.papirkorg» i Bokverkstaden-mappa.
  removeBook(id) {
    const dir = this.dirOf(id);
    const bin = path.join(this.root, '.papirkorg');
    fs.mkdirSync(bin, { recursive: true });
    let target = path.join(bin, id);
    let k = 2;
    while (fs.existsSync(target)) target = path.join(bin, `${id} (${k++})`);
    fs.renameSync(dir, target);
    return target;
  }

  // Sletta kapittel blir flytta til .versjonar/sletta, aldri borte for godt.
  deleteChapter(id, file) {
    this.snapshot(id, 'før sletting', true);
    const dir = this.dirOf(id);
    const meta = this.load(id).meta;
    const src = path.join(dir, 'kapittel', path.basename(file));
    const trash = path.join(dir, '.versjonar', 'sletta');
    fs.mkdirSync(trash, { recursive: true });
    if (fs.existsSync(src)) fs.renameSync(src, path.join(trash, `${Date.now()}-${path.basename(file)}`));
    meta.kapittel = meta.kapittel.filter((f) => f !== file);
    this.writeMeta(id, meta);
    this.afterChange(id);
  }

  addImage(id, srcPath) {
    const dir = path.join(this.dirOf(id), 'bilete');
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(srcPath).toLowerCase();
    const base = slug(path.basename(srcPath, ext)) || 'bilete';
    let name = base + ext;
    let k = 2;
    while (fs.existsSync(path.join(dir, name))) {
      // Same fil frå før? Bruk ho att.
      if (fs.statSync(path.join(dir, name)).size === fs.statSync(srcPath).size) return 'bilete/' + name;
      name = `${base}-${k++}${ext}`;
    }
    fs.copyFileSync(srcPath, path.join(dir, name));
    this.afterChange(id);
    return 'bilete/' + name;
  }

  addImageBuffer(id, name, buf) {
    const dir = path.join(this.dirOf(id), 'bilete');
    fs.mkdirSync(dir, { recursive: true });
    const ext = path.extname(name).toLowerCase() || '.png';
    const base = slug(path.basename(name, ext)) || 'bilete';
    let file = base + ext;
    let k = 2;
    while (fs.existsSync(path.join(dir, file))) file = `${base}-${k++}${ext}`;
    fs.writeFileSync(path.join(dir, file), buf);
    return 'bilete/' + file;
  }

  // ---------- tryggleikskopiar ----------

  afterChange(id) {
    const last = this.lastSnapshot.get(id) || 0;
    if (Date.now() - last > SNAPSHOT_EVERY_MS) {
      try {
        this.snapshot(id, 'automatisk');
      } catch (e) {
        /* ein mislukka kopi skal aldri stoppe skrivinga */
      }
    }
    this.scheduleMirror(id);
  }

  versionsDir(id) {
    return path.join(this.dirOf(id), '.versjonar');
  }

  snapshot(id, reason = 'automatisk', force = false) {
    const last = this.lastSnapshot.get(id) || 0;
    if (!force && Date.now() - last < 5000) return null;
    const dir = this.dirOf(id);
    const zip = new JSZip();
    zip.file('bok.json', fs.readFileSync(path.join(dir, 'bok.json')));
    const kdir = path.join(dir, 'kapittel');
    if (fs.existsSync(kdir)) for (const f of fs.readdirSync(kdir)) if (f.endsWith('.md')) zip.file('kapittel/' + f, fs.readFileSync(path.join(kdir, f)));
    zip.file('om.txt', `Tryggleikskopi (${reason}) ${new Date().toISOString()}\n`);
    const vdir = this.versionsDir(id);
    fs.mkdirSync(vdir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:]/g, '-').replace(/\..+$/, '');
    const file = path.join(vdir, `${stamp}.zip`);
    this.lastSnapshot.set(id, Date.now());
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }).then((buf) => {
      fs.writeFileSync(file, buf);
      this.prune(id);
      return file;
    });
  }

  listVersions(id) {
    const vdir = this.versionsDir(id);
    if (!fs.existsSync(vdir)) return [];
    return fs
      .readdirSync(vdir)
      .filter((f) => f.endsWith('.zip'))
      .sort()
      .reverse()
      .map((f) => {
        const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)/.exec(f);
        const date = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
        return { name: f, date: date ? date.toISOString() : null };
      });
  }

  // Behald alle frå dei siste to døgna, deretter éin per dag i eitt år.
  prune(id) {
    const list = this.listVersions(id);
    const now = Date.now();
    const keepDays = new Set();
    for (const v of list) {
      if (!v.date) continue;
      const t = new Date(v.date).getTime();
      if (now - t < 2 * 86400000) continue;
      const day = v.date.slice(0, 10);
      if (keepDays.has(day) || now - t > 365 * 86400000) {
        try {
          fs.unlinkSync(path.join(this.versionsDir(id), v.name));
        } catch (e) {
          /* ignorer */
        }
      } else keepDays.add(day);
    }
  }

  async restoreVersion(id, name) {
    await this.snapshot(id, 'før gjenoppretting', true);
    const dir = this.dirOf(id);
    const file = path.join(this.versionsDir(id), path.basename(name));
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const kdir = path.join(dir, 'kapittel');
    // Gamle kapittel blir flytta til sletta, ikkje fjerna.
    const trash = path.join(dir, '.versjonar', 'sletta', `før-gjenoppretting-${Date.now()}`);
    fs.mkdirSync(trash, { recursive: true });
    if (fs.existsSync(kdir)) for (const f of fs.readdirSync(kdir)) fs.renameSync(path.join(kdir, f), path.join(trash, f));
    fs.mkdirSync(kdir, { recursive: true });
    for (const [p, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      if (p === 'bok.json') writeAtomic(path.join(dir, 'bok.json'), await entry.async('nodebuffer'));
      else if (p.startsWith('kapittel/') && p.endsWith('.md')) writeAtomic(path.join(kdir, path.basename(p)), await entry.async('nodebuffer'));
    }
    this.scheduleMirror(id);
  }

  // ---------- kopi til iCloud Drive ----------

  scheduleMirror(id) {
    if (!this.mirrorRoot) return;
    if (this.mirrorTimers.has(id)) return;
    const wait = Math.max(2000, MIRROR_EVERY_MS - (Date.now() - (this.lastMirror.get(id) || 0)));
    const t = setTimeout(() => {
      this.mirrorTimers.delete(id);
      this.mirrorNow(id);
    }, wait);
    if (t.unref) t.unref();
    this.mirrorTimers.set(id, t);
  }

  mirrorNow(id) {
    if (!this.mirrorRoot) return null;
    try {
      const src = this.dirOf(id);
      const dst = path.join(this.mirrorRoot, id);
      fs.mkdirSync(dst, { recursive: true });
      fs.cpSync(src, dst, {
        recursive: true,
        force: true,
        filter: (p) => !p.split(path.sep).includes('.bygg') && !p.endsWith('.DS_Store')
      });
      this.lastMirror.set(id, Date.now());
      return new Date().toISOString();
    } catch (e) {
      return null;
    }
  }

  flushMirrors() {
    for (const [id, t] of this.mirrorTimers) {
      clearTimeout(t);
      this.mirrorNow(id);
    }
    this.mirrorTimers.clear();
  }

  backupStatus() {
    let last = 0;
    for (const v of this.lastMirror.values()) last = Math.max(last, v);
    return { mirror: !!this.mirrorRoot, mirrorRoot: this.mirrorRoot, lastMirror: last ? new Date(last).toISOString() : null, root: this.root };
  }
}

module.exports = { Library, defaultMeta, slug };
