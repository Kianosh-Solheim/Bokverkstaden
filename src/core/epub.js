'use strict';
// Lagar EPUB 3 med sideliste (page-list), slik at lesebrett kan vise sidetala frå papirboka.

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { inlineHtml, escHtml } = require('./markdown');
const { LANG } = require('./typst');
const { planChapters, colophonLines, otherBooks, words } = require('./plan');

const MEDIA = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function xhtml(lang, title, body, { bodyAttrs = '', extraHead = '' } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head>
<meta charset="UTF-8"/>
<title>${escHtml(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
${extraHead}</head>
<body${bodyAttrs}>
${body}
</body>
</html>
`;
}

const CSS = `@charset "UTF-8";
body { font-family: "EB Garamond", Georgia, serif; line-height: 1.5; margin: 0 0.6em; }
p { margin: 0; text-indent: 1.3em; text-align: justify; hyphens: auto; -webkit-hyphens: auto; }
p.forste, h1 + p, h2 + p, h3 + p, .skilje + p, figure + p, blockquote + p, ul + p, ol + p { text-indent: 0; }
.dikt p { text-indent: 0; text-align: left; margin: 0 0 1em; }
.kapittel-nr { text-align: center; font-variant: small-caps; letter-spacing: 0.12em; margin: 4em 0 0.4em; text-indent: 0; }
h1 { text-align: center; font-weight: normal; font-size: 1.8em; margin: 0 0 1.8em; }
h1.utan-nr { margin-top: 3em; }
h2 { font-style: italic; font-weight: normal; font-size: 1.15em; margin: 1.6em 0 0.8em; }
h3 { font-size: 1em; margin: 1.2em 0 0.6em; }
blockquote { margin: 0.8em 1.6em; font-size: 0.95em; }
blockquote p { text-indent: 0; }
.skilje { text-align: center; margin: 1.2em 0; text-indent: 0; }
figure { margin: 1.2em 0; text-align: center; }
figure img { max-width: 100%; max-height: 80vh; }
figcaption { font-style: italic; font-size: 0.9em; margin-top: 0.4em; }
.tittelside { text-align: center; margin-top: 30%; }
.tittelside .tittel { font-size: 2.2em; margin-bottom: 0.3em; text-indent: 0; text-align: center; }
.tittelside .undertittel { font-style: italic; text-indent: 0; text-align: center; }
.tittelside .forfattar { margin-top: 3em; font-size: 1.2em; text-indent: 0; text-align: center; }
.kolofon { margin-top: 4em; font-size: 0.85em; text-indent: 0; text-align: left; }
section.fotnotar { margin-top: 2em; border-top: 1px solid #999; padding-top: 0.6em; font-size: 0.85em; }
section.fotnotar p { text-indent: 0; }
nav ol { list-style: none; padding-left: 0; }
nav li { margin: 0.4em 0; }
.omslag { margin: 0; padding: 0; text-align: center; }
.omslag img { max-width: 100%; max-height: 100%; }
.initial { float: left; font-size: 3.2em; line-height: 0.82; margin: 0.06em 0.08em 0 0; }
.kapitelar { font-variant: small-caps; letter-spacing: 0.03em; }
h1, h2, .tittelside p { -webkit-hyphens: none; hyphens: none; }
.andre-boker h2 { text-align: center; font-weight: normal; font-style: normal; font-size: 1.4em; margin: 2em 0 1.4em; }
.andre-boker p { text-indent: 0; text-align: left; margin: 0.4em 0; padding-left: 1.2em; text-indent: -1.2em; }
.andre-boker p.gruppe { font-style: italic; margin-top: 1.4em; padding-left: 0; text-indent: 0; }
`;

/**
 * @param book      { dir, meta, chapters:[{md,title}] }
 * @param built     resultatet frå buildInterior (variant 'trykk'), med blockMap
 * @param markers   resultatet frå typst query "<blokk>": [{i, s, p}]
 * @param coverPng  sti til PNG av framsida (valfri)
 */
async function buildEpub(book, built, markers, coverPng, outFile) {
  const meta = book.meta;
  const L = LANG[meta.spraak] || LANG.nn;
  const lang = L.region ? `${L.code}-${L.region}` : L.code;
  const u = meta.utforming || {};
  const dikt = u.mal === 'dikt';
  const forbokstav = !!u.forbokstav && !dikt;
  const W = words(meta);
  const plan = planChapters(book);
  const others = otherBooks(meta, book.author);
  const bibWhere = others.length ? u.andreBoker || 'fremst' : 'nei';
  const alsoByHtml = () =>
    `<section epub:type="other-credits" class="andre-boker"><h2>${escHtml(W.alsoBy)}</h2>\n` +
    others
      .map(
        (g) =>
          (g.name ? `<p class="gruppe">${escHtml(g.name)}</p>\n` : '') +
          g.books.map((b) => `<p class="bok"><strong>${escHtml(b.tittel)}</strong>${[b.om, b.aar].filter((x) => String(x || '').trim()).length ? '. ' + escHtml([b.om, b.aar].filter((x) => String(x || '').trim()).join(', ')) : ''}</p>`).join('\n')
      )
      .join('\n') +
    '</section>';

  // Fysisk side → sidetal i boka.
  const byIndex = new Map();
  for (const m of markers || []) byIndex.set(m.i, m);
  const first = byIndex.get(0);
  const offset = first ? first.p - Number(String(first.s).replace(/\D/g, '') || 1) : 0;

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`
  );
  zip.file('OEBPS/style.css', CSS);

  const manifest = [];
  const spine = [];
  const pageList = []; // {label, href}
  const toc = []; // {title, href}
  const usedImages = new Map(); // abs -> name

  function addImage(src) {
    if (!src || /^[a-z]+:/i.test(src)) return src;
    const abs = path.resolve(book.dir, decodeURI(src).replace(/^\.?\//, ''));
    if (!abs.startsWith(path.resolve(book.dir) + path.sep) || !fs.existsSync(abs)) return src;
    if (usedImages.has(abs)) return 'bilete/' + usedImages.get(abs);
    let name = path.basename(abs).replace(/[^A-Za-z0-9._-]/g, '_');
    while ([...usedImages.values()].includes(name)) name = '_' + name;
    usedImages.set(abs, name);
    const ext = path.extname(name).toLowerCase();
    zip.file('OEBPS/bilete/' + name, fs.readFileSync(abs));
    manifest.push({ id: 'img-' + usedImages.size, href: 'bilete/' + name, type: MEDIA[ext] || 'application/octet-stream' });
    return 'bilete/' + name;
  }

  // Omslag
  if (coverPng && fs.existsSync(coverPng)) {
    zip.file('OEBPS/omslag.png', fs.readFileSync(coverPng));
    manifest.push({ id: 'cover-image', href: 'omslag.png', type: 'image/png', props: 'cover-image' });
    zip.file(
      'OEBPS/omslag.xhtml',
      xhtml(lang, meta.tittel || '', `<section epub:type="cover" class="omslag"><img src="omslag.png" alt="${escHtml(meta.tittel || '')}"/></section>`)
    );
    manifest.push({ id: 'omslag', href: 'omslag.xhtml', type: 'application/xhtml+xml' });
    spine.push('omslag');
  }

  // Tittelside
  const year = new Date().getFullYear();
  zip.file(
    'OEBPS/tittel.xhtml',
    xhtml(
      lang,
      meta.tittel || '',
      `<section epub:type="titlepage" class="tittelside">
<p class="tittel">${escHtml(meta.tittel || '')}</p>
${meta.undertittel ? `<p class="undertittel">${escHtml(meta.undertittel)}</p>` : ''}
<p class="forfattar">${escHtml(meta.forfattar || '')}</p>
${meta.forlag ? `<p class="forfattar" style="font-size:0.9em;margin-top:2em">${escHtml(meta.forlag)}</p>` : ''}
</section>
<section epub:type="copyright-page"><p class="kolofon">${colophonLines(meta).map((l) => escHtml(l)).join('<br/>')}</p></section>`
    )
  );
  manifest.push({ id: 'tittel', href: 'tittel.xhtml', type: 'application/xhtml+xml' });
  spine.push('tittel');
  if (bibWhere !== 'nei') {
    zip.file('OEBPS/andre-boker.xhtml', xhtml(lang, W.alsoBy, alsoByHtml()));
    manifest.push({ id: 'andre', href: 'andre-boker.xhtml', type: 'application/xhtml+xml' });
    if (bibWhere === 'fremst') spine.push('andre');
  }

  // Kapittel
  let gi = 0; // global blokkindeks, same rekkjefølgje som i Typst
  let lastP = offset; // siste fysiske side vi har lagt inn merke for
  plan.forEach((c, ci) => {
    const parsed = c.parsed;
    const file = `kapittel-${String(ci + 1).padStart(3, '0')}.xhtml`;
    const parts = [];
    const notes = [];
    let noteNo = 0;
    const noteIds = {};
    const ctx = {
      imageSrc: (src) => addImage(src),
      footnoteRef: (id) => {
        if (!parsed.footnotes[id]) return '';
        if (!noteIds[id]) {
          noteIds[id] = ++noteNo;
          notes.push({ id, no: noteNo });
        }
        const k = noteIds[id];
        return `<a epub:type="noteref" role="doc-noteref" href="#fn-${ci + 1}-${k}" id="fnref-${ci + 1}-${k}"><sup>${k}</sup></a>`;
      }
    };

    function pageMarks(index) {
      const m = byIndex.get(index);
      if (!m) return '';
      let s = '';
      while (lastP < m.p) {
        lastP++;
        const label = String(lastP - offset);
        if (lastP - offset >= 1) {
          s += `<span epub:type="pagebreak" role="doc-pagebreak" id="side-${label}" aria-label="${label}" title="${label}"></span>`;
          pageList.push({ label, href: `${file}#side-${label}` });
        }
      }
      return s;
    }

    const lines = (txt) => (dikt ? txt.replace(/\n/g, '<br/>') : txt);
    const inl = (tokens) => {
      if (!dikt) return inlineHtml(tokens, ctx);
      return inlineHtml(
        tokens.map((t) => (t.type === 'text' && !t.tokens ? { ...t, text: t.text } : t)),
        ctx
      ).replace(/\n/g, '<br/>');
    };

    // Tittel
    parts.push(pageMarks(gi++));
    if (c.label) parts.push(`<p class="kapittel-nr">${escHtml(c.label)}</p>`);
    parts.push(`<h1 id="kap-${ci + 1}"${c.label ? '' : ' class="utan-nr"'}>${escHtml(c.title)}</h1>`);
    toc.push({ title: c.number != null && c.label ? `${c.number}. ${c.title}` : c.title, href: `${file}#kap-${ci + 1}` });

    let firstPara = true;
    for (const b of parsed.blocks) {
      const mark = pageMarks(gi++);
      switch (b.type) {
        case 'paragraph': {
          let html = inl(b.inline);
          if (firstPara && forbokstav && c.kind !== 'etterord') {
            html = html.replace(/^((?:[«»"'„“”‘’(\[–—-]|&quot;)*)(\p{L})(\p{L}*)/u, (m0, a, l, rest) => `${a}<span class="initial">${l}</span>${rest ? `<span class="kapitelar">${rest.toLowerCase()}</span>` : ''}`);
          }
          firstPara = false;
          parts.push(`${mark}<p>${html}</p>`);
          break;
        }
        case 'heading':
          parts.push(`${mark}<h${b.level}>${inl(b.inline)}</h${b.level}>`);
          break;
        case 'quote':
          parts.push(`${mark}<blockquote>${b.children.map((c) => `<p>${inl(c.inline)}</p>`).join('')}</blockquote>`);
          break;
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul';
          parts.push(`${mark}<${tag}>${b.items.map((it) => `<li>${inl(it)}</li>`).join('')}</${tag}>`);
          break;
        }
        case 'break':
          parts.push(`${mark}<p class="skilje" role="separator">* * *</p>`);
          break;
        case 'image': {
          const src = addImage(b.src);
          parts.push(`${mark}<figure><img src="${escHtml(src)}" alt="${escHtml(b.alt || b.caption || '')}"/>${b.caption ? `<figcaption>${escHtml(b.caption)}</figcaption>` : ''}</figure>`);
          break;
        }
        default:
          if (mark) parts.push(mark);
      }
    }

    if (notes.length) {
      parts.push('<section class="fotnotar" epub:type="footnotes" role="doc-endnotes">');
      for (const nt of notes) {
        parts.push(
          `<aside epub:type="footnote" role="doc-footnote" id="fn-${ci + 1}-${nt.no}"><p><a href="#fnref-${ci + 1}-${nt.no}">${nt.no}</a> ${inlineHtml(parsed.footnotes[nt.id], ctx)}</p></aside>`
        );
      }
      parts.push('</section>');
    }

    zip.file('OEBPS/' + file, xhtml(lang, c.title, `<section epub:type="${c.kind === 'forord' ? 'preface' : c.kind === 'etterord' ? 'afterword' : 'chapter'}" role="doc-${c.kind === 'forord' ? 'preface' : c.kind === 'etterord' ? 'afterword' : 'chapter'}"${dikt ? ' class="dikt"' : ''}>\n${parts.join('\n')}\n</section>`));
    manifest.push({ id: 'kap-' + (ci + 1), href: file, type: 'application/xhtml+xml' });
    spine.push('kap-' + (ci + 1));
  });

  if (bibWhere === 'bakarst') spine.push('andre');

  // Navigasjon (EPUB 3)
  const nav = `<nav epub:type="toc" id="toc" role="doc-toc"><h1>${escHtml(L.contents)}</h1><ol>
${toc.map((t) => `<li><a href="${t.href}">${escHtml(t.title)}</a></li>`).join('\n')}
</ol></nav>
<nav epub:type="page-list" id="sider" hidden="hidden"><h2>Sider</h2><ol>
${pageList.map((p) => `<li><a href="${p.href}">${p.label}</a></li>`).join('\n')}
</ol></nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden"><ol>
${spine.includes('omslag') ? '<li><a epub:type="cover" href="omslag.xhtml">Omslag</a></li>' : ''}
<li><a epub:type="titlepage" href="tittel.xhtml">${escHtml(meta.tittel || '')}</a></li>
<li><a epub:type="toc" href="innhald.xhtml#toc">${escHtml(L.contents)}</a></li>
${toc.length ? `<li><a epub:type="bodymatter" href="${toc[0].href}">${escHtml(toc[0].title)}</a></li>` : ''}
</ol></nav>`;
  zip.file('OEBPS/innhald.xhtml', xhtml(lang, L.contents, nav));
  manifest.push({ id: 'nav', href: 'innhald.xhtml', type: 'application/xhtml+xml', props: 'nav' });
  spine.splice(spine.indexOf('tittel') + 1, 0, 'nav');

  // NCX for eldre lesebrett (med sideliste)
  const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${lang}">
<head><meta name="dtb:uid" content="urn:uuid:${meta.id}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="${pageList.length}"/><meta name="dtb:maxPageNumber" content="${pageList.length ? pageList[pageList.length - 1].label : 0}"/></head>
<docTitle><text>${escHtml(meta.tittel || '')}</text></docTitle>
<navMap>
${toc.map((t, i) => `<navPoint id="np-${i + 1}" playOrder="${i + 1}"><navLabel><text>${escHtml(t.title)}</text></navLabel><content src="${t.href}"/></navPoint>`).join('\n')}
</navMap>
<pageList><navLabel><text>Sider</text></navLabel>
${pageList.map((p, i) => `<pageTarget id="pt-${p.label}" type="normal" value="${p.label}" playOrder="${toc.length + i + 1}"><navLabel><text>${p.label}</text></navLabel><content src="${p.href}"/></pageTarget>`).join('\n')}
</pageList>
</ncx>
`;
  zip.file('OEBPS/toc.ncx', ncx);
  manifest.push({ id: 'ncx', href: 'toc.ncx', type: 'application/x-dtbncx+xml' });
  manifest.push({ id: 'css', href: 'style.css', type: 'text/css' });

  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">urn:uuid:${meta.id}</dc:identifier>
<dc:title>${escHtml(meta.tittel || '')}</dc:title>
${meta.forfattar ? `<dc:creator>${escHtml(meta.forfattar)}</dc:creator>` : ''}
<dc:language>${lang}</dc:language>
<meta property="dcterms:modified">${modified}</meta>
${meta.isbn ? `<meta property="pageBreakSource">urn:isbn:${escHtml(meta.isbn.replace(/[^0-9Xx]/g, ''))}</meta>` : ''}
<meta property="schema:accessMode">textual</meta>
<meta property="schema:accessModeSufficient">textual</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
<meta property="schema:accessibilityFeature">printPageNumbers</meta>
<meta property="schema:accessibilityFeature">readingOrder</meta>
<meta property="schema:accessibilityHazard">none</meta>
<meta property="schema:accessibilitySummary">Teksten følgjer papirboka, med sidetal frå den trykte utgåva.</meta>
${spine.includes('omslag') ? '<meta name="cover" content="cover-image"/>' : ''}
</metadata>
<manifest>
${manifest.map((m) => `<item id="${m.id}" href="${m.href}" media-type="${m.type}"${m.props ? ` properties="${m.props}"` : ''}/>`).join('\n')}
</manifest>
<spine toc="ncx">
${spine.map((id) => `<itemref idref="${id}"/>`).join('\n')}
</spine>
</package>
`;
  zip.file('OEBPS/content.opf', opf);

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', mimeType: 'application/epub+zip' });
  fs.writeFileSync(outFile, buf);
  return { pages: pageList.length, file: outFile };
}

module.exports = { buildEpub };
