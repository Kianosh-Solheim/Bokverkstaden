'use strict';
// Les eit kapittel skrive i Markdown og gjer det om til ei enkel liste med blokker
// som både Typst-motoren (trykk/PDF) og EPUB-motoren brukar. Same blokkliste i
// begge gjer at sidetala i e-boka kan følgje papirboka nøyaktig.

const { Marked } = require('marked');

const FN_DEF = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;

// ---------- frontmatter (YAML-hovud, som i Obsidian) ----------
// ---
// slag: forord      (kapittel | forord | etterord)
// ---
function parseFrontmatter(md) {
  const text = String(md || '').replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { data: {}, raw: '', body: text };
  const data = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-zÆØÅæøå_][\wÆØÅæøå-]*):\s*(.*)$/.exec(line);
    if (kv) data[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return { data, raw: m[1], body: text.slice(m[0].length) };
}

// Set eller endre éin nøkkel i frontmatter og behald resten.
function setFrontmatter(md, key, value) {
  const fm = parseFrontmatter(md);
  let lines = fm.raw ? fm.raw.split('\n') : [];
  const re = new RegExp('^' + key + ':', 'i');
  lines = lines.filter((l) => !re.test(l));
  if (value != null && value !== '') lines.push(`${key}: ${value}`);
  const body = fm.body.replace(/^\n+/, '');
  return lines.length ? `---\n${lines.join('\n')}\n---\n\n${body}` : body;
}

const KINDS = ['kapittel', 'forord', 'etterord'];
function chapterKind(data) {
  const v = String((data && (data.slag || data.type)) || '').toLowerCase();
  if (/^(forord|prolog|preface|foreword|innleiing|innledning|prologue)/.test(v)) return 'forord';
  if (/^(etterord|epilog|afterword|epilogue|takk)/.test(v)) return 'etterord';
  return 'kapittel';
}

// «Kapittel 2 – Morgonen» → «Morgonen». Tom streng om det ikkje står noko etter nummeret.
const CH_PREFIX = /^\s*(?:kapittel|kapitel|kap\.?|chapter)\s+(\d+|[ivxlcdm]+)\b\s*(?:[–—:.\-]\s*)?/i;
function cleanTitle(title) {
  const t = String(title || '');
  if (!CH_PREFIX.test(t)) return { title: t, stripped: false };
  return { title: t.replace(CH_PREFIX, '').trim(), stripped: true };
}

function makeMarked() {
  const m = new Marked({ gfm: true, breaks: false });
  m.use({
    extensions: [
      {
        name: 'footnoteRef',
        level: 'inline',
        start(src) {
          const i = src.indexOf('[^');
          return i < 0 ? undefined : i;
        },
        tokenizer(src) {
          const mm = /^\[\^([^\]\s]+)\]/.exec(src);
          if (mm) return { type: 'footnoteRef', raw: mm[0], id: mm[1] };
          return undefined;
        }
      }
    ]
  });
  return m;
}

const marked = makeMarked();

// Skil ut fotnotedefinisjonar ([^1]: tekst) frå resten av teksten.
function splitFootnotes(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const body = [];
  const defs = {};
  let current = null;
  for (const line of lines) {
    const m = FN_DEF.exec(line);
    if (m) {
      current = m[1];
      defs[current] = m[2];
      continue;
    }
    if (current && /^( {2,}|\t)\S/.test(line)) {
      defs[current] += ' ' + line.trim();
      continue;
    }
    current = null;
    body.push(line);
  }
  return { body: body.join('\n'), defs };
}

function inlineOf(text) {
  const toks = marked.lexer(text || '');
  const p = toks.find((t) => t.type === 'paragraph');
  return p ? p.tokens : [];
}

function cleanInline(tokens) {
  return (tokens || []).filter(Boolean);
}

function isImageOnly(tokens) {
  const real = tokens.filter((t) => !(t.type === 'text' && !t.text.trim()));
  return real.length === 1 && real[0].type === 'image';
}

function blocksFromTokens(tokens, out, ctx) {
  for (const t of tokens) {
    switch (t.type) {
      case 'space':
        break;
      case 'heading':
        if (t.depth === 1 && ctx.title == null && out.length === 0) {
          ctx.title = plainText(t.tokens).trim();
        } else {
          out.push({ type: 'heading', level: Math.min(Math.max(t.depth, 2), 3), inline: cleanInline(t.tokens) });
        }
        break;
      case 'paragraph':
        if (isImageOnly(t.tokens)) {
          const img = t.tokens.find((x) => x.type === 'image');
          out.push({ type: 'image', src: img.href, alt: img.text || '', caption: img.title || img.text || '' });
        } else {
          out.push({ type: 'paragraph', inline: cleanInline(t.tokens) });
        }
        break;
      case 'blockquote': {
        const inner = [];
        blocksFromTokens(t.tokens, inner, { title: '' });
        out.push({ type: 'quote', children: inner.filter((b) => b.type === 'paragraph') });
        break;
      }
      case 'list':
        out.push({
          type: 'list',
          ordered: !!t.ordered,
          items: t.items.map((it) => {
            const first = (it.tokens || []).find((x) => x.type === 'text' || x.type === 'paragraph');
            return cleanInline(first ? first.tokens || [{ type: 'text', text: first.text }] : []);
          })
        });
        break;
      case 'hr':
        out.push({ type: 'break' });
        break;
      case 'code':
        out.push({ type: 'paragraph', inline: [{ type: 'text', text: t.text }] });
        break;
      case 'html': {
        const txt = String(t.text || '').replace(/<[^>]+>/g, '').trim();
        if (txt) out.push({ type: 'paragraph', inline: [{ type: 'text', text: txt }] });
        break;
      }
      case 'text':
        out.push({ type: 'paragraph', inline: cleanInline(t.tokens || [{ type: 'text', text: t.text }]) });
        break;
      default:
        break;
    }
  }
  return out;
}

// Hovudfunksjon: kapittel-Markdown → { title, blocks, footnotes }
function parseChapter(md, fallbackTitle = '') {
  const fm = parseFrontmatter(md || '');
  const { body, defs } = splitFootnotes(fm.body);
  const ctx = { title: null };
  const blocks = blocksFromTokens(marked.lexer(body), [], ctx);
  const footnotes = {};
  for (const [id, text] of Object.entries(defs)) footnotes[id] = inlineOf(text);
  return { title: ctx.title != null ? ctx.title : fallbackTitle, blocks, footnotes, kind: chapterKind(fm.data), frontmatter: fm.data };
}

function plainText(tokens) {
  let s = '';
  for (const t of tokens || []) {
    if (t.type === 'footnoteRef' || t.type === 'image') continue;
    if (t.type === 'br') s += ' ';
    else if (t.tokens) s += plainText(t.tokens);
    else if (t.type === 'html') s += '';
    else s += t.text || '';
  }
  return s;
}

function blockPlain(b) {
  if (b.type === 'paragraph' || b.type === 'heading') return plainText(b.inline);
  if (b.type === 'quote') return b.children.map(blockPlain).join(' ');
  if (b.type === 'list') return b.items.map(plainText).join(' ');
  return '';
}

function countWords(md) {
  const { title, blocks } = parseChapter(md);
  const text = [title || '', ...blocks.map(blockPlain)].join(' ');
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

// ---------- HTML (for EPUB) ----------

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inlineHtml(tokens, ctx) {
  let s = '';
  for (const t of tokens || []) {
    switch (t.type) {
      case 'text':
        s += t.tokens ? inlineHtml(t.tokens, ctx) : escHtml(t.text);
        break;
      case 'escape':
        s += escHtml(t.text);
        break;
      case 'strong':
        s += '<strong>' + inlineHtml(t.tokens, ctx) + '</strong>';
        break;
      case 'em':
        s += '<em>' + inlineHtml(t.tokens, ctx) + '</em>';
        break;
      case 'del':
        s += '<del>' + inlineHtml(t.tokens, ctx) + '</del>';
        break;
      case 'codespan':
        s += '<code>' + escHtml(t.text) + '</code>';
        break;
      case 'br':
        s += '<br/>';
        break;
      case 'link':
        s += inlineHtml(t.tokens, ctx);
        break;
      case 'image':
        s += `<img src="${escHtml(ctx && ctx.imageSrc ? ctx.imageSrc(t.href) : t.href)}" alt="${escHtml(t.text || '')}"/>`;
        break;
      case 'footnoteRef':
        if (ctx && ctx.footnoteRef) s += ctx.footnoteRef(t.id);
        break;
      case 'html':
        if (/^<br\s*\/?>$/i.test(t.text)) s += '<br/>';
        break;
      default:
        if (t.text) s += escHtml(t.text);
    }
  }
  return s;
}

module.exports = { parseFrontmatter, setFrontmatter, chapterKind, cleanTitle, KINDS, parseChapter, plainText, blockPlain, countWords, inlineHtml, escHtml, splitFootnotes };
