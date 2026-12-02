'use strict';
// Set saman typesetjing, førehandsvising, kontroll og eksport.

const fs = require('fs');
const path = require('path');
const kdp = require('./kdp');
const { buildInterior, buildCover, coverFrontPage } = require('./typst');
const { buildEpub } = require('./epub');

function safeName(s) {
  return String(s || 'Bok').replace(/[\/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || 'Bok';
}

class Builder {
  constructor(typesetter) {
    this.ts = typesetter;
  }

  buildDir(book) {
    const d = path.join(book.dir, '.bygg');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  // Lag innmaten. For trykk vert marginane justerte til sidetalet (to rundar ved behov).
  async interior(book, variant = 'trykk') {
    const dir = this.buildDir(book);
    let hint = Number(book.meta.sisteSidetal) || 200;
    let built;
    let info;
    let markers = [];
    const typ = path.join(dir, `innmat-${variant}.typ`);
    for (let round = 0; round < 3; round++) {
      built = buildInterior(book, { variant, pagesHint: hint });
      fs.writeFileSync(typ, built.source);
      const res = await this.ts.query(book.dir, typ, 'selector(<blokk>).or(<slutt>)');
      info = res.find((x) => x && x.sider != null) || { sider: 0, siste: 0 };
      markers = res.filter((x) => x && x.i != null);
      if (variant !== 'trykk' || kdp.gutterMin(info.sider) === kdp.gutterMin(hint)) break;
      hint = info.sider;
    }
    return { built, typ, pages: info.sider, lastNumber: info.siste, markers };
  }

  async preview(book, { from, to, ppi = 110 }) {
    const r = await this.interior(book, 'trykk');
    const dir = path.join(this.buildDir(book), 'vising');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const a = Math.max(1, from);
    const b = Math.min(r.pages, to);
    const files = [];
    if (b >= a) {
      await this.ts.compile(book.dir, r.typ, path.join(dir, 'side-{p}.png'), ['--format', 'png', '--ppi', String(ppi), '--pages', `${a}-${b}`]);
      for (let p = a; p <= b; p++) {
        const f = path.join(dir, `side-${p}.png`);
        const alt = path.join(dir, `side-${String(p).padStart(String(r.pages).length, '0')}.png`);
        files.push({ page: p, file: fs.existsSync(f) ? f : alt });
      }
    }
    // Merke for avsnitta på desse sidene (og det siste før, for avsnitt som held fram).
    const near = [];
    let before = null;
    for (const m of r.markers) {
      if (m.p < a) before = m;
      else if (m.p <= b) near.push(m);
    }
    if (before) near.unshift(before);
    const marks = near.map((m) => ({ i: m.i, p: m.p, y: m.y, ...(r.built.blockMap[m.i] || {}) }));
    return { pages: r.pages, files, geometry: r.built.geometry, marks };
  }

  async coverPreview(book, pages, ppi = 60) {
    const dir = this.buildDir(book);
    const c = buildCover(book, pages);
    const typ = path.join(dir, 'omslag.typ');
    fs.writeFileSync(typ, c.source);
    const out = path.join(dir, 'omslag-vising.png');
    await this.ts.compile(book.dir, typ, out, ['--format', 'png', '--ppi', String(ppi)]);
    return { file: out, size: c.size };
  }

  // Kontroll før boka blir laga.
  async preflight(book) {
    const items = [];
    const r = await this.interior(book, 'trykk');
    const markers = r.markers;
    const byI = new Map(markers.map((m) => [m.i, m]));
    const chapters = book.chapters.length;
    const untitled = book.chapters.filter((c) => !String(c.title || '').trim()).length;
    if (chapters === 0) items.push({ ok: false, level: 'feil', text: 'Boka har ingen kapittel enno.' });
    else if (untitled) items.push({ ok: false, level: 'merk', text: `${untitled} kapittel manglar overskrift.` });
    else items.push({ ok: true, text: `Alle ${chapters} kapittel har overskrift.` });

    if (r.pages < kdp.MIN_PAGES)
      items.push({ ok: false, level: 'merk', text: `Boka har ${r.pages} sider. Amazon krev minst ${kdp.MIN_PAGES} sider til trykk. E-bok og PDF går fint.` });
    else items.push({ ok: true, text: `Margane passar for ei bok på ${r.pages} sider.` });

    const seen = new Map();
    const plan = r.built.plan || [];
    const nameOf = (i) => (plan[i] && plan[i].number != null ? `Kapittel ${plan[i].number}` : `«${book.chapters[i].title}»`);
    book.chapters.forEach((c, i) => {
      const k = String(c.title || '').trim().toLowerCase() + '|' + c.md.replace(/^---[\s\S]*?---/, '').replace(/^#.*$/m, '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (seen.has(k)) items.push({ ok: false, level: 'merk', text: `${nameOf(seen.get(k))} og ${nameOf(i).toLowerCase()} ser like ut («${c.title}»). Sjå om eitt av dei skal takast bort.` });
      else seen.set(k, i);
    });

    const cs = kdp.coverSize((book.meta.utforming || {}).storleik, r.pages, (book.meta.utforming || {}).papir);
    items.push({ ok: true, text: `Omslaget passar til boka, med ${kdp.inToCm(cs.spine)} cm rygg.` });
    if (!String(book.meta.forfattar || '').trim()) items.push({ ok: false, level: 'merk', text: 'Namnet ditt står ikkje på boka. Skriv det inn under Omslag.' });

    for (const img of r.built.images) {
      if (!img.px) continue;
      const dpi = img.px.w / img.widthIn;
      if (dpi < 200) {
        const m = byI.get(img.index);
        items.push({
          ok: false,
          level: 'merk',
          text: `Biletet på side ${m ? m.s : '?'} er lite (${Math.round(dpi)} punkt per tomme). Det kan bli uskarpt på trykk, men boka kan lagast likevel.`,
          page: m ? m.p : null
        });
      }
    }
    return { items, pages: r.pages };
  }

  // Lag dei filene som er valde. kinds: { kdp, epub, pdf }
  async export(book, kinds, onStep = () => {}) {
    const outDir = path.join(book.dir, 'Ferdige bøker');
    fs.mkdirSync(outDir, { recursive: true });
    const name = safeName(book.meta.tittel);
    const dir = this.buildDir(book);
    const done = [];
    let print = null;

    if (kinds.kdp || kinds.epub) {
      onStep('Set opp sidene');
      print = await this.interior(book, 'trykk');
      book.meta.sisteSidetal = print.pages;
    }
    if (kinds.kdp) {
      onStep('Lagar boka til trykk');
      const f = path.join(outDir, `${name} – innmat til trykk.pdf`);
      await this.ts.compile(book.dir, print.typ, f);
      done.push(f);
      onStep('Lagar omslaget');
      const c = buildCover(book, print.pages);
      const typ = path.join(dir, 'omslag.typ');
      fs.writeFileSync(typ, c.source);
      const cf = path.join(outDir, `${name} – omslag til trykk.pdf`);
      await this.ts.compile(book.dir, typ, cf);
      done.push(cf);
    }
    if (kinds.epub) {
      onStep('Lagar e-boka');
      const markers = print.markers;
      const t = (require('./kdp').TRIMS[(book.meta.utforming || {}).storleik] || require('./kdp').TRIMS['6x9']);
      const ftyp = path.join(dir, 'framside.typ');
      fs.writeFileSync(ftyp, coverFrontPage(book, { w: t.w, h: t.h, standalone: true }));
      const png = path.join(dir, 'framside.png');
      await this.ts.compile(book.dir, ftyp, png, ['--format', 'png', '--ppi', '250']);
      const f = path.join(outDir, `${name}.epub`);
      await buildEpub(book, print.built, markers, png, f);
      done.push(f);
    }
    if (kinds.pdf) {
      onStep('Lagar PDF til skjerm');
      const s = await this.interior(book, 'skjerm');
      const f = path.join(outDir, `${name} – til skjerm.pdf`);
      await this.ts.compile(book.dir, s.typ, f);
      done.push(f);
    }
    return { folder: outDir, files: done, pages: print ? print.pages : null };
  }
}

module.exports = { Builder, safeName };
