// Bokverkstaden – grensesnittet.
import { h, clear, icon, toast, modal, ask, confirmBox, debounce, fmtDate } from './dom.js';
import { createEditor, wordAtCursor } from './editor.js';
import { mdToHtml, htmlToMd, splitTitle, wordCount } from './mdconv.js';

const api = window.bok;
const app = document.getElementById('app');

const TRIMS = [
  { id: '6x9', label: '15,2 × 22,9 cm (vanleg hos Amazon KDP)' },
  { id: '5.5x8.5', label: '14,0 × 21,6 cm' },
  { id: '5x8', label: '12,7 × 20,3 cm' }
];
const MALAR = [
  { id: 'roman', namn: 'Roman eller forteljing', om: 'Rein tekst, klassisk og roleg' },
  { id: 'minne', namn: 'Minnebok med bilete', om: 'Plass til foto og bilettekstar' },
  { id: 'dikt', namn: 'Dikt og korte tekstar', om: 'Linjene står slik du skriv dei' }
];
const FARGAR = [
  { id: '#1E4D3F', namn: 'Grøn' },
  { id: '#1F3A5F', namn: 'Blå' },
  { id: '#6B2737', namn: 'Vinraud' },
  { id: '#22262B', namn: 'Svart' },
  { id: '#5B4636', namn: 'Brun' }
];
const SPRAAK = [
  { id: 'nn', namn: 'Nynorsk' },
  { id: 'nb', namn: 'Bokmål' },
  { id: 'en', namn: 'Engelsk (britisk)' }
];

const state = {
  view: 'bibliotek',
  books: [],
  book: null, // { id, meta, chapters }
  chapter: 0,
  update: null,
  saving: false,
  lastSaved: null,
  spread: 0,
  exportKinds: { kdp: true, epub: true, pdf: false },
  version: ''
};

let editor = null;
let pendingSave = null; // funksjon som lagrar det som ikkje er lagra

// ---------- lagring ----------

function setSaving(on) {
  state.saving = on;
  if (!on) state.lastSaved = new Date();
  const el = document.querySelector('.savestate');
  if (el) renderSaveState(el);
}

function renderSaveState(el) {
  clear(el);
  if (state.saving) {
    el.className = 'savestate busy';
    el.append('Lagrar …');
  } else {
    el.className = 'savestate';
    const t = state.lastSaved || new Date();
    el.append(icon('check', 22, 'currentColor', 2.4), `Lagra kl. ${String(t.getHours()).padStart(2, '0')}.${String(t.getMinutes()).padStart(2, '0')}`);
  }
}

async function flush() {
  if (pendingSave) {
    const f = pendingSave;
    pendingSave = null;
    await f();
  }
}

api.on('app:flush', async () => {
  try {
    await flush();
  } finally {
    api.flushed();
  }
});

async function saveMeta(patch) {
  setSaving(true);
  try {
    state.book.meta = await api.saveMeta(state.book.id, patch);
  } catch (e) {
    toast(e.message, true);
  }
  setSaving(false);
}

// ---------- navigering ----------

async function go(view) {
  await flush();
  if (editor) {
    editor.destroy();
    editor = null;
  }
  state.view = view;
  render();
}

async function openBook(id, view = 'skriv') {
  await flush();
  try {
    state.book = await api.load(id);
    state.chapter = 0;
    state.spread = 0;
    go(view);
  } catch (e) {
    toast(e.message, true);
  }
}

async function reloadBook() {
  state.book = await api.load(state.book.id);
}

function render() {
  clear(app);
  window.scrollTo(0, 0);
  if (state.view === 'bibliotek') return renderLibrary();
  app.append(topbar());
  const views = { skriv: renderWrite, utforming: renderLayout, omslag: renderCover, lagbok: renderMake };
  (views[state.view] || renderWrite)();
}

function topbar() {
  const steps = [
    ['skriv', 'Skriv'],
    ['utforming', 'Utforming'],
    ['omslag', 'Omslag'],
    ['lagbok', 'Lag bok']
  ];
  const save = h('div', { class: 'savestate' });
  renderSaveState(save);
  return h(
    'header',
    { class: 'topbar' },
    h(
      'div',
      { class: 'left' },
      h('button', { class: 'btn quiet', onClick: () => go('bibliotek').then(loadBooks) }, icon('back', 24, 'currentColor', 2.2), 'Mine bøker'),
      h('span', { class: 'title' }, state.book.meta.tittel)
    ),
    h(
      'nav',
      { class: 'steps', 'aria-label': 'Steg' },
      steps.map(([id, label], i) =>
        h(
          'button',
          { class: 'step' + (state.view === id ? ' on' : ''), 'aria-current': state.view === id ? 'step' : null, onClick: () => go(id) },
          h('span', { class: 'nr' }, String(i + 1)),
          label
        )
      )
    ),
    save
  );
}

// ---------- bibliotek ----------

async function loadBooks() {
  try {
    state.books = await api.list();
  } catch (e) {
    toast(e.message, true);
  }
  if (state.view === 'bibliotek') render();
}

function coverMini(title, author, color) {
  return h(
    'span',
    { class: 'cover-mini', style: { background: color || '#1E4D3F' } },
    h('span', { class: 'frame' }, h('span', { class: 't' }, title || 'Utan tittel'), h('span', { class: 'rule' }), author ? h('span', { class: 'a' }, author) : null)
  );
}

function renderLibrary() {
  const status = h('span', { class: 'muted' }, 'Hentar status …');
  api.backupStatus().then((s) => {
    clear(status);
    status.append(
      s.mirror
        ? `Dei ligg i mappa Dokument › Bokverkstaden. Ein kopi blir lagra i iCloud Drive kvart minutt medan du skriv, og eldre utgåver blir tekne vare på automatisk.`
        : `Dei ligg i mappa Dokument › Bokverkstaden, og eldre utgåver blir tekne vare på automatisk. Slå på iCloud Drive for å få ein ekstra kopi.`
    );
  });

  app.append(
    h(
      'header',
      { class: 'libhead' },
      h('div', { class: 'wordmark' }, 'Bokverkstaden'),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '18px' } },
        h('span', { class: 'muted', style: { fontSize: '18px' } }, state.version ? `Versjon ${state.version}` : ''),
        h('button', { class: 'btn', onClick: showHelp }, icon('help'), 'Hjelp')
      )
    ),
    h(
      'main',
      { class: 'library' },
      state.update
        ? h(
            'button',
            { class: 'banner', onClick: () => showUpdate(state.update) },
            h('span', { style: { display: 'flex', alignItems: 'center', gap: '14px' } }, icon('download', 28, '#1E4D3F'), 'Ein ny versjon av Bokverkstaden er klar.'),
            h('b', { style: { color: '#1E4D3F' } }, 'Sjå kva som er nytt')
          )
        : null,
      h(
        'div',
        { class: 'lib-title-row' },
        h('h1', {}, 'Mine bøker'),
        h(
          'div',
          { class: 'actions' },
          h('button', { class: 'btn primary big', onClick: newBook }, icon('plus', 26, 'currentColor', 2.4), 'Ny bok'),
          h('button', { class: 'btn big', onClick: () => importInto(null) }, icon('file', 26), 'Hent inn ei Word- eller Markdown-fil')
        )
      ),
      h(
        'div',
        { class: 'shelf' },
        state.books.map((b) =>
          h(
            'button',
            { class: 'bookcard', onClick: () => openBook(b.id) },
            coverMini(b.tittel, b.forfattar, b.farge),
            h(
              'span',
              { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
              h('span', { class: 'name' }, b.tittel || 'Utan tittel'),
              h('span', { class: 'muted', style: { fontSize: '18px' } }, [b.sider ? `${b.sider} sider. ` : '', b.endra ? `Sist endra ${fmtDate(b.endra)}.` : ''].join(''))
            )
          )
        ),
        h(
          'button',
          { class: 'bookcard', onClick: newBook },
          h('span', { class: 'newtile' }, icon('plus', 56, 'currentColor', 1.6), 'Start ei ny bok'),
          h('span', { class: 'muted', style: { fontSize: '18px' } }, 'Skriv frå botnen av, eller hent inn ei fil du har.')
        )
      ),
      h(
        'section',
        { class: 'panel safe' },
        icon('shield', 44, '#1E4D3F', 1.8),
        h('div', { class: 'txt' }, h('span', { style: { fontWeight: 700, fontSize: '22px' } }, 'Bøkene dine er trygge'), status),
        h(
          'div',
          { class: 'actions' },
          h('button', { class: 'btn', onClick: showVersions }, 'Vis eldre utgåver'),
          h('button', { class: 'btn quiet', onClick: () => api.openFolder(null) }, icon('folder'), 'Opne mappa')
        )
      )
    )
  );
}

function newBook() {
  let t;
  let a;
  modal({
    title: 'Ny bok',
    content: h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '16px' } },
      h('label', { class: 'field' }, h('span', {}, 'Kva skal boka heite?'), (t = h('input', { type: 'text', placeholder: 'Tittel' }))),
      h('label', { class: 'field' }, h('span', {}, 'Namnet ditt slik det skal stå på boka'), (a = h('input', { type: 'text' })))
    ),
    actions: [
      {
        label: 'Lag boka',
        primary: true,
        onClick: async () => {
          if (!t.value.trim()) {
            toast('Skriv ein tittel først.', true);
            return true;
          }
          try {
            const id = await api.create({ tittel: t.value.trim(), forfattar: a.value.trim() });
            await openBook(id, 'skriv');
          } catch (e) {
            toast(e.message, true);
          }
        }
      },
      { label: 'Avbryt' }
    ]
  });
  // Bruk forfattarnamnet frå førre bok som forslag.
  const prev = state.books.find((b) => b.forfattar);
  if (prev) a.value = prev.forfattar;
}

async function importInto(id) {
  await flush();
  try {
    const r = await api.importFile(id);
    if (!r) return;
    toast(r.added === 1 ? 'Henta inn 1 kapittel.' : `Henta inn ${r.added} kapittel.`);
    if (id) {
      await reloadBook();
      state.chapter = state.book.chapters.length - r.added;
      render();
    } else await openBook(r.id, 'skriv');
  } catch (e) {
    toast(e.message, true);
  }
}

async function showVersions() {
  if (!state.books.length) return toast('Du har ingen bøker enno.');
  let sel;
  const list = h('div', { class: 'versions' });
  const fill = async () => {
    clear(list);
    const vs = await api.versions(sel.value);
    if (!vs.length) list.append(h('p', { class: 'muted' }, 'Ingen eldre utgåver enno. Dei blir laga automatisk medan du skriv.'));
    for (const v of vs.slice(0, 80))
      list.append(
        h(
          'div',
          { class: 'version' },
          h('span', {}, fmtDate(v.date)),
          h(
            'button',
            {
              class: 'btn quiet',
              onClick: async () => {
                const ok = await confirmBox({
                  title: 'Hente fram denne utgåva?',
                  text: `Boka blir sett tilbake slik ho var ${fmtDate(v.date)}. Slik ho er no, blir teken vare på som ei eiga utgåve, så du kan angre.`,
                  okLabel: 'Hent fram'
                });
                if (!ok) return;
                try {
                  await api.restore(sel.value, v.name);
                  toast('Den eldre utgåva er henta fram.');
                  document.querySelectorAll('.veil').forEach((x) => x.remove());
                  loadBooks();
                } catch (e) {
                  toast(e.message, true);
                }
              }
            },
            'Hent fram'
          )
        )
      );
  };
  modal({
    title: 'Eldre utgåver',
    content: h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'Bok'),
        (sel = h(
          'select',
          { onChange: fill },
          state.books.map((b) => h('option', { value: b.id }, b.tittel))
        ))
      ),
      list
    ),
    actions: [{ label: 'Lukk' }]
  });
  fill();
}

function showHelp() {
  modal({
    title: 'Hjelp',
    content: h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
      h('p', { style: { margin: 0 } }, 'Ei bok blir laga i fire steg: ', h('b', {}, 'Skriv'), ', ', h('b', {}, 'Utforming'), ', ', h('b', {}, 'Omslag'), ' og ', h('b', {}, 'Lag bok'), '. Alt blir lagra av seg sjølv medan du skriv.'),
      h('p', { style: { margin: 0 } }, 'Stavefeil blir strekte under med raudt. Klikk på ordet for å sjå forslag, eller høgreklikk.'),
      h('p', { class: 'muted', style: { margin: 0 } }, `Bokverkstaden versjon ${state.version}`)
    ),
    actions: [
      {
        label: 'Sjå etter oppdatering',
        primary: true,
        onClick: async () => {
          await checkUpdate(true);
        }
      },
      { label: 'Lukk' }
    ]
  });
}

// ---------- skriv ----------

function imgPrefix() {
  return `bokbilete://bok/${encodeURIComponent(state.book.id)}/`;
}

function renderWrite() {
  const book = state.book;
  if (!book.chapters.length) {
    app.append(
      h(
        'div',
        { class: 'work' },
        h(
          'div',
          { class: 'main' },
          h('div', { class: 'panel empty' }, h('p', {}, 'Boka har ingen kapittel enno.'), h('button', { class: 'btn primary big', onClick: addChapter }, icon('plus'), 'Lag det første kapitlet'))
        )
      )
    );
    return;
  }
  state.chapter = Math.min(state.chapter, book.chapters.length - 1);
  const ch = book.chapters[state.chapter];
  const { title, body } = splitTitle(ch.md);

  // Kapittelliste
  const side = h(
    'aside',
    { class: 'side', 'aria-label': 'Kapittel' },
    h('h2', {}, 'Kapittel'),
    h(
      'div',
      { class: 'chapters' },
      book.chapters.map((c, i) => [
        h(
          'button',
          {
            class: 'chap' + (i === state.chapter ? ' on' : ''),
            'aria-current': i === state.chapter ? 'true' : null,
            onClick: async () => {
              if (i === state.chapter) return;
              await flush();
              state.chapter = i;
              go('skriv');
            }
          },
          h('span', { class: 'n' }, String(i + 1)),
          h('span', {}, c.title || 'Utan tittel')
        ),
        i === state.chapter
          ? h(
              'div',
              { class: 'chap-tools' },
              h('button', { class: 'btn quiet', disabled: i === 0, onClick: () => moveChapter(-1), 'aria-label': 'Flytt kapitlet opp' }, icon('up', 20), 'Opp'),
              h('button', { class: 'btn quiet', disabled: i === book.chapters.length - 1, onClick: () => moveChapter(1), 'aria-label': 'Flytt kapitlet ned' }, icon('down', 20), 'Ned'),
              h('button', { class: 'btn quiet', onClick: deleteChapter }, icon('trash', 20), 'Slett')
            )
          : null
      ])
    ),
    h('button', { class: 'addchap', onClick: addChapter }, icon('plus', 22, 'currentColor', 2.4), 'Nytt kapittel'),
    h('button', { class: 'btn quiet', onClick: () => importInto(book.id) }, icon('file', 22), 'Hent inn kapittel frå fil')
  );

  // Verktøylinje
  const tools = {};
  const tool = (key, content, label, fn) => (tools[key] = h('button', { class: 'tool', onClick: fn, title: label }, ...content));
  const langSel = h(
    'select',
    {
      'aria-label': 'Språk for korrektur',
      onChange: async (e) => {
        await saveMeta({ spraak: e.target.value });
        if (editor) editor.view.dom.setAttribute('lang', e.target.value);
      }
    },
    SPRAAK.map((s) => h('option', { value: s.id, selected: book.meta.spraak === s.id }, s.namn))
  );
  const toolbar = h(
    'div',
    { class: 'toolbar', role: 'toolbar', 'aria-label': 'Skriveverktøy' },
    tool('h2', [h('span', { class: 'g' }, 'T'), 'Overskrift'], 'Overskrift inne i kapitlet', () => editor.chain().focus().toggleHeading({ level: 2 }).run()),
    tool('bold', [h('b', { style: { fontSize: '22px' } }, 'F'), 'Feit'], 'Feit skrift', () => editor.chain().focus().toggleBold().run()),
    tool('italic', [h('i', { class: 'g' }, 'K'), 'Kursiv'], 'Kursiv skrift', () => editor.chain().focus().toggleItalic().run()),
    tool('quote', [icon('quote', 22), 'Sitat'], 'Sitat', () => editor.chain().focus().toggleBlockquote().run()),
    tool('note', [icon('note', 22), 'Fotnote'], 'Set inn fotnote', insertFootnote),
    tool('image', [icon('image', 22), 'Bilete'], 'Set inn bilete', insertImage),
    tool('hr', [icon('separator', 22, 'currentColor', 3), 'Skilje'], 'Set inn eit skilje (* * *)', () => editor.chain().focus().setHorizontalRule().run()),
    h('span', { class: 'grow' }),
    h('button', { class: 'tool', onClick: () => editor.chain().focus().undo().run(), title: 'Angre' }, icon('undo', 22), 'Angre'),
    h('label', { class: 'field-inline' }, 'Korrektur', langSel)
  );

  const titleInput = h('input', { type: 'text', class: 'chap-title', value: title, placeholder: 'Tittel på kapitlet', 'aria-label': 'Tittel på kapitlet', spellcheck: 'true' });
  const edEl = h('div');
  const sheet = h('article', { class: 'sheet' }, h('div', { class: 'chap-label' }, `Kapittel ${state.chapter + 1}`), titleInput, edEl);
  const spellbar = h('div', { class: 'spellbar hidden', role: 'status' });
  const counter = h('div', { class: 'wordcount' });

  app.append(h('div', { class: 'work' }, side, h('section', { class: 'main' }, toolbar, sheet, spellbar, counter)));

  const chapterFile = ch.file;
  const doSave = async () => {
    const md = `# ${titleInput.value.trim() || 'Utan tittel'}\n\n${htmlToMd(editor.getHTML(), imgPrefix())}`;
    setSaving(true);
    try {
      await api.saveChapter(book.id, chapterFile, md);
      const c = book.chapters.find((x) => x.file === chapterFile);
      if (c) {
        c.md = md;
        c.title = titleInput.value.trim();
      }
    } catch (e) {
      toast('Kunne ikkje lagre: ' + e.message, true);
    }
    setSaving(false);
  };
  const saveSoon = debounce(doSave, 900);
  const markDirty = () => {
    pendingSave = () => saveSoon.flush();
    saveSoon();
  };

  const updateCount = () => {
    const here = wordCount(editor.getText());
    const total = book.chapters.reduce((s, c, i) => s + (i === state.chapter ? here : c.words || 0), 0);
    clear(counter).append(h('span', {}, `Kapittel ${state.chapter + 1} av ${book.chapters.length}. ${here.toLocaleString('nb-NO')} ord.`), h('span', {}, `Heile boka: ${total.toLocaleString('nb-NO')} ord${book.meta.sisteSidetal ? `, om lag ${book.meta.sisteSidetal} sider` : ''}.`));
  };

  const ignored = new Set();
  const checkSpelling = debounce(() => {
    if (!editor) return;
    const w = wordAtCursor(editor);
    if (!w || ignored.has(w.word.toLowerCase()) || !api.spell.misspelled(w.word)) {
      spellbar.classList.add('hidden');
      return;
    }
    const sugg = api.spell.suggestions(w.word).slice(0, 3);
    clear(spellbar).append(
      h('span', { class: 'q' }, 'Stavefeil? Du skreiv ', h('b', {}, w.word), sugg.length ? '. Meinte du:' : '. Eg har ingen forslag.')
    );
    sugg.forEach((s, i) =>
      spellbar.append(
        h(
          'button',
          {
            class: 'btn ' + (i === 0 ? 'primary' : ''),
            onClick: () => {
              editor.chain().focus().insertContentAt({ from: w.from, to: w.to }, s).run();
              spellbar.classList.add('hidden');
            }
          },
          `«${s}»`
        )
      )
    );
    spellbar.append(
      h(
        'button',
        {
          class: 'btn quiet',
          onClick: () => {
            ignored.add(w.word.toLowerCase());
            api.addWord(w.word).catch(() => {});
            spellbar.classList.add('hidden');
            editor.commands.focus();
          }
        },
        'Behald'
      )
    );
    spellbar.classList.remove('hidden');
  }, 1200);

  editor = createEditor({
    element: edEl,
    html: mdToHtml(body, imgPrefix()),
    lang: book.meta.spraak,
    onUpdate: () => {
      markDirty();
      updateCount();
      spellbar.classList.add('hidden');
      checkSpelling();
    },
    onSelection: () => {
      refreshTools();
      checkSpelling();
    },
    onFootnoteClick: (text, done) => editFootnote(text, done),
    onImageClick: (alt, done) => editImage(alt, done)
  });
  titleInput.addEventListener('input', () => {
    markDirty();
    const btn = side.querySelector('.chap.on span:last-child');
    if (btn) btn.textContent = titleInput.value || 'Utan tittel';
  });
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      editor.commands.focus('start');
    }
  });

  function refreshTools() {
    if (!editor) return;
    tools.h2.classList.toggle('on', editor.isActive('heading', { level: 2 }));
    tools.bold.classList.toggle('on', editor.isActive('bold'));
    tools.italic.classList.toggle('on', editor.isActive('italic'));
    tools.quote.classList.toggle('on', editor.isActive('blockquote'));
  }
  updateCount();
  if (!body.trim()) editor.commands.focus('end');
}

async function addChapter() {
  await flush();
  const title = await ask({ title: 'Nytt kapittel', label: 'Kva skal kapitlet heite?', value: `Kapittel ${state.book.chapters.length + 1}`, okLabel: 'Lag kapitlet' });
  if (title == null) return;
  try {
    const after = state.book.chapters[state.chapter] ? state.book.chapters[state.chapter].file : null;
    await api.addChapter(state.book.id, { title: title.trim() || 'Nytt kapittel', after });
    await reloadBook();
    state.chapter = Math.min(state.chapter + 1, state.book.chapters.length - 1);
    go('skriv');
  } catch (e) {
    toast(e.message, true);
  }
}

async function moveChapter(delta) {
  await flush();
  const ch = state.book.chapters[state.chapter];
  await api.moveChapter(state.book.id, ch.file, delta);
  await reloadBook();
  state.chapter += delta;
  go('skriv');
}

async function deleteChapter() {
  await flush();
  const ch = state.book.chapters[state.chapter];
  const ok = await confirmBox({
    title: 'Slette kapitlet?',
    text: `«${ch.title || 'Utan tittel'}» blir teke ut av boka. Ein kopi blir teken vare på under Eldre utgåver, så du kan hente det fram att.`,
    okLabel: 'Slett kapitlet'
  });
  if (!ok) return;
  if (editor) {
    editor.destroy();
    editor = null;
  }
  pendingSave = null;
  await api.deleteChapter(state.book.id, ch.file);
  await reloadBook();
  state.chapter = Math.max(0, state.chapter - 1);
  go('skriv');
}

function editFootnote(text, done) {
  let ta;
  modal({
    title: 'Fotnote',
    content: h('label', { class: 'field' }, h('span', {}, 'Teksten i fotnoten'), (ta = h('textarea', { rows: 4 }))),
    actions: [
      { label: 'Lagre', primary: true, onClick: () => done(ta.value.trim()) },
      { label: 'Fjern fotnoten', onClick: () => done(null) },
      { label: 'Avbryt' }
    ]
  });
  ta.value = text;
}

async function insertFootnote() {
  const text = await ask({ title: 'Ny fotnote', label: 'Kva skal stå i fotnoten?', multiline: true, okLabel: 'Set inn', hint: 'Fotnoten kjem nedst på same side i den trykte boka.' });
  if (!text || !text.trim()) return;
  editor.chain().focus().insertContent({ type: 'footnote', attrs: { text: text.trim() } }).run();
}

async function insertImage() {
  try {
    const rel = await api.chooseImage(state.book.id);
    if (!rel) return;
    const cap = await ask({ title: 'Bilettekst', label: 'Skriv ein tekst under biletet (kan stå tom)', okLabel: 'Set inn biletet' });
    editor
      .chain()
      .focus()
      .setImage({ src: imgPrefix() + rel.split('/').map(encodeURIComponent).join('/'), alt: (cap || '').trim() })
      .run();
  } catch (e) {
    toast(e.message, true);
  }
}

function editImage(alt, done) {
  let inp;
  modal({
    title: 'Biletet',
    content: h('label', { class: 'field' }, h('span', {}, 'Bilettekst'), (inp = h('input', { type: 'text' }))),
    actions: [
      { label: 'Lagre', primary: true, onClick: () => done(inp.value.trim()) },
      { label: 'Fjern biletet', onClick: () => done(null) },
      { label: 'Avbryt' }
    ]
  });
  inp.value = alt;
}

// ---------- utforming ----------

function renderLayout() {
  const meta = state.book.meta;
  const u = meta.utforming;
  const refresh = debounce(() => loadSpread(), 500);
  const setU = async (patch) => {
    await saveMeta({ utforming: patch });
    refresh();
  };
  let guides = true;

  const malar = h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
    MALAR.map((m) =>
      h(
        'button',
        {
          class: 'choice' + (u.mal === m.id ? ' on' : ''),
          'aria-pressed': u.mal === m.id ? 'true' : 'false',
          onClick: async (e) => {
            malar.querySelectorAll('.choice').forEach((x) => {
              x.classList.remove('on');
              x.setAttribute('aria-pressed', 'false');
            });
            e.currentTarget.classList.add('on');
            e.currentTarget.setAttribute('aria-pressed', 'true');
            u.mal = m.id;
            await setU({ mal: m.id });
          }
        },
        h('b', {}, m.namn),
        h('span', { class: 's' }, m.om)
      )
    )
  );

  const sizeVal = h('span', { class: 'v' }, `${String(u.skriftstorleik).replace('.', ',')} pt`);
  const changeSize = async (d) => {
    const v = Math.min(14, Math.max(9.5, Math.round((Number(u.skriftstorleik) + d) * 2) / 2));
    u.skriftstorleik = v;
    sizeVal.textContent = `${String(v).replace('.', ',')} pt`;
    await setU({ skriftstorleik: v });
  };

  const check = (label, key, invert = false) =>
    h(
      'label',
      { class: 'check' },
      h('input', {
        type: 'checkbox',
        checked: invert ? !u[key] : u[key] !== false,
        onChange: async (e) => {
          const v = invert ? !e.target.checked : e.target.checked;
          u[key] = v;
          await setU({ [key]: v });
        }
      }),
      label
    );

  const side = h(
    'aside',
    { class: 'side' },
    h('fieldset', { style: { border: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '10px' } }, h('legend', { style: { fontWeight: 700, fontSize: '22px', padding: 0, marginBottom: '10px' } }, 'Kva slags bok?'), malar),
    h(
      'label',
      { class: 'field' },
      h('span', {}, 'Storleik på boka'),
      h(
        'select',
        { onChange: (e) => setU({ storleik: e.target.value }) },
        TRIMS.map((t) => h('option', { value: t.id, selected: u.storleik === t.id }, t.label))
      )
    ),
    h(
      'div',
      { class: 'field', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('span', { style: { fontWeight: 700 } }, 'Storleik på teksten'),
      h(
        'div',
        { class: 'stepper' },
        h('button', { class: 'btn', 'aria-label': 'Mindre tekst', onClick: () => changeSize(-0.5) }, '−'),
        sizeVal,
        h('button', { class: 'btn', 'aria-label': 'Større tekst', onClick: () => changeSize(0.5) }, '+')
      )
    ),
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
      check('Nytt kapittel byrjar på høgre side', 'hogreside'),
      check('Innhaldsliste fremst i boka', 'innhald'),
      check('Skriv «kapittel 1, 2, 3» over titlane', 'kapittelnummer'),
      h(
        'label',
        { class: 'check' },
        h('input', {
          type: 'checkbox',
          checked: true,
          onChange: (e) => {
            guides = e.target.checked;
            document.querySelectorAll('.guide').forEach((g) => g.classList.toggle('hidden', !guides));
            legend.classList.toggle('hidden', !guides);
          }
        }),
        'Vis kantane for trykk'
      )
    ),
    h(
      'label',
      { class: 'field' },
      h('span', {}, 'Papir'),
      h(
        'select',
        { onChange: (e) => setU({ papir: e.target.value }) },
        h('option', { value: 'kvitt', selected: u.papir !== 'krem' }, 'Kvitt papir'),
        h('option', { value: 'krem', selected: u.papir === 'krem' }, 'Kremfarga papir')
      )
    )
  );

  const spreadBox = h('div', { class: 'spread-wrap' });
  const label = h('span', { class: 'lab' }, '');
  const prev = h('button', { class: 'btn', onClick: () => turn(-1) }, icon('back', 24, 'currentColor', 2.2), 'Førre');
  const next = h('button', { class: 'btn', onClick: () => turn(1) }, 'Neste', icon('next', 24, 'currentColor', 2.2));
  const legend = h(
    'div',
    { class: 'legend' },
    h('span', {}, h('span', { style: { width: '34px', borderTop: '2px dotted #2B6CB0', display: 'inline-block' } }), 'Teksten held seg innanfor'),
    h('span', { class: 'muted' }, 'Margen inn mot ryggen er breiare, så teksten ikkje forsvinn i bindet.')
  );

  app.append(h('div', { class: 'work' }, side, h('section', { class: 'main', style: { alignItems: 'center' } }, spreadBox, h('div', { class: 'pager' }, prev, label, next), legend)));

  let total = meta.sisteSidetal || 0;
  // Oppslag 0 = side 1 åleine (høgreside). Oppslag k = side 2k og 2k+1.
  function pagesOf(k) {
    return k === 0 ? [null, 1] : [2 * k, 2 * k + 1];
  }
  function turn(d) {
    const maxK = Math.floor((total || 1) / 2);
    state.spread = Math.max(0, Math.min(maxK, state.spread + d));
    loadSpread();
  }

  let seq = 0;
  async function loadSpread() {
    const my = ++seq;
    const [a, b] = pagesOf(state.spread);
    const veil = h('div', { class: 'busy-veil' }, h('span', { class: 'spinner' }), 'Set opp sidene …');
    spreadBox.append(veil);
    try {
      const r = await api.preview(state.book.id, a || b, b);
      if (my !== seq) return;
      total = r.pages;
      const maxK = Math.floor(total / 2);
      if (state.spread > maxK) {
        state.spread = maxK;
        return loadSpread();
      }
      const g = r.geometry;
      const pageEl = (p) => {
        if (!p || p > total) return h('div', { class: 'pg blank' });
        const img = r.images.find((x) => x.page === p);
        const el = h('div', { class: 'pg' }, h('img', { src: img && img.src, alt: `Side ${p}` }));
        // Tekstflata: speglvendt for venstre- og høgresider.
        const left = p % 2 === 0;
        const W = g.pageW;
        const H = g.pageH;
        const inner = g.margins.inside;
        const outer = g.margins.outside + g.bleed;
        const top = g.margins.top + g.bleed;
        const bottom = g.margins.bottom + g.bleed;
        const box = h('div', {
          class: 'guide text' + (guides ? '' : ' hidden'),
          style: {
            left: `${((left ? outer : inner) / W) * 100}%`,
            right: `${((left ? inner : outer) / W) * 100}%`,
            top: `${(top / H) * 100}%`,
            bottom: `${(bottom / H) * 100}%`
          }
        });
        el.append(box);
        if (g.bleed) {
          el.append(
            h('div', {
              class: 'guide trim' + (guides ? '' : ' hidden'),
              style: { left: left ? `${(g.bleed / W) * 100}%` : '0', right: left ? '0' : `${(g.bleed / W) * 100}%`, top: `${(g.bleed / H) * 100}%`, bottom: `${(g.bleed / H) * 100}%` }
            })
          );
        }
        return el;
      };
      clear(spreadBox).append(h('div', { class: 'spread' }, pageEl(a), pageEl(b)));
      const shown = [a, b].filter((p) => p && p <= total);
      label.innerHTML = '';
      label.append('Side ', h('b', {}, shown.join('–')), ` av ${total}`);
      prev.disabled = state.spread === 0;
      next.disabled = state.spread >= Math.floor(total / 2);
    } catch (e) {
      if (my !== seq) return;
      veil.remove();
      clear(spreadBox).append(h('div', { class: 'panel' }, h('b', {}, 'Klarte ikkje å vise sidene. '), e.message));
    }
  }
  loadSpread();
}

// ---------- omslag ----------

function renderCover() {
  const meta = state.book.meta;
  const o = meta.omslag;
  const view = h('div', { class: 'coverview' });
  const info = h('div', { class: 'panel', style: { maxWidth: '760px', width: '100%', fontSize: '18px', display: 'flex', flexDirection: 'column', gap: '6px' } });
  const refresh = debounce(() => loadCover(), 700);
  const field = (label, value, onSave, opts = {}) => {
    const el = opts.multiline ? h('textarea', { rows: 6, placeholder: opts.placeholder || '' }) : h('input', { type: 'text', placeholder: opts.placeholder || '' });
    el.value = value || '';
    const save = debounce(async () => {
      await onSave(el.value);
      refresh();
    }, 600);
    el.addEventListener('input', () => {
      pendingSave = () => save.flush();
      save();
    });
    return h('label', { class: 'field' }, h('span', {}, label), el);
  };

  const imgRow = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } });
  const fillImg = () => {
    const kids = [
      h('span', { style: { fontWeight: 700 } }, 'Bilete på framsida'),
      h(
        'button',
        {
          class: 'btn',
          onClick: async () => {
            const rel = await api.chooseImage(state.book.id).catch((e) => toast(e.message, true));
            if (!rel) return;
            await saveMeta({ omslag: { bilete: rel } });
            fillImg();
            refresh();
          }
        },
        icon('image'),
        state.book.meta.omslag.bilete ? 'Vel eit anna bilete' : 'Vel eit bilete'
      ),
      state.book.meta.omslag.bilete
        ? h(
            'button',
            {
              class: 'btn quiet',
              onClick: async () => {
                await saveMeta({ omslag: { bilete: '' } });
                fillImg();
                refresh();
              }
            },
            'Ta bort biletet'
          )
        : null
    ];
    clear(imgRow).append(...kids.filter(Boolean));
  };
  fillImg();

  const swatches = h(
    'div',
    { class: 'swatches' },
    FARGAR.map((f) =>
      h(
        'button',
        {
          class: 'swatch' + ((state.book.meta.omslag.farge || '#1E4D3F') === f.id ? ' on' : ''),
          'aria-pressed': (state.book.meta.omslag.farge || '#1E4D3F') === f.id ? 'true' : 'false',
          onClick: async (e) => {
            swatches.querySelectorAll('.swatch').forEach((x) => {
              x.classList.remove('on');
              x.setAttribute('aria-pressed', 'false');
            });
            e.currentTarget.classList.add('on');
            e.currentTarget.setAttribute('aria-pressed', 'true');
            await saveMeta({ omslag: { farge: f.id } });
            refresh();
          }
        },
        h('span', { class: 'dot', style: { background: f.id } }),
        f.namn
      )
    )
  );

  const side = h(
    'aside',
    { class: 'side' },
    field('Tittel', meta.tittel, (v) => saveMeta({ tittel: v.trim() || 'Utan tittel' }).then(() => (document.querySelector('.topbar .title').textContent = state.book.meta.tittel))),
    field('Undertittel (kan stå tom)', meta.undertittel, (v) => saveMeta({ undertittel: v.trim() })),
    field('Namnet ditt slik det skal stå på boka', meta.forfattar, (v) => saveMeta({ forfattar: v.trim() })),
    field('Tekst på baksida', o.baksidetekst, (v) => saveMeta({ omslag: { baksidetekst: v } }), { multiline: true, placeholder: 'Skriv nokre setningar om kva boka handlar om.' }),
    imgRow,
    h('fieldset', { style: { border: 'none', margin: 0, padding: 0 } }, h('legend', { style: { fontWeight: 700, padding: 0, marginBottom: '8px' } }, 'Farge på omslaget'), swatches),
    field('ISBN (kan stå tom)', meta.isbn, (v) => saveMeta({ isbn: v.trim() }), { placeholder: 'Får du frå Amazon eller Nasjonalbiblioteket' })
  );

  app.append(
    h(
      'div',
      { class: 'work' },
      side,
      h('section', { class: 'main', style: { alignItems: 'center' } }, view, h('div', { class: 'coverlabels' }, h('span', {}, 'Baksida'), h('span', {}, 'Ryggen'), h('span', {}, 'Framsida')), info)
    )
  );

  async function loadCover() {
    view.append(h('div', { class: 'busy-veil' }, h('span', { class: 'spinner' }), 'Lagar omslaget …'));
    try {
      const r = await api.cover(state.book.id);
      clear(view).append(h('img', { src: r.src, alt: 'Omslaget, med baksida, ryggen og framsida' }));
      const cm = (x) => (x * 2.54).toFixed(1).replace('.', ',');
      clear(info).append(
        h('span', {}, h('b', {}, `Ryggen blir ${cm(r.size.spine)} cm brei`), `, rekna ut frå ${r.pages} sider. Han blir rekna ut på nytt kvar gong boka endrar seg.`),
        h('span', { class: 'muted' }, r.size.spineText ? 'Fargen held fram 3 mm utanfor kanten, slik Amazon krev. Den delen blir skoren bort.' : 'Boka er for tynn til tekst på ryggen (Amazon krev over 79 sider). Fargen held fram 3 mm utanfor kanten.'),
        h('span', { class: 'muted' }, 'Nedst til høgre på baksida set Amazon inn strekkoden. Den plassen er halden fri.')
      );
    } catch (e) {
      clear(view).append(h('div', { class: 'panel' }, h('b', {}, 'Klarte ikkje å lage omslaget. '), e.message));
    }
  }
  loadCover();
}

// ---------- lag bok ----------

function renderMake() {
  const kinds = [
    { id: 'kdp', namn: 'Til trykk hos Amazon KDP', om: 'To PDF-filer: sjølve boka og omslaget, med dei kantane og margane Amazon krev.' },
    { id: 'epub', namn: 'E-bok (EPUB)', om: 'For lesebrett og nettbrett. Sidetala følgjer papirboka, så lesebrettet kan vise same side som i den trykte boka.' },
    { id: 'pdf', namn: 'PDF til skjerm', om: 'Til å sende på e-post eller lese på datamaskina.' }
  ];
  const checklist = h('div', { class: 'checklist' }, h('div', { class: 'checkrow' }, h('span', { class: 'spinner' }), 'Sjekkar boka …'));
  const action = h('div');
  const main = h(
    'main',
    { class: 'make' },
    h('h1', {}, 'Kva vil du lage?'),
    h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
      kinds.map((k) => {
        const lab = h(
          'label',
          { class: 'kind' + (state.exportKinds[k.id] ? ' on' : '') },
          h('input', {
            type: 'checkbox',
            checked: !!state.exportKinds[k.id],
            onChange: (e) => {
              state.exportKinds[k.id] = e.target.checked;
              lab.classList.toggle('on', e.target.checked);
              showButton();
            }
          }),
          h('span', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } }, h('span', { class: 't' }, k.namn), h('span', { class: 'muted' }, k.om))
        );
        return lab;
      })
    ),
    h('section', { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, h('h2', { style: { fontSize: '22px' } }, 'Bokverkstaden har sjekka boka'), checklist),
    action
  );
  app.append(main);

  function showButton() {
    const any = Object.values(state.exportKinds).some(Boolean);
    clear(action).append(h('button', { class: 'btn primary huge', disabled: !any, onClick: make }, icon('book', 30), 'Lag bøkene'));
  }
  showButton();

  api
    .preflight(state.book.id)
    .then((r) => {
      clear(checklist);
      for (const it of r.items)
        checklist.append(
          h(
            'div',
            { class: 'checkrow' + (it.ok ? '' : ' ' + (it.level || 'merk')) },
            it.ok ? icon('check', 28, '#1E4D3F', 2.4) : icon('warn', 28, '#8A5A00', 2.2),
            h('span', { style: { flex: '1 1 360px' } }, it.text)
          )
        );
    })
    .catch((e) => clear(checklist).append(h('div', { class: 'checkrow feil' }, icon('warn', 28, '#B3261E'), h('span', {}, e.message))));

  async function make() {
    const bar = h('div');
    const step = h('span', {}, 'Startar …');
    clear(action).append(h('div', { class: 'panel', style: { display: 'flex', alignItems: 'center', gap: '14px' } }, h('span', { class: 'spinner' }), step), bar);
    const off = api.on('build:step', (s) => (step.textContent = s + ' …'));
    try {
      const r = await api.exportBook(state.book.id, state.exportKinds);
      state.book.meta.sisteSidetal = r.pages || state.book.meta.sisteSidetal;
      clear(action).append(
        h(
          'section',
          { class: 'done', role: 'status' },
          h('span', { class: 't' }, 'Ferdig. Bøkene er laga.'),
          h('span', {}, `Du finn dei i mappa Dokument › Bokverkstaden › ${state.book.id} › Ferdige bøker.`),
          h(
            'div',
            { class: 'actions' },
            h('button', { class: 'btn primary big', onClick: () => api.openExports(state.book.id) }, icon('folder'), 'Opne mappa'),
            state.exportKinds.kdp ? h('button', { class: 'btn big', onClick: () => api.openKdp() }, 'Gå til Amazon KDP') : null,
            h('button', { class: 'btn plain big', onClick: showButton, style: { textDecoration: 'underline' } }, 'Lag på nytt')
          )
        )
      );
    } catch (e) {
      clear(action).append(h('div', { class: 'checkrow feil' }, icon('warn', 28, '#B3261E'), h('span', {}, 'Boka vart ikkje laga: ' + e.message)));
      setTimeout(showButton, 100);
    } finally {
      off();
    }
  }
}

// ---------- oppdatering ----------

async function checkUpdate(manual = false) {
  try {
    const info = await api.checkUpdate();
    if (info.available) {
      state.update = info;
      if (state.view === 'bibliotek') render();
      if (manual) showUpdate(info);
    } else if (manual) toast(`Du har den nyaste versjonen (${info.current}).`);
  } catch (e) {
    if (manual) toast('Fekk ikkje sjekka: ' + e.message, true);
  }
}

function showUpdate(info) {
  modal({
    title: 'Ein ny versjon er klar',
    content: (close) => {
      const box = h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
        h('span', { class: 'muted' }, `Du har versjon ${info.current}. Versjon ${info.version} er klar til å hentast.`),
        info.notes ? h('div', { style: { whiteSpace: 'pre-line' } }, h('b', {}, 'Nytt i denne versjonen'), '\n', info.notes.replace(/^#+\s*/gm, '').trim()) : null,
        h('span', { class: 'note' }, 'Boka di blir lagra. Bokverkstaden lukkar seg, hentar den nye versjonen og opnar seg att av seg sjølv.'),
        h(
          'div',
          { class: 'row' },
          h(
            'button',
            {
              class: 'btn primary big',
              onClick: async () => {
                const bar = h('div', { style: { width: '0%' } });
                clear(box).append(
                  h('span', { style: { fontSize: '24px' } }, `Hentar versjon ${info.version}`),
                  h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Framdrift' }, bar),
                  h('span', {}, 'Det tek om lag eitt minutt. Bokverkstaden startar på nytt av seg sjølv når han er ferdig.'),
                  h('span', { class: 'muted' }, 'Du treng ikkje gjere noko.')
                );
                const off = api.on('update:progress', (p) => (bar.style.width = p + '%'));
                try {
                  await flush();
                  await api.installUpdate(info);
                } catch (e) {
                  off();
                  close();
                  toast('Oppdateringa feila: ' + e.message, true);
                }
              }
            },
            'Oppdater no'
          ),
          h('button', { class: 'btn quiet big', onClick: close }, 'Seinare')
        )
      );
      return box;
    }
  });
}

api.on('update:available', (info) => {
  state.update = info;
  if (state.view === 'bibliotek') render();
});
api.on('ui:checkUpdate', () => checkUpdate(true));

// ---------- start ----------

(async function start() {
  try {
    state.version = await api.version();
  } catch (e) {
    /* */
  }
  await loadBooks();
  render();
})();
