import { DesignCopy, setCopyStyle } from './copy';
import { applyHumanOps, elementSource, type HumanOp, type Where } from './ops';
import { attr, parseDc } from './parse';

/**
 * Moving an element from one artboard's source into another's.
 *
 * The two files are written independently: the source loses the element (one
 * `remove` per tid), the target gains the same markup next to a sibling or
 * inside a container (one `insert`). A canvas drop also carries the element's
 * page position, so the markup arrives absolutely positioned at the same spot
 * on the page (`.design/element-move.md` §2).
 */

/** Where the element goes inside the target's root: the offset of its left/top from that root's padding box. */
export interface ElementPlacement {
  left: number;
  top: number;
  /** the CSS width that keeps the visual width it had (content-box) */
  width?: number;
}

/** The temporary attribute that finds the inserted elements again in the new source. Never reaches a file. */
export const MOVE_MARK = 'data-dc-move-mark';

/** The element's markup with `placement` applied (absolute, margin 0, width) and, during a move, a marker attribute. */
export function elementMoveHtml(source: string, tid: number, placement: ElementPlacement | null, document: Document, mark?: string): string {
  const html = elementSource(parseDc(source), tid);
  if (html === null) throw new Error(`element ${tid} is no longer in the design`);
  const copy = new DesignCopy(`<x-dc>${html}</x-dc>`, document);
  const el = copy.element(0);
  if (!el) throw new Error(`element ${tid} could not be read`);
  if (placement) {
    setCopyStyle(el, 'position', 'absolute');
    setCopyStyle(el, 'left', `${round(placement.left)}px`);
    setCopyStyle(el, 'top', `${round(placement.top)}px`);
    setCopyStyle(el, 'margin', '0');
    if (placement.width !== undefined) setCopyStyle(el, 'width', `${round(placement.width)}px`);
  }
  if (mark !== undefined) el.setAttribute(MOVE_MARK, mark);
  const out = copy.toSource();
  const inner = parseDc(out).inner;
  return out.slice(inner.start, inner.end);
}

/** A pixel value the file keeps short: whole or one decimal. */
function round(v: number): number {
  return Math.round(v * 10) / 10;
}

export interface CrossMove {
  /** the source artboard's source */
  from: string;
  /** the target artboard's source */
  to: string;
  /** the elements (in the source's tids) to take or copy, in the order they should land */
  tids: number[];
  /** where in the target: the root element's tid, or a sibling to go before/after */
  target: number;
  where: Where;
  /** canvas drops: absolute placement relative to the target root; tree drops: null, kept in the flow as written */
  placement?: ElementPlacement | null;
  /** the target root is position:static: make it relative so the placement is measured from it */
  relativeRoot?: boolean;
  /** move (the source loses them) or copy (the source keeps them) */
  cut?: boolean;
  document: Document;
  /** a summary for the journal; the default says how many elements went where */
  summary?: string;
}

/** The markup of these source elements with their placement and markers; call it once, then `insertElements` replays it. */
export function movedElementHtml(from: string, tids: number[], placement: ElementPlacement | null, document: Document): string {
  const nonce = `m${tids.join('-')}-${Math.random().toString(36).slice(2, 8)}`;
  return tids.map((tid, i) => elementMoveHtml(from, tid, placement, document, `${nonce}-${i}`)).join('');
}

/** Put markup made by `movedElementHtml` into a target source, and say the new elements' tids. */
export function insertElements(to: string, target: number, where: Where, html: string, document: Document, relativeRoot = false): { source: string; tids: number[] } {
  const ops: HumanOp[] = [];
  if (relativeRoot) ops.push({ kind: 'styles', tid: target, set: { position: 'relative' } });
  ops.push({ kind: 'insert', target, where, html });
  let next = applyHumanOps(to, ops, document).source;
  // find what was inserted by its marker, then take the marker off again: tids do not change between the two writes
  const inserted = parseDc(next).elements.filter((e) => attr(e, MOVE_MARK) !== undefined).map((e) => e.tid);
  if (inserted.length) next = applyHumanOps(next, inserted.map((tid) => ({ kind: 'attr' as const, tid, name: MOVE_MARK, value: null })), document).source;
  return { source: next, tids: inserted };
}

export interface CrossMoveResult {
  from: string;
  to: string;
  /** the inserted elements' tids in the new target source */
  tids: number[];
  changed: boolean;
  summary: string;
}

/** Move or copy elements from one artboard's source into another's. Both files come back; the caller writes them in one undo group. */
export function moveElementsAcross(opts: CrossMove): CrossMoveResult {
  const { from, to, tids, target, where, placement = null, relativeRoot = false, cut = true, document } = opts;
  if (!tids.length) return { from, to, tids: [], changed: false, summary: opts.summary ?? 'nothing moved' };
  const html = movedElementHtml(from, tids, placement, document);
  const inserted = insertElements(to, target, where, html, document, relativeRoot);
  let source = from;
  if (cut) source = applyHumanOps(from, tids.map((tid) => ({ kind: 'remove' as const, tid })), document).source;
  return {
    from: source,
    to: inserted.source,
    tids: inserted.tids,
    changed: source !== from || inserted.source !== to,
    summary: opts.summary ?? `${cut ? 'moved' : 'copied'} ${tids.length} element${tids.length === 1 ? '' : 's'}`,
  };
}
