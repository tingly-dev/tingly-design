/**
 * The shapes the artboard runtime's gestures keep while they are in flight. Types only: no state, no
 * DOM access, so `runtime.tsx` and the gesture helpers can share them.
 */

/** One element in a batch move: its box when the gesture started and the parent the new left/top are measured from. */
export interface MoveEntry {
  tid: number;
  el: HTMLElement;
  parent: HTMLElement;
  rect: DOMRect;
  abs: boolean;
  saved: { transform: string; transition: string };
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface Drag {
  tid: number;
  el: HTMLElement;
  parent: HTMLElement;
  start: { x: number; y: number };
  rect: DOMRect;
  /** the CSS width that keeps the element's visual width (content-box) */
  width: number;
  pointerId: number;
  /** the pointer went past the artboard: the editor draws and lands it (`.design/element-move.md`) */
  out: boolean;
  abs: boolean;
  axis: 'x' | 'y';
  /** the siblings a reorder can land between, measured once when the drag starts (a transform does not reflow them) */
  siblings: { el: HTMLElement; tid: number; rect: DOMRect }[];
  /** the parent's box at drag start, for the "left the parent" test */
  parentRect: DOMRect;
  active: boolean;
  mode: 'reorder' | 'out';
  drop: { target: number; where: 'before' | 'after' } | null;
  /** Alt held: the drag leaves a copy behind instead of moving (a drag out copies to another artboard) */
  alt: boolean;
  saved: { opacity: string; transform: string; transition: string; willChange: string };
}

export interface Resize {
  tid: number;
  el: HTMLElement;
  at: Handle;
  start: { x: number; y: number };
  rect: DOMRect;
  /** border + padding, when the element's width is its content box */
  extra: { w: number; h: number };
  abs: boolean;
  left: number;
  top: number;
  saved: { width: string; height: string; left: string; top: string; transition: string; transform: string; transformOrigin: string };
  /** the Scale tool: preview by transforming, post a factor */
  scale: boolean;
  active: boolean;
  w: number;
  h: number;
  kx: number;
  ky: number;
  anchor: { x: number; y: number };
  clamped: boolean;
  guides: { axis: 'x' | 'y'; at: number }[];
}
