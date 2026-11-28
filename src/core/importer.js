'use strict';
// Hent inn Word (.docx) og Markdown (.md) som kapittel.

const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const TurndownService = require('turndown');
const { cleanTitle } = require('./markdown');

function makeTurndown() {
  const td = new TurndownService({ headingStyle: 'atx', emDelimiter: '*', strongDelimiter: '**', hr: '---', bulletListMarker: '-' });
  const notes = [];
  td.addRule('footnote', {
    filter: (node) => node.nodeName === 'SPAN' && node.getAttribute && node.getAttribute('data-footnote') != null,
    replacement: (content, node) => {
      notes.push(node.getAttribute('data-footnote'));
      return `[^${notes.length}]`;
    }
  });
  td.addRule('underline', { filter: ['u'], replacement: (c) => c });
  td.notes = notes;
  return td;
}

// HTML → Markdown. Fotnotar som <span data-footnote="…"> blir [^1] med definisjon nedst.
function htmlToMarkdown(html) {
  const td = makeTurndown();
  let md = td.turndown(html || '');
  if (td.notes.length) md += '\n\n' + td.notes.map((t, i) => `[^${i + 1}]: ${String(t).replace(/\s+/g, ' ').trim()}`).join('\n');
  return md.trim() + '\n';
}

// Ei linje som «Kapittel 3 – Tittel» (også utan overskriftsformat i Word).
const CHAPTER_LINE = /^(?:kapittel|kapitel|kap\.|chapter)\s+(?:\d+|[IVXLCDM]+)\s*(?:$|[–—:.\-]\s*\S.*$)/i;

function unescapeMd(l) {
  return String(l)
    .replace(/\\([\\`*_{}\[\]()#+\-.!>~|])/g, '$1')
    .replace(/^\s*(\*\*|__)(.*)\1\s*$/, '$2')
    .replace(/^\s*(\*|_)(.*)\1\s*$/, '$2')
    .trim();
}

function isChapterLine(line) {
  const t = unescapeMd(line.replace(/^#+\s*/, ''))
    .replace(/\*\*|__|[*_]/g, '')
    .replace(/[\u00a0\u2007\u202f\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length <= 140 && CHAPTER_LINE.test(t);
}

// Del ein lang Markdown-tekst i kapittel ved overskrifter på nivå 1 (eller 2 om det ikkje finst nivå 1),
// og ved linjer som «Kapittel 3 – Tittel» som står åleine.
function splitChapters(md, fallbackTitle) {
  const text = md.replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const h1 = lines.some((l) => /^# \S/.test(l));
  const h2 = lines.some((l) => /^## \S/.test(l));
  const re = h1 ? /^# (.+)$/ : h2 ? /^## (.+)$/ : null;
  // Fotnotedefinisjonar høyrer til kapitlet der dei blir brukte.
  const defs = {};
  const body = [];
  for (const l of lines) {
    const m = /^\[\^([^\]\s]+)\]:\s?(.*)$/.exec(l);
    if (m) defs[m[1]] = m[2];
    else body.push(l);
  }
  // Kapittellinjer som står inne i eit avsnitt med linjeskift (Shift+Enter i Word)
  // blir lyfta ut som eigne linjer.
  const HARD = /( {2,}|\\)$/;
  const lines2 = [];
  const via2 = [];
  const add = (l, v = null) => {
    lines2.push(l);
    via2.push(v);
  };
  body.forEach((l, i) => {
    const core = l.replace(HARD, '');
    const prev = lines2.length ? lines2[lines2.length - 1] : '';
    const prevOk = !prev.trim() || HARD.test(prev);
    const next = i + 1 < body.length ? body[i + 1] : '';
    const nextOk = !next.trim() || HARD.test(l);
    if (/^#{1,6}\s/.test(core) && isChapterLine(core)) {
      // Overskrift på kva nivå som helst (Overskrift 1, 2 …) med «Kapittel N»
      if (prev.trim()) lines2[lines2.length - 1] = prev.replace(HARD, '');
      add('');
      add('# ' + core.replace(/^#+\s*/, ''), 'Overskrift ' + /^#+/.exec(core)[0].length);
      add('');
    } else if (!/^#/.test(core) && prevOk && nextOk && isChapterLine(core)) {
      if (prev.trim()) lines2[lines2.length - 1] = prev.replace(HARD, '');
      add('');
      add(core, 'vanleg tekst');
      add('');
    } else add(l);
  });

  const chapters = [];
  let cur = null;
  lines2.forEach((l, i) => {
    const m = (re ? re.exec(l) : null) || (/^# (.+)$/.test(l) && isChapterLine(l) ? /^# (.+)$/.exec(l) : null);
    const standalone = (i === 0 || !lines2[i - 1].trim()) && (i === lines2.length - 1 || !lines2[i + 1].trim());
    const plain = !m && standalone && !/^#/.test(l) && isChapterLine(l);
    if (m || plain) {
      const raw = m ? m[1] : l;
      const via = via2[i] || (m ? (h1 ? 'Overskrift 1' : 'Overskrift 2') : 'vanleg tekst');
      cur = { via, title: unescapeMd(raw).replace(/[*_]/g, '').replace(/[\u00a0\t]/g, ' ').replace(/\s+/g, ' ').trim(), lines: [], marked: isChapterLine(raw) };
      chapters.push(cur);
    } else {
      if (!cur) {
        if (!l.trim()) return;
        cur = { title: fallbackTitle, lines: [], front: true };
        chapters.push(cur);
      }
      cur.lines.push(!h1 && h2 ? l.replace(/^###(#*) /, '##$1 ') : l);
    }
  });
  return chapters.map((c) => {
    let content = c.lines.join('\n').trim();
    const used = [...content.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]);
    const uniq = [...new Set(used)].filter((id) => defs[id] != null);
    if (uniq.length) content += '\n\n' + uniq.map((id) => `[^${id}]: ${defs[id]}`).join('\n');
    return { title: c.title, md: content + '\n', marked: !!c.marked, front: !!c.front, via: c.via || null };
  });
}

// ---------- tittelsider frå Word: tittel, ISBN, rettar, «Av same forfattar», forord ----------

const YEAR_END = /[,.]\s*((?:1[89]|20)\d\d)\.?\s*$/;
const NAME = /^[A-ZÆØÅÄÖÜ][\p{L}'’-]+(?:\s+(?:[A-ZÆØÅÄÖÜ]\.|[A-ZÆØÅÄÖÜ][\p{L}'’-]+)){1,3}$/u;

function parseBookLine(line) {
  const y = YEAR_END.exec(line);
  const aar = y ? y[1] : '';
  const body = y ? line.slice(0, y.index).trim() : line.trim();
  let tittel = body;
  let om = '';
  const dot = /^(.+?[^A-ZÆØÅ.])\.\s+(.+)$/.exec(body);
  if (dot && dot[1].length > 1) {
    tittel = dot[1];
    om = dot[2];
  } else {
    const parts = body.split(/,\s+/);
    if (parts.length > 1) {
      tittel = parts.shift();
      om = parts.join(', ');
    }
  }
  return { gruppe: '', tittel: tittel.trim(), om: om.trim(), aar };
}

function analyzeFrontMatter(md) {
  const paras = md
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .split('\n')
        .map(unescapeMd)
        .join(' ')
        .replace(/\[([^\]]+)\]\((?:mailto:)?[^)]*\)/g, '$1')
        .replace(/<((?:https?:\/\/|mailto:)[^>]+)>/g, (m0, u) => u.replace(/^mailto:/, ''))
        .replace(/\*\*|__/g, '')
        .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=[\s.,:;!?)]|$)/g, '$1$2')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((p) => p && !/^!\[/.test(p));
  const res = { tittel: '', undertittel: '', forfattar: '', isbn: '', kolofon: [], bibliografi: [], forord: null };
  if (!paras.length) return res;

  const kind = paras.map((p) => {
    if (/\bISBN\b/i.test(p)) return 'isbn';
    if (/©|\bcopyright\b|\bopphavsrett\b/i.test(p)) return 'copy';
    if (/@|https?:\/\/|\bwww\./i.test(p) && p.length < 160) return 'contact';
    if (/^(cover|omslag|foto|illustrasjon|front cover|cover image|cover design|trykk|printed)\b/i.test(p) && p.length < 160) return 'credit';
    if (YEAR_END.test(p) && p.length < 260) return 'bib';
    if (NAME.test(p) && p.length < 40) return 'name';
    return 'text';
  });

  // Tittel og undertittel: dei første linjene før noko anna.
  let i = 0;
  if (kind[0] === 'text' || kind[0] === 'name') {
    res.tittel = paras[0];
    i = 1;
    const sub = [];
    while (i < paras.length && kind[i] === 'text' && paras[i].length < 90 && sub.length < 3 && !/[.!?]$/.test(paras[i])) sub.push(paras[i++]);
    res.undertittel = sub.join(' ');
  }

  // «Av same forfattar»: frå første til siste boklinje, med gruppeoverskrifter.
  const bibIdx = kind.map((k, j) => (k === 'bib' ? j : -1)).filter((j) => j >= 0);
  let bibStart = -1;
  let bibEnd = -1;
  if (bibIdx.length >= 2) {
    bibStart = bibIdx[0];
    bibEnd = bibIdx[bibIdx.length - 1];
    // Ta med overskrift(er) like før første bok, og bøker utan årstal like etter siste.
    while (bibStart - 1 >= i && kind[bibStart - 1] === 'text' && paras[bibStart - 1].length < 60 && !/[.]$/.test(paras[bibStart - 1])) bibStart--;
    while (bibEnd + 1 < paras.length && kind[bibEnd + 1] === 'text' && /[:!?]/.test(paras[bibEnd + 1]) && paras[bibEnd + 1].length < 200 && !/\.\s*$/.test(paras[bibEnd + 1])) bibEnd++;
    let group = '';
    for (let j = bibStart; j <= bibEnd; j++) {
      const p = paras[j];
      if (kind[j] === 'bib') res.bibliografi.push({ ...parseBookLine(p), gruppe: group });
      else if (p.length < 50 && !/[:!?]/.test(p)) group = p;
      else if (kind[j] === 'text') res.bibliografi.push({ ...parseBookLine(p), gruppe: group });
    }
  }

  const rest = [];
  for (let j = i; j < paras.length; j++) {
    if (j >= bibStart && j <= bibEnd && bibStart >= 0) continue;
    const p = paras[j];
    const k = kind[j];
    if (k === 'isbn') {
      const m = /ISBN[:\s-]*([\dXx][\dXx\s-]{8,20}[\dXx])/i.exec(p);
      if (m) res.isbn = m[1].replace(/\s+/g, '');
      const restText = p.replace(/ISBN[:\s-]*[\dXx][\dXx\s-]{8,20}[\dXx]/i, '').trim();
      if (restText) res.kolofon.push(restText);
    } else if (k === 'copy' || k === 'contact' || k === 'credit') res.kolofon.push(p);
    else if (k === 'name') {
      if (!res.forfattar) res.forfattar = p;
    } else if (p === res.tittel || (res.undertittel && res.undertittel.includes(p))) {
      // gjentatt tittel (smusstittel): hopp over
    } else rest.push({ text: p, after: j > bibEnd && bibEnd >= 0 });
  }

  // Resten er forord (eller dedikasjon); første korte linje er tittelen.
  const body = rest.filter((r) => r.text.length > 0);
  if (body.length) {
    let title = '';
    if (body[0].text.length < 90 && !/[.!?»"]$/.test(body[0].text) && body.length > 1) title = body.shift().text;
    if (body.length) res.forord = { title: title || 'Forord', md: body.map((r) => r.text).join('\n\n') + '\n' };
  }
  // Forfattarnamn frå rettar-linja om det manglar.
  if (!res.forfattar) {
    const c = res.kolofon.find((l) => /©|copyright/i.test(l));
    const m = c && /([A-ZÆØÅ][\p{L}-]+(?:\s+[A-ZÆØÅ]\.)?(?:\s+[A-ZÆØÅ][\p{L}-]+)+)\s*,?\s*(?:\d{4})?\s*$/u.exec(c);
    if (m) res.forfattar = m[1];
  }
  return res;
}

/**
 * Les ei fil og returner { title, chapters:[{title, md}] }.
 * saveImage(name, buffer) → relativ sti (bilete/…) for bilete inne i Word-fila.
 */
async function importFile(file, saveImage) {
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file, ext);
  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    const md = fs.readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
    return finish(base, splitChapters(md, base));
  }
  if (ext === '.docx') {
    let imgNo = 0;
    const result = await mammoth.convertToHtml(
      { path: file },
      {
        styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Tittel'] => h1:fresh", "p[style-name='Subtitle'] => p:fresh", "p[style-name='Quote'] => blockquote > p:fresh", "p[style-name='Sitat'] => blockquote > p:fresh"],
        convertImage: mammoth.images.imgElement(async (image) => {
          const buf = await image.read();
          const ext2 = (image.contentType || 'image/png').split('/')[1].replace('jpeg', 'jpg');
          const rel = saveImage ? saveImage(`${base}-bilete-${++imgNo}.${ext2}`, buf) : '';
          return { src: rel };
        })
      }
    );
    let html = result.value;
    // Word-fotnotar: <sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup> og ei liste nedst.
    const notes = {};
    html = html.replace(/<li id="(?:foot|end)note-(\d+)">([\s\S]*?)<\/li>/g, (m, nr, inner) => {
      notes[nr] = inner.replace(/<a href="#(?:foot|end)note-ref-\d+">.*?<\/a>/g, '').replace(/<[^>]+>/g, '').replace(/↑/g, '').trim();
      return '';
    });
    html = html.replace(/<ol>\s*<\/ol>/g, '');
    html = html.replace(/<sup><a href="#(?:foot|end)note-(\d+)" id="(?:foot|end)note-ref-\d+">\[\d+\]<\/a><\/sup>/g, (m, nr) => {
      const t = (notes[nr] || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      return `<span data-footnote="${t}">*</span>`;
    });
    const md = htmlToMarkdown(html);
    return finish(base, splitChapters(md, base));
  }
  throw new Error('Bokverkstaden kan hente inn Word-filer (.docx) og Markdown-filer (.md).');
}

// Sjekk nummera slik dei står i fila: dobbeltnummer, hol og like kapittel.
function numberingWarnings(chunks) {
  const out = [];
  const seen = new Map();
  const nums = [];
  for (const c of chunks) {
    const m = /^(?:kapittel|kapitel|kap\.|chapter)\s+(\d+)/i.exec(c.title || '');
    if (!m) continue;
    const nr = Number(m[1]);
    nums.push(nr);
    seen.set(nr, (seen.get(nr) || 0) + 1);
  }
  for (const [nr, k] of seen) if (k > 1) out.push(`Kapittel ${nr} står ${k} gonger i fila.`);
  if (nums.length) {
    const max = Math.max(...nums);
    const miss = [];
    for (let i = Math.min(...nums); i <= max; i++) if (!seen.has(i)) miss.push(i);
    if (miss.length) out.push(`Kapittel ${miss.join(', ')} manglar i fila.`);
  }
  // Like kapittel: same tittel og same byrjing.
  const key = (c) => (c.title || '').replace(/^(?:kapittel|kapitel|kap\.|chapter)\s+\d+\s*[–—:.\-]?\s*/i, '').trim().toLowerCase() + '|' + c.md.replace(/\s+/g, ' ').trim().slice(0, 120);
  const byKey = new Map();
  chunks.forEach((c, i) => {
    const k = key(c);
    if (byKey.has(k)) out.push(`To kapittel ser like ut: «${chunks[byKey.get(k)].title}» og «${c.title}». Sjå om eitt av dei skal takast bort.`);
    else byKey.set(k, i);
  });
  if (out.length) out.push('Bokverkstaden nummererer kapitla på nytt, 1, 2, 3 og vidare, i den rekkjefølgja dei står.');
  return out;
}

// Skil ut tittelsidene før første kapittel når resten av boka har kapitteloverskrifter.
function finish(base, chunks) {
  const r = finishInner(base, chunks);
  r.warnings = numberingWarnings(chunks.filter((c) => c.marked));
  return r;
}

function finishInner(base, chunks) {
  const markedCount = chunks.filter((c) => c.marked).length;
  const firstMarked = chunks.findIndex((c) => c.marked);
  if (markedCount >= 2 && firstMarked > 0) {
    const frontMd = chunks
      .slice(0, firstMarked)
      .map((c) => (c.front ? '' : c.title + '\n\n') + c.md)
      .join('\n\n');
    const front = analyzeFrontMatter(frontMd);
    return { title: front.tittel || base, front, chapters: chunks.slice(firstMarked).map(({ title, md, via }) => ({ title: cleanTitle(title).title || title, raw: title, md, via })) };
  }
  return { title: base, front: null, chapters: chunks.map(({ title, md, marked, via }) => ({ title: marked ? cleanTitle(title).title || title : title, raw: title, md, via })) };
}

module.exports = { importFile, htmlToMarkdown, splitChapters, analyzeFrontMatter, isChapterLine };
