'use strict';
// Felles plan for boka: rekkjefølgje, nummer og titlar på kapitla, kolofon og «Av same forfattar».
// Brukt av både Typst (trykk/PDF) og EPUB, så dei alltid blir like.

const { parseChapter, cleanTitle } = require('./markdown');

const WORDS = {
  nn: { chapter: 'kapittel', contents: 'Innhald', rights: 'Alle rettar tekne vare.', alsoBy: 'Av same forfattar', forord: 'Forord', etterord: 'Etterord' },
  nb: { chapter: 'kapittel', contents: 'Innhold', rights: 'Alle rettigheter forbeholdt.', alsoBy: 'Av samme forfatter', forord: 'Forord', etterord: 'Etterord' },
  en: { chapter: 'chapter', contents: 'Contents', rights: 'All rights reserved.', alsoBy: 'Also by the author', forord: 'Preface', etterord: 'Afterword' }
};

function words(meta) {
  return WORDS[meta.spraak] || WORDS.nn;
}

function planChapters(book) {
  const u = book.meta.utforming || {};
  const visNr = u.kapittelnummer !== false && u.mal !== 'dikt';
  const w = words(book.meta);
  let nr = 0;
  return book.chapters.map((ch, ci) => {
    const parsed = parseChapter(ch.md, ch.title || '');
    const kind = parsed.kind;
    let title = parsed.title;
    let number = null;
    let label = null;
    if (kind === 'kapittel') {
      nr++;
      number = nr;
      if (visNr) {
        const c = cleanTitle(title);
        // «Kapittel 2 – Morgonen» blir «Morgonen» med «kapittel 2» over. Står det berre
        // «Kapittel 2», blir det ståande som tittel utan ekstra merke over.
        if (c.stripped && c.title) {
          title = c.title;
          label = `${w.chapter} ${nr}`;
        } else if (c.stripped) {
          title = `${w.chapter.charAt(0).toUpperCase()}${w.chapter.slice(1)} ${nr}`;
        } else label = `${w.chapter} ${nr}`;
      }
    }
    if (!title) title = kind === 'forord' ? w.forord : kind === 'etterord' ? w.etterord : `${w.chapter} ${nr}`;
    return { ci, parsed, kind, number, title, label };
  });
}

// Linjene på baksida av tittelsida.
function colophonLines(meta) {
  const w = words(meta);
  const own = String(meta.kolofon || '')
    .split('\n')
    .map((l) => l.trim());
  const year = meta.aar || new Date().getFullYear();
  const lines = own.some(Boolean) ? own : [`© ${year} ${meta.forfattar || ''}`.trim(), w.rights];
  if (meta.isbn && !lines.some((l) => /isbn/i.test(l))) lines.push('', `ISBN ${meta.isbn}`);
  return lines;
}

// Bøker forfattaren har gitt ut, utan denne boka.
function otherBooks(meta, author) {
  const list = ((author && author.boker) || []).filter((b) => b && b.tittel && b.tittel.trim().toLowerCase() !== String(meta.tittel || '').trim().toLowerCase());
  const groups = [];
  for (const b of list) {
    const g = (b.gruppe || '').trim();
    let grp = groups.find((x) => x.name === g);
    if (!grp) groups.push((grp = { name: g, books: [] }));
    grp.books.push(b);
  }
  return groups;
}

module.exports = { planChapters, colophonLines, otherBooks, words, WORDS };
