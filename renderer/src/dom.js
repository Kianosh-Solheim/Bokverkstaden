// Små hjelparar for å lage grensesnittet utan rammeverk.

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7v.5"/><circle cx="12" cy="17.5" r="0.6" fill="currentColor"/>',
  download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 20h16"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M12 18v-6M9 15l3 3 3-3"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  quote: '<path d="M7 7h4v5H6c0 3 1 4 3 5M15 7h4v5h-5c0 3 1 4 3 5"/>',
  note: '<path d="M4 7h11M4 12h11M4 17h7"/><path d="M18 4v5M16.5 5.5L18 4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><circle cx="12" cy="18" r="0.6" fill="currentColor"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2z"/><path d="M4 21V5M18 19v2H6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  separator: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>'
};

export function icon(name, size = 24, color = 'currentColor', width = 2) {
  const span = document.createElement('span');
  span.style.display = 'inline-flex';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ''}</svg>`;
  return span;
}

let toastTimer;
export function toast(msg, err = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), err ? 8000 : 3500);
}

// Dialog. content kan vere ein node eller ein funksjon (close) => node.
export function modal({ title, content, actions = [], onClose, wide = false }) {
  const root = document.getElementById('modal-root');
  const prevFocus = document.activeElement;
  const veil = h('div', { class: 'veil' });
  const close = () => {
    veil.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  const body = typeof content === 'function' ? content(close) : content;
  const dlg = h(
    'div',
    { class: 'dialog' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h1', {}, title),
    body,
    actions.length
      ? h(
          'div',
          { class: 'row' },
          actions.map((a) =>
            h(
              'button',
              {
                class: 'btn big ' + (a.primary ? 'primary' : 'quiet'),
                onClick: async () => {
                  const keep = a.onClick ? await a.onClick(close) : false;
                  if (keep !== true) close();
                }
              },
              a.label
            )
          )
        )
      : null
  );
  veil.appendChild(dlg);
  veil.addEventListener('mousedown', (e) => {
    if (e.target === veil) close();
  });
  root.appendChild(veil);
  const first = dlg.querySelector('input, textarea, select, .btn.primary') || dlg.querySelector('button');
  if (first) setTimeout(() => first.focus(), 30);
  return { close, el: dlg };
}

export function ask({ title, label, value = '', multiline = false, okLabel = 'Lagre', hint }) {
  return new Promise((resolve) => {
    let input;
    let done = false;
    modal({
      title,
      content: h(
        'label',
        { class: 'field' },
        h('span', {}, label),
        (input = multiline ? h('textarea', { rows: 4 }) : h('input', { type: 'text' })),
        hint ? h('span', { class: 'muted', style: { fontWeight: 400, fontSize: '18px' } }, hint) : null
      ),
      actions: [
        {
          label: okLabel,
          primary: true,
          onClick: () => {
            done = true;
            resolve(input.value);
          }
        },
        { label: 'Avbryt' }
      ],
      onClose: () => {
        if (!done) resolve(null);
      }
    });
    input.value = value;
    if (!multiline)
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') e.target.closest('.dialog').querySelector('.btn.primary').click();
      });
  });
}

export function confirmBox({ title, text, okLabel = 'Ja', cancelLabel = 'Avbryt' }) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title,
      content: h('p', { style: { margin: 0 } }, text),
      actions: [
        {
          label: okLabel,
          primary: true,
          onClick: () => {
            done = true;
            resolve(true);
          }
        },
        { label: cancelLabel }
      ],
      onClose: () => {
        if (!done) resolve(false);
      }
    });
  });
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  d.flush = (...a) => {
    clearTimeout(t);
    return fn(...a);
  };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const mnd = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
  const now = new Date();
  const hm = `kl. ${String(d.getHours()).padStart(2, '0')}.${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return `i dag ${hm}`;
  return `${d.getDate()}. ${mnd[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''} ${hm}`;
}
