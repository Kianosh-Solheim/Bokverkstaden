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
  if (ext === '.epub') return withKinds(await importEpub(file, saveImage));
  throw new Error('Bokverkstaden kan hente inn Word-filer (.docx), Markdown-filer (.md) og e-bøker (.epub).');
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
  return withKinds(r);
}

// Forord og etterord etter tittelen.
function withKinds(r) {
  for (const c of r.chapters) {
    if (/^(forord|føreord|preface|foreword|prolog|prologue|innleiing|innledning)\b/i.test(c.title || '')) c.kind = 'forord';
    else if (/^(etterord|afterword|epilog|epilogue)\b/i.test(c.title || '')) c.kind = 'etterord';
  }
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


// ---------- EPUB ----------

const path_ = require('path');
const JSZip = require('jszip');

function attr(tag, name) {
  const m = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i').exec(tag) || new RegExp('\\b' + name + "\\s*=\\s*'([^']*)'", 'i').exec(tag);
  return m ? m[1] : null;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
    .replace(/&#x([0-9a-f]+);/gi, (m, d) => String.fromCodePoint(parseInt(d, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function textOf(html) {
  return decodeEntities(String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t ]+/g, ' ').trim();
}

function dc(opf, name) {
  const m = new RegExp('<dc:' + name + '\\b[^>]*>([\\s\\S]*?)</dc:' + name + '>', 'gi');
  const out = [];
  let x;
  while ((x = m.exec(opf))) out.push(textOf(x[1]));
  return out;
}

const NOTE_RE = /<(aside|div|li|p|section)\b([^>]*(?:epub:type\s*=\s*"[^"]*\b(?:footnote|endnote|rearnote)\b[^"]*"|role\s*=\s*"doc-(?:foot|end)note")[^>]*)>([\s\S]*?)<\/\1>/gi;
function isNoteAttrs(a) {
  return /epub:type\s*=\s*"[^"]*\b(footnote|endnote|rearnote|note)\b/i.test(a) || /role\s*=\s*"doc-(foot|end)note"/i.test(a);
}

async function importEpub(file, saveImage) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const read = async (p) => {
    const f = zip.file(p);
    return f ? f.async('string') : null;
  };
  const container = await read('META-INF/container.xml');
  if (!container) throw new Error('Fila ser ikkje ut som ei e-bok (EPUB).');
  const opfPath = attr(/<rootfile\b[^>]*>/i.exec(container)[0], 'full-path');
  const opf = await read(opfPath);
  const base = path_.posix.dirname(opfPath);
  const resolve = (from, href) => path_.posix.normalize(path_.posix.join(path_.posix.dirname(from), decodeURIComponent(href.split('#')[0])));

  const items = {};
  for (const m of opf.matchAll(/<item\b[^>]*>/gi)) {
    const t = m[0];
    items[attr(t, 'id')] = { href: path_.posix.normalize(path_.posix.join(base, decodeURIComponent(attr(t, 'href') || ''))), type: attr(t, 'media-type') || '', props: attr(t, 'properties') || '' };
  }
  const spine = [...opf.matchAll(/<itemref\b[^>]*>/gi)].map((m) => ({ id: attr(m[0], 'idref'), linear: attr(m[0], 'linear') })).map((r) => ({ ...items[r.id], linear: r.linear })).filter((x) => x && x.href);

  const meta = {
    tittel: dc(opf, 'title')[0] || path_.basename(file, '.epub'),
    forfattar: dc(opf, 'creator')[0] || '',
    forlag: dc(opf, 'publisher')[0] || '',
    isbn: ''
  };
  for (const id of dc(opf, 'identifier')) {
    const m = /(97[89][\d-]{10,14}|\b\d[\d-]{8,11}[\dX]\b)/.exec(id);
    if (m && /isbn|^97[89]/i.test(id + m[1])) meta.isbn = m[1].replace(/-/g, '');
  }

  const docs = [];
  for (const it of spine) {
    if (!/x?html/.test(it.type)) continue;
    const html = await read(it.href);
    if (html) docs.push({ ...it, html });
  }

  // Fotnotar frå alle filene (Calibre o.l. legg dei ofte i ei eiga fil).
  const notes = new Map();
  for (const d of docs) {
    d.html = d.html.replace(NOTE_RE, (all, tag, attrs, inner) => {
      const id = attr(attrs, 'id');
      if (!id || !isNoteAttrs(attrs)) return all;
      const txt = textOf(inner.replace(/<a\b[^>]*>\s*\d+\s*<\/a>/i, '').replace(/^\s*\d+[.)]?\s*/, '')).replace(/^\d+\s+/, '');
      notes.set(d.href + '#' + id, txt);
      return '';
    });
  }

  const chapters = [];
  const front = { ...meta, undertittel: '', kolofon: [], bibliografi: [], forord: null };
  const imgCache = new Map();

  for (const d of docs) {
    const bodyM = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(d.html);
    let body = bodyM ? bodyM[1] : d.html;
    const types = (body.match(/epub:type\s*=\s*"([^"]*)"/gi) || []).join(' ').toLowerCase();
    const name = d.href.toLowerCase();
    if (/\bnav\b/.test(d.props) || /epub:type\s*=\s*"[^"]*\b(toc|landmarks|page-list)\b/i.test(body) || /\b(cover|omslag)\b/.test(types + ' ' + path_.basename(name))) continue;
    if (/\bcopyright-page\b|\bcolophon\b/.test(types) || /copyright|kolofon/.test(name)) {
      const sec = /<(section|div)\b[^>]*epub:type\s*=\s*"[^"]*\b(?:copyright-page|colophon)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(body);
      const t = textOf((sec ? sec[2] : body).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li)>/gi, '\n'));
      front.kolofon.push(...t.split('\n').map((l) => l.trim()).filter((l) => l && !/^isbn/i.test(l)));
      const ib = /ISBN[:\s]*([\dXx-]{10,17})/i.exec(t);
      if (ib && !front.isbn) front.isbn = ib[1].replace(/-/g, '');
    }
    if (/\btitlepage\b/.test(types) || /\b(tittel|title|titlepage)\b/.test(path_.basename(name, path_.extname(name)))) {
      const sub = /class="undertittel"[^>]*>([\s\S]*?)<\//i.exec(body);
      if (sub) front.undertittel = textOf(sub[1]);
      continue;
    }
    if (/other-credits|andre-boker/.test(types + name)) {
      let gruppe = '';
      for (const m of body.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
        const t = textOf(m[2]);
        if (/gruppe/.test(m[1])) gruppe = t;
        else if (t) front.bibliografi.push({ ...parseBookLine(t), gruppe });
      }
      continue;
    }
    if (/\bcopyright-page\b|\bcolophon\b/.test(types)) continue;

    // Sidetal-merke, kapittelnummer frå Bokverkstaden, fotnotelister
    body = body
      .replace(/<span\b[^>]*(?:epub:type\s*=\s*"[^"]*pagebreak|role\s*=\s*"doc-pagebreak")[^>]*?(?:\/>|>\s*<\/span>|>[^<]*<\/span>)/gi, '')
      .replace(/<p\b[^>]*class="kapittel-nr"[^>]*>[\s\S]*?<\/p>/gi, '')
      .replace(/<section\b[^>]*class="fotnotar"[^>]*>\s*<\/section>/gi, '');
    // Fotnotemerke → fotnote
    body = body.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (all, attrs) => {
      const href = attr(attrs, 'href');
      if (!href || !href.includes('#')) return all.replace(/<a\b[^>]*>|<\/a>/gi, '');
      const target = (href.startsWith('#') ? d.href : resolve(d.href, href)) + '#' + href.split('#')[1];
      const n = notes.get(target);
      if (n == null && !/noteref/i.test(attrs)) return all.replace(/<a\b[^>]*>|<\/a>/gi, '');
      return n == null ? '' : `<span data-footnote="${n.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">*</span>`;
    });
    body = body.replace(/<sup>\s*(<span data-footnote="[^"]*">\*<\/span>)\s*<\/sup>/gi, '$1');
    // Figur med bilettekst → bilete med teksten som alt-tekst
    body = body.replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (all, inner) => {
      const img = /<img\b[^>]*>/i.exec(inner);
      if (!img) return all;
      const cap = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(inner);
      const alt = cap ? textOf(cap[1]) : attr(img[0], 'alt') || '';
      return '<p>' + img[0].replace(/\salt\s*=\s*"[^"]*"/i, '').replace(/<img/i, `<img alt="${alt.replace(/"/g, '&quot;')}"`) + '</p>';
    });
    // Bilete
    const imgs = [];
    body = body.replace(/<img\b[^>]*>/gi, (tag) => {
      const src = attr(tag, 'src') || attr(tag, 'xlink:href');
      if (!src) return '';
      const zp = resolve(d.href, src);
      imgs.push({ tag, zp });
      return tag;
    });
    for (const { tag, zp } of imgs) {
      let rel = imgCache.get(zp);
      if (!rel) {
        const f = zip.file(zp);
        if (!f || !saveImage) continue;
        rel = saveImage(path_.basename(zp), await f.async('nodebuffer'));
        imgCache.set(zp, rel);
      }
      body = body.split(tag).join(tag.replace(/src\s*=\s*"[^"]*"/i, `src="${rel}"`));
    }
    body = body.replace(/<svg\b[\s\S]*?<\/svg>/gi, (svg) => {
      const href = attr(svg, 'xlink:href') || attr(svg, 'href');
      return href ? `<img src="${imgCache.get(resolve(d.href, href)) || ''}">` : '';
    });

    const md = htmlToMarkdown(body);
    if (!md.trim()) continue;
    const docTitle = textOf((/<title>([\s\S]*?)<\/title>/i.exec(d.html) || [])[1] || '');
    const parts = splitChapters(md, docTitle || `Kapittel ${chapters.length + 1}`);
    for (const c of parts) {
      if (c.front && chapters.length && c.md.trim().split(/\s+/).length < 40) {
        // Ein liten bit utan overskrift høyrer til førre kapittel
        chapters[chapters.length - 1].md += '\n' + c.md;
        continue;
      }
      const kind = /\b(preface|foreword|prologue|introduction)\b/.test(types) ? 'forord' : /\b(afterword|epilogue|conclusion)\b/.test(types) ? 'etterord' : undefined;
      chapters.push({ title: c.title, raw: c.title, md: c.md, via: 'kapittel i e-boka', ...(kind && parts.length === 1 ? { kind } : {}) });
    }
  }
  for (const c of chapters) c.title = cleanTitle(c.title).title || c.title;
  if (!front.kolofon.length) delete front.kolofon;
  return { title: meta.tittel, front: { ...front, kolofon: front.kolofon || [] }, chapters, warnings: [] };
}

module.exports = { importEpub, importFile, htmlToMarkdown, splitChapters, analyzeFrontMatter, isChapterLine };
