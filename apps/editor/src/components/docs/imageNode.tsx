import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { EditorContent, type Editor } from '@tiptap/react';
import { NodeSelection, type Transaction } from '@tiptap/pm/state';
import Image from '@tiptap/extension-image';

/**
 * Pictures in Markdown: the editor extension that draws each as a figure with its Markdown title as
 * caption, the node view behind it, the form that edits its caption and alt text, and the picker that
 * keeps one. Store-free: where a picture is drawn from (`resolve`) and where a new one is kept
 * (`ImageUpload`) are the surface's (`markdownSurface.tsx`), so a doc tab, a file opened on its own and
 * a host's value draw pictures the same way.
 */

/** Keep a picture the person brought and answer the address the Markdown writes for it. */
export type ImageUpload = (file: File) => Promise<string>;

export function pickImage(e: Editor, upload: ImageUpload, onError?: (message: string) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => void putPictures(e, [...(input.files ?? [])].slice(0, 1), upload, onError);
  input.click();
}

/** Pictures into the text: each kept by `upload` (a GIF as it is, so it stays animated) and written at the address it answers; the first goes to `pos` when given, else to the cursor. */
export async function putPictures(e: Editor, files: File[], upload: ImageUpload, onError?: (message: string) => void, pos?: number): Promise<void> {
  for (const [i, f] of files.entries()) {
    try {
      const src = await upload(f);
      const image = { type: 'image', attrs: { src, alt: f.name.replace(/\.[^.]*$/, '') } };
      const chain = e.chain().focus();
      (i === 0 && pos !== undefined ? chain.insertContentAt(pos, image) : chain.insertContent(image)).run();
    } catch (err) {
      onError?.((err as Error).message);
    }
  }
}

export interface DocImageOptions {
  /** the address a picture written as `src` is drawn from */
  resolve: (src: string) => string;
  HTMLAttributes: Record<string, unknown>;
  inline: boolean;
  allowBase64: boolean;
  resize: false;
}

export const DocImage = Image.extend<DocImageOptions>({
  addOptions() {
    return { ...(this.parent?.() as DocImageOptions), resolve: (src: string) => src };
  },
  renderHTML({ HTMLAttributes }) {
    return ['img', { ...HTMLAttributes, src: this.options.resolve(String(HTMLAttributes.src ?? '')), 'data-src': HTMLAttributes.src }];
  },
  addNodeView() {
    const resolve = this.options.resolve;
    return (props) => imageNodeView(props, resolve);
  },
  renderMarkdown(node) {
    const src = String(node.attrs?.src ?? '');
    const alt = String(node.attrs?.alt ?? '');
    const title = String(node.attrs?.title ?? '');
    if (!title) return `![${alt}](${src})`;
    // a caption holding a double quote is written with single quotes, which Markdown reads the same
    const quoted = title.includes('"') ? `'${title.replace(/'/g, "\\'")}'` : `"${title}"`;
    return `![${alt}](${src} ${quoted})`;
  },
});

/**
 * A picture in the tab, drawn as a figure: Markdown's image title is its caption, shown under it
 * (`.design/doc-image-caption.md`). The alt text stays the picture's own `alt` attribute, so a screen
 * reader and a picture that did not load still say what it is.
 *
 * Plain DOM rather than a React node view: a tab's content is set once it has loaded, inside an effect,
 * and TipTap draws a React node view with a `flushSync` from there, which React warns about.
 */
function imageNodeView(initial: { node: unknown }, resolve: (src: string) => string) {
  let node = initial.node as unknown as { type: unknown; attrs: Record<string, unknown> };
  const figure = document.createElement('figure');
  figure.className = 'docfig';
  const img = document.createElement('img');
  img.draggable = false;
  figure.appendChild(img);
  let caption: HTMLElement | null = null;
  const draw = () => {
    const src = String(node.attrs.src ?? '');
    img.src = resolve(src);
    img.alt = String(node.attrs.alt ?? '');
    img.dataset.src = src;
    const title = String(node.attrs.title ?? '');
    if (title) {
      if (!caption) figure.appendChild((caption = document.createElement('figcaption')));
      caption.textContent = title;
    } else if (caption) {
      caption.remove();
      caption = null;
    }
  };
  draw();
  return {
    dom: figure,
    update: (next: typeof node) => {
      if (next.type !== node.type) return false;
      node = next;
      draw();
      return true;
    },
    selectNode: () => figure.setAttribute('data-selected', ''),
    deselectNode: () => figure.removeAttribute('data-selected'),
  };
}

/**
 * The picture the form is open on, as the document knows it rather than as a DOM node: a tab read from disk
 * again (another writer, a linked page's state) rebuilds its figures, so the form follows the selection.
 * `pos` is where the picture starts now; `src` and its place among the pictures find it again after a reload,
 * when the selection has been put back to the top of the tab.
 */
interface ImageAnchor {
  pos: number;
  src: string;
  ordinal: number;
  count: number;
}

/** The selected picture's position, when the selection is a picture. */
function imageSelection(editor: Editor): number | null {
  const sel = editor.state.selection;
  return sel instanceof NodeSelection && sel.node.type.name === 'image' ? sel.from : null;
}

function picturesIn(editor: Editor): { pos: number; src: string }[] {
  const pictures: { pos: number; src: string }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'image') pictures.push({ pos, src: String(node.attrs.src ?? '') });
    return true;
  });
  return pictures;
}

function anchorAt(editor: Editor, pos: number): ImageAnchor {
  const pictures = picturesIn(editor);
  return {
    pos,
    src: String(editor.state.doc.nodeAt(pos)?.attrs.src ?? ''),
    ordinal: pictures.filter((p) => p.pos < pos).length,
    count: pictures.length,
  };
}

/**
 * Where the form's picture is after the tab was read from disk again: the one with its own source, or the same
 * place among the pictures when the source changed with it. A picture the reload removed is not found.
 */
function pictureAfterLoad(editor: Editor, anchor: ImageAnchor): number | null {
  const pictures = picturesIn(editor);
  const same = pictures.filter((p) => p.src === anchor.src);
  if (same.length === 1) return same[0].pos;
  if (same.length > 1) return same[Math.min(anchor.ordinal, same.length - 1)].pos;
  if (pictures.length === anchor.count && anchor.ordinal < pictures.length) return pictures[anchor.ordinal].pos;
  return null;
}

/**
 * The form opens beside a picture after a click or Enter: its caption (drawn under the picture as you type) and
 * its alt text (what a screen reader and a picture that did not load say). No new block and no
 * layout change: the picture stays where it is and the caption is part of its own block.
 */
export function EditorWithImageControls({ editor, extra, container }: { editor: Editor; extra?: (src: string) => ReactNode; container: () => HTMLElement }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<ImageAnchor | null>(null);
  const anchorRef = useRef<ImageAnchor | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const show = useCallback((next: ImageAnchor | null) => {
    anchorRef.current = next;
    setAnchor(next);
  }, []);
  const figureOf = (target: EventTarget) => target instanceof Element ? target.closest<HTMLElement>('.docfig') : null;
  const mouseDown = (ev: ReactMouseEvent) => {
    // The click selects the whole figure. Suppress the browser's text caret around the image.
    if (ev.button === 0 && figureOf(ev.target)) ev.preventDefault();
  };
  const click = (ev: ReactMouseEvent) => {
    const figure = figureOf(ev.target);
    // read-only text has nothing to edit about a picture
    if (!figure || !editor.isEditable) return;
    const pos = editor.view.posAtDOM(figure, 0);
    if (editor.state.doc.nodeAt(pos)?.type.name !== 'image') return;
    if (imageSelection(editor) !== pos) editor.commands.setNodeSelection(pos);
    editor.view.focus();
    show(anchorAt(editor, pos));
  };
  const openWithKeyboard = (ev: ReactKeyboardEvent) => {
    if (ev.key !== 'Enter' || ev.nativeEvent.isComposing || ev.defaultPrevented || !editor.isEditable) return;
    const pos = imageSelection(editor);
    if (pos === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    show(anchorAt(editor, pos));
    requestAnimationFrame(() => form.current?.querySelector('input')?.focus());
  };
  const open = anchor !== null;
  useEffect(() => {
    if (!open) return;
    // The tab was read from disk again: the reload put the selection back to the top, so give the picture its
    // own selection back rather than closing. A transaction the person made (another picture picked, text
    // placed, the picture removed) is still theirs: that closes the form as it always did.
    const sync = (transaction: Transaction) => {
      const a = anchorRef.current;
      if (!a) return;
      if (transaction.getMeta('dc-load')) {
        const pos = pictureAfterLoad(editor, a);
        if (pos === null) return show(null);
        show({ ...a, pos, src: String(editor.state.doc.nodeAt(pos)?.attrs.src ?? '') });
        if (imageSelection(editor) !== pos)
          editor.view.dispatch(
            editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)).setMeta('dc-load', true).setMeta('addToHistory', false),
          );
        return;
      }
      const pos = imageSelection(editor);
      if (pos === null) return show(null);
      const src = String((editor.state.selection as NodeSelection).node.attrs.src ?? '');
      // a person picked another picture: the form is about the one they clicked
      if (pos !== a.pos && src !== a.src) return show(null);
      show({ ...a, pos, src });
    };
    const onTransaction = (payload: { transaction: Transaction }) => sync(payload.transaction);
    const reposition = () => {
      if (anchorRef.current) setAnchor({ ...anchorRef.current });
    };
    const outside = (ev: Event) => {
      const a = anchorRef.current;
      const figure = a ? (editor.view.nodeDOM(a.pos) as HTMLElement | null) : null;
      if (ev.target instanceof Node && !figure?.contains(ev.target) && !form.current?.contains(ev.target)) show(null);
    };
    const focusOutside = (ev: FocusEvent) => {
      if (ev.target !== editor.view.dom) outside(ev);
    };
    const closeWithEscape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      show(null);
      // Keep Escape in the editor when it was used from a form field.
      if (form.current?.contains(ev.target as Node)) editor.view.focus();
    };
    editor.on('transaction', onTransaction);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', focusOutside);
    window.addEventListener('keydown', closeWithEscape, true);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      editor.off('transaction', onTransaction);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', focusOutside);
      window.removeEventListener('keydown', closeWithEscape, true);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open, editor, show]);
  const sel = editor.state.selection;
  const pos = imageSelection(editor);
  const dom = anchor && pos === anchor.pos ? (editor.view.nodeDOM(anchor.pos) as HTMLElement | null) : null;
  const content = <EditorContent editor={editor} onMouseDownCapture={mouseDown} onClick={click} onKeyDownCapture={openWithKeyboard} />;
  if (!dom || !(sel instanceof NodeSelection) || pos !== anchor?.pos) return <>{content}</>;
  const r = dom.getBoundingClientRect();
  if (r.bottom <= 0 || r.top >= innerHeight) return <>{content}</>;
  const below = r.bottom + 8;
  const more = extra?.(String(sel.node.attrs.src ?? ''));
  // the form is taller with more under it (a linked page: its source, whether it is current, the actions)
  const height = more ? 168 : 76;
  const set = (attrs: { title?: string | null; alt?: string | null }) => editor.chain().updateAttributes('image', attrs).run();
  // on the surface's portal container: the column around the page puts a containing block on `fixed` (a transform), which
  // would draw the form beside the page's own corner instead of beside the picture on screen
  const panel = createPortal(
    <div
      ref={form}
      className="docimgform"
      role="dialog"
      aria-label={t('docs.image.label')}
      style={{ left: Math.max(8, Math.min(r.left, innerWidth - 388)), top: below + height - 4 <= innerHeight ? below : Math.max(8, r.top - height) }}
      // the picture's own keys are its own: the field handles them, not the editor behind it
      onKeyDown={(ev) => ev.stopPropagation()}
    >
      <label>
        {t('docs.image.caption')}
        <input
          value={String(sel.node.attrs.title ?? '')}
          placeholder={t('docs.image.captionPlaceholder')}
          onChange={(ev) => set({ title: ev.currentTarget.value || null })}
        />
      </label>
      <label>
        {t('docs.image.alt')}
        <input value={String(sel.node.attrs.alt ?? '')} placeholder={t('docs.image.altPlaceholder')} onChange={(ev) => set({ alt: ev.currentTarget.value || null })} />
      </label>
      {more}
    </div>,
    container(),
  );
  return <>{content}{panel}</>;
}
