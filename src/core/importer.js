'use strict';
// Hent inn Word (.docx) og Markdown (.md) som kapittel.

const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const TurndownService = require('turndown');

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

// Del ein lang Markdown-tekst i kapittel ved overskrifter på nivå 1 (eller 2 om det ikkje finst nivå 1).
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
  const chapters = [];
  let cur = null;
  for (const l of body) {
    const m = re ? re.exec(l) : null;
    if (m) {
      cur = { title: m[1].replace(/[*_]/g, '').trim(), lines: [] };
      chapters.push(cur);
    } else {
      if (!cur) {
        if (!l.trim()) continue;
        cur = { title: fallbackTitle, lines: [] };
        chapters.push(cur);
      }
      cur.lines.push(!h1 && h2 ? l.replace(/^###(#*) /, '##$1 ') : l);
    }
  }
  return chapters.map((c) => {
    let content = c.lines.join('\n').trim();
    const used = [...content.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]);
    const uniq = [...new Set(used)].filter((id) => defs[id] != null);
    if (uniq.length) content += '\n\n' + uniq.map((id) => `[^${id}]: ${defs[id]}`).join('\n');
    return { title: c.title, md: content + '\n' };
  });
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
    return { title: base, chapters: splitChapters(md, base) };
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
    return { title: base, chapters: splitChapters(md, base), warnings: result.messages.map((m) => m.message) };
  }
  throw new Error('Bokverkstaden kan hente inn Word-filer (.docx) og Markdown-filer (.md).');
}

module.exports = { importFile, htmlToMarkdown, splitChapters };
