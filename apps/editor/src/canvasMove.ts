import { applyHumanOps, fillPictureSlot, insertElements, movedElementHtml, moveElementsAcross, noteElementHtml, parseDc, rootElement, type ElementPlacement, type HumanOp, type Where } from '@dc/core';
import { canvasOf, display, toast, useStore } from './store';
import { editCanvas, enqueueResult, inertDocument, newUndoGroup } from './editEngine';
import { measureRoot } from './components/canvas/frameBridge';
import { t } from './i18n';

/**
 * Moving elements from one artboard into another (`.design/element-move.md`).
 * The source loses them, the target gains them, and both writes share one undo
 * group. A canvas drop also carries the element's page position; a tree drop
 * lets the target's flow decide.
 */

interface AcrossOptions {
  from: string;
  to: string;
  tids: number[];
  /** where in the target source: the root's tid, or a sibling to go before/after */
  target: number;
  where: Where;
  placement: ElementPlacement | null;
  relativeRoot: boolean;
  cut: boolean;
  /** the undo group shared with the other files of one action */
  group?: number;
}

/** Write the two files (one group), returning the inserted tids in the optimistic target. */
function commitAcross(o: AcrossOptions): { from: string; to: string; tids: number[] } | null {
  const s = useStore.getState();
  const from = display(s, o.from);
  const to = display(s, o.to);
  if (from === undefined || to === undefined) return null;
  const document = inertDocument();
  let html: string;
  let next: { from: string; to: string; tids: number[]; changed: boolean; summary: string };
  try {
    html = movedElementHtml(from, o.tids, o.placement, document);
    next = moveElementsAcross({ from, to, tids: o.tids, target: o.target, where: o.where, placement: o.placement, relativeRoot: o.relativeRoot, cut: o.cut, document });
  } catch (e) {
    toast((e as Error).message, 'error');
    return null;
  }
  if (next.changed) {
    const group = o.group ?? newUndoGroup();
    const summary = `${next.summary} → ${o.to}`;
    enqueueResult(o.to, to, next.to, (src) => insertElements(src, o.target, o.where, html, document, o.relativeRoot).source, { actor: 'human', summary, group });
    if (o.cut) {
      const ops: HumanOp[] = o.tids.map((tid) => ({ kind: 'remove', tid }));
      enqueueResult(o.from, from, next.from, (src) => applyHumanOps(src, ops, document).source, { actor: 'human', summary, group });
    }
  }
  return { from: next.from, to: next.to, tids: next.tids };
}

/** The artboard under a page point, topmost first; skips the source, other pages, hidden artboards and unknown spots. */
export function boardAt(x: number, y: number, exclude: string): string | null {
  const s = useStore.getState();
  const c = canvasOf(s);
  let hit: string | null = null;
  for (const f of c.order) {
    const b = c.boards[f];
    if (!b || f === exclude || b.hidden) continue;
    const page = b.page ?? c.pages[0]?.id ?? '';
    if ((s.page || c.pages[0]?.id || '') !== page && b.page) continue;
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) hit = f;
  }
  return hit;
}

/** Where a page point lands inside the target artboard, measured from its root's padding box. */
async function placementIn(to: string, x: number, y: number, width?: number): Promise<{ placement: ElementPlacement; relativeRoot: boolean } | null> {
  const s = useStore.getState();
  const entry = canvasOf(s).boards[to];
  if (!entry) return null;
  const m = await measureRoot(to);
  return {
    placement: {
      left: x - (entry.x + m.rect.x + m.borderLeft) + m.scrollLeft,
      top: y - (entry.y + m.rect.y + m.borderTop) + m.scrollTop,
      width,
    },
    relativeRoot: m.position === 'static',
  };
}

function rootTidOf(file: string): number | null {
  const src = display(useStore.getState(), file);
  const root = src ? rootElement(parseDc(src)) : undefined;
  return root ? root.tid : null;
}

/** A canvas drop: keep the element's page position in the target artboard. */
export async function landOnBoard(from: string, tid: number, to: string, page: { x: number; y: number }, width: number, copy: boolean): Promise<void> {
  // an artboard's root is the artboard: moving it would empty its source (`root` says so)
  if (tid === rootTidOf(from)) return;
  const place = await placementIn(to, page.x, page.y, width);
  const target = rootTidOf(to);
  if (!place || target === null) return;
  const r = commitAcross({ from, to, tids: [tid], target, where: 'last', placement: place.placement, relativeRoot: place.relativeRoot, cut: !copy });
  if (r?.tids.length) useStore.setState({ selection: { kind: 'el', file: to, tid: r.tids[0] }, editingNote: null });
}

/**
 * A canvas-level item (a note, title, shape, line, arrow, pen or picture) dropped on an artboard:
 * the item becomes markup in the target file at the page spot it was dropped on, and `canvas.json`
 * loses it (Alt keeps it). Both writes share one undo group; the item is selected in its new artboard.
 */
export async function landNoteOnBoard(id: string, to: string, page: { x: number; y: number }, copy: boolean, pointer?: { x: number; y: number }): Promise<boolean> {
  const s = useStore.getState();
  const note = canvasOf(s).notes[id];
  if (!note) return false;
  // a picture let go over a picture slot fills the slot instead of landing beside it
  if (note.kind === 'image' && note.src && pointer) {
    const group = newUndoGroup();
    if (await fillSlotAt(to, pointer, note.src, note.alt ?? '', group)) {
      if (!copy) editCanvas((c) => void delete c.notes[id], `filled a picture slot in ${to}`, true, group);
      return true;
    }
  }
  const place = await placementIn(to, page.x, page.y);
  const target = rootTidOf(to);
  const to0 = display(useStore.getState(), to);
  if (!place || target === null || to0 === undefined) return false;
  const document = inertDocument();
  const html = noteElementHtml(note, place.placement, { mark: `note-${id}`, id });
  let next: { source: string; tids: number[] };
  try {
    next = insertElements(to0, target, 'last', html, document, place.relativeRoot);
  } catch (e) {
    toast((e as Error).message, 'error');
    return false;
  }
  if (!next.tids.length) return false;
  const group = newUndoGroup();
  const summary = `moved note → ${to}`;
  enqueueResult(to, to0, next.source, (src) => insertElements(src, target, 'last', html, document, place.relativeRoot).source, { actor: 'human', summary, group });
  if (!copy) editCanvas((c) => void delete c.notes[id], summary, true, group);
  useStore.setState({ selection: { kind: 'el', file: to, tid: next.tids[0] }, editingNote: null });
  return true;
}

/**
 * Fill the picture slot under a page point of an artboard with a picture already in the project
 * (.design/picture-slots.md). False when no slot that may take one is there, and nothing is written.
 */
export async function fillSlotAt(board: string, pointer: { x: number; y: number }, src: string, alt: string, group?: number): Promise<boolean> {
  const entry = canvasOf(useStore.getState()).boards[board];
  if (!entry || entry.locked) return false;
  const m = await measureRoot(board, { x: pointer.x - entry.x, y: pointer.y - entry.y });
  const before = display(useStore.getState(), board);
  if (m.slot === undefined || before === undefined) return false;
  const next = fillPictureSlot(before, m.slot, src, alt);
  if (next === null) return false;
  const tid = m.slot;
  enqueueResult(board, before, next, (cur) => fillPictureSlot(cur, tid, src, alt) ?? cur, { actor: 'human', summary: `picture slot filled with ${src}`, group: group ?? newUndoGroup() });
  useStore.setState({ selection: { kind: 'el', file: board, tid }, editingNote: null });
  return true;
}

/** The context menu / keyboard move: the same page position, for an element whose box the runtime measured. */
export async function moveSelectionToBoard(to: string): Promise<void> {
  const s = useStore.getState();
  const sel = s.selection;
  if (!sel || sel.kind !== 'el' || sel.file === to) return;
  const entry = canvasOf(s).boards[sel.file];
  const info = s.inspect;
  if (!entry || !info) return;
  const width = parseFloat(info.computed['width'] ?? '');
  await landOnBoard(sel.file, sel.tid, to, { x: entry.x + info.rect.x, y: entry.y + info.rect.y }, Number.isFinite(width) ? width : info.rect.w, false);
}

/** A layer-tree drop across artboards: structure decides, the element keeps its own styles. */
export function moveRowsToBoard(from: string, tids: number[], to: string, target: number, where: Where, group?: number): number[] {
  if (from === to) return [];
  const r = commitAcross({ from, to, tids, target, where, placement: null, relativeRoot: false, cut: true, group });
  return r?.tids ?? [];
}

/** The artboards this element may be moved to from the menu: the current page's, but its own. */
export function moveTargets(file: string): string[] {
  const s = useStore.getState();
  const c = canvasOf(s);
  const page = c.pages[0]?.id ?? '';
  return c.order.filter((f) => c.boards[f] && f !== file && !c.boards[f].hidden && (c.boards[f].page ?? page) === (s.page || page) && !c.boards[f].locked);
}

/** Open the "Move to artboard…" list at the selected element (the M key); false when there is nothing to offer. */
export function openMoveMenu(): boolean {
  const s = useStore.getState();
  const sel = s.selection;
  if (!sel || sel.kind !== 'el' || !s.inspect) return false;
  const entry = canvasOf(s).boards[sel.file];
  if (!entry) return false;
  // an artboard's root is the artboard itself: it is selected by clicking the artboard's blank area, not movable
  if (sel.tid === rootTidOf(sel.file)) {
    toast(t('canvas.move.root'), 'error');
    return true;
  }
  if (!moveTargets(sel.file).length) return false;
  const box = document.querySelector('.canvas')?.getBoundingClientRect();
  const x = (box?.left ?? 0) + s.view.x + (entry.x + s.inspect.rect.x + Math.min(Math.max(s.inspect.rect.w, 40), 260)) * s.view.zoom;
  const y = (box?.top ?? 0) + s.view.y + (entry.y + s.inspect.rect.y) * s.view.zoom;
  useStore.setState({ moveMenu: { x, y }, menu: null });
  return true;
}
