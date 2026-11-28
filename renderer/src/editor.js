// Skrivefeltet: TipTap med dei få verktøya ei bok treng.
import { Editor, Node, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';

const Footnote = Node.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      text: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-footnote') || '',
        renderHTML: (a) => ({ 'data-footnote': a.text })
      }
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-footnote]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'fotnote', title: 'Fotnote: klikk for å endre' }), '*'];
  }
});

const BookImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent(),
      alt: { default: '' },
      title: { default: null }
    };
  }
});

export function createEditor({ element, html, lang, onUpdate, onSelection, onFootnoteClick, onImageClick }) {
  const editor = new Editor({
    element,
    content: html,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        code: false,
        codeBlock: false,
        link: false,
        underline: false
      }),
      BookImage.configure({ inline: false, allowBase64: false }),
      Footnote
    ],
    editorProps: {
      attributes: { spellcheck: 'true', lang: lang || 'nn', 'aria-label': 'Teksten i kapitlet' },
      handleClickOn(view, pos, node) {
        if (node.type.name === 'footnote') {
          onFootnoteClick(node.attrs.text, (text) => {
            const tr = view.state.tr;
            if (text == null) tr.delete(pos, pos + node.nodeSize);
            else tr.setNodeMarkup(pos, undefined, { ...node.attrs, text });
            view.dispatch(tr);
          });
          return true;
        }
        if (node.type.name === 'image') {
          onImageClick(node.attrs.alt || '', (alt) => {
            const tr = view.state.tr;
            if (alt == null) tr.delete(pos, pos + node.nodeSize);
            else tr.setNodeMarkup(pos, undefined, { ...node.attrs, alt });
            view.dispatch(tr);
          });
          return true;
        }
        return false;
      }
    },
    onUpdate: () => onUpdate(editor),
    onSelectionUpdate: () => onSelection(editor)
  });
  return editor;
}

// Finn ordet der markøren står: { word, from, to } eller null.
export function wordAtCursor(editor) {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const $from = selection.$from;
  const parent = $from.parent;
  if (!parent.isTextblock) return null;
  const text = parent.textBetween(0, parent.content.size, undefined, '￼');
  const off = $from.parentOffset;
  const isL = (c) => /[\p{L}'’-]/u.test(c);
  let a = off;
  let b = off;
  while (a > 0 && isL(text[a - 1])) a--;
  while (b < text.length && isL(text[b])) b++;
  let word = text.slice(a, b).replace(/^['’-]+|['’-]+$/g, '');
  if (word.length < 2) return null;
  const lead = text.slice(a, b).indexOf(word);
  const start = $from.start() + a + lead;
  return { word, from: start, to: start + word.length };
}
