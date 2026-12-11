import {
  adaptSize,
  rootSize,
  elementSource,
  getStyle,
  isShape,
  isRepeated,
  newBoardSource,
  nextBoardPosition,
  rootElement,
  scaleContent,
  uniqueBoardName,
  uniqueNoteId,
  MAX_SCALE,
  MIN_SCALE,
  attr,
  type BoardEntry,
  type DcElement,
  type HumanOp,
  type NoteEntry,
  type ScaleAnchor,
} from '@dc/core';
import { canvasOf, display, parsed, slideIds, toast, useStore } from './store';
import { deleteBoard, deleteFile, edit, editCanvas, editElement, newUndoGroup } from './editEngine';
import { offerUndo, putFiles } from './undoRemove';
import { focusBoard, onPage } from './components/canvas/view';
import { getClip, setClip } from './clipboard';
import { copyPage, pastePage } from './pageClipboard';
import { insertHtml } from './insert';
import { deleteSlide, duplicateSlide, moveSlide } from './components/slides/slides';
import { deleteScene, duplicateScene } from './components/motion/motion';
import { sceneIdOf, slideIdOf } from '@dc/core';
import { currentLanguage, t } from './i18n';
import { locked, lockOf } from './layerFlags';
import { applyStyleSets, setSelection, selectedElements, clearSelection, type StyleSet } from './selection';

/**
 * Commands on the current selection, shared by the context menu, the
 * keyboard and the panels. Element commands become ops on the artboard's
 * source; canvas items and artboards are edits of canvas.json.
 */

const get = useStore.getState;
const set = useStore.setState;

export function selectedElement(): { file: string; tid: number; el: DcElement } | null {
  const s = get();
  if (s.selection?.kind !== 'el') return null;
  const src = display(s, s.selection.file);
  const el = src ? parsed(src).elements[s.selection.tid] : undefined;
  return el ? { file: s.selection.file, tid: s.selection.tid, el } : null;
}

function elementOp(op: (tid: number) => HumanOp, keepSelection = true): boolean {
  const s = selectedElement();
  if (!s) return false;
  const ok = editElement(s.file, [op(s.tid)]);
  if (ok && !keepSelection) set({ selection: { kind: 'board', file: s.file } });
  return ok;
}

// ---------------------------------------------------------------- clipboard

/** Group selections by the file they live in, in first-seen order. */
function byFileOf(els: { file: string; tid: number }[]): Map<string, number[]> {
  const m = new Map<string, number[]>();
  for (const e of els) {
    const list = m.get(e.file) ?? [];
    list.push(e.tid);
    m.set(e.file, list);
  }
  return m;
}

export function copySelection(): void {
  const s = get();
  // a whole page, scene or artboard selected in a page kind: copy the page, not an element inside it
  if (s.selection?.kind === 'board' && (s.kind === 'slides' || s.kind === 'motion' || s.kind === 'design') && s.project) {
    if (copyPage()) return;
  }
  const els = selectedElements(s);
  if (els.length > 1) {
    const htmls = els.map((e) => elementSource(parsed(display(s, e.file) ?? ''), e.tid)).filter((h): h is string => !!h);
    if (htmls.length) setClip({ kind: 'els', htmls });
    return;
  }
  const sel = s.selection;
  if (sel?.kind === 'el') {
    const src = display(s, sel.file);
    const html = src ? elementSource(parsed(src), sel.tid) : null;
    if (html) setClip({ kind: 'el', html });
  } else if (sel?.kind === 'note') {
    const n = canvasOf(s).notes[sel.id];
    if (n) setClip({ kind: 'items', items: [structuredClone(n)] });
  }
}

export function cutSelection(): void {
  if (locked()) return;
  copySelection();
  // the clipboard holds what was cut: no Undo that would leave two copies
  deleteSelection(false);
}

export function paste(): void {
  const clip = getClip();
  const s = get();
  const sel = s.selection;
  if (!clip) return toast(t('app.clipboard.empty'));
  if (clip.kind === 'page') {
    void pastePage();
    return;
  }
  if (clip.kind === 'els') {
    const file = sel?.kind === 'el' || sel?.kind === 'board' ? sel.file : null;
    if (!file) return toast(t('app.clipboard.selectFirst'));
    if (locked()) return;
    const group = newUndoGroup();
    const rootTid = sel?.kind === 'board' ? rootElement(parsed(display(s, file) ?? ''))?.tid ?? null : null;
    let target = sel?.kind === 'el' ? sel.tid : null;
    const newTids: number[] = [];
    for (const html of clip.htmls) {
      const tid = target !== null ? insertHtml(file, target, 'after', html, group) : rootTid !== null ? insertHtml(file, rootTid, 'last', html, group) : null;
      if (tid !== null) {
        newTids.push(tid);
        target = tid;
      }
    }
    if (newTids.length) setSelection(newTids.map((tid) => ({ kind: 'el', file, tid })));
    return;
  }
  if (clip.kind === 'el') {
    // pasting after a locked element only touches its parent; into an artboard or inside a locked layer it changes locked content
    if ((sel?.kind === 'board' || (sel?.kind === 'el' && !lockOf(s)?.own)) && locked()) return;
    if (sel?.kind === 'el') {
      const tid = insertHtml(sel.file, sel.tid, 'after', clip.html);
      if (tid !== null) set({ selection: { kind: 'el', file: sel.file, tid } });
    } else if (sel?.kind === 'board') {
      const root = rootElement(parsed(display(s, sel.file) ?? ''));
      if (!root) return;
      const tid = insertHtml(sel.file, root.tid, 'last', clip.html);
      if (tid !== null) set({ selection: { kind: 'el', file: sel.file, tid } });
    } else toast(t('app.clipboard.selectFirst'));
    return;
  }
  let first = '';
  editCanvas((c) => {
    for (const item of clip.items) {
      const id = uniqueNoteId(c);
      first ||= id;
      const n: NoteEntry = { ...structuredClone(item), x: item.x + 24, y: item.y + 24, page: s.page || undefined };
      if (n.x2 !== undefined) n.x2 += 24;
      if (n.y2 !== undefined) n.y2 += 24;
      c.notes[id] = n;
    }
  }, 'pasted canvas items');
  if (first) set({ selection: { kind: 'note', id: first } });
}

// ---------------------------------------------------------------- structure

/** How many elements a subtree holds, counting itself (a copy inserted after it moves later tids by this much). */
function subtreeSize(src: { elements: DcElement[] }, tid: number): number {
  const root = src.elements[tid];
  if (!root) return 0;
  let n = 0;
  const walk = (el: DcElement) => {
    n++;
    for (const c of el.children) if (c.kind === 'el') walk(c);
  };
  walk(root);
  return n;
}

/**
 * Insert a copy of each element after it and give each copy the declarations
 * measured for its original, as one undo group (`group`). Returns the copies'
 * tids. Nested selections keep only the outer element.
 */
export function duplicateCopies(file: string, sets: StyleSet[], group: number, slides = false): number[] {
  const src = display(get(), file);
  if (!src) return [];
  const doc = parsed(src);
  const chosen = sets
    .filter((st) => {
      const el = doc.elements[st.tid];
      if (!el) return false;
      for (let p = el.parent; p; p = p.parent) if (sets.some((o) => o.tid === p!.tid)) return false;
      return true;
    })
    .sort((a, b) => a.tid - b.tid);
  const items = chosen
    .map((st) => {
      const html = elementSource(doc, st.tid);
      return html ? { st, html, size: subtreeSize(doc, st.tid) } : null;
    })
    .filter((x): x is { st: StyleSet; html: string; size: number } => !!x);
  if (!items.length) return [];
  const ops: HumanOp[] = items.map((it) => ({ kind: 'insert', target: it.st.tid, where: 'after', html: it.html }));
  if (!editElement(file, ops, 'human', group)) return [];
  // the copies sit right after their originals, shifted by the subtrees copied before them
  let shift = 0;
  const copies: StyleSet[] = [];
  for (const it of items) {
    copies.push({ ...it.st, tid: it.st.tid + shift + it.size });
    shift += it.size;
  }
  applyStyleSets(file, copies, group, slides);
  return copies.map((c) => c.tid);
}

/** Alt-drag copied a selection: insert the copies and select them. */
export function duplicateMoved(file: string, sets: StyleSet[], slides = false): boolean {
  const tids = duplicateCopies(file, sets, newUndoGroup(), slides);
  if (!tids.length) return false;
  setSelection(tids.map((tid) => ({ kind: 'el', file, tid })));
  return true;
}

export function duplicateSelection(): void {
  const s = get();
  const els = selectedElements(s);
  // a multi-selection duplicates as one group; the copies land next to their originals
  if (s.selected.length > 1 && els.length) {
    const group = newUndoGroup();
    const copies: { kind: 'el'; file: string; tid: number }[] = [];
    for (const [file, tids] of byFileOf(els)) {
      for (const tid of duplicateCopies(file, tids.map((t) => ({ tid: t, set: {}, parentTid: null, parentSet: {} })), group)) copies.push({ kind: 'el', file, tid });
    }
    if (copies.length) setSelection(copies);
    return;
  }
  const sel = s.selection;
  if (sel?.kind === 'el') {
    // the copy lands next to the original: fine for a locked element, not inside a locked layer around it
    if (lockOf(s) && !lockOf(s)?.own && locked()) return;
    return void elementOp((tid) => ({ kind: 'duplicate', tid }));
  }
  if (sel?.kind === 'note') {
    copySelection();
    return paste();
  }
  if (sel?.kind === 'board' && s.kind === 'motion') {
    const scene = sceneIdOf(sel.file);
    if (scene) duplicateScene(scene);
    return;
  }
  if (sel?.kind === 'board') {
    const slide = slideIdOf(sel.file);
    if (s.kind === 'slides' && slide) duplicateSlide(slide);
    else duplicateBoard(sel.file);
  }
}

export function deleteSelection(offerBack = true): void {
  const s = get();
  const sel = s.selection;
  if (locked()) return;
  const els = selectedElements(s);
  // a multi-selection is removed from every file it touches, as one undo group
  if (s.selected.length > 1 && els.length) {
    const group = newUndoGroup();
    let removed = false;
    for (const [file, tids] of byFileOf(els)) {
      const src = display(s, file);
      const doc = src ? parsed(src) : null;
      const ops = tids
        .filter((tid) => {
          const el = doc?.elements[tid];
          if (!el || (!el.parent && el.tag !== 'helmet')) return false;
          return !lockOf(s, { kind: 'el', file, tid });
        })
        .map((tid) => ({ kind: 'remove' as const, tid }));
      if (ops.length && editElement(file, ops, 'human', group)) removed = true;
    }
    if (removed) clearSelection();
    return;
  }
  if (sel?.kind === 'el') {
    const src = display(s, sel.file);
    const el = src ? parsed(src).elements[sel.tid] : undefined;
    if (el && !el.parent && el.tag !== 'helmet') return toast(t('app.board.rootDelete'));
    elementOp((tid) => ({ kind: 'remove', tid }), false);
  } else if (sel?.kind === 'note') {
    editCanvas((c) => void delete c.notes[sel.id], `note ${sel.id} deleted`);
    set({ selection: null });
  } else if (sel?.kind === 'board' && s.kind === 'motion') {
    const scene = sceneIdOf(sel.file);
    if (scene) void deleteScene(scene);
  } else if (sel?.kind === 'board') {
    const slide = slideIdOf(sel.file);
    if (s.kind === 'slides' && slide) void deleteSlide(slide, offerBack);
    else void deleteBoard(sel.file, offerBack);
  }
}

export function orderSelection(to: 'first' | 'last'): void {
  const s = get();
  const sel = s.selection;
  if (locked()) return;
  if (sel?.kind === 'el') return void elementOp((tid) => ({ kind: 'order', tid, to }));
  if (sel?.kind === 'note') {
    moveCanvasRowTo({ kind: 'note', id: sel.id }, to === 'last' ? 'last' : 'first');
  } else if (sel?.kind === 'board' && s.kind === 'motion') {
    return;
  } else if (sel?.kind === 'board' && s.kind === 'slides') {
    const slide = slideIdOf(sel.file);
    if (slide) moveSlide(slide, to === 'first' ? (slideIds(s)[0] ?? null) : null);
  } else if (sel?.kind === 'board') {
    moveCanvasRowTo({ kind: 'board', file: sel.file }, to === 'last' ? 'last' : 'first');
  }
}

/**
 * Move the selected element one step earlier or later among its source siblings (Alt+↑ / Alt+↓).
 * The tree's drop rules refuse repeated rows; a keyboard move does the same. One element for now:
 * stepping a whole set would need an order-preserving batch, which the tree's drag already offers.
 */
export function moveSelectionStep(dir: -1 | 1): boolean {
  const s = get();
  if (s.selected.length > 1 || s.selection?.kind !== 'el') return false;
  if (locked()) return false;
  const src = display(s, s.selection.file);
  if (!src || isRepeated(parsed(src), s.selection.tid)) return false;
  return elementOp((tid) => ({ kind: 'move', tid, dir }));
}

export const WRAP_STYLES = {
  group: '',
  flex: 'display:flex;gap:8px;align-items:center',
  grid: 'display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px',
} as const;

export function wrapSelection(kind: keyof typeof WRAP_STYLES): void {
  const s = selectedElement();
  if (!s || locked()) return;
  if (!s.el.parent) return toast(t('app.board.rootWrap'));
  if (!editElement(s.file, [{ kind: 'wrap', tid: s.tid, style: WRAP_STYLES[kind] }])) return;
  // the new wrapper takes the element's old place, and so its tid
  set({ selection: { kind: 'el', file: s.file, tid: s.tid } });
}

export function ungroupSelection(): void {
  const s = selectedElement();
  if (!s || locked()) return;
  if (!s.el.parent) return toast(t('app.board.rootUnwrap'));
  if (!s.el.children.some((c) => c.kind === 'el')) return toast(t('app.board.noChildren'));
  if (editElement(s.file, [{ kind: 'unwrap', tid: s.tid }])) set({ selection: { kind: 'el', file: s.file, tid: s.tid } });
}

export function flipSelection(axis: 'x' | 'y'): void {
  const s = get();
  const sel = s.selection;
  if (locked()) return;
  if (sel?.kind === 'note') {
    const key = axis === 'x' ? 'flipX' : 'flipY';
    editCanvas((c) => {
      const n = c.notes[sel.id];
      if (!n) return;
      if (n.kind === 'line' || n.kind === 'arrow') {
        if (axis === 'x') [n.x, n.x2] = [n.x2 ?? n.x, n.x];
        else [n.y, n.y2] = [n.y2 ?? n.y, n.y];
      } else if (n[key]) delete n[key];
      else n[key] = true;
    }, `note ${sel.id} flipped`);
    return;
  }
  const e = selectedElement();
  if (!e) return;
  const cur = getStyle(attr(e.el, 'style') ?? '', 'transform') ?? '';
  const fn = axis === 'x' ? 'scaleX(-1)' : 'scaleY(-1)';
  const next = cur.includes(fn) ? cur.replace(fn, '').trim() : `${cur} ${fn}`.trim();
  editElement(e.file, [{ kind: 'style', tid: e.tid, prop: 'transform', value: next || null }]);
}

/** Enter: down one level — artboard → its root's first child, element → first child. */
export function selectFirstChild(): boolean {
  const s = get();
  const sel = s.selection;
  const file = sel?.kind === 'el' || sel?.kind === 'board' ? sel.file : null;
  if (!file) return false;
  const doc = parsed(display(s, file) ?? '');
  let el = sel?.kind === 'el' ? doc.elements[sel.tid] : rootElement(doc);
  if (!el) return false;
  if (sel?.kind === 'board') return set({ selection: { kind: 'el', file, tid: el.tid } }), true;
  let kid = el.children.find((c) => c.kind === 'el') as DcElement | undefined;
  while (kid && (kid.tag.startsWith('sc-') || kid.tag === 'helmet')) {
    el = kid;
    kid = (kid.children.find((c) => c.kind === 'el') as DcElement | undefined) ?? undefined;
    if (kid?.tag === 'helmet') kid = el.children.filter((c) => c.kind === 'el')[1] as DcElement | undefined;
  }
  if (kid) set({ selection: { kind: 'el', file, tid: kid.tid } });
  return !!kid;
}

/** Shift+Enter: up one level — element → parent → artboard → nothing. */
export function selectParent(): void {
  const s = get();
  const sel = s.selection;
  if (sel?.kind === 'el') {
    const src = display(s, sel.file);
    let p = src ? parsed(src).elements[sel.tid]?.parent : null;
    while (p && (p.tag.startsWith('sc-') || p.tag === 'x-import')) p = p.parent;
    set({ selection: p ? { kind: 'el', file: sel.file, tid: p.tid } : { kind: 'board', file: sel.file } });
  } else set({ selection: null });
}

// ---------------------------------------------------------------- artboards

export function addBoard(rect?: { x: number; y: number; w: number; h: number }, title = t('app.board.newTitle')): string {
  const c = canvasOf(get());
  const file = uniqueBoardName(c, 'Board');
  const w = Math.round(rect?.w ?? 1200);
  const h = Math.round(rect?.h ?? 760);
  const pos = rect ? { x: Math.round(rect.x), y: Math.round(rect.y) } : nextBoardPosition(c, w);
  const page = get().page || undefined;
  edit(file, () => newBoardSource({ title, w, h, lang: currentLanguage(), hint: t('starter.canvasHint') }), { actor: 'human', summary: 'artboard created', undoable: false });
  editCanvas((cc) => {
    cc.boards[file] = { ...pos, w, h, title, ...(page ? { page } : {}) };
    cc.order.push(file);
  }, `artboard ${file} added`);
  set({ selection: { kind: 'board', file } });
  return file;
}

/**
 * A new artboard of a given size, next to the others on this page, selected and in view: the toolbar menu's
 * quick path, where the person picks a size instead of drawing one.
 */
export function addBoardOfSize(size: readonly [number, number]): string {
  const c = canvasOf(get());
  const page = get().page || c.pages[0]?.id;
  // beside what is on this page, not past boards that live on another one
  const here = { ...c, boards: Object.fromEntries(Object.entries(c.boards).filter(([, b]) => !page || !c.pages.length || (b.page ?? c.pages[0]?.id) === page)) };
  const file = addBoard({ ...nextBoardPosition(here, size[0]), w: size[0], h: size[1] });
  set({ tool: 'select' });
  setTimeout(() => focusBoard(file), 30);
  return file;
}

export function duplicateBoard(file: string): void {
  const s = get();
  const c = canvasOf(s);
  const b = c.boards[file];
  const src = display(s, file);
  if (!b || src === undefined) return;
  const stem = file.replace(/\.dc\.html$/, '').replace(/[^A-Za-z0-9_-]/g, '');
  const copy = uniqueBoardName(c, stem + 'Copy');
  edit(copy, () => src, { actor: 'human', summary: `artboard duplicated from ${file}`, undoable: false });
  editCanvas((cc) => {
    const nb: BoardEntry = { ...structuredClone(b), x: b.x + b.w + 80, title: t('app.board.copyTitle', { title: b.title ?? file }) };
    cc.boards[copy] = nb;
    cc.order.splice(cc.order.indexOf(file) + 1, 0, copy);
  }, `artboard ${copy} added`);
  set({ selection: { kind: 'board', file: copy } });
  setTimeout(() => focusBoard(copy), 30);
}

export function addNote(note: NoteEntry): string {
  let id = '';
  const page = get().page || undefined;
  editCanvas((c) => {
    id = uniqueNoteId(c, isShape(note) ? 's' : 'n');
    c.notes[id] = { ...note, ...(page ? { page } : {}) };
  }, `${note.kind ?? 'note'} added`);
  set({ selection: { kind: 'note', id }, tool: 'select' });
  return id;
}

/** Enter crop on an image item: the frame becomes the crop window; nothing is written until Apply. */
export function startCrop(id: string): void {
  const n = canvasOf(get()).notes[id];
  if (!n || n.kind !== 'image' || n.locked) return;
  set({ selection: { kind: 'note', id }, editingNote: null, menu: null, cropping: id });
}

/** Put an image item's framing back to the whole original picture, as one undo step. */
export function resetCrop(id: string): void {
  updateNote(id, (n) => void delete n.crop, 'crop reset');
}

export function updateNote(id: string, patch: Partial<NoteEntry> | ((n: NoteEntry) => void), what = 'changed'): void {
  editCanvas((c) => {
    const n = c.notes[id];
    if (!n) return;
    if (typeof patch === 'function') patch(n);
    else
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null || v === '') delete (n as Record<string, unknown>)[k];
        else (n as Record<string, unknown>)[k] = v;
      }
  }, `${id} ${what}`);
}

export function updateBoard(file: string, patch: Partial<BoardEntry>, what = 'changed', group?: number): void {
  editCanvas((c) => {
    const b = c.boards[file];
    if (!b) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null || v === '' || v === false) delete (b as Record<string, unknown>)[k];
      else (b as Record<string, unknown>)[k] = v;
    }
  }, `artboard ${file} ${what}`, true, group);
}

/**
 * Give an artboard a new size. With `scale` the file's own layout follows (`adaptSize`): a frame
 * that changes under a page written for another size only crops it.
 */
export function resizeBoard(file: string, w: number, h: number, scale: boolean): void {
  const b = canvasOf(get()).boards[file];
  const src = display(get(), file);
  if (!b || (b.w === w && b.h === h)) return;
  // the page and its frame are one change: one Undo takes both back (`scaleBoard` does the same)
  const group = scale && src !== undefined ? newUndoGroup() : undefined;
  if (scale && src !== undefined) {
    const from = rootSize(src) ?? [b.w, b.h];
    edit(file, (cur) => adaptSize(cur, from, [w, h]), { actor: 'human', summary: `artboard ${file} content scaled to ${w}×${h}`, undoable: true, ...(group ? { group } : {}) });
  }
  updateBoard(file, { w, h }, 'resized', group);
}

// ---------------------------------------------------------------- content scaling

/** Board sides the frame may take, matching the handles in `Board.tsx`. */
const BOARD_MIN = 40;
const BOARD_MAX = 8000;
const clampScale = (k: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, k));

function scaleRangeToast(): void {
  toast(t('canvas.scale.range', { min: Math.round(MIN_SCALE * 100), max: Math.round(MAX_SCALE * 100) }));
}

/** True when the subtree draws another page, whose inside cannot scale with the box (`.design/content-scale.md`). */
function holdsEmbed(el: DcElement): boolean {
  if (el.tag === 'iframe' || el.tag === 'x-embed') return true;
  return el.children.some((c) => c.kind === 'el' && holdsEmbed(c));
}

export interface ScaleRequest {
  /** the corner the drag held; the selection's own offset moves to keep it in place */
  anchor?: ScaleAnchor;
  /** the selection's rendered box, from the runtime */
  rect?: readonly [number, number];
  /** the drag ran into 25% or 400% */
  clamped?: boolean;
}

/**
 * The whole artboard scaled by `kx`/`ky`: the page file and its frame in `canvas.json` move
 * together as one undo step, and the anchor the drag held stays where it is on the canvas.
 */
export function scaleBoard(file: string, kx: number, ky = kx, anchor: ScaleAnchor = { x: 0, y: 0 }): boolean {
  const s = get();
  const b = canvasOf(s).boards[file];
  const src = display(s, file);
  if (!b || src === undefined) return false;
  const cw = Math.round(Math.min(BOARD_MAX, Math.max(BOARD_MIN, b.w * kx)));
  const ch = Math.round(Math.min(BOARD_MAX, Math.max(BOARD_MIN, b.h * ky)));
  if (cw === b.w && ch === b.h) return false;
  const from = rootSize(src) ?? [b.w, b.h];
  const group = newUndoGroup();
  const ok = edit(file, (cur) => adaptSize(cur, from, [cw, ch]), { actor: 'human', summary: `artboard ${file} content scaled to ${cw}×${ch}`, group });
  if (!ok) return false;
  const x = Math.round(b.x + anchor.x * (b.w - cw));
  const y = Math.round(b.y + anchor.y * (b.h - ch));
  editCanvas((c) => {
    const e = c.boards[file];
    if (!e) return;
    e.x = x;
    e.y = y;
    e.w = cw;
    e.h = ch;
  }, `artboard ${file} scaled`, true, group);
  set({ lastScale: { key: file, kx: cw / b.w, ky: ch / b.h } });
  return true;
}

/**
 * Scale what is selected, like Figma's Scale tool: an element and everything inside it, or the
 * whole artboard (its frame included). One undo step; the selected element keeps its own offset
 * unless the drag held another corner (`.design/content-scale.md`).
 */
export function scaleSelection(kx: number, ky: number, req: ScaleRequest = {}): boolean {
  const s = get();
  // canvas only for now (`.design/content-scale.md`)
  if (s.kind !== 'design') return false;
  if (locked()) return false;
  const cx = clampScale(kx);
  const cy = clampScale(ky);
  if (cx !== kx || cy !== ky || req.clamped) scaleRangeToast();
  if (!(cx > 0 && cy > 0) || (cx === 1 && cy === 1)) return false;
  const sel = s.selection;
  if (sel?.kind === 'board') return scaleBoard(sel.file, cx, cy, req.anchor);
  if (sel?.kind !== 'el') return false;
  const src = display(s, sel.file);
  const el = src ? parsed(src).elements[sel.tid] : undefined;
  if (!src || !el) return false;
  // the root element is the page: scale it as the artboard, so frame and content stay in step
  if (!el.parent) {
    const ok = scaleBoard(sel.file, cx, cy, req.anchor);
    if (ok) set({ lastScale: { key: `${sel.file}#${sel.tid}`, kx: cx, ky: cy } });
    return ok;
  }
  if (el.tag.startsWith('sc-') || el.tag === 'helmet') return false;
  const rect = req.rect ?? (s.inspect?.tid === sel.tid ? ([s.inspect.rect.w, s.inspect.rect.h] as const) : undefined);
  const anchor = req.anchor ?? { x: 0, y: 0 };
  const first = scaleContent(src, sel.tid, cx, cy, { anchor, rect });
  if (!first.changed) return false;
  const ok = edit(sel.file, (cur) => scaleContent(cur, sel.tid, cx, cy, { anchor, rect }).source, { actor: 'human', summary: first.summary });
  if (!ok) return false;
  set({ lastScale: { key: `${sel.file}#${sel.tid}`, kx: cx, ky: cy } });
  if (holdsEmbed(el)) toast(t('canvas.scale.embed'));
  return true;
}

// ---------------------------------------------------------------- pages

export function addPage(): void {
  let id = '';
  editCanvas((c) => {
    if (!c.pages.length) c.pages.push({ id: 'p1', name: t('app.page.name', { n: 1 }) });
    let i = c.pages.length + 1;
    while (c.pages.some((p) => p.id === 'p' + i)) i++;
    id = 'p' + i;
    c.pages.push({ id, name: t('app.page.name', { n: c.pages.length + 1 }) });
    // items that had no page lived on the first page; pin them there
    const first = c.pages[0].id;
    for (const b of Object.values(c.boards)) b.page ??= first;
    for (const n of Object.values(c.notes)) n.page ??= first;
  }, 'page added');
  set({ page: id, selection: null });
}

export function renamePage(id: string, name: string): void {
  editCanvas((c) => {
    const p = c.pages.find((x) => x.id === id);
    if (p && name.trim()) p.name = name.trim().slice(0, 80);
  }, `page ${id} renamed`);
}

/** Move a page before another (`null` = the end). One edit, so one undo; the open page and its selection stay the same. */
export function movePage(id: string, before: string | null): boolean {
  const pages = canvasOf(get()).pages;
  if (pages.length < 2 || id === before) return false;
  const at = pages.findIndex((p) => p.id === id);
  if (at < 0) return false;
  const rest = pages.filter((p) => p.id !== id);
  const to = before ? rest.findIndex((p) => p.id === before) : rest.length;
  if (to < 0) return false;
  const next = [...rest];
  next.splice(to, 0, pages[at]);
  if (next.every((p, i) => p.id === pages[i].id)) return false;
  editCanvas((c) => {
    const i = c.pages.findIndex((p) => p.id === id);
    if (i < 0) return;
    const [page] = c.pages.splice(i, 1);
    const j = before ? c.pages.findIndex((p) => p.id === before) : c.pages.length;
    c.pages.splice(j < 0 ? c.pages.length : j, 0, page);
  }, `page ${id} moved`);
  return true;
}

/** Move a page one place earlier (-1) or later (1). */
export function shiftPage(id: string, dir: -1 | 1): boolean {
  const ids = canvasOf(get()).pages.map((p) => p.id);
  const i = ids.indexOf(id);
  if (i < 0 || i + dir < 0 || i + dir >= ids.length) return false;
  return movePage(id, dir < 0 ? ids[i - 1] : (ids[i + 2] ?? null));
}

/** A row at the top of a canvas page's layer tree: a note/shape/title, or an artboard. */
export type CanvasRow = { kind: 'note'; id: string } | { kind: 'board'; file: string };

/** The rows of one kind on a page, in the order the layer tree lists and the canvas paints them. */
function canvasRowIds(c: ReturnType<typeof canvasOf>, page: string, kind: CanvasRow['kind']): string[] {
  if (kind === 'note') return Object.entries(c.notes).filter(([, n]) => typeof n.x === 'number' && onPage(c, n.page, page)).map(([id]) => id);
  return c.order.filter((f) => c.boards[f] && onPage(c, c.boards[f].page, page));
}

const rowId = (row: CanvasRow) => (row.kind === 'note' ? row.id : row.file);

/**
 * Move canvas rows of one kind (notes/shapes/titles, or artboards) before another row of the
 * same kind (`null` = the end of the kind on this page). Notes and artboards paint in two
 * separate orders, so a move between them cannot be represented and is refused.
 * All the rows move in one edit, so one undo, and the selection is by id/file so it follows.
 */
export function reorderCanvasRows(rows: CanvasRow[], before: CanvasRow | null, group?: number): boolean {
  if (!rows.length) return false;
  const kind = rows[0].kind;
  if (rows.some((r) => r.kind !== kind) || (before && before.kind !== kind)) return false;
  const set = new Set(rows.map(rowId));
  if (set.size !== rows.length || (before && set.has(rowId(before)))) return false;
  const s = get();
  const page = s.page;
  const ids = canvasRowIds(canvasOf(s), page, kind);
  const moved = ids.filter((id) => set.has(id));
  if (!moved.length) return false;
  const rest = ids.filter((id) => !set.has(id));
  const at = before ? rest.indexOf(rowId(before)) : rest.length;
  if (at < 0) return false;
  const next = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
  if (next.every((id, i) => id === ids[i])) return false;
  const all = new Set(ids);
  editCanvas((c) => {
    if (kind === 'note') {
      // a note's paint order is its key order in the object; only this page's slots change
      let k = 0;
      const out: typeof c.notes = {};
      for (const [id, n] of Object.entries(c.notes)) out[all.has(id) ? next[k++] : id] = n;
      c.notes = out;
    } else {
      // an artboard's paint order is its place in canvas.order; fill this page's slots in the new order
      let k = 0;
      c.order = c.order.map((f) => (all.has(f) ? next[k++] : f));
    }
  }, `canvas rows moved`, true, group);
  return true;
}

/** Move one canvas row one place earlier (-1) or later (1) within its kind. */
export function shiftCanvasRow(row: CanvasRow, dir: -1 | 1): boolean {
  const ids = canvasRowIds(canvasOf(get()), get().page, row.kind);
  const i = ids.indexOf(rowId(row));
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return false;
  const make = (id: string): CanvasRow => (row.kind === 'note' ? { kind: 'note', id } : { kind: 'board', file: id });
  return reorderCanvasRows([row], dir < 0 ? make(ids[j]) : (ids[j + 1] ? make(ids[j + 1]) : null));
}

/** Move one canvas row to the front or back of its kind on this page. */
export function moveCanvasRowTo(row: CanvasRow, to: 'first' | 'last'): boolean {
  if (to === 'last') return reorderCanvasRows([row], null);
  const first = canvasRowIds(canvasOf(get()), get().page, row.kind).find((id) => id !== rowId(row));
  if (!first) return false;
  return reorderCanvasRows([row], row.kind === 'note' ? { kind: 'note', id: first } : { kind: 'board', file: first });
}


/**
 * Delete a page and everything on it: its artboards (and their files), its notes, shapes and titles.
 * The toast's Undo writes the files and the index back. The last page can go too; the canvas is then
 * empty and its empty state says how to start again.
 */
export async function deletePage(id: string): Promise<void> {
  const st = get();
  const c0 = canvasOf(st);
  const first = c0.pages[0]?.id ?? '';
  const page = c0.pages.find((p) => p.id === id);
  // the built-in first page has no entry until a second page is added; items without a `page` sit on it
  const target = page?.id ?? first;
  const onTarget = (p: string | undefined) => (p ? p === target : target === first);
  const gone = c0.order.filter((f) => c0.boards[f] && onTarget(c0.boards[f].page));
  const noteIds = Object.keys(c0.notes).filter((n) => onTarget(c0.notes[n].page));
  if (!page && !gone.length && !noteIds.length) return; // an empty built-in page: nothing to remove
  const sources = Object.fromEntries(gone.map((f) => [f, display(st, f)] as const).filter((e): e is [string, string] => e[1] !== undefined));
  const entries = Object.fromEntries(gone.map((f) => [f, structuredClone(c0.boards[f])] as const));
  const notes = Object.fromEntries(noteIds.map((n) => [n, structuredClone(c0.notes[n])] as const));
  const at = page ? c0.pages.findIndex((p) => p.id === target) : -1;
  const name = page?.name ?? t('app.page.name', { n: 1 });
  const current = st.page || first;
  const launch = structuredClone(c0.launch);

  editCanvas((c) => {
    if (page) c.pages = c.pages.filter((p) => p.id !== target);
    for (const f of gone) delete c.boards[f];
    c.order = c.order.filter((f) => !gone.includes(f));
    for (const n of noteIds) delete c.notes[n];
    // a launch that pointed at this page or one of its artboards starts on the canvas again
    if (c.launch.page === target) delete c.launch.page;
    if (c.launch.file && gone.includes(c.launch.file)) {
      delete c.launch.file;
      c.launch.view = 'canvas';
    }
  }, `page ${target} removed`, false);

  // the page on screen was the one deleted: show the page that takes its place, or the empty canvas
  const rest = c0.pages.filter((p) => p.id !== target);
  set({ page: current === target ? (rest[Math.min(at, rest.length - 1)]?.id ?? '') : st.page, selection: null });

  await Promise.all(gone.map((f) => deleteFile(f)));

  offerUndo(name, async () => {
    await putFiles(sources);
    editCanvas((c) => {
      if (page) c.pages.splice(Math.max(0, Math.min(at, c.pages.length)), 0, page);
      for (const f of gone) if (!c.boards[f] && entries[f]) c.boards[f] = structuredClone(entries[f]);
      // the artboards go back where they were, in their old order
      for (const f of gone) {
        if (c.order.includes(f) || !c.boards[f]) continue;
        const i = c0.order.indexOf(f);
        let k = 0;
        for (const g of c.order) if (c0.order.indexOf(g) >= 0 && c0.order.indexOf(g) < i) k++;
        c.order.splice(Math.min(k, c.order.length), 0, f);
      }
      for (const n of noteIds) if (!c.notes[n] && notes[n]) c.notes[n] = structuredClone(notes[n]);
      c.launch = launch;
    }, `page ${target} restored`, false);
    if (page) set({ page: page.id });
  });
}
