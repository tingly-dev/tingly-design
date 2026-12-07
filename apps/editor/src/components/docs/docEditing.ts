import type { Editor } from '@tiptap/react';
import { isLinkedPicture } from '@dc/core';
import { api } from '../../api';
import { useStore } from '../../store';

/**
 * Small operations on the open doc's ProseMirror editor: a code block with a starting text, selecting
 * the top-level blocks a selection touches, serializing them back to Markdown, revealing a searched
 * phrase, and the address a picture written relative to the tab is drawn from. Pure helpers with no
 * component state; `DocEditor.tsx` imports them.
 */

/** A code block with a language and a starting text, selected so typing replaces it. */
export function fence(e: Editor, language: string, text: string): void {
  e.chain().focus().insertContent({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }).run();
  const end = e.state.selection.to;
  e.commands.setTextSelection({ from: end - text.length, to: end });
}

/** The top-level blocks a selection touches, as positions. */
export function blockRange(e: Editor): { from: number; to: number } {
  const { $from, $to } = e.state.selection;
  const from = $from.depth >= 1 ? $from.before(1) : $from.pos;
  const to = $to.depth >= 1 ? $to.after(1) : $to.pos;
  return { from, to };
}

export function sliceMarkdown(e: Editor, from: number, to: number): string {
  const json = { type: 'doc', content: e.state.doc.slice(from, to).content.toJSON() ?? [] };
  return e.markdown?.serialize(json) ?? '';
}

/** Select the words a search asked for and bring them into view; a phrase the Markdown split is tried one shorter word at a time. */
export function revealInEditor(e: Editor, needle: string): void {
  if (e.isDestroyed) return;
  const find = (n: string): number => {
    let found = -1;
    e.state.doc.descendants((node, pos) => {
      if (found >= 0) return false;
      if (node.isText) {
        const i = node.text!.toLowerCase().indexOf(n);
        if (i >= 0) {
          found = pos + i;
          return false;
        }
      }
      return true;
    });
    return found;
  };
  const lower = needle.trim().toLowerCase();
  if (!lower) return;
  let found = find(lower);
  let len = lower.length;
  if (found < 0) {
    const first = lower.split(/\s+/)[0];
    if (first.length >= 3) {
      found = find(first);
      len = first.length;
    }
  }
  if (found < 0) return;
  e.commands.setTextSelection({ from: found, to: found + len });
  e.commands.focus();
  requestAnimationFrame(() => {
    try {
      const node = e.view.domAtPos(found + 1).node;
      const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
      el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } catch {
      // the text moved between the search and the jump: the selection is enough
    }
  });
}

/** Show images written relative to the tab file from the project's raw files. */
export function imageSrc(src: string): string {
  const project = useStore.getState().project;
  if (!project || /^(https?:|data:|blob:)/.test(src)) return src;
  const rel = src.replace(/^\.\.\//, '').replace(/^\.\//, 'tabs/');
  // a linked page's picture is drawn again when its copy is replaced: the address carries the revision
  return api.rawBase(project) + rel + (isLinkedPicture(rel) ? `?v=${useStore.getState().assetRev}` : '');
}
