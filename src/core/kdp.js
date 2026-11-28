'use strict';
// Mål og krav for Amazon KDP (pocketbok / paperback).
// Kjelde: KDP Help, «Paperback submission guidelines» (margins, bleed, spine).

const BLEED_IN = 0.125; // 3,2 mm

const TRIMS = {
  '6x9': { w: 6, h: 9, label: '15,2 × 22,9 cm (vanleg hos Amazon KDP)' },
  '5.5x8.5': { w: 5.5, h: 8.5, label: '14,0 × 21,6 cm' },
  '5x8': { w: 5, h: 8, label: '12,7 × 20,3 cm' }
};

const PAPER = {
  kvitt: { perPage: 0.002252, label: 'Kvitt papir' },
  krem: { perPage: 0.0025, label: 'Kremfarga papir' }
};

// Minste innermarg (gutter) etter sidetal.
function gutterMin(pages) {
  if (pages <= 150) return 0.375;
  if (pages <= 300) return 0.5;
  if (pages <= 500) return 0.625;
  if (pages <= 700) return 0.75;
  return 0.875;
}

function gutterBracket(pages) {
  return gutterMin(pages);
}

// Marginar som ser godt ut i ei bok og som alltid er over minstekrava til KDP.
function interiorMargins(trimKey, pages, { bleed = false, binding = true } = {}) {
  const t = TRIMS[trimKey] || TRIMS['6x9'];
  const small = t.w < 6;
  const outsideMin = bleed ? 0.375 : 0.25;
  const outside = Math.max(outsideMin, small ? 0.55 : 0.62);
  const inside = binding ? gutterMin(pages) + (small ? 0.3 : 0.375) : outside;
  return {
    inside,
    outside,
    top: small ? 0.7 : 0.75,
    bottom: small ? 0.8 : 0.875
  };
}

function spineWidth(pages, paper = 'kvitt') {
  const p = PAPER[paper] || PAPER.kvitt;
  return pages * p.perPage;
}

function coverSize(trimKey, pages, paper) {
  const t = TRIMS[trimKey] || TRIMS['6x9'];
  const spine = spineWidth(pages, paper);
  return {
    width: BLEED_IN + t.w + spine + t.w + BLEED_IN,
    height: BLEED_IN + t.h + BLEED_IN,
    spine,
    trim: t,
    bleed: BLEED_IN,
    spineText: pages > 79
  };
}

const MIN_PAGES = 24;

function inToCm(x) {
  return (x * 2.54).toFixed(1).replace('.', ',');
}

module.exports = { TRIMS, PAPER, BLEED_IN, MIN_PAGES, gutterMin, gutterBracket, interiorMargins, spineWidth, coverSize, inToCm };
