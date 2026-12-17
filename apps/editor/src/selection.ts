import { LOCK_ATTR, attr, layoutFile, rootElement, sceneFile, slideFile, type DcElement, type HumanOp, type ProjectKind, type StyleSet } from '@dc/core';
import { canvasOf, display, parsed, sameSel, selKey, useStore, type Sel, type State } from './store';
import { editElement } from './editEngine';

export type { StyleSet };

/**
 * Multi-select helpers, shared by the canvas, slides and motion (`.design/multi-select.md`).
 * The selection is kept twice: `selected` is the whole set and `selection` is its
 * primary member (the last one clicked, the one the layer tree reveals). A single
 * selection is a set of one. Locked elements are never added to a marquee or to
 * Select all, and are left out of every batch operation.
 */

/** Replace the selection and its primary member in one write. */
export function setSelection(list: Sel[], primary?: Sel | null): void {
  const seen = new Set<string>();
  const unique = list.filter((x) => {
    const k = selKey(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const p = primary && unique.some((x) => sameSel(x, primary)) ? primary : (unique.at(-1) ?? null);
  useStore.setState({ selected: unique, selection: p });
}

export function clearSelection(): void {
  useStore.setState({ selected: [], selection: null });
}

export interface ClickMods {
  /** Shift: add to or drop from the set */
  shift?: boolean;
  /** ⌘ / Ctrl: toggle one member */
  meta?: boolean;
}

/**
 * A click on the stage. A modifier adds or drops one. A plain click selects just
 * that element; when it is part of a multi-selection, dragging it moves the
 * whole group instead (the runtime starts the group move on pointer-down and
 * suppresses the click when the pointer actually moved), so a plain click is
 * what collapses the selection to one.
 */
export function applySelect(file: string, tid: number | null, mods: ClickMods = {}): void {
  const st = useStore.getState();
  if (tid === null) {
    if (mods.shift || mods.meta) return;
    setSelection([{ kind: 'board', file }]);
    return;
  }
  const hit: Sel = { kind: 'el', file, tid };
  const list = st.selected;
  if (mods.shift || mods.meta) {
    const at = list.findIndex((x) => sameSel(x, hit));
    const next = at >= 0 ? list.filter((_, i) => i !== at) : [...list, hit];
    if (!next.length) return clearSelection();
    setSelection(next, at >= 0 ? next[next.length - 1] : hit);
    return;
  }
  setSelection([hit]);
}

/** A marquee's hits in one file: additive with Shift/⌘, otherwise they replace the set. */
export function applyMarquee(file: string, tids: number[], additive: boolean): void {
  const hits: Sel[] = tids.map((tid) => ({ kind: 'el', file, tid }));
  if (additive) {
    const list = [...useStore.getState().selected];
    for (const h of hits) if (!list.some((x) => sameSel(x, h))) list.push(h);
    if (!list.length) return;
    setSelection(list, hits.at(-1));
    return;
  }
  if (!hits.length) return setSelection([{ kind: 'board', file }]);
  setSelection(hits);
}

/** The element selections the batch commands see, in file order, locked ones left out. */
export function selectedElements(s: State = useStore.getState()): { file: string; tid: number; el: DcElement }[] {
  const out: { file: string; tid: number; el: DcElement }[] = [];
  for (const sel of s.selected) {
    if (sel.kind !== 'el') continue;
    const src = display(s, sel.file);
    const el = src ? parsed(src).elements[sel.tid] : undefined;
    if (el) out.push({ file: sel.file, tid: sel.tid, el });
  }
  return out;
}

/**
 * The one file a kind shows on its stage: the slide (or the layout being edited) of a deck, the scene
 * of a motion piece. A canvas shows a page of many artboards and the other kinds no element file, so
 * they have none.
 */
const STAGE_FILE: Record<ProjectKind, ((s: State) => string | null) | null> = {
  slides: (s) => (s.layout ? layoutFile(s.layout) : s.slide ? slideFile(s.slide) : null),
  motion: (s) => (s.motionView?.scene ? sceneFile(s.motionView.scene) : null),
  design: null,
  docs: null,
  dashboard: null,
  'design-system': null,
};

/** The file on stage in a deck or a motion piece, else null. */
export function stageFile(s: State): string | null {
  return (s.kind && STAGE_FILE[s.kind]?.(s)) || null;
}

/** The files Select all reaches: the artboard the selection is in, or the page / slide / scene on stage. */
function selectAllTargets(s: State): string[] {
  if (s.kind && STAGE_FILE[s.kind]) {
    const file = stageFile(s);
    return file ? [file] : [];
  }
  const c = canvasOf(s);
  const page = s.page || c.pages[0]?.id || '';
  const one = s.selection && (s.selection.kind === 'el' || s.selection.kind === 'board') ? s.selection.file : null;
  if (one && c.boards[one]) return [one];
  return c.order.filter((f) => c.boards[f] && !c.boards[f].hidden && (c.boards[f].page ?? c.pages[0]?.id ?? '') === page);
}

/** Select every unlocked top-level element of the current artboard, slide, scene or page (⌘A). */
export function selectAll(): void {
  const s = useStore.getState();
  const list: Sel[] = [];
  for (const file of selectAllTargets(s)) {
    const src = display(s, file);
    if (!src) continue;
    const doc = parsed(src);
    const root = rootElement(doc);
    if (!root) continue;
    for (const child of root.children) {
      if (child.kind !== 'el') continue;
      const el = doc.elements[child.tid];
      if (!el || el.tag === 'helmet' || el.tag === 'script' || el.tag === 'style') continue;
      if (attr(el, LOCK_ATTR) !== undefined) continue;
      list.push({ kind: 'el', file, tid: el.tid });
    }
  }
  if (list.length) setSelection(list);
}

/**
 * Apply the declarations a runtime measured (a group move, a nudge, a place, an
 * alignment, a distribution, a copied drag) to one file as one undo group. Slides
 * have no margins and their root needs no relative parent, so those are left out.
 */
export function applyStyleSets(file: string, sets: StyleSet[], group: number | undefined, slides: boolean): boolean {
  const src = display(useStore.getState(), file);
  const doc = src ? parsed(src) : null;
  const ops: HumanOp[] = [];
  for (const st of sets) {
    const set = { ...st.set };
    if (slides) delete set.margin;
    if (Object.keys(set).length) ops.push({ kind: 'styles', tid: st.tid, set });
    if (st.parentTid !== null && Object.keys(st.parentSet).length && (!slides || !!doc?.elements[st.parentTid]?.parent)) {
      ops.push({ kind: 'styles', tid: st.parentTid, set: st.parentSet });
    }
  }
  return ops.length ? editElement(file, ops, 'human', group) : false;
}
