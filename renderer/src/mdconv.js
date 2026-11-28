// Markdown ↔ HTML for skrivefeltet. Boka blir alltid lagra som Markdown.
import { Marked } from 'marked';
import TurndownService from 'turndown';
import { splitFootnotes } from '../../src/core/markdown.js';

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function splitTitle(md) {
  const text = String(md || '').replace(/\r\n?/g, '\n');
  const m = /^\s*# (.*)\n?/.exec(text);
  if (!m) return { title: '', body: text };
  return { title: m[1].trim(), body: text.slice(m[0].length) };
}

export function mdToHtml(md, imgPrefix) {
  const { body, defs } = splitFootnotes(md);
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    extensions: [
      {
        name: 'footnoteRef',
        level: 'inline',
        start(src) {
          const i = src.indexOf('[^');
          return i < 0 ? undefined : i;
        },
        tokenizer(src) {
          const m = /^\[\^([^\]\s]+)\]/.exec(src);
          if (m) return { type: 'footnoteRef', raw: m[0], id: m[1] };
          return undefined;
        },
        renderer(tok) {
          return `<span data-footnote="${esc(defs[tok.id] || '')}">*</span>`;
        }
      }
    ],
    renderer: {
      image({ href, text, title }) {
        const src = /^[a-z]+:/i.test(href) ? href : imgPrefix + href.replace(/^\.?\//, '');
        return `<img src="${esc(src)}" alt="${esc(text || '')}"${title ? ` title="${esc(title)}"` : ''}>`;
      }
    }
  });
  return marked.parse(body);
}

export function htmlToMd(html, imgPrefix) {
  const notes = [];
  const td = new TurndownService({ headingStyle: 'atx', emDelimiter: '*', strongDelimiter: '**', hr: '---', bulletListMarker: '-' });
  td.addRule('fotnote', {
    filter: (n) => n.nodeName === 'SPAN' && n.hasAttribute('data-footnote'),
    replacement: (c, n) => {
      notes.push(n.getAttribute('data-footnote') || '');
      return `[^${notes.length}]`;
    }
  });
  td.addRule('bilete', {
    filter: 'img',
    replacement: (c, n) => {
      let src = n.getAttribute('src') || '';
      if (src.startsWith(imgPrefix)) src = src.slice(imgPrefix.length);
      src = decodeURI(src);
      const alt = (n.getAttribute('alt') || '').replace(/[\[\]]/g, '');
      return `\n\n![${alt}](${src.replace(/ /g, '%20')})\n\n`;
    }
  });
  let md = td.turndown(html || '').trim();
  if (notes.length) md += '\n\n' + notes.map((t, i) => `[^${i + 1}]: ${String(t).replace(/\s+/g, ' ').trim()}`).join('\n');
  return md + '\n';
}

export function wordCount(text) {
  const m = String(text || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}
