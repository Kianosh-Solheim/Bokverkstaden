// Bokverkstaden – grensesnittet.
import { h, clear, icon, toast, modal, ask, confirmBox, debounce, fmtDate } from './dom.js';
import { createEditor, wordAtCursor } from './editor.js';
import { mdToHtml, htmlToMd, splitTitle, wordCount } from './mdconv.js';
import { parseFrontmatter } from '../../src/core/markdown.js';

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
  const views = { skriv: renderWrite, omboka: renderAbout, utforming: renderLayout, omslag: renderCover, lagbok: renderMake };
  (views[state.view] || renderWrite)();
}

function topbar() {
  const steps = [
    ['skriv', 'Skriv'],
    ['omboka', 'Om boka'],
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
    h('div', { class: 'topright' }, save, zoomControl())
  );
}

// ---------- storleik på skjermen ----------

function zoomControl() {
  const val = h('span', { class: 'zoom-v' }, `${Math.round((state.zoom || 0.85) * 100)} %`);
  const step = async (d) => {
    try {
      state.zoom = await api.zoomStep(d);
    } catch (e) {
      /* */
    }
  };
  return h(
    'div',
    { class: 'zoom', role: 'group', 'aria-label': 'Storleik på skjermen' },
    h('span', { class: 'zoom-l' }, 'Storleik'),
    h('button', { class: 'btn quiet', 'aria-label': 'Mindre på skjermen', title: 'Mindre (⌘ −)', onClick: () => step(-1) }, '−'),
    val,
    h('button', { class: 'btn quiet', 'aria-label': 'Større på skjermen', title: 'Større (⌘ +)', onClick: () => step(1) }, '+')
  );
}

api.on('zoom:changed', (z) => {
  state.zoom = z;
  document.querySelectorAll('.zoom-v').forEach((el) => (el.textContent = `${Math.round(z * 100)} %`));
});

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
        zoomControl(),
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
          h('button', { class: 'btn big', onClick: () => importInto(null) }, icon('file', 26), 'Hent inn ei fil (Word, Markdown eller e-bok)')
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

function ranges(nums) {
  const out = [];
  let i = 0;
  while (i < nums.length) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(j > i ? `${nums[i]}–${nums[j]}` : String(nums[i]));
    i = j + 1;
  }
  return out.join(', ');
}

async function importInto(id) {
  await flush();
  let pv;
  try {
    pv = await api.importPreview(id);
  } catch (e) {
    return toast(e.message, true);
  }
  if (!pv) return;
  const skip = new Set();
  const chapters = pv.chapters;
  let useFront = true;

  // Kapittel som står to gonger
  const count = {};
  chapters.forEach((c) => (count[c.raw.toLowerCase()] = (count[c.raw.toLowerCase()] || 0) + 1));

  const byVia = {};
  chapters.forEach((c, i) => {
    const v = c.via || 'overskrift';
    (byVia[v] = byVia[v] || []).push(i + 1);
  });
  const viaText = (v) => (v === 'vanleg tekst' ? 'som ei vanleg linje i teksten («Kapittel …»)' : `som «${v}»`);

  const okBtn = h('button', { class: 'btn primary big' });
  const setCount = () => {
    const n = chapters.length - skip.size;
    okBtn.textContent = n === 1 ? 'Hent inn 1 kapittel' : `Hent inn ${n} kapittel`;
    okBtn.disabled = n === 0;
  };
  setCount();

  const list = h('div', { class: 'versions hidden', style: { maxHeight: '40vh' } });
  chapters.forEach((c, i) => {
    const dup = count[c.raw.toLowerCase()] > 1;
    list.append(
      h(
        'label',
        { class: 'check', style: { justifyContent: 'space-between', borderBottom: '1px solid #E4E9E6', padding: '4px 0' } },
        h(
          'span',
          { style: { display: 'flex', alignItems: 'center', gap: '12px' } },
          h('input', {
            type: 'checkbox',
            checked: true,
            onChange: (e) => {
              if (e.target.checked) skip.delete(i);
              else skip.add(i);
              setCount();
            }
          }),
          h('span', { class: 'muted', style: { minWidth: '36px' } }, String(i + 1)),
          h('span', {}, c.raw)
        ),
        h('span', { class: 'muted', style: { fontSize: '16px', whiteSpace: 'nowrap' } }, dup ? h('b', { style: { color: '#8A5A00' } }, 'Står to gonger. ') : null, `${c.words.toLocaleString('nb-NO')} ord`)
      )
    );
  });

  const f = pv.front;
  const frontBox = f
    ? h(
        'section',
        { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '16px 20px' } },
        h('b', {}, 'Tittelsidene før kapittel 1'),
        f.tittel ? h('span', {}, 'Tittel: ', h('b', {}, f.tittel)) : null,
        f.undertittel ? h('span', {}, 'Undertittel: ', f.undertittel) : null,
        f.forfattar ? h('span', {}, 'Forfattar: ', f.forfattar) : null,
        f.isbn ? h('span', {}, 'ISBN: ', f.isbn) : null,
        f.kolofon && f.kolofon.length ? h('span', {}, `Rettar og kontakt: ${f.kolofon.length} linjer`) : null,
        f.boker ? h('span', {}, `Liste over andre bøker: ${f.boker} bøker`) : null,
        f.forord ? h('span', {}, 'Forord: «', f.forord, '»') : null,
        h(
          'label',
          { class: 'check' },
          h('input', { type: 'checkbox', checked: true, onChange: (e) => (useFront = e.target.checked) }),
          'Bruk dette i boka (du kan endre det seinare under «Om boka»)'
        )
      )
    : null;

  const showAll = h(
    'button',
    {
      class: 'btn quiet',
      onClick: () => {
        list.classList.toggle('hidden');
        showAll.textContent = list.classList.contains('hidden') ? 'Vis alle kapitla og vel kva som skal med' : 'Gøym lista';
      }
    },
    'Vis alle kapitla og vel kva som skal med'
  );

  const dlg = modal({
    title: 'Dette fann Bokverkstaden',
    wide: true,
    content: (close) => {
      okBtn.onclick = async () => {
        okBtn.disabled = true;
        okBtn.textContent = 'Hentar inn …';
        try {
          const r = await api.importCommit(pv.token, { skip: [...skip], front: useFront });
          close();
          toast(r.added === 1 ? 'Henta inn 1 kapittel.' : `Henta inn ${r.added} kapittel.`);
          if (id) {
            await reloadBook();
            state.chapter = Math.max(0, state.book.chapters.length - r.added);
            render();
          } else await openBook(r.id, 'skriv');
        } catch (e) {
          toast(e.message, true);
          setCount();
        }
      };
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
        h('span', { class: 'muted', style: { fontSize: '18px' } }, pv.files.join(', ')),
        frontBox,
        h(
          'section',
          { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '16px 20px' } },
          h('b', {}, chapters.length === 1 ? 'Fann 1 kapittel' : `Fann ${chapters.length} kapittel`),
          Object.entries(byVia).map(([v, nums]) => h('span', {}, `Kapittel ${ranges(nums)} ${viaText(v)}`))
        ),
        pv.warnings.filter((w) => !/nummererer kapitla på nytt/.test(w)).map((w) => h('div', { class: 'checkrow merk', style: { flexWrap: 'nowrap' } }, icon('warn', 26, '#8A5A00', 2.2), h('span', { style: { flex: '1 1 auto' } }, w))),
        pv.warnings.length ? h('span', { class: 'muted', style: { fontSize: '18px' } }, 'Kapitla blir nummererte på nytt, 1, 2, 3 og vidare. Du kan ta bort eit kapittel som står to gonger i lista under.') : null,
        h('div', {}, showAll),
        list,
        h('div', { class: 'row' }, okBtn, h('button', { class: 'btn quiet big', onClick: close }, 'Avbryt'))
      );
    }
  });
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
      h('p', { style: { margin: 0 } }, 'Er alt for stort eller for lite på skjermen? Bruk «Storleik» øvst, eller trykk ⌘ og − eller ⌘ og +.'),
      zoomControl(),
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
  const fm = parseFrontmatter(ch.md);
  const fmBlock = fm.raw ? `---\n${fm.raw}\n---\n\n` : '';
  const { title, body } = splitTitle(fm.body);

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
          c.kind && c.kind !== 'kapittel' ? h('span', { class: 'n slag' }, c.kind === 'forord' ? 'Forord' : 'Etterord') : h('span', { class: 'n' }, String(chapterNumber(i))),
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
  const kindSel = h(
    'select',
    {
      'aria-label': 'Kva er dette?',
      onChange: async (e) => {
        await flush();
        try {
          const md = await api.setKind(book.id, ch.file, e.target.value);
          await reloadBook();
          go('skriv');
        } catch (err) {
          toast(err.message, true);
        }
      }
    },
    h('option', { value: 'kapittel', selected: (ch.kind || 'kapittel') === 'kapittel' }, 'Eit vanleg kapittel'),
    h('option', { value: 'forord', selected: ch.kind === 'forord' }, 'Forord (utan nummer, før kapittel 1)'),
    h('option', { value: 'etterord', selected: ch.kind === 'etterord' }, 'Etterord (utan nummer, til slutt)')
  );
  const sheet = h(
    'article',
    { class: 'sheet' },
    h('label', { class: 'kindsel' }, 'Dette er', kindSel),
    h('div', { class: 'chap-label' }, ch.kind && ch.kind !== 'kapittel' ? (ch.kind === 'forord' ? 'Forord' : 'Etterord') : `Kapittel ${chapterNumber(state.chapter)}`),
    titleInput,
    edEl
  );
  const spellbar = h('div', { class: 'spellbar hidden', role: 'status' });
  const counter = h('div', { class: 'wordcount' });

  app.append(h('div', { class: 'work' }, side, h('section', { class: 'main' }, toolbar, sheet, spellbar, counter)));

  const chapterFile = ch.file;
  const doSave = async () => {
    const md = `${fmBlock}# ${titleInput.value.trim() || 'Utan tittel'}\n\n${htmlToMd(editor.getHTML(), imgPrefix())}`;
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
  if (state.focusBlock != null) {
    const el = editor.view.dom.children[state.focusBlock];
    state.focusBlock = null;
    if (el) {
      setTimeout(() => {
        el.scrollIntoView({ block: 'center' });
        el.classList.add('treff');
        setTimeout(() => el.classList.remove('treff'), 2500);
        try {
          editor.chain().focus().setTextSelection(editor.view.posAtDOM(el, 0)).run();
        } catch (e) {
          /* */
        }
      }, 50);
    }
  } else if (!body.trim()) editor.commands.focus('end');
}

// Nummeret kapitlet får i boka (forord og etterord tel ikkje med).
function chapterNumber(i) {
  let n = 0;
  for (let k = 0; k <= i; k++) if ((state.book.chapters[k].kind || 'kapittel') === 'kapittel') n++;
  return n;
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

// ---------- om boka ----------

function renderAbout() {
  const meta = state.book.meta;
  const u = meta.utforming;
  const field = (label, value, onSave, opts = {}) => {
    const el = opts.multiline ? h('textarea', { rows: opts.rows || 6, placeholder: opts.placeholder || '' }) : h('input', { type: 'text', placeholder: opts.placeholder || '' });
    el.value = value || '';
    const save = debounce(() => onSave(el.value), 600);
    el.addEventListener('input', () => {
      pendingSave = () => save.flush();
      save();
    });
    return h('label', { class: 'field' }, h('span', {}, label, opts.help ? h('span', { class: 'help', style: { display: 'block' } }, opts.help) : null), el);
  };
  const year = meta.aar || new Date().getFullYear();
  const defaultKolofon = `© ${year} ${meta.forfattar || '[namnet ditt]'}\nAlle rettar tekne vare.`;

  const listInfo = h('span', { class: 'muted' }, 'Hentar lista …');
  const fillInfo = async () => {
    const a = await api.getAuthor();
    const n = (a.boker || []).filter((b) => b.tittel.toLowerCase() !== String(state.book.meta.tittel).toLowerCase()).length;
    clear(listInfo).append(n ? `${n} ${n === 1 ? 'bok' : 'bøker'} på lista.` : 'Lista er tom. Legg inn bøkene du har gitt ut, så kan dei stå i boka.');
  };
  fillInfo();

  app.append(
    h(
      'main',
      { class: 'form' },
      h('h1', {}, 'Om boka'),
      h(
        'section',
        { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '18px' } },
        field('Tittel', meta.tittel, (v) =>
          saveMeta({ tittel: v.trim() || 'Utan tittel' }).then(() => {
            const t = document.querySelector('.topbar .title');
            if (t) t.textContent = state.book.meta.tittel;
          })
        ),
        field('Undertittel (kan stå tom)', meta.undertittel, (v) => saveMeta({ undertittel: v.trim() })),
        h(
          'div',
          { class: 'two' },
          field('Namnet ditt slik det skal stå på boka', meta.forfattar, (v) => saveMeta({ forfattar: v.trim() })),
          field('Forlag (kan stå tomt)', meta.forlag, (v) => saveMeta({ forlag: v.trim() }))
        ),
        h(
          'div',
          { class: 'two' },
          field('ISBN (kan stå tomt)', meta.isbn, (v) => saveMeta({ isbn: v.trim() }), { placeholder: 'Får du frå Amazon eller Nasjonalbiblioteket' }),
          field('År boka kjem ut', meta.aar || String(year), (v) => saveMeta({ aar: v.trim() }))
        )
      ),
      h(
        'section',
        { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
        field('Sida bak tittelsida', meta.kolofon, (v) => saveMeta({ kolofon: v }), {
          multiline: true,
          rows: 7,
          placeholder: defaultKolofon,
          help: 'Her står ofte rettar, kontaktinformasjon og kven som har laga omslagsbiletet. Står feltet tomt, blir den grå teksten brukt. ISBN blir lagt til av seg sjølv.'
        })
      ),
      h(
        'section',
        { class: 'panel', style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
        h('h2', { style: { fontSize: '22px' } }, 'Andre bøker du har gitt ut'),
        h('p', { style: { margin: 0 } }, 'Lista er felles for alle bøkene dine. Denne boka blir ikkje teken med på si eiga liste.'),
        listInfo,
        h(
          'label',
          { class: 'field' },
          h('span', {}, 'Kvar skal lista stå?'),
          h(
            'select',
            { onChange: (e) => saveMeta({ utforming: { andreBoker: e.target.value } }) },
            h('option', { value: 'fremst', selected: (u.andreBoker || 'fremst') === 'fremst' }, 'Fremst i boka, før tittelsida'),
            h('option', { value: 'bakarst', selected: u.andreBoker === 'bakarst' }, 'Bakarst i boka'),
            h('option', { value: 'nei', selected: u.andreBoker === 'nei' }, 'Ikkje med i denne boka')
          )
        ),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onClick: () => editBookList().then(fillInfo) }, 'Endre lista'))
      ),
      h(
        'section',
        { style: { display: 'flex', justifyContent: 'flex-end' } },
        h(
          'button',
          {
            class: 'btn quiet',
            onClick: async () => {
              const ok = await confirmBox({
                title: 'Ta bort boka?',
                text: `«${meta.tittel}» blir flytta til mappa «.papirkorg» inne i Bokverkstaden-mappa. Ingenting blir sletta for godt.`,
                okLabel: 'Ta bort boka'
              });
              if (!ok) return;
              await flush();
              try {
                await api.removeBook(state.book.id);
                state.book = null;
                await go('bibliotek');
                loadBooks();
              } catch (e) {
                toast(e.message, true);
              }
            }
          },
          icon('trash', 20),
          'Ta bort denne boka'
        )
      )
    )
  );
}

async function editBookList() {
  const author = await api.getAuthor();
  const rows = (author.boker || []).map((b) => ({ ...b }));
  const list = h('div', { class: 'booklist' });
  const draw = () => {
    clear(list);
    if (!rows.length) list.append(h('p', { class: 'muted' }, 'Ingen bøker enno. Trykk «Legg til ei bok».'));
    rows.forEach((b, i) => {
      const inp = (key, ph) => {
        const el = h('input', { type: 'text', placeholder: ph, 'aria-label': ph });
        el.value = b[key] || '';
        el.addEventListener('input', () => (b[key] = el.value));
        return el;
      };
      list.append(
        h(
          'div',
          { class: 'bookrow' },
          inp('gruppe', 'Gruppe'),
          inp('tittel', 'Tittel'),
          inp('om', 'Til dømes «Roman, Samlaget»'),
          inp('aar', 'År'),
          h(
            'div',
            { class: 'tools' },
            h('button', { class: 'btn quiet', 'aria-label': 'Flytt opp', disabled: i === 0, onClick: () => { rows.splice(i - 1, 0, rows.splice(i, 1)[0]); draw(); } }, icon('up', 20)),
            h('button', { class: 'btn quiet', 'aria-label': 'Flytt ned', disabled: i === rows.length - 1, onClick: () => { rows.splice(i + 1, 0, rows.splice(i, 1)[0]); draw(); } }, icon('down', 20)),
            h('button', { class: 'btn quiet', 'aria-label': 'Ta bort', onClick: () => { rows.splice(i, 1); draw(); } }, icon('trash', 20))
          )
        )
      );
    });
  };
  draw();
  return new Promise((resolve) => {
    modal({
      title: 'Bøker du har gitt ut',
      wide: true,
      content: h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        h('p', { class: 'muted', style: { margin: 0, fontSize: '18px' } }, 'Gruppe er ei overskrift som «Romanar på norsk». Bøker med same gruppe blir samla.'),
        h('div', { class: 'bookhead' }, h('span', {}, 'Gruppe'), h('span', {}, 'Tittel'), h('span', {}, 'Om boka'), h('span', {}, 'År'), h('span', {})),
        list,
        h(
          'div',
          {},
          h(
            'button',
            {
              class: 'btn',
              onClick: () => {
                rows.push({ gruppe: rows.length ? rows[rows.length - 1].gruppe : '', tittel: '', om: '', aar: '' });
                draw();
                const last = list.querySelectorAll('.bookrow');
                if (last.length) last[last.length - 1].querySelectorAll('input')[1].focus();
              }
            },
            icon('plus'),
            'Legg til ei bok'
          )
        )
      ),
      actions: [
        {
          label: 'Lagre lista',
          primary: true,
          onClick: async () => {
            try {
              await api.saveAuthor({ ...author, boker: rows });
              toast('Lista er lagra.');
            } catch (e) {
              toast(e.message, true);
            }
          }
        },
        { label: 'Avbryt' }
      ],
      onClose: () => resolve()
    });
  });
}

// ---------- utforming ----------

function renderLayout() {
  const meta = state.book.meta;
  const u = meta.utforming;
  const refresh = debounce(() => loadSpread(), 500);
  const setU = async (patch) => {
    await saveMeta({ utforming: patch });
    if ((state.layoutMode || 'trykk') === 'trykk') refresh();
    else if ('forbokstav' in patch || 'kapittelnummer' in patch) go('utforming');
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

  const check = (label, key, def = true) =>
    h(
      'label',
      { class: 'check' },
      h('input', {
        type: 'checkbox',
        checked: u[key] == null ? def : !!u[key],
        onChange: async (e) => {
          const v = e.target.checked;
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
      check('Stor forbokstav i starten av kvart kapittel', 'forbokstav', false),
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

  // Retting: eit panel som tek plassen til innstillingane.
  const drawer = h('aside', { class: 'side drawer hidden', 'aria-label': 'Rett teksten' });
  let drawerEd = null;
  async function closeDrawer() {
    await flush();
    if (drawerEd) drawerEd.destroy();
    drawerEd = null;
    editor = null;
    drawer.classList.add('hidden');
    side.classList.remove('hidden');
    if (drawer.parentElement) drawer.parentElement.classList.remove('retting');
  }
  async function openDrawer(ci, bi) {
    if (drawerEd && drawerEd.ci === ci) return drawerEd.focusBlock(bi);
    await closeDrawer();
    clear(drawer);
    const host = h('div', { class: 'drawer-text' });
    drawer.append(
      h(
        'div',
        { class: 'drawer-head' },
        h('h2', {}, 'Rett teksten'),
        h('button', { class: 'btn quiet', onClick: closeDrawer }, 'Lukk')
      ),
      h('p', { class: 'muted', style: { margin: 0, fontSize: '18px' } }, 'Det du skriv her, blir lagra i boka med ein gong, og sidene blir sette opp på nytt.'),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn quiet', onClick: () => drawerEd && drawerEd.editor.chain().focus().toggleBold().run() }, h('b', {}, 'F'), 'Feit'),
        h('button', { class: 'btn quiet', onClick: () => drawerEd && drawerEd.editor.chain().focus().toggleItalic().run() }, h('i', {}, 'K'), 'Kursiv'),
        h('button', { class: 'btn quiet', onClick: () => drawerEd && drawerEd.editor.chain().focus().undo().run() }, icon('undo', 20), 'Angre'),
        h(
          'button',
          {
            class: 'btn quiet',
            onClick: async () => {
              await flush();
              state.chapter = ci;
              state.focusBlock = drawerEd ? drawerEd.currentBlock() : bi;
              go('skriv');
            }
          },
          'Opne i Skriv'
        )
      ),
      host
    );
    side.classList.add('hidden');
    drawer.classList.remove('hidden');
    if (drawer.parentElement) drawer.parentElement.classList.add('retting');
    drawerEd = mountChapterEditor({ host, ci, onSaved: () => refreshSoon() });
    drawerEd.focusBlock(bi);
  }
  const refreshSoon = debounce(() => loadSpread(true), 1500);

  // Faner: trykt bok eller e-bok.
  const mode = state.layoutMode || 'trykk';
  const tab = (id, text) =>
    h(
      'button',
      {
        class: 'step' + (mode === id ? ' on' : ''),
        'aria-pressed': mode === id ? 'true' : 'false',
        onClick: async () => {
          if (state.layoutMode === id) return;
          await flush();
          state.layoutMode = id;
          go('utforming');
        }
      },
      text
    );
  const tabs = h(
    'div',
    { class: 'tabs' },
    h('div', { class: 'steps' }, tab('trykk', 'Trykt bok'), tab('ebok', 'E-bok')),
    h('span', { class: 'muted', style: { fontSize: '18px' } }, mode === 'trykk' ? 'Klikk i teksten på ei side for å rette han.' : 'Slik ser boka ut på eit lesebrett. Du kan skrive rett i teksten.')
  );

  if (mode === 'ebok') {
    app.append(h('div', { class: 'work' }, side, h('section', { class: 'main', style: { alignItems: 'center' } }, tabs, renderEreader())));
    return;
  }

  app.append(h('div', { class: 'work' }, side, drawer, h('section', { class: 'main', style: { alignItems: 'center' } }, tabs, spreadBox, h('div', { class: 'pager' }, prev, label, next), legend)));

  let total = meta.sisteSidetal || 0;
  let marks = [];
  // Oppslag 0 = side 1 åleine (høgreside). Oppslag k = side 2k og 2k+1.
  function pagesOf(k) {
    return k === 0 ? [null, 1] : [2 * k, 2 * k + 1];
  }
  function turn(d) {
    const maxK = Math.floor((total || 1) / 2);
    state.spread = Math.max(0, Math.min(maxK, state.spread + d));
    loadSpread();
  }

  // Finn avsnittet som står der det vart klikka.
  function clickPage(p, ev, g) {
    const img = ev.currentTarget.querySelector('img');
    const rect = img.getBoundingClientRect();
    const yPt = ((ev.clientY - rect.top) / rect.height) * g.pageH * 72;
    let hit = null;
    for (const m of marks) if (m.p < p || (m.p === p && m.y <= yPt + 6)) hit = m;
    if (!hit || hit.chapter == null) {
      toast('Desse sidene blir laga av Bokverkstaden. Tittel, ISBN og liknande endrar du under «Om boka».');
      return;
    }
    openDrawer(hit.chapter, hit.block);
  }

  let seq = 0;
  async function loadSpread(quiet = false) {
    const my = ++seq;
    const [a, b] = pagesOf(state.spread);
    const veil = h('div', { class: 'busy-veil' + (quiet ? ' quiet' : '') }, h('span', { class: 'spinner' }), quiet ? 'Oppdaterer sidene …' : 'Set opp sidene …');
    spreadBox.append(veil);
    try {
      const r = await api.preview(state.book.id, a || b, b);
      if (my !== seq) return;
      total = r.pages;
      marks = (r.marks || []).sort((x, y) => x.i - y.i);
      const maxK = Math.floor(total / 2);
      if (state.spread > maxK) {
        state.spread = maxK;
        return loadSpread();
      }
      const g = r.geometry;
      const pageEl = (p) => {
        if (!p || p > total) return h('div', { class: 'pg blank' });
        const img = r.images.find((x) => x.page === p);
        const el = h('button', { class: 'pg', title: 'Klikk for å rette teksten her', 'aria-label': `Side ${p}. Klikk for å rette teksten.`, onClick: (ev) => clickPage(p, ev, g) }, h('img', { src: img && img.src, alt: '' }));
        // Tekstflata: speglvendt for venstre- og høgresider.
        const left = p % 2 === 0;
        const W = g.pageW;
        const H = g.pageH;
        const inner = g.margins.inside;
        const outer = g.margins.outside + g.bleed;
        const top = g.margins.top + g.bleed;
        const bottom = g.margins.bottom + g.bleed;
        el.append(
          h('span', {
            class: 'guide text' + (guides ? '' : ' hidden'),
            style: {
              left: `${((left ? outer : inner) / W) * 100}%`,
              right: `${((left ? inner : outer) / W) * 100}%`,
              top: `${(top / H) * 100}%`,
              bottom: `${(bottom / H) * 100}%`
            }
          })
        );
        if (g.bleed) {
          el.append(
            h('span', {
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

// E-boka: kapitlet som på eit lesebrett, der ein kan skrive rett i teksten.
function renderEreader() {
  const book = state.book;
  if (!book.chapters.length) return h('div', { class: 'panel empty' }, 'Boka har ingen kapittel enno.');
  state.ebokChapter = Math.min(state.ebokChapter || 0, book.chapters.length - 1);
  const ci = state.ebokChapter;
  const screen = h('div', { class: 'ereader-screen' + (book.meta.utforming.forbokstav ? ' med-forbokstav' : '') });
  const wrap = h('div', { class: 'ereader' }, screen);
  const sel = h(
    'select',
    {
      'aria-label': 'Kapittel',
      onChange: async (e) => {
        await flush();
        state.ebokChapter = Number(e.target.value);
        go('utforming');
      }
    },
    book.chapters.map((c, i) => h('option', { value: String(i), selected: i === ci }, labelFor(i) + ': ' + (c.title || 'Utan tittel')))
  );
  const step = async (d) => {
    await flush();
    state.ebokChapter = Math.max(0, Math.min(book.chapters.length - 1, ci + d));
    go('utforming');
  };
  const nav = h(
    'div',
    { class: 'pager' },
    h('button', { class: 'btn', disabled: ci === 0, onClick: () => step(-1) }, icon('back', 24, 'currentColor', 2.2), 'Førre kapittel'),
    sel,
    h('button', { class: 'btn', disabled: ci >= book.chapters.length - 1, onClick: () => step(1) }, 'Neste kapittel', icon('next', 24, 'currentColor', 2.2))
  );
  const box = h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '18px', width: '100%' } }, nav, wrap);
  setTimeout(() => {
    const k = book.chapters[ci].kind || 'kapittel';
    if (k === 'kapittel' && book.meta.utforming.kapittelnummer !== false) screen.prepend(h('div', { class: 'ereader-nr' }, `kapittel ${chapterNumber(ci)}`));
    const ed = mountChapterEditor({ host: screen, ci });
    if (state.focusBlock != null) {
      ed.focusBlock(state.focusBlock);
      state.focusBlock = null;
    }
  }, 0);
  return box;
}

function labelFor(i) {
  const k = state.book.chapters[i].kind || 'kapittel';
  return k === 'forord' ? 'Forord' : k === 'etterord' ? 'Etterord' : `Kapittel ${chapterNumber(i)}`;
}

// Eit skrivefelt for eitt kapittel, brukt i retting frå sidevisinga og i e-boka.
function mountChapterEditor({ host, ci, onSaved }) {
  const book = state.book;
  const ch = book.chapters[ci];
  const fm = parseFrontmatter(ch.md);
  const fmBlock = fm.raw ? `---\n${fm.raw}\n---\n\n` : '';
  const { title, body } = splitTitle(fm.body);
  const titleInput = h('input', { type: 'text', class: 'chap-title', value: title, 'aria-label': 'Tittel på kapitlet', spellcheck: 'true' });
  const edEl = h('div');
  host.append(titleInput, edEl);
  const file = ch.file;
  let ed;
  const doSave = async () => {
    const md = `${fmBlock}# ${titleInput.value.trim() || 'Utan tittel'}\n\n${htmlToMd(ed.getHTML(), imgPrefix())}`;
    setSaving(true);
    try {
      await api.saveChapter(book.id, file, md);
      const c = book.chapters.find((x) => x.file === file);
      if (c) {
        c.md = md;
        c.title = titleInput.value.trim();
      }
      if (onSaved) onSaved();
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
  ed = createEditor({
    element: edEl,
    html: mdToHtml(body, imgPrefix()),
    lang: book.meta.spraak,
    onUpdate: markDirty,
    onSelection: () => {},
    onFootnoteClick: (text, done) => editFootnote(text, done),
    onImageClick: (alt, done) => editImage(alt, done)
  });
  editor = ed;
  titleInput.addEventListener('input', markDirty);
  return {
    ci,
    editor: ed,
    focusBlock(bi) {
      if (bi == null || bi < 0) {
        titleInput.focus();
        titleInput.scrollIntoView({ block: 'center' });
        return;
      }
      const el = ed.view.dom.children[bi];
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      el.classList.add('treff');
      setTimeout(() => el.classList.remove('treff'), 2500);
      try {
        ed.chain().focus().setTextSelection(ed.view.posAtDOM(el, 0)).run();
      } catch (e) {
        ed.commands.focus();
      }
    },
    currentBlock() {
      const $f = ed.state.selection.$from;
      return $f.depth > 0 ? $f.index(0) : 0;
    },
    destroy() {
      ed.destroy();
    }
  };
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
    h('p', { class: 'muted', style: { margin: 0, fontSize: '18px' } }, 'Tittelen og namnet ditt endrar du under ', h('b', {}, 'Om boka'), '.'),
    field('Tekst på baksida', o.baksidetekst, (v) => saveMeta({ omslag: { baksidetekst: v } }), { multiline: true, placeholder: 'Skriv nokre setningar om kva boka handlar om.' }),
    imgRow,
    h('fieldset', { style: { border: 'none', margin: 0, padding: 0 } }, h('legend', { style: { fontWeight: 700, padding: 0, marginBottom: '8px' } }, 'Farge på omslaget'), swatches),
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
    state.zoom = await api.zoom();
  } catch (e) {
    /* */
  }
  await loadBooks();
  render();
})();
