import { clampSide, type CanvasJson } from '@dc/core';
import { display, type Selection, type State } from '../../store';
import { onPage } from './view';

/**
 * Tiny pure pieces of the canvas artboard: the frame's stretch limits, snap and edge names, the
 * escaping the PDF page builder uses, the files an artboard imports, and which boards a canvas export
 * targets. Nothing here touches an iframe, a message or a gesture; Board.tsx keeps all of that.
 */

const EMPTY: Record<string, string> = {};
const SNAP = 8;
/** What an artboard may be stretched to (a side, in px): the shared `SIZE_RANGE`, with a 40 px floor so a drag cannot collapse a frame. */
const MIN_SIDE = 40;
/** A side a stretch or scale gesture lands on. */
export const gestureSide = (n: number) => clampSide(n, MIN_SIDE);
export const snap = (v: number) => Math.round(v / SNAP) * SNAP;

export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export type Edge = 'n' | 'e' | 's' | 'w';
export const EDGES: Edge[] = ['n', 'e', 's', 'w'];

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** The artboard files whose source an artboard imports, for its frame's render message. */
export function boardImports(s: State, source: string | undefined): Record<string, string> {
  if (!source?.includes('<dc-import')) return EMPTY;
  const out: Record<string, string> = {};
  for (const f of Object.keys(s.files)) if (f.endsWith('.dc.html')) out[f] = display(s, f) ?? '';
  return out;
}

/** The artboard a request with no selection points at: the first visible, unlocked board on this page. */
export function promptBoard(c: CanvasJson, page: string): string | undefined {
  return c.order.find((f) => c.boards[f] && onPage(c, c.boards[f].page, page) && !c.boards[f].hidden && !c.boards[f].locked);
}

/** The boards an export on this page targets: every visible board, and the one it is about. */
export function exportTargets(c: CanvasJson, page: string, selection: Selection): { onThisPage: string[]; one: string | null } {
  const onThisPage = c.order.filter((f) => c.boards[f] && onPage(c, c.boards[f].page, page) && !c.boards[f].hidden);
  const sel = selection;
  const one = sel && (sel.kind === 'board' || sel.kind === 'el') && c.boards[sel.file] ? sel.file : onThisPage.length === 1 ? onThisPage[0] : null;
  return { onThisPage, one };
}
