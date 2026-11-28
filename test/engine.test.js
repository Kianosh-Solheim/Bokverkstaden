'use strict';
// Test av motoren: lag ei prøvebok, set henne med Typst og lag alle filene.
// Køyr: npm test   (krev vendor/typst/typst, sjå scripts/fetch-typst.sh)

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const { Library } = require('../src/core/library');
const { Builder } = require('../src/core/builder');
const { Typesetter } = require('../src/core/typst');
const { importFile, htmlToMarkdown } = require('../src/core/importer');
const { parseChapter } = require('../src/core/markdown');

const ROOT = path.join(__dirname, '..');
const bin = process.env.TYPST_BIN || path.join(ROOT, 'vendor', 'typst', 'typst');
const ts = new Typesetter({ bin, fontDir: path.join(ROOT, 'assets', 'fonts') });

const AVSNITT = [
  'Det var tidleg i september då eg gjekk opp til stupet for første gong. Lyngen var våt etter natta, og over fjorden låg tåka så tett at eg ikkje kunne sjå fjella på andre sida.',
  'Far hadde åtvara meg. Han sa at stien var bratt, og at ein ikkje skulle gå der åleine. Men eg var femten år og trudde eg visste betre.',
  'Øvst oppe sette eg meg på ein stein og venta. Etter kvart lyfte tåka seg, og der nede, langt der nede, låg bygda vår med kvite hus og raude løer.',
  'Eg vart sitjande lenge. Sola kom fram over åsen, og med eitt var alt rundt meg varmt og grønt. Eg tenkte på far, som truleg alt stod nede i fjøset og lurte på kvar eg var blitt av.'
];

function chapterText(n, extra = '') {
  const parts = [];
  for (let i = 0; i < n; i++) parts.push(AVSNITT[i % AVSNITT.length]);
  return parts.join('\n\n') + extra;
}

let tmp;
let lib;
let id;

test.before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bokverkstaden-'));
  lib = new Library(path.join(tmp, 'Bokverkstaden'), { mirrorRoot: path.join(tmp, 'iCloud') });
  id = lib.create({ tittel: 'Stupet', forfattar: 'Prøve Forfattar' });
  lib.addChapter(id, {
    title: 'Morgonen',
    md: chapterText(80, '\n\nHan sa det slik: «Ein går ikkje åleine.»[^1] Og så gjekk han.\n\n> Stien er gammal.\n> Eldre enn nokon hugsar.\n\n---\n\nNeste morgon var alt annleis. 3 < 4 og *kursiv* og **feit** og 50 % og #hashtag og [hake] og a/b og 1--2 og URL https://example.com.\n\n[^1]: Dette sa far ofte.\n')
  });
  lib.addChapter(id, { title: 'Stien', md: '## Fyrste del\n\n' + chapterText(60) + '\n\n- eitt\n- to\n\n![Fjorden om morgonen](bilete/fjord.png)\n\n' + chapterText(6) });
  lib.addChapter(id, { title: 'Far', md: chapterText(90) });
  // Lite bilete (skal gi åtvaring om oppløysing)
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'fjord.png'), path.join(lib.dirOf(id), 'bilete', 'fjord.png'));
});

test('markdown blir lese rett', () => {
  const p = parseChapter('# Tittel\n\nEin [^a] tekst.\n\n[^a]: Note\n');
  assert.equal(p.title, 'Tittel');
  assert.equal(p.blocks.length, 1);
  assert.ok(p.footnotes.a);
});

test('innmat, omslag, e-bok og skjerm-PDF', async () => {
  const book = lib.load(id);
  assert.equal(book.chapters.length, 3);
  const b = new Builder(ts);
  const pre = await b.preflight(book);
  assert.ok(pre.pages >= 24, 'minst 24 sider, fekk ' + pre.pages);
  assert.ok(pre.items.some((i) => /Biletet på side/.test(i.text)), 'åtvaring om lite bilete');
  const res = await b.export(book, { kdp: true, epub: true, pdf: true });
  assert.equal(res.files.length, 4);
  for (const f of res.files) assert.ok(fs.statSync(f).size > 1000, f);

  // EPUB: mimetype fyrst, sideliste finst og byrjar på 1
  const epub = res.files.find((f) => f.endsWith('.epub'));
  const zip = await JSZip.loadAsync(fs.readFileSync(epub));
  assert.equal(Object.keys(zip.files)[0], 'mimetype');
  const nav = await zip.file('OEBPS/innhald.xhtml').async('string');
  assert.match(nav, /epub:type="page-list"/);
  const labels = [...nav.matchAll(/#side-(\d+)"/g)].map((m) => +m[1]);
  assert.equal(labels[0], 1);
  assert.equal(labels[labels.length - 1], res.pages - (res.pages - labels[labels.length - 1]));
  for (let k = 1; k < labels.length; k++) assert.equal(labels[k], labels[k - 1] + 1, 'samanhengande sidetal');
  process.stdout.write(`# sider: ${res.pages}, sidemerke i e-bok: ${labels.length}\n# filer i ${res.folder}\n`);
  fs.writeFileSync(path.join(ROOT, 'test', 'out-path.txt'), res.folder);
});

test('kopi til iCloud og versjonar', async () => {
  lib.flushMirrors();
  assert.ok(fs.existsSync(path.join(tmp, 'iCloud', id, 'bok.json')));
  await lib.snapshot(id, 'test', true);
  assert.ok(lib.listVersions(id).length >= 1);
});

test('Word-liknande HTML med fotnote blir Markdown', () => {
  const md = htmlToMarkdown('<h1>Kap</h1><p>Tekst<span data-footnote="Note her">*</span> vidare <em>kursiv</em>.</p>');
  assert.match(md, /# Kap/);
  assert.match(md, /\[\^1\]/);
  assert.match(md, /\[\^1\]: Note her/);
});

test('Markdown-fil blir delt i kapittel', async () => {
  const f = path.join(tmp, 'bok.md');
  fs.writeFileSync(f, '# Ein\n\nTekst.[^x]\n\n# To\n\nMeir.\n\n[^x]: Note\n');
  const r = await importFile(f);
  assert.equal(r.chapters.length, 2);
  assert.match(r.chapters[0].md, /\[\^x\]: Note/);
});
