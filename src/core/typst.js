'use strict';
// Lagar Typst-kjeldekode for innmaten og omslaget, og køyrer Typst.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const kdp = require('./kdp');
const { planChapters, colophonLines, otherBooks, words } = require('./plan');
const { imageSize } = require('./imagesize');

const LANG = {
  nn: { code: 'nn', region: null, chapter: 'kapittel', contents: 'Innhald', rights: 'Alle rettar tekne vare.' },
  nb: { code: 'nb', region: null, chapter: 'kapittel', contents: 'Innhold', rights: 'Alle rettigheter forbeholdt.' },
  en: { code: 'en', region: 'GB', chapter: 'chapter', contents: 'Contents', rights: 'All rights reserved.' }
};

// ---------- hjelparar ----------

function esc(s) {
  return String(s)
    .replace(/\r?\n/g, ' ')
    .replace(/[\\*_#$`<>@\[\]~\/]/g, (c) => '\\' + c)
    .replace(/-(?=[-?])/g, '\\-');
}

function str(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"';
}

function n(x) {
  return (Math.round(x * 10000) / 10000).toString();
}

function inline(tokens, ctx) {
  let s = '';
  for (const t of tokens || []) {
    switch (t.type) {
      case 'text':
        if (t.tokens) s += inline(t.tokens, ctx);
        else if (ctx.keepLines) s += String(t.text).split(/\r?\n/).map(esc).join(' \\\n');
        else s += esc(t.text);
        break;
      case 'escape':
        s += esc(t.text);
        break;
      case 'strong':
        s += '#strong[' + inline(t.tokens, ctx) + ']';
        break;
      case 'em':
        s += '#emph[' + inline(t.tokens, ctx) + ']';
        break;
      case 'del':
        s += '#strike[' + inline(t.tokens, ctx) + ']';
        break;
      case 'codespan':
        s += esc(t.text);
        break;
      case 'br':
        s += ' \\\n';
        break;
      case 'link':
        s += inline(t.tokens, ctx);
        break;
      case 'footnoteRef': {
        const def = ctx.footnotes[t.id];
        if (def) s += '#footnote[' + inline(def, { ...ctx, keepLines: false }) + ']';
        break;
      }
      case 'html':
        if (/^<br\s*\/?>$/i.test(t.text)) s += ' \\\n';
        break;
      case 'image':
        break;
      default:
        if (t.text) s += esc(t.text);
    }
  }
  return s;
}

function resolveImage(bookDir, src) {
  if (!src || /^[a-z]+:/i.test(src)) return null;
  const clean = decodeURI(src).replace(/^\.?\//, '');
  const abs = path.resolve(bookDir, clean);
  if (!abs.startsWith(path.resolve(bookDir) + path.sep)) return null;
  if (!fs.existsSync(abs)) return null;
  return { abs, rel: '/' + path.relative(bookDir, abs).split(path.sep).join('/') };
}

// ---------- innmat ----------

/**
 * Byggjer Typst-kjelde for innmaten.
 * opts.variant: 'trykk' (KDP, speglvende marginar, kapittel på høgre side)
 *               'skjerm' (like marginar, framside fyrst, ingen tomme sider)
 * opts.pagesHint: sidetal frå førre runde, for rett innermarg.
 */
function buildInterior(book, opts = {}) {
  const meta = book.meta;
  const u = meta.utforming || {};
  const variant = opts.variant || 'trykk';
  const print = variant === 'trykk';
  const lang = LANG[meta.spraak] || LANG.nn;
  const w = words(meta);
  const trim = kdp.TRIMS[u.storleik] || kdp.TRIMS['6x9'];
  const bleed = print && !!u.utfallande;
  const pagesHint = opts.pagesHint || 200;
  const m = kdp.interiorMargins(u.storleik, pagesHint, { bleed, binding: print });
  const size = Number(u.skriftstorleik) || 11.5;
  const mal = u.mal || 'roman';
  const dikt = mal === 'dikt';
  const hogreside = print && u.hogreside !== false;
  const forbokstav = !!u.forbokstav && !dikt;
  const B = bleed ? kdp.BLEED_IN : 0;
  const toRecto = print ? '#pagebreak(to: "odd", weak: true)' : '#pagebreak(weak: true)';

  const pageW = trim.w + B;
  const pageH = trim.h + 2 * B;
  const textW = trim.w - m.inside - m.outside;
  const textH = trim.h - m.top - m.bottom;

  const plan = planChapters(book);
  const others = otherBooks(meta, book.author);
  const bibWhere = others.length ? u.andreBoker || 'fremst' : 'nei';

  const L = [];
  L.push('// Laga av Bokverkstaden. Ikkje rediger: fila blir laga på nytt kvar gong.');
  L.push(`#set document(title: ${str(meta.tittel || '')}, author: ${str(meta.forfattar || '')})`);
  L.push(`#set text(font: "EB Garamond", size: ${n(size)}pt, lang: ${str(lang.code)}${lang.region ? ', region: ' + str(lang.region) : ''}, hyphenate: ${dikt ? 'false' : 'true'}, number-type: "old-style")`);
  L.push(
    `#set par(justify: ${dikt ? 'false' : 'true'}, leading: ${mal === 'minne' ? '0.7em' : '0.62em'}, spacing: ${dikt ? '1.1em' : mal === 'minne' ? '0.7em' : '0.62em'}, first-line-indent: ${dikt ? '0pt' : '(amount: 1.3em, all: false)'})`
  );
  L.push('#set figure(numbering: none, gap: 0.7em)');
  L.push('#show figure.caption: it => text(size: 0.88em, style: "italic", it.body)');
  L.push('#set footnote.entry(separator: line(length: 25%, stroke: 0.4pt), gap: 0.5em)');
  L.push('#show footnote.entry: set text(size: 0.82em)');
  L.push('#show footnote.entry: set par(first-line-indent: 0pt, justify: true)');
  L.push('#show heading: set text(hyphenate: false)');
  L.push('#let mk(i) = context [#metadata((i: i, s: counter(page).display(), p: here().page(), y: here().position().y.pt()))<blokk>]');
  L.push(`#let dropcap(letter, words, n: 2) = context {
  let w = ${n(textW)}in
  let lines(k) = range(k).map(_ => [X]).join(linebreak())
  let refN = measure(block(width: w, par(first-line-indent: 0pt, lines(n)))).height
  let one = measure(text(top-edge: "cap-height", bottom-edge: "baseline")[X]).height
  let target = measure(block(width: w, { set text(top-edge: "cap-height", bottom-edge: "baseline"); par(first-line-indent: 0pt, lines(n)) })).height
  let cap = text(size: text.size * (target / one), top-edge: "cap-height", bottom-edge: "baseline", weight: 400, letter)
  let cw = measure(cap).width + 0.25em.to-absolute()
  let w2 = w - cw
  let fits(k) = measure(block(width: w2, par(first-line-indent: 0pt, words.slice(0, k).join([ ])))).height <= refN + 0.5pt
  let lo = 0
  let hi = words.len()
  while lo < hi {
    let mid = calc.ceil((lo + hi) / 2)
    if fits(mid) { lo = mid } else { hi = mid - 1 }
  }
  let more = lo < words.len()
  let all = words.join([ ])
  // Kort avsnitt (under to linjer): stor bokstav på linja i staden.
  if not more and measure(block(width: w2, par(first-line-indent: 0pt, all))).height < refN - 1pt {
    par(first-line-indent: 0pt, box(text(size: 2.3em, top-edge: "cap-height", bottom-edge: "baseline", weight: 400, letter)) + all)
    return
  }
  block(above: par.spacing, below: par.leading, grid(columns: (cw, w2), cap, par(first-line-indent: 0pt, words.slice(0, lo).join([ ]) + if more { linebreak(justify: true) })))
  if more { par(first-line-indent: 0pt, words.slice(lo).join([ ])) }
}`);
  L.push(`#let boktittel = ${str(meta.tittel || '')}`);
  L.push('');
  L.push(`#let tom-side(p) = {
  let slutt = query(<kapittelslutt>).map(m => m.location().page())
  let start = (query(heading.where(level: 1)) + query(<ekstrastart>)).map(h => h.location().page()).sorted()
  if start.len() == 0 { return false }
  slutt.zip(start).any(((e, s)) => p > e and p < s)
}
#let framfor(p) = {
  let start = query(heading.where(level: 1))
  start.len() == 0 or p < start.first().location().page()
}
#let kapittelstart(p) = query(heading.where(level: 1)).any(h => h.location().page() == p)
#let gjeldande-kapittel(p) = {
  let f = query(heading.where(level: 1)).filter(h => h.location().page() <= p)
  if f.len() > 0 { f.last().body } else { [] }
}`);
  const bindingLine = print ? 'binding: left, ' : '';
  const marginLine = print
    ? `(inside: ${n(m.inside)}in, outside: ${n(m.outside + B)}in, top: ${n(m.top + B)}in, bottom: ${n(m.bottom + B)}in)`
    : `(x: ${n((m.inside + m.outside) / 2)}in, top: ${n(m.top)}in, bottom: ${n(m.bottom)}in)`;
  L.push(`#set page(
  width: ${n(pageW)}in, height: ${n(pageH)}in, ${bindingLine}
  margin: ${marginLine},
  numbering: "1",
  header-ascent: 40%,
  footer-descent: 35%,
  header: context {
    let p = here().page()
    if framfor(p) or tom-side(p) or kapittelstart(p) { return }
    set text(size: 0.82em, tracking: 0.08em, hyphenate: false)
    ${print ? `if calc.even(p) { align(center, smallcaps(lower(boktittel))) } else { align(center, smallcaps(lower(gjeldande-kapittel(p)))) }` : `align(center, smallcaps(lower(gjeldande-kapittel(p))))`}
  },
  footer: context {
    let p = here().page()
    if framfor(p) or tom-side(p) { return }
    set text(size: 0.9em)
    ${print ? 'if calc.even(p) { align(left, counter(page).display()) } else { align(right, counter(page).display()) }' : 'align(center, counter(page).display())'}
  },
)`);
  L.push(`#show heading.where(level: 1): it => {
  set par(first-line-indent: 0pt, justify: false)
  block(above: 0pt, below: 2.4em, width: 100%, align(center, text(size: 1.9em, weight: 400, it.body)))
}`);
  L.push(`#show heading.where(level: 2): it => {
  set par(first-line-indent: 0pt, justify: false)
  block(above: 1.6em, below: 0.9em, text(size: 1.15em, style: "italic", it.body))
}`);
  L.push(`#show heading.where(level: 3): it => block(above: 1.2em, below: 0.7em, text(weight: 600, it.body))`);
  L.push('');

  const frontPage = (body) => {
    L.push('#page(header: none, footer: none)[');
    L.push('  #set par(first-line-indent: 0pt, justify: false)');
    L.push('  #set text(hyphenate: false)');
    body();
    L.push(']');
  };
  const alsoBy = () => {
    L.push('  #v(10%)');
    L.push(`  #align(center)[#text(size: 1.35em)[${esc(w.alsoBy)}]]`);
    L.push('  #v(1.6em)');
    L.push('  #set text(size: 0.9em)');
    L.push('  #set par(hanging-indent: 1.2em)');
    for (const g of others) {
      if (g.name) L.push(`  #block(above: 1.3em, below: 0.6em, text(style: "italic", size: 1.05em)[${esc(g.name)}])`);
      for (const b of g.books) {
        const rest = [b.om, b.aar].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
        L.push(`  #block(above: 0.45em, below: 0.45em)[#strong[${esc(b.tittel.trim())}]${rest ? '. ' + esc(rest) : ''}]`);
      }
    }
  };

  // ---------- framside (skjerm) ----------
  if (!print) {
    L.push(coverFrontPage(book, { w: trim.w, h: trim.h, standalone: false }));
    L.push('#pagebreak()');
  }
  // Smusstittel og «Av same forfattar» på baksida av henne.
  if (bibWhere === 'fremst') {
    frontPage(() => {
      L.push('  #v(28%)');
      L.push(`  #align(center)[#text(size: 1.6em)[${esc(meta.tittel || '')}]]`);
    });
    frontPage(alsoBy);
  }
  // Tittelside
  frontPage(() => {
    L.push('  #v(20%)');
    L.push(`  #align(center)[#text(size: 2.5em)[${esc(meta.tittel || '')}]]`);
    if (meta.undertittel) L.push(`  #align(center)[#v(0.6em)#block(width: 85%, text(size: 1.2em, style: "italic")[${esc(meta.undertittel)}])]`);
    L.push('  #v(1fr)');
    L.push(`  #align(center)[#text(size: 1.3em)[${esc(meta.forfattar || '')}]]`);
    L.push('  #v(10%)');
    if (meta.forlag) L.push(`  #align(center)[#text(size: 0.9em, tracking: 0.08em)[#smallcaps[${esc(meta.forlag)}]]]`);
  });
  // Kolofon (baksida av tittelsida)
  frontPage(() => {
    L.push('  #set text(size: 0.85em)');
    L.push('  #v(1fr)');
    for (const line of colophonLines(meta)) L.push(line.trim() ? `  #block(above: 0pt, below: 0.35em)[${esc(line)}]` : '  #v(0.8em)');
  });

  // Innhaldsliste
  if (u.innhald !== false && plan.length > 1) {
    L.push(toRecto);
    frontPage(() => {
      L.push('  #v(10%)');
      L.push(`  #align(center)[#text(size: 1.5em)[${esc(w.contents)}]]`);
      L.push('  #v(2em)');
      for (const c of plan) {
        const nrCell = c.number != null && u.kapittelnummer !== false && !dikt ? `${c.number}.` : '';
        L.push(
          `  #block(above: 0.75em, below: 0pt, link(<kap-${c.ci}>, grid(columns: (1.8em, 1fr, auto), column-gutter: 0.3em, [${nrCell}], [${esc(c.title)} #box(width: 1fr, repeat[#h(0.25em).#h(0.25em)])], context counter(page).at(<kap-${c.ci}>).first())))`
        );
      }
    });
  }
  L.push('#metadata(none) <kapittelslutt>');

  // ---------- kapittel ----------
  let idx = 0;
  const blockMap = [];
  const images = [];
  plan.forEach((c, ci) => {
    const parsed = c.parsed;
    const ctx = { footnotes: parsed.footnotes, keepLines: dikt };
    L.push('');
    L.push(`// ---- ${c.title.replace(/\n/g, ' ')} ----`);
    L.push(hogreside ? '#pagebreak(to: "odd", weak: true)' : '#pagebreak(weak: true)');
    if (ci === 0) L.push('#counter(page).update(1)');
    L.push('#counter(footnote).update(0)');
    const titleIdx = idx++;
    blockMap.push({ chapter: ci, block: -1 });
    L.push(`#v(${dikt ? '8%' : '22%'})`);
    L.push(`#block(above: 0pt, below: 0pt)[#mk(${titleIdx})]`);
    if (c.label) {
      L.push(`#align(center)[#text(size: 0.95em, tracking: 0.14em)[#smallcaps[${esc(c.label)}]]]`);
      L.push('#v(0.5em)');
    }
    L.push(`= ${esc(c.title)} <kap-${ci}>`);
    let firstPara = true;
    parsed.blocks.forEach((b, bi) => {
      const i = idx++;
      blockMap.push({ chapter: ci, block: bi });
      switch (b.type) {
        case 'paragraph': {
          L.push('');
          let content;
          if (firstPara && forbokstav && c.kind !== 'etterord') content = withInitial(b.inline, ctx, `#mk(${i});`);
          else content = `#mk(${i});` + inline(b.inline, ctx);
          firstPara = false;
          L.push(content);
          break;
        }
        case 'heading':
          L.push('');
          L.push(`${'='.repeat(b.level)} #mk(${i});${inline(b.inline, ctx)}`);
          break;
        case 'quote':
          L.push('');
          L.push(`#pad(left: 1.6em, right: 1.6em, top: 0.4em, bottom: 0.4em)[#set text(size: 0.94em)`);
          b.children.forEach((ch, k) => {
            L.push('');
            L.push((k === 0 ? `#mk(${i});` : '') + inline(ch.inline, ctx));
          });
          L.push(']');
          break;
        case 'list':
          L.push('');
          L.push(`#${b.ordered ? 'enum' : 'list'}(tight: true, indent: 1em, ${b.items.map((it, k) => '[' + (k === 0 ? `#mk(${i});` : '') + inline(it, ctx) + ']').join(', ')})`);
          break;
        case 'break':
          L.push('');
          L.push(`#align(center, block(above: 1.2em, below: 1.2em)[#mk(${i});\\* #h(0.8em) \\* #h(0.8em) \\*])`);
          break;
        case 'image': {
          const img = resolveImage(book.dir, b.src);
          L.push('');
          if (!img) {
            L.push(`#block(above: 1em, below: 1em)[#mk(${i});#text(fill: rgb("#B3261E"))[Fann ikkje biletet ${esc(b.src || '')}]]`);
            break;
          }
          const dim = imageSize(img.abs);
          const maxH = textH * (mal === 'minne' ? 0.72 : 0.6);
          let wd = textW;
          let ht = dim ? (textW * dim.h) / dim.w : maxH;
          if (ht > maxH) {
            wd = dim ? (maxH * dim.w) / dim.h : textW;
            ht = maxH;
          }
          images.push({ index: i, src: b.src, abs: img.abs, px: dim, widthIn: wd, chapter: ci });
          const cap = b.caption ? `, caption: [${esc(b.caption)}]` : '';
          L.push(`#figure([#mk(${i})#metadata((bilete: ${i}))<biletmerke>#image(${str(img.rel)}, width: ${n(wd)}in)]${cap})`);
          break;
        }
        default:
          break;
      }
    });
    L.push('');
    L.push('#metadata(none) <kapittelslutt>');
  });

  if (bibWhere === 'bakarst') {
    L.push(toRecto);
    frontPage(() => {
      L.push('  #metadata(none) <ekstrastart>');
      alsoBy();
    });
  }
  L.push('#context [#metadata((sider: here().page(), siste: counter(page).get().first()))<slutt>]');

  return {
    source: L.join('\n') + '\n',
    blockMap,
    images,
    plan,
    geometry: { pageW, pageH, trimW: trim.w, trimH: trim.h, bleed: B, margins: m, textW, textH, print }
  };
}

// Stor forbokstav over to linjer. Teksten blir delt i ord, og Typst finn kor mange ord
// som får plass ved sida av bokstaven.
function flattenWords(tokens, ctx) {
  const words = [];
  let cur = '';
  const push = () => {
    if (cur) words.push(cur);
    cur = '';
  };
  const walk = (toks, wrap) => {
    for (const t of toks || []) {
      if (t.type === 'text' && t.tokens) walk(t.tokens, wrap);
      else if (t.type === 'text' || t.type === 'escape' || t.type === 'codespan') {
        for (const part of String(t.text).split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) push();
          else cur += wrap(esc(part));
        }
      } else if (t.type === 'strong') walk(t.tokens, (x) => wrap('#strong[' + x + ']'));
      else if (t.type === 'em') walk(t.tokens, (x) => wrap('#emph[' + x + ']'));
      else if (t.type === 'del') walk(t.tokens, (x) => wrap('#strike[' + x + ']'));
      else if (t.type === 'link') walk(t.tokens, wrap);
      else if (t.type === 'br') push();
      else if (t.type === 'footnoteRef') cur += inline([t], ctx);
    }
  };
  walk(tokens, (x) => x);
  push();
  return words;
}

function withInitial(tokens, ctx, markerCall) {
  const first = tokens && tokens[0];
  if (!first || first.type !== 'text' || first.tokens) return markerCall + inline(tokens, ctx);
  const m = /^([«»"'„“”‘’(\[–—-]*)(\p{L})(\p{L}*)([\s\S]*)$/u.exec(first.text);
  if (!m) return markerCall + inline(tokens, ctx);
  const words = flattenWords([{ ...first, text: m[4] }, ...tokens.slice(1)], ctx);
  const sc = m[3] ? `#smallcaps[${esc(m[3].toLowerCase())}]` : '';
  if (sc) {
    if (m[4] && !/^\s/.test(m[4]) && words.length) words[0] = sc + words[0];
    else words.unshift(sc);
  }
  if (!words.length) words.push('');
  words[0] = markerCall + words[0];
  return `#dropcap([${esc(m[1])}${esc(m[2])}], (${words.map((x) => '[' + x + ']').join(', ')},))`;
}

// ---------- omslag ----------

function colorPair(hex) {
  return { bg: hex || '#1E4D3F', fg: '#E3C57A', soft: '#F1E6C8' };
}

// Framsida som eigen Typst-blokk (brukt i omslag, e-bokomslag og skjerm-PDF).
function coverFrontBlock(book, w, h) {
  const meta = book.meta;
  const o = meta.omslag || {};
  const c = colorPair(o.farge);
  const img = o.bilete ? resolveImage(book.dir, o.bilete) : null;
  const imgPart = img
    ? `block(width: 100%, height: 100%, clip: true, image(${str(img.rel)}, width: 100%, height: 100%, fit: "cover"))`
    : '[]';
  return `box(width: ${n(w)}in, height: ${n(h)}in, inset: (x: ${n(w * 0.1)}in, top: ${n(h * 0.1)}in, bottom: ${n(h * 0.08)}in))[
  #set par(justify: false, first-line-indent: 0pt)
  #set text(fill: rgb(${str(c.fg)}))
  #grid(columns: 1fr, rows: (auto, 1fr, auto), row-gutter: ${n(h * 0.045)}in, align: center,
    [#text(size: ${n(Math.min(48, w * 8))}pt, tracking: 0.03em)[${esc(meta.tittel || '')}]${meta.undertittel ? `#v(0.3em)#text(size: ${n(w * 2.3)}pt, style: "italic")[${esc(meta.undertittel)}]` : ''}
     #v(0.6em)#line(length: 0.5in, stroke: 0.6pt + rgb(${str(c.fg)}))],
    ${imgPart},
    [#text(size: ${n(w * 3)}pt)[${esc(meta.forfattar || '')}]]
  )
]`;
}

function coverFrontPage(book, { w, h, standalone }) {
  const c = colorPair((book.meta.omslag || {}).farge);
  const body = `#page(width: ${n(w)}in, height: ${n(h)}in, margin: 0pt, fill: rgb(${str(c.bg)}), header: none, footer: none)[#${coverFrontBlock(book, w, h)}]`;
  if (!standalone) return body;
  return `#set text(font: "EB Garamond")\n${body}\n`;
}

function buildCover(book, pages) {
  const meta = book.meta;
  const u = meta.utforming || {};
  const o = meta.omslag || {};
  const c = colorPair(o.farge);
  const lang = LANG[meta.spraak] || LANG.nn;
  const cs = kdp.coverSize(u.storleik, pages, u.papir);
  const B = cs.bleed;
  const W = cs.trim.w;
  const H = cs.trim.h;
  const S = cs.spine;
  const safe = 0.375; // innanfor 0,25" frå skjerekanten, med god luft
  const spineFont = Math.min(13, (S * 72) * 0.42);
  const back = (o.baksidetekst || '').trim();
  const backParas = back ? back.split(/\n\s*\n/).map((p) => esc(p.trim())).join('\n\n') : '';
  const src = `// Omslag laga av Bokverkstaden (Amazon KDP). Ikkje rediger.
#set document(title: ${str(meta.tittel || '')})
#set text(font: "EB Garamond", lang: ${str(lang.code)}${lang.region ? ', region: ' + str(lang.region) : ''}, hyphenate: true)
#set page(width: ${n(cs.width)}in, height: ${n(cs.height)}in, margin: 0pt, fill: rgb(${str(c.bg)}))
// Baksida
#place(top + left, dx: ${n(B + safe)}in, dy: ${n(B + safe + 0.25)}in, block(width: ${n(W - 2 * safe)}in, height: ${n(H - 2 * safe - 1.6)}in)[
  #set par(justify: true, leading: 0.68em, spacing: 1em, first-line-indent: 0pt)
  #set text(size: 11.5pt, fill: rgb(${str(c.soft)}))
  ${backParas}
])
// Ryggen
${cs.spineText ? `#place(top + left, dx: ${n(B + W)}in, dy: ${n(B)}in, box(width: ${n(S)}in, height: ${n(H)}in, align(center + horizon, rotate(90deg, reflow: true, text(size: ${n(spineFont)}pt, fill: rgb(${str(c.fg)}), tracking: 0.06em)[${esc(meta.tittel || '')}#h(2.2em)${esc(meta.forfattar || '')}]))))` : '// For få sider til tekst på ryggen (krev over 79 sider).'}
// Framsida
#place(top + left, dx: ${n(B + W + S)}in, dy: ${n(B)}in, ${coverFrontBlock(book, W, H)})
`;
  return { source: src, size: cs };
}

// ---------- køyre Typst ----------

function runTypst(bin, args, { cwd, timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      p.kill('SIGKILL');
      reject(new Error('Typst brukte for lang tid.'));
    }, timeout);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ out, err });
      else {
        const e = new Error('Typst feila: ' + err.trim().slice(0, 2000));
        e.typst = err;
        reject(e);
      }
    });
  });
}

class Typesetter {
  constructor({ bin, fontDir }) {
    this.bin = bin;
    this.fontDir = fontDir;
  }
  common(root) {
    return ['--root', root, '--font-path', this.fontDir, '--ignore-system-fonts'];
  }
  async compile(root, input, output, extra = []) {
    await runTypst(this.bin, ['compile', ...this.common(root), ...extra, input, output]);
    return output;
  }
  async query(root, input, selector) {
    const { out } = await runTypst(this.bin, ['query', ...this.common(root), input, selector, '--field', 'value']);
    return JSON.parse(out);
  }
}

module.exports = { buildInterior, buildCover, coverFrontPage, Typesetter, esc, LANG };
