import { planRetype, RetypeError, retypeKind } from '@dc/core';
import { post } from '../post';
import { docFor } from '../template';
import { BLUE } from './overlay';

/**
 * Retyping literal text on the stage: which elements may be typed into, which text run a point
 * lands on, entering edit mode, and committing (or cancelling) the edit. The runtime owns the edit
 * session (`editing`, the original text) and the render/queue behind a commit, and passes it as
 * `TextCtx`; this module builds the file and post messages exactly as before.
 */

export interface TextCtx {
  get source(): string;
  get editing(): HTMLElement | null;
  setEditing(el: HTMLElement | null): void;
  /** the element's innerText when the edit began */
  get original(): string;
  setOriginal(text: string): void;
  /** end the edit: Enter, Escape, a click elsewhere or leaving the element */
  commit(cancel?: boolean): void;
  /** draw the source again after a refused or cancelled edit */
  refresh(): void;
  /** a render that arrived while typing waits for the edit to end */
  flushPending(): void;
}

export function editableTids(source: string): Set<number> {
  const doc = docFor(source);
  return new Set(doc.elements.filter((e) => retypeKind(doc, e) !== null).map((e) => e.tid));
}

/** The text of the text node under a point, to find which run of a mixed paragraph was double-clicked. */
export function textUnder(x: number, y: number): string | undefined {
  const pos = (document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null }).caretPositionFromPoint?.(x, y);
  const node = pos?.offsetNode ?? document.caretRangeFromPoint?.(x, y)?.startContainer;
  return node?.nodeType === 3 ? node.textContent?.trim() || undefined : undefined;
}

export function beginText(ctx: TextCtx, el: HTMLElement): void {
  ctx.setEditing(el);
  ctx.setOriginal(el.innerText);
  try {
    el.contentEditable = 'plaintext-only';
  } catch {
    el.contentEditable = 'true';
  }
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.style.outline = `1.5px solid ${BLUE}`;
  el.style.outlineOffset = '1px';
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  el.addEventListener('blur', () => ctx.commit(), { once: true });
}

export function commitText(ctx: TextCtx, cancel = false): void {
  const el = ctx.editing;
  if (!el) return;
  // read the text while the element is still editable: the browser's own `white-space: pre-wrap`
  // is what keeps the line breaks in `innerText`, and it goes away with the attribute
  const text = el.innerText.replace(/\n$/, '');
  ctx.setEditing(null);
  el.contentEditable = 'inherit';
  el.style.outline = '';
  el.style.outlineOffset = '';
  const tid = Number(el.getAttribute('data-dc-tid'));
  const item = el.hasAttribute('data-dc-item') ? Number(el.getAttribute('data-dc-item')) : null;
  const doc = docFor(ctx.source);
  const mixed = !!doc.elements[tid] && retypeKind(doc, doc.elements[tid]) === 'mixed';
  let refused: RetypeError | null = null;
  if (!cancel && mixed && text !== ctx.original) {
    try {
      planRetype(doc, doc.elements[tid], ctx.original, text, item);
    } catch (e) {
      if (!(e instanceof RetypeError)) throw e;
      refused = e;
    }
  }
  if (refused) {
    post({ dc: 'noedit', tid, why: refused.code });
    ctx.refresh();
  } else if (!cancel && text !== ctx.original) post({ dc: 'text', tid, text, from: ctx.original, item });
  else ctx.refresh();
  ctx.flushPending();
}
