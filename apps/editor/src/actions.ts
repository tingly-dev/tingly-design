import {
  adaptSize,
  rootSize,
  elementSource,
  getStyle,
  isShape,
  newBoardSource,
  nextBoardPosition,
  rootElement,
  uniqueBoardName,
  uniqueNoteId,
  attr,
  type BoardEntry,
  type DcElement,
  type HumanOp,
  type NoteEntry,
  type Where,
} from '@dc/core';
import { canvasOf, deleteBoard, deleteFile, display, edit, editCanvas, editElement, parsed, slideIds, toast, useStore } from './store';
import { offerUndo, putFiles } from './undoRemove';
import { focusBoard } from './components/canvas/view';
import { getClip, setClip } from './clipboard';
import { deleteSlide, duplicateSlide, moveSlide } from './components/slides/slides';
import { deleteScene, duplicateScene } from './components/motion/motion';
import { sceneIdOf, slideIdOf } from '@dc/core';
import { currentLanguage, t } from './i18n';
import { locked, lockOf } from './layerFlags';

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

function samePath(a: number[], b: number[]) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Insert markup and return the new element's tid: located by its path,
 * which is stable for everything before it in the file.
 */
export function insertHtml(file: string, target: number, where: Where, html: string): number | null {
  const src = display(get(), file);
  if (!src) return null;
  const before = parsed(src);
  const t = before.elements[target];
  if (!t) return null;
  const kids = t.children.filter((c) => c.kind === 'el').length;
  const path =
    where === 'after'
      ? [...t.path.slice(0, -1), (t.path.at(-1) ?? 0) + 1]
      : where === 'before'
        ? t.path
        : where === 'first'
          ? [...t.path, 0]
          : [...t.path, kids];
  if (!editElement(file, [{ kind: 'insert', target, where, html }])) return null;
  const after = parsed(display(get(), file) ?? '');
  return after.elements.find((e) => samePath(e.path, path))?.tid ?? null;
}

function elementOp(op: (tid: number) => HumanOp, keepSelection = true): boolean {
  const s = selectedElement();
  if (!s) return false;
  const ok = editElement(s.file, [op(s.tid)]);
  if (ok && !keepSelection) set({ selection: { kind: 'board', file: s.file } });
  return ok;
}

// ---------------------------------------------------------------- clipboard

export function copySelection(): void {
  const s = get();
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

export function duplicateSelection(): void {
  const s = get();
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
    // canvas items paint in key order: re-insert the key at the start or end
    editCanvas((c) => {
      const n = c.notes[sel.id];
      if (!n) return;
      const rest = Object.entries(c.notes).filter(([k]) => k !== sel.id);
      c.notes = Object.fromEntries(to === 'last' ? [...rest, [sel.id, n]] : [[sel.id, n], ...rest]);
    }, `note ${sel.id} moved to the ${to === 'last' ? 'front' : 'back'}`);
  } else if (sel?.kind === 'board' && s.kind === 'motion') {
    return;
  } else if (sel?.kind === 'board' && s.kind === 'slides') {
    const slide = slideIdOf(sel.file);
    if (slide) moveSlide(slide, to === 'first' ? (slideIds(s)[0] ?? null) : null);
  } else if (sel?.kind === 'board') {
    editCanvas((c) => {
      c.order = c.order.filter((f) => f !== sel.file);
      if (to === 'last') c.order.push(sel.file);
      else c.order.unshift(sel.file);
    }, `artboard ${sel.file} reordered`);
  }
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

export function updateBoard(file: string, patch: Partial<BoardEntry>, what = 'changed'): void {
  editCanvas((c) => {
    const b = c.boards[file];
    if (!b) return;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null || v === '' || v === false) delete (b as Record<string, unknown>)[k];
      else (b as Record<string, unknown>)[k] = v;
    }
  }, `artboard ${file} ${what}`);
}

/**
 * Give an artboard a new size. With `scale` the file's own layout follows (`adaptSize`): a frame
 * that changes under a page written for another size only crops it.
 */
export function resizeBoard(file: string, w: number, h: number, scale: boolean): void {
  const b = canvasOf(get()).boards[file];
  const src = display(get(), file);
  if (!b || (b.w === w && b.h === h)) return;
  if (scale && src !== undefined) {
    const from = rootSize(src) ?? [b.w, b.h];
    edit(file, (cur) => adaptSize(cur, from, [w, h]), { actor: 'human', summary: `artboard ${file} content scaled to ${w}×${h}`, undoable: true });
  }
  updateBoard(file, { w, h }, 'resized');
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
