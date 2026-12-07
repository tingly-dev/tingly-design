import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { EditorContent, type Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import Image from '@tiptap/extension-image';
import { isLinkedPicture } from '@dc/core';
import { api } from '../../api';
import { toast, useStore } from '../../store';
import { LinkedPanel } from '../panel/panes/LinkedPanel';
import { imageSrc } from './docEditing';

/**
 * Pictures in a doc tab: the editor extension that draws each as a figure with its Markdown title as
 * caption, the node view behind it, the form that edits its caption and alt text, and the picker that
 * uploads one. `DocEditor.tsx` registers `ProjectImage` and draws `EditorWithImageControls`; its paste
 * and drop handlers use `putPictures`.
 */

export function pickImage(e: Editor): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => void putPictures(e, [...(input.files ?? [])].slice(0, 1));
  input.click();
}

/** Pictures into the tab: each kept in uploads/ (a GIF as it is, so it stays animated) and written relative to the tab file; the first goes to `pos` when given, else to the cursor. */
export async function putPictures(e: Editor, files: File[], pos?: number): Promise<void> {
  const project = useStore.getState().project;
  if (!project) return;
  for (const [i, f] of files.entries()) {
    try {
      const up = await api.upload(project, f, 'uploads');
      // the tab file is tabs/<id>.md: images are written relative to it
      const image = { type: 'image', attrs: { src: '../' + up.path, alt: f.name.replace(/\.[^.]*$/, '') } };
      const chain = e.chain().focus();
      (i === 0 && pos !== undefined ? chain.insertContentAt(pos, image) : chain.insertContent(image)).run();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }
}

export const ProjectImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    return ['img', { ...HTMLAttributes, src: imageSrc(String(HTMLAttributes.src ?? '')), 'data-src': HTMLAttributes.src }];
  },
  addNodeView() {
    return imageNodeView;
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
function imageNodeView(initial: { node: { type: unknown; attrs: Record<string, unknown> } }) {
  let node = initial.node as unknown as { type: unknown; attrs: Record<string, unknown> };
  const figure = document.createElement('figure');
  figure.className = 'docfig';
  const img = document.createElement('img');
  img.draggable = false;
  figure.appendChild(img);
  let caption: HTMLElement | null = null;
  const draw = () => {
    const src = String(node.attrs.src ?? '');
    img.src = imageSrc(src);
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
 * The form opens beside a picture after a click or Enter: its caption (drawn under the picture as you type) and
 * its alt text (what a screen reader and a picture that did not load say). No new block and no
 * layout change: the picture stays where it is and the caption is part of its own block.
 */
export function EditorWithImageControls({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);
  const selectedImage = useCallback(() => {
    const sel = editor.state.selection;
    return sel instanceof NodeSelection && sel.node.type.name === 'image' ? editor.view.nodeDOM(sel.from) : null;
  }, [editor]);
  const figureOf = (target: EventTarget) => target instanceof Element ? target.closest<HTMLElement>('.docfig') : null;
  const mouseDown = (ev: ReactMouseEvent) => {
    // The click selects the whole figure. Suppress the browser's text caret around the image.
    if (ev.button === 0 && figureOf(ev.target)) ev.preventDefault();
  };
  const click = (ev: ReactMouseEvent) => {
    const figure = figureOf(ev.target);
    if (!figure) return;
    if (selectedImage() !== figure) {
      const pos = editor.view.posAtDOM(figure, 0);
      if (editor.state.doc.nodeAt(pos)?.type.name !== 'image') return;
      editor.commands.setNodeSelection(pos);
    }
    editor.view.focus();
    setAnchor(figure);
  };
  const openWithKeyboard = (ev: ReactKeyboardEvent) => {
    if (ev.key !== 'Enter' || ev.nativeEvent.isComposing || ev.defaultPrevented) return;
    const image = selectedImage();
    if (!(image instanceof HTMLElement)) return;
    ev.preventDefault();
    ev.stopPropagation();
    setAnchor(image);
    requestAnimationFrame(() => form.current?.querySelector('input')?.focus());
  };
  useEffect(() => {
    if (!anchor) return;
    const sync = () => {
      if (selectedImage() === anchor) force((n) => n + 1);
      else setAnchor(null);
    };
    const outside = (ev: Event) => {
      if (ev.target instanceof Node && !anchor.contains(ev.target) && !form.current?.contains(ev.target)) setAnchor(null);
    };
    const focusOutside = (ev: FocusEvent) => {
      if (ev.target !== editor.view.dom) outside(ev);
    };
    const closeWithEscape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      setAnchor(null);
      // Keep Escape in the editor when it was used from a form field.
      if (form.current?.contains(ev.target as Node)) editor.view.focus();
    };
    editor.on('transaction', sync);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', focusOutside);
    window.addEventListener('keydown', closeWithEscape, true);
    window.addEventListener('scroll', sync, true);
    window.addEventListener('resize', sync);
    return () => {
      editor.off('transaction', sync);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', focusOutside);
      window.removeEventListener('keydown', closeWithEscape, true);
      window.removeEventListener('scroll', sync, true);
      window.removeEventListener('resize', sync);
    };
  }, [anchor, editor, selectedImage]);
  const sel = editor.state.selection;
  const dom = anchor;
  const content = <EditorContent editor={editor} onMouseDownCapture={mouseDown} onClick={click} onKeyDownCapture={openWithKeyboard} />;
  if (!dom || !(sel instanceof NodeSelection) || selectedImage() !== dom) return <>{content}</>;
  const r = dom.getBoundingClientRect();
  if (r.bottom <= 0 || r.top >= innerHeight) return <>{content}</>;
  const below = r.bottom + 8;
  const linkedPath = String(sel.node.attrs.src ?? '').replace(/^\.\.\//, '');
  // the form is taller when the picture is a linked page: its source, whether it is current, the actions
  const height = isLinkedPicture(linkedPath) ? 168 : 76;
  const set = (attrs: { title?: string | null; alt?: string | null }) => editor.chain().updateAttributes('image', attrs).run();
  // on document.body: the column around the page puts a containing block on `fixed` (a transform), which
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
      {isLinkedPicture(linkedPath) && <LinkedPanel path={linkedPath} compact />}
    </div>,
    document.body,
  );
  return <>{content}{panel}</>;
}
