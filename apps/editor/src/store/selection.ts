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

export type Tool = 'select' | 'hand' | 'text' | 'frame' | 'section' | 'note' | 'draw' | 'rect' | 'oval' | 'line' | 'arrow' | 'scale';

export interface SelectionState {
  /** rendered instances per tid, per artboard (for "Repeating group · N items") */
  counts: Record<string, Record<number, number>>;
  /** layer-tree hover, mirrored as an outline inside the artboard */
  layerHover: { file: string; tid: number } | null;
  /** the form for what the selected element holds (a picture's source, a link's address, a card's parts), opened by a double-click or Enter; see expand.ts */
  expand: { file: string; tid: number; x: number; y: number; near?: string } | null;
  runtimeErrors: Record<string, string | null>;
  /** per artboard file, the hole names its runtime drew empty (the content table's missing values) */
  emptyHoles: Record<string, string[]>;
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
  return {
    counts: {},
    layerHover: null,
    expand: null,
    runtimeErrors: {},
    emptyHoles: {},
    selection: null, selected: [], tool: 'select', mode: 'edit', inspect: null, lastScale: null,
  };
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
