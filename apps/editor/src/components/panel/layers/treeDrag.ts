import { portalContainer } from '../../../sdk/runtime';
import type React from 'react';
import { useEffect, useRef } from 'react';
import { LOCK_ATTR, attr, elementSource, isRepeated, pathTo, roleOf, rootElement, type CanvasJson, type DcDoc, type HumanOp, type Where } from '@dc/core';
import type { Sel, Selection } from '../../../store/selection';
import { t as tr } from '../../../i18n';
import type { TreeSelection } from './treeState';

/**
 * Dragging layer rows: moving one row or the ticked set between layers and artboards, the drop line
 * and drag tag painted straight on the DOM, Escape / blur cancelling, and the selection following the
 * drop. The tree supplies its open/tick state and box; `DragCtx` supplies the store reads and the
 * three edit actions. Registration and removal order, 4px threshold, 600ms hover-expand and the
 * click suppression are unchanged.
 */

export interface DragCtx {
  /** the store's current primary selection */
  getSelection(): Selection;
  /** a row key → the selection it addresses */
  selectionOf(key: string): Sel | null;
  /** the selection's own row key */
  keyOf(sel: Selection): string | null;
  /** the text the editor shows for a file */
  display(file: string): string | undefined;
  /** the canvas of the open project */
  canvas(): CanvasJson;
  parse(src: string): DcDoc;
  toast(text: string): void;
  /** select the element the drop landed on, leaving note typing */
  selectElement(file: string, tid: number): void;
  editElement(file: string, ops: HumanOp[], actor: 'human', group: number): boolean;
  newUndoGroup(): number;
  moveRows(from: string, tids: number[], to: string, target: number, where: Where, group: number): number[];
  /** move top-level canvas rows (notes and artboards) before another such row (null = the end) */
  moveCanvasRows(keys: string[], beforeKey: string | null, group: number): void;
}

export interface TreeDrag {
  down: (key: string, e: React.PointerEvent) => void;
  wasDrag: () => boolean;
  dragging: () => boolean;
}

/** The row being dropped on and where the dragged rows would land (`end` = the empty space under the last row). */
interface DropTarget {
  key: string;
  where: 'before' | 'after' | 'into' | 'end';
}

export function useTreeDrag(ctx: DragCtx, tree: TreeSelection, sel: Selection): TreeDrag {
  const { box, open, toggle, marked, setMarked } = tree;

  // ------------------------------------------------------------ dragging rows between layers and artboards
  // The drop line and the tag are painted straight on the DOM: a 500-row tree must not re-render on every pointer move.
  const dropRow = useRef<HTMLElement | null>(null);
  const tagEl = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{
    keys: string[];
    /** elements move between layers and artboards; a note or artboard row only reorders among its own kind */
    mode: 'el' | 'row';
    rowKind: 'note' | 'board' | null;
    start: { x: number; y: number };
    active: boolean;
    /** what makes this drag refuse, said once it has really started */
    blocked: boolean;
    drop: DropTarget | null;
    expandKey: string | null;
    expandTimer: ReturnType<typeof setTimeout> | null;
    onMove: (ev: PointerEvent) => void;
    onUp: () => void;
    onKey: (ev: KeyboardEvent) => void;
    onBlur: () => void;
  } | null>(null);
  /** A click that ends a drag is the drag's, not a selection. */
  const justDragged = useRef(false);
  const wasDrag = () => justDragged.current;

  const rowOrder = () => [...(box.current?.querySelectorAll<HTMLElement>('.lr[data-key]') ?? [])].map((r) => r.dataset.key!);

  /** Paint the insert line / container highlight on the row under the pointer, without a React render. */
  const paintDrop = (next: DropTarget | null) => {
    dropRow.current?.classList.remove('drop-before', 'drop-after', 'drop-into');
    dropRow.current = null;
    box.current?.classList.toggle('drop-end', next?.where === 'end');
    if (!next || next.where === 'end') return;
    const row = box.current?.querySelector<HTMLElement>(`.lr[data-key="${CSS.escape(next.key)}"]`) ?? null;
    if (!row) return;
    row.classList.add(`drop-${next.where}`);
    dropRow.current = row;
  };

  const moveTag = (x: number, y: number, count: number) => {
    if (!tagEl.current) {
      const el = document.createElement('div');
      el.className = 'drag-tag';
      portalContainer().appendChild(el);
      tagEl.current = el;
    }
    tagEl.current.textContent = tr('canvas.move.drag', { count });
    tagEl.current.style.left = `${x + 14}px`;
    tagEl.current.style.top = `${y + 14}px`;
  };

  const clearDragVisuals = () => {
    paintDrop(null);
    tagEl.current?.remove();
    tagEl.current = null;
  };

  // one parse of each artboard per drag: resolving a drop on a 500-row tree must not re-parse it on every move
  const docCache = useRef(new Map<string, DcDoc | null>());
  const docOf = (file: string): DcDoc | null => {
    const cache = docCache.current;
    if (!cache.has(file)) {
      const src = ctx.display(file);
      cache.set(file, src ? ctx.parse(src) : null);
    }
    return cache.get(file) ?? null;
  };
  const lockedAt = (file: string, doc: DcDoc, tid: number): boolean => {
    if (ctx.canvas().boards[file]?.locked) return true;
    let el: DcDoc['elements'][number] | null = doc.elements[tid];
    while (el) {
      if (attr(el, LOCK_ATTR) !== undefined) return true;
      el = el.parent;
    }
    return false;
  };

  /** The rows this drag would move: the ticked set when the pressed row is in it, otherwise just that one. */
  const dragSource = (key: string): string[] => {
    const base = marked.size && marked.has(key) ? new Set(marked) : new Set([key]);
    return rowOrder().filter((k) => base.has(k));
  };

  const startDrag = (key: string, e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,input')) return;
    const pressed = ctx.selectionOf(key);
    if (!pressed) return;
    const rowKind = pressed.kind === 'note' || pressed.kind === 'board' ? pressed.kind : null;
    const mode = pressed.kind === 'el' ? 'el' : 'row';
    const keys = dragSource(key).filter((k) => {
      const x = ctx.selectionOf(k);
      return mode === 'el' ? x?.kind === 'el' : !!rowKind && x?.kind === rowKind;
    });
    if (!keys.length) return;
    // no native text selection or drag from the row under the pointer
    e.preventDefault();
    docCache.current.clear();
    const c = ctx.canvas();
    const blocked = keys.some((k) => {
      const x = ctx.selectionOf(k);
      if (mode === 'row') {
        if (x?.kind === 'note') return !!c.notes[x.id]?.locked;
        return x?.kind !== 'board' || !!c.boards[x.file]?.locked || !!c.boards[x.file]?.hidden;
      }
      if (x?.kind !== 'el') return true;
      const doc = docOf(x.file);
      if (!doc?.elements[x.tid]?.parent) return true; // the artboard / slide root itself
      return lockedAt(x.file, doc, x.tid) || isRepeated(doc, x.tid);
    });
    const move = (ev: PointerEvent) => moveDrag(ev);
    const up = () => endDrag();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cancelDrag();
    };
    const onBlur = () => cancelDrag();
    drag.current = { keys, mode, rowKind, start: { x: e.clientX, y: e.clientY }, active: false, blocked, drop: null, expandKey: null, expandTimer: null, onMove: move, onUp: up, onKey, onBlur };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    // a lost pointer cancels the drop, as window blur does
    window.addEventListener('pointercancel', onBlur);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
  };

  /** What dropping on this row would do, or null when it refuses. */
  const resolveDrop = (row: HTMLElement, clientY: number): DropTarget | null => {
    const d = drag.current;
    if (!d) return null;
    const key = row.dataset.key;
    if (!key) return null;
    const target = ctx.selectionOf(key);
    if (!target) return null;
    const c = ctx.canvas();
    if (d.mode === 'row') {
      // notes and artboards keep two separate orders: a row only lands among its own kind
      if (target.kind !== d.rowKind) return null;
      if (d.keys.includes(key)) return null;
      if (target.kind === 'note' && c.notes[target.id]?.locked) return null;
      if (target.kind === 'board' && (c.boards[target.file]?.locked || c.boards[target.file]?.hidden)) return null;
      const r = row.getBoundingClientRect();
      return { key, where: clientY < r.top + r.height / 2 ? 'before' : 'after' };
    }
    if (target.kind === 'note') return null;
    if (target.kind === 'board') {
      const b = c.boards[target.file];
      if (!b || b.hidden || b.locked) return null;
      const doc = docOf(target.file);
      const root = doc ? rootElement(doc) : undefined;
      if (!root) return null;
      return { key, where: 'into' };
    }
    const doc = docOf(target.file);
    const el = doc?.elements[target.tid];
    if (!doc || !el) return null;
    if (c.boards[target.file]?.locked) return null;
    if (isRepeated(doc, target.tid)) return null;
    if (lockedAt(target.file, doc, target.tid)) return null;
    // dropping on the row being dragged, or inside it, does nothing
    for (const k of d.keys) {
      const from = ctx.selectionOf(k);
      if (from?.kind !== 'el') continue;
      if (from.file === target.file && (from.tid === target.tid || pathTo(doc, target.tid).includes(from.tid))) return null;
    }
    const r = row.getBoundingClientRect();
    const rel = (clientY - r.top) / Math.max(1, r.height);
    let where: DropTarget['where'] = rel < 1 / 3 ? 'before' : rel > 2 / 3 ? 'after' : 'into';
    if (where === 'into' && !containerOf(target.file, target.tid)) where = rel < 0.5 ? 'before' : 'after';
    return { key, where };
  };

  const containerOf = (file: string, tid: number): boolean => {
    const el = docOf(file)?.elements[tid];
    if (!el) return false;
    return ['Group', 'Row', 'Column', 'Grid', 'Condition', 'Repeating group', 'Table', 'Component'].includes(roleOf(el));
  };

  const moveDrag = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.active) {
      if (Math.hypot(ev.clientX - d.start.x, ev.clientY - d.start.y) < 4) return;
      d.active = true;
      if (d.blocked) {
        ctx.toast(tr('canvas.move.blocked'));
        endDrag();
        return;
      }
    }
    justDragged.current = true;
    moveTag(ev.clientX, ev.clientY, d.keys.length);
    const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const row = under?.closest<HTMLElement>('.lr[data-key]') ?? null;
    // a row dropped in the empty space under the last row goes to the end of its kind
    const next = row ? resolveDrop(row, ev.clientY) : d.mode === 'row' && under && box.current?.contains(under) ? { key: '', where: 'end' as const } : null;
    if (next?.key !== d.drop?.key || next?.where !== d.drop?.where) d.drop = next;
    paintDrop(next);
    // a render caused by this drag (selection, hover) would rewrite the row's class: paint once more after it
    requestAnimationFrame(() => paintDrop(drag.current?.drop ?? null));
    // a collapsed row being hovered opens, so what is inside can be a target too
    const expandable = row && row.getAttribute('aria-expanded') === 'false' ? row.dataset.key! : null;
    if (expandable !== d.expandKey) {
      if (d.expandTimer) clearTimeout(d.expandTimer);
      d.expandKey = expandable;
      d.expandTimer = expandable ? setTimeout(() => toggle(expandable), 600) : null;
    }
  };

  const finishDrag = (): typeof drag.current => {
    const d = drag.current;
    drag.current = null;
    if (d) {
      window.removeEventListener('pointermove', d.onMove);
      window.removeEventListener('pointerup', d.onUp);
      window.removeEventListener('pointercancel', d.onBlur);
      window.removeEventListener('keydown', d.onKey, true);
      window.removeEventListener('blur', d.onBlur);
      if (d.expandTimer) clearTimeout(d.expandTimer);
    }
    clearDragVisuals();
    return d;
  };

  const cancelDrag = () => {
    const d = finishDrag();
    if (d?.active) setTimeout(() => (justDragged.current = false), 0);
  };

  const endDrag = () => {
    const d = finishDrag();
    if (!d?.active) {
      justDragged.current = false;
      return;
    }
    // the click that follows the pointerup belongs to the drag
    setTimeout(() => (justDragged.current = false), 0);
    if (d.drop) void applyDrop(d.keys, d.drop, d.mode);
  };

  const applyDrop = async (keys: string[], target: DropTarget, mode: 'el' | 'row') => {
    // a note or artboard row reorders among its own kind; one edit, so one undo
    if (mode === 'row') {
      const group = ctx.newUndoGroup();
      ctx.moveCanvasRows(keys, target.where === 'end' ? null : target.key, group);
      return;
    }
    const dest = ctx.selectionOf(target.key);
    if (!dest || dest.kind === 'note') return;
    const group = ctx.newUndoGroup();
    const byFile = new Map<string, number[]>();
    for (const k of keys) {
      const x = ctx.selectionOf(k);
      if (x?.kind === 'el') byFile.set(x.file, [...(byFile.get(x.file) ?? []), x.tid]);
    }
    if (!byFile.size) return;
    const destFile = dest.file;
    let destTid: number | null;
    let where: Where;
    if (dest.kind === 'board') {
      const src = ctx.display(destFile);
      const root = src ? rootElement(ctx.parse(src)) : undefined;
      if (!root) return;
      destTid = root.tid;
      where = 'last';
    } else {
      destTid = dest.tid;
      where = target.where === 'before' || target.where === 'after' ? target.where : 'last';
    }
    // the source text of each moved element, to find it again once same-file tids shift
    const before = new Map<string, { slice: string | null; tid: number }[]>();
    for (const [file, tids] of byFile) {
      const src = ctx.display(file);
      const doc = src ? ctx.parse(src) : null;
      before.set(file, tids.map((tid) => ({ slice: doc ? elementSource(doc, tid) : null, tid })));
    }
    let selection: { file: string; tid: number } | null = null;
    for (const [file, tids] of [...byFile].sort((a, b) => Number(a[0] === destFile) - Number(b[0] === destFile))) {
      if (file === destFile) {
        // within one artboard: the existing moveTo, all in one edit
        const ordered = where === 'after' ? [...tids].reverse() : tids;
        if (ctx.editElement(file, ordered.map((tid) => ({ kind: 'moveTo' as const, tid, target: destTid!, where })), 'human', group) && !selection) {
          const src = ctx.display(file);
          const doc = src ? ctx.parse(src) : null;
          const first = before.get(file)?.[0]?.slice;
          const found = doc && first ? doc.elements.find((e) => src!.slice(e.range.start, e.range.end) === first)?.tid : undefined;
          if (found !== undefined) selection = { file, tid: found };
        }
      } else {
        const added = ctx.moveRows(file, tids, destFile, destTid!, where, group);
        if (added.length && !selection) selection = { file: destFile, tid: added[0] };
      }
    }
    docCache.current.clear();
    if (selection) ctx.selectElement(selection.file, selection.tid);
  };

  useEffect(() => {
    const here = ctx.keyOf(sel);
    setMarked((m) => (m.size && (!here || !m.has(here)) ? new Set() : m));
    if (!sel) return;
    const keys: string[] = [];
    if (sel.kind === 'el') {
      const src = ctx.display(sel.file);
      if (src) {
        keys.push(sel.file);
        const path = pathTo(ctx.parse(src), sel.tid);
        for (const tid of path.slice(0, -1)) keys.push(`${sel.file}#${tid}`);
      }
    }
    if (keys.length) tree.expand(keys);
    requestAnimationFrame(() => {
      const key = sel.kind === 'el' ? `${sel.file}#${sel.tid}` : sel.kind === 'board' ? sel.file : `note:${sel.id}`;
      box.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  }, [sel]);

  return { down: startDrag, wasDrag, dragging: () => !!drag.current?.active };
}
