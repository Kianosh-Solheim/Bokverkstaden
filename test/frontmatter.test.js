'use strict';
// Tittelsider, «Av same forfattar», forord, kapitteltitlar og stor forbokstav.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const { Library } = require('../src/core/library');
const { Builder } = require('../src/core/builder');
const { Typesetter, buildInterior } = require('../src/core/typst');
const { importFile } = require('../src/core/importer');
const { planChapters } = require('../src/core/plan');

const ROOT = path.join(__dirname, '..');
const bin = process.env.TYPST_BIN || path.join(ROOT, 'vendor', 'typst', 'typst');
const ts = new Typesetter({ bin, fontDir: path.join(ROOT, 'assets', 'fonts') });

const AVSNITT = 'Det var tidleg i september då eg gjekk opp til stupet for første gong. Lyngen var våt etter natta, og over fjorden låg tåka så tett at eg ikkje kunne sjå fjella på andre sida.';

test('Word-liknande bok med tittelsider blir rydda', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-fm-'));
  const lib = new Library(path.join(tmp, 'Bokverkstaden'));
  const res = await importFile(path.join(__dirname, 'fixtures', 'framside.md'));
  assert.equal(res.title, 'Fjellet si dagbok');
  assert.equal(res.front.isbn, '9798000000000');
  assert.equal(res.front.forfattar, 'Ola N. Nordmann');
  assert.equal(res.front.bibliografi.length, 4);
  assert.equal(res.front.forord.title, 'Om korleis Fjellet si dagbok vart skriven');
  assert.deepEqual(res.chapters.map((c) => c.title), ['Dagen etter', 'Morgonen', 'Kvelden']);

  // Same flyt som i appen
  const id = lib.create({ tittel: res.title, forfattar: res.front.forfattar });
  lib.saveMeta(id, { undertittel: res.front.undertittel, isbn: res.front.isbn, kolofon: res.front.kolofon.join('\n'), utforming: { forbokstav: true } });
  lib.mergeAuthorBooks(res.front.bibliografi);
  lib.addChapter(id, { title: res.front.forord.title, md: res.front.forord.md, kind: 'forord' });
  for (const c of res.chapters) lib.addChapter(id, { title: c.title, md: c.md + '\n\n' + Array(40).fill(AVSNITT).join('\n\n') });
  // Eit gammalt kapittel med «Kapittel 4 –» i tittelen skal òg bli rydda
  lib.addChapter(id, { title: 'Kapittel 4 – Natta', md: AVSNITT });

  const book = lib.load(id);
  const plan = planChapters(book);
  assert.equal(plan[0].kind, 'forord');
  assert.equal(plan[0].label, null);
  assert.deepEqual(plan.slice(1).map((c) => [c.number, c.title, c.label]), [
    [1, 'Dagen etter', 'kapittel 1'],
    [2, 'Morgonen', 'kapittel 2'],
    [3, 'Kvelden', 'kapittel 3'],
    [4, 'Natta', 'kapittel 4']
  ]);
  const src = buildInterior(book).source;
  assert.match(src, /Av same forfattar/);
  assert.match(src, /#dropcap\(\[E\], \(\[#mk\(\d+\);#smallcaps\[g\]\]/);

  const b = new Builder(ts);
  const out = await b.export(book, { kdp: true, epub: true, pdf: false });
  const epub = out.files.find((f) => f.endsWith('.epub'));
  const zip = await JSZip.loadAsync(fs.readFileSync(epub));
  const andre = await zip.file('OEBPS/andre-boker.xhtml').async('string');
  assert.match(andre, /Havet/);
  const tittel = await zip.file('OEBPS/tittel.xhtml').async('string');
  assert.match(tittel, /ISBN 9798000000000|9798000000000/);
  fs.writeFileSync(path.join(ROOT, 'test', 'out-path-fm.txt'), out.folder);

  // Bakarst
  lib.saveMeta(id, { utforming: { andreBoker: 'bakarst' } });
  const src2 = buildInterior(lib.load(id)).source;
  assert.ok(src2.lastIndexOf('Av same forfattar') > src2.indexOf('kap-1>'));
});

test('kapitteloverskrift med linjeskift (Shift+Enter) og feil i nummera', async () => {
  const f = path.join(os.tmpdir(), 'bv-br.md');
  fs.writeFileSync(
    f,
    '# Kapittel 1 – Ein\n\nTekst.  \nSlutt.  \nKapittel 2 – To  \nByrjing to, som er lang nok til å kjennast att.\n\nKapittel 2 – To  \nByrjing to, som er lang nok til å kjennast att.  \nKapittel 4 – Fire\n\nTekst fire.\n'
  );
  const r = await importFile(f);
  assert.deepEqual(r.chapters.map((c) => c.title), ['Ein', 'To', 'To', 'Fire']);
  assert.ok(r.warnings.some((w) => /Kapittel 2 står 2 gonger/.test(w)));
  assert.ok(r.warnings.some((w) => /Kapittel 3 manglar/.test(w)));
  assert.ok(r.warnings.some((w) => /ser like ut/.test(w)));
});

test('kapitteloverskrifter i ulike former blir funne', () => {
  const { splitChapters } = require('../src/core/importer');
  const md = [
    '# Kapittel 1 – Ein', '', 'Tekst ein.', '',
    '## Kapittel 2 – To', '', 'Tekst to.', '',
    '**Kapittel 3** – Tre', '', 'Tekst tre.', '',
    'Kapittel 4 – Fire', '', 'Tekst fire.', '',
    'Siste linje.  ', '**Kapittel 5 – Fem**  ', 'Tekst fem.', '',
    '### Kapittel 6 - Seks', 'Tekst seks.'
  ].join('\n');
  const r = splitChapters(md, 'x');
  assert.deepEqual(r.map((c) => c.title), ['Kapittel 1 – Ein', 'Kapittel 2 – To', 'Kapittel 3 – Tre', 'Kapittel 4 – Fire', 'Kapittel 5 – Fem', 'Kapittel 6 - Seks']);
});

test('e-bok (EPUB) kan hentast inn att og blir like', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bv-epub-'));
  const lib = new Library(path.join(tmp, 'Bokverkstaden'));
  const id = lib.create({ tittel: 'Rundtur', forfattar: 'Kari Nordmann' });
  lib.saveMeta(id, { isbn: '9788200000001', utforming: { forbokstav: true } });
  lib.mergeAuthorBooks([{ gruppe: 'Romanar', tittel: 'Havet', om: 'Roman', aar: '1999' }]);
  lib.addChapter(id, { title: 'Forord', md: 'Eit lite forord.', kind: 'forord' });
  lib.addChapter(id, { title: 'Morgonen', md: 'Han kom.[^1] Så gjekk han.\n\n![Fjorden](bilete/fjord.png)\n\n' + Array(30).fill(AVSNITT).join('\n\n') + '\n\n[^1]: Ei fotnote.\n' });
  lib.addChapter(id, { title: 'Kvelden', md: 'Det var *mørkt*.\n\n' + Array(20).fill(AVSNITT).join('\n\n') });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'fjord.png'), path.join(lib.dirOf(id), 'bilete', 'fjord.png'));
  const out = await new Builder(ts).export(lib.load(id), { epub: true });
  const epub = out.files[0];

  const saved = [];
  const r = await importFile(epub, (name, buf) => {
    saved.push(name);
    return 'bilete/' + name;
  });
  assert.equal(r.title, 'Rundtur');
  assert.equal(r.front.forfattar, 'Kari Nordmann');
  assert.equal(r.front.isbn, '9788200000001');
  assert.equal(r.front.bibliografi.length, 1);
  assert.deepEqual(r.chapters.map((c) => [c.title, c.kind || 'kapittel']), [['Forord', 'forord'], ['Morgonen', 'kapittel'], ['Kvelden', 'kapittel']]);
  const m = r.chapters[1].md;
  assert.match(m, /Han kom\.\[\^1\] Så gjekk han\./);
  assert.match(m, /\[\^1\]: Ei fotnote\./);
  assert.match(m, /!\[Fjorden\]\(bilete\/fjord\.png\)/);
  assert.doesNotMatch(m, /side-|pagebreak|kapittel 1/i);
  assert.match(r.chapters[2].md, /\*mørkt\*/);
  assert.deepEqual(saved, ['fjord.png']);
});
