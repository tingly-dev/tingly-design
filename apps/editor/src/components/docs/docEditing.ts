import type { Editor } from '@tiptap/react';

/**
 * Small operations on the open doc's ProseMirror editor: a code block with a starting text, revealing
 * a searched phrase. Pure helpers with no component state or store, shared by every Markdown surface.
 */

/** A code block with a language and a starting text, selected so typing replaces it. */
export function fence(e: Editor, language: string, text: string): void {
  e.chain().focus().insertContent({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }).run();
  const end = e.state.selection.to;
  e.commands.setTextSelection({ from: end - text.length, to: end });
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
