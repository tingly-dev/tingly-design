import type { Inspect, Mode } from '@dc/core';

/**
 * What is selected and what the inspector is showing: the selection set and its primary member, the
 * stage tool and mode, what the runtime measured, and the last content scale. The single-selection
 * subscription lives here too. The store passes its own get / set / subscribe as `SelectionCtx`, so
 * this module imports no module that comes back to `store.ts`; the timing and the trigger count of
 * the subscription are the same as before.
 */

/** One thing a person can select: an element, an artboard/slide, or a canvas note. */
export type Sel = { kind: 'el'; file: string; tid: number } | { kind: 'board'; file: string } | { kind: 'note'; id: string };

/**
 * The selection is the whole set (`selected`), and `selection` is its primary
 * member: the one the layer tree scrolls to and the one that carries the strong
 * handles. Most commands still read `selection`; a single selection is a set of
 * one, so a piece of code that sets `selection` and nothing else collapses the
 * set to that one (see the subscription below).
 */
export type Selection = Sel | null;

/** Two selections address the same thing. */
export function sameSel(a: Sel | null | undefined, b: Sel | null | undefined): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'el' && b.kind === 'el') return a.file === b.file && a.tid === b.tid;
  if (a.kind === 'board' && b.kind === 'board') return a.file === b.file;
  if (a.kind === 'note' && b.kind === 'note') return a.id === b.id;
  return false;
}

/** The key a selection is addressed by in the layer tree (`file#tid`, `file`, `note:id`). */
export function selKey(s: Sel): string {
  return s.kind === 'el' ? `${s.file}#${s.tid}` : s.kind === 'board' ? s.file : `note:${s.id}`;
}

/**
 * An element being dragged out of its artboard, or a canvas-level item (a note, title, shape, line,
 * arrow, pen or picture) being dragged toward one (`.design/element-move.md`): the editor draws a
 * shadow at `place` (page px), highlights `target`, and lands the element there on release.
 */
export interface MoveDrag {
  /** the source artboard; `''` when the item started on the canvas surface (`note` names it) */
  from: string;
  /** the canvas item's id in `canvas.json`; absent for an element dragged out of an artboard */
  note?: string;
  tid: number;
  /** the element's own box in artboard px */
  rect: { x: number; y: number; w: number; h: number };
  /** the CSS width the element keeps */
  width: number;
  /** pointer in page px */
  at: { x: number; y: number };
  /** where inside the element the pointer grabbed it, so that point stays under the pointer */
  grab: { x: number; y: number };
  /** where the element started, for the Shift axis constraint */
  origin: { x: number; y: number };
  /** the element's top-left in page px after the axis constraint */
  place: { x: number; y: number };
  target: string | null;
  /** the artboard under the pointer is locked: it shows, but the element cannot land there */
  targetLocked: boolean;
  /** Alt is held: the drag leaves the original and lands a copy */
  duplicate: boolean;
  /** Shift is held: the shadow and the landing stay on one axis */
  axisLock: boolean;
}

export type Tool = 'select' | 'hand' | 'text' | 'frame' | 'note' | 'draw' | 'rect' | 'oval' | 'line' | 'arrow' | 'scale';

export interface SelectionState {
  selection: Selection;
  /** every selected thing; `selection` is the primary (last clicked) member of it */
  selected: Sel[];
  tool: Tool;
  mode: Mode;
  /** what the runtime measured about the selected element */
  inspect: Inspect | null;
  /** the last content scale applied to a selection; the inspector shows its percentage */
  lastScale: { key: string; kx: number; ky: number } | null;
}

export function selectionInitial(): SelectionState {
  return { selection: null, selected: [], tool: 'select', mode: 'edit', inspect: null, lastScale: null };
}

export interface SelectionCtx {
  get(): SelectionState;
  set(patch: Partial<SelectionState>): void;
  subscribe(fn: (s: SelectionState, prev: SelectionState) => void): void;
}

/**
 * A single selection is a set of one: whenever a piece of code sets `selection`
 * alone (an older command, a paste, a new artboard), the set collapses to it.
 * The multi-select helpers (selection.ts) set both at once, so the primary is
 * already in the set and nothing changes here.
 */
export function watchSelection(ctx: SelectionCtx): void {
  ctx.subscribe((s, prev) => {
    if (s.selection === prev.selection) return;
    if (!s.selection) {
      if (s.selected.length) ctx.set({ selected: [] });
      return;
    }
    if (!s.selected.some((x) => sameSel(x, s.selection))) ctx.set({ selected: [s.selection] });
  });
}
