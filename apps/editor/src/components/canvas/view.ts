import { classifyLink, noteBox, type CanvasJson } from '@dc/core';
import { canvasOf, toast, useStore, type State } from '../../store';
import { t } from '../../i18n';

/** Where the canvas is looking: pan and zoom, fitting things in view, screen to canvas points. */

type View = State['view'];

// A wheel or drag gesture draws the new view on the DOM at once and tells the store when it stops
// (`.design/performance.md`): a store write inside the gesture makes React schedule work besides the
// transform, and on a page of sandboxed iframes that costs far more than the transform itself. The
// live value is the truth for the gesture's own arithmetic; the store catches up on idle or before a
// pointer or key interaction, so hit-testing, overlays and the zoom label never read a stale view.
const IDLE_MS = 140;
let live: View | null = null;
let writer: ((v: View) => void) | null = null;
let endWriter: (() => void) | null = null;
let check = 0;
let lastWrite = 0;

/** The view as the gesture has it right now (a store reader would miss a wheel gesture's last frames). */
export function currentView(): View {
  return live ?? useStore.getState().view;
}

/**
 * The canvas registers how a live view is drawn (the layer transform) and how the gesture ends (the
 * compositor hint is taken back). The end is found from animation frames, not a timer: any extra task
 * after the frame's transform write is enough to miss the next frame on a big page.
 */
export function setViewWriter(draw: ((v: View) => void) | null, end: (() => void) | null = null): void {
  writer = draw;
  endWriter = end;
}

function onIdleCheck(): void {
  check = 0;
  if (!live) return;
  if (performance.now() - lastWrite >= IDLE_MS) flushView();
  else scheduleIdleCheck();
}

function scheduleIdleCheck(): void {
  if (!check) check = requestAnimationFrame(onIdleCheck);
}

/** A gesture frame: draw at once, and let the store know once the gesture has stopped. */
export function liveView(v: View): void {
  live = v;
  lastWrite = performance.now();
  writer?.(v);
  scheduleIdleCheck();
}

/** Write the gesture's last view to the store now (a pointer or key press, the gesture's end). */
export function flushView(): void {
  if (check) cancelAnimationFrame(check);
  check = 0;
  const v = live;
  live = null;
  if (v && v !== useStore.getState().view) useStore.setState({ view: v });
  if (v) endWriter?.();
}

/** A view written outside a gesture wins; a pending live value is dropped. */
export function dropLiveView(): void {
  if (!live) return;
  live = null;
  if (check) cancelAnimationFrame(check);
  check = 0;
  endWriter?.();
}

if (typeof window !== 'undefined') {
  // anything that acts on the view (a click, a key) must see the gesture's end state, not the last commit
  window.addEventListener('pointerdown', flushView, { capture: true });
  window.addEventListener('keydown', flushView, { capture: true });
}

export function setView(v: Partial<View>): void {
  dropLiveView();
  useStore.setState((s) => ({ view: { ...s.view, ...v } }));
}

/** Pan with a two-finger scroll or a drag on empty canvas; zoom with ctrl/⌘ + wheel or a pinch. */
export function handleWheel(dx: number, dy: number, ctrl: boolean, sx: number, sy: number): void {
  if (ctrl) zoomAt(Math.exp(-dy * 0.0025), sx, sy);
  else panBy(dx, dy);
}

export function zoomAt(factor: number, sx: number, sy: number): void {
  const view = currentView();
  const zoom = Math.min(4, Math.max(0.05, view.zoom * factor));
  const k = zoom / view.zoom;
  liveView({ zoom, x: sx - (sx - view.x) * k, y: sy - (sy - view.y) * k });
}

/** A pan frame of a wheel gesture. */
export function panBy(dx: number, dy: number): void {
  const view = currentView();
  liveView({ ...view, x: view.x - dx, y: view.y - dy });
}

export function fitTo(rect: { x: number; y: number; w: number; h: number }, pad = 64): void {
  const { viewport } = useStore.getState();
  const zoom = Math.min(2, Math.max(0.05, Math.min((viewport.w - pad * 2) / rect.w, (viewport.h - pad * 2) / rect.h)));
  setView({ zoom, x: (viewport.w - rect.w * zoom) / 2 - rect.x * zoom, y: (viewport.h - rect.h * zoom) / 2 - rect.y * zoom });
}

/** Is a board or note on the current page? Items without a page sit on the first page. */
export function onPage(c: CanvasJson, page: string | undefined, current: string): boolean {
  const first = c.pages[0]?.id ?? '';
  const p = page ?? first;
  return (current || first) === p || (!page && !current);
}

export function contentBounds(c: CanvasJson, page = useStore.getState().page): { x: number; y: number; w: number; h: number } | null {
  const rects: { x: number; y: number; w: number; h: number }[] = [];
  for (const b of Object.values(c.boards)) if (onPage(c, b.page, page)) rects.push({ x: b.x, y: b.y - 40, w: b.w, h: b.h + 40 });
  for (const n of Object.values(c.notes)) if (typeof n.x === 'number' && onPage(c, n.page, page)) rects.push(noteBox(n));
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export function fitAll(): void {
  const b = contentBounds(canvasOf(useStore.getState()));
  if (b) fitTo(b);
}

export function focusBoard(file: string): void {
  const c = canvasOf(useStore.getState());
  const b = c.boards[file];
  if (!b) return;
  if (b.page && b.page !== useStore.getState().page) useStore.setState({ page: b.page });
  fitTo({ x: b.x, y: b.y - 40, w: b.w, h: b.h + 40 }, 80);
}

/**
 * Play mode: a hotspot (or a hand-written `<a href>`) was clicked. A page of
 * this canvas is focused (or, full window, switched to); an http(s)/mailto URL
 * opens in a new tab; a target that no longer exists says so.
 */
export function gotoBoard(target: string, fromFile?: string): void {
  const c = canvasOf(useStore.getState());
  const link = classifyLink(target, Object.keys(c.boards), 'design', fromFile);
  if (!link) return;
  if (link.kind === 'url') {
    window.open(link.url, '_blank', 'noopener');
    return;
  }
  if (link.kind === 'invalid') return toast(t(link.reason === 'scheme' ? 'prototype.invalidScheme' : 'prototype.invalidMissing'));
  if (useStore.getState().focused) useStore.setState({ focused: link.page });
  else focusBoard(link.page);
}

/** Zoom to whatever is selected (Shift+2). */
export function zoomToSelection(): void {
  const s = useStore.getState();
  const c = canvasOf(s);
  const sel = s.selection;
  if (sel?.kind === 'board' || sel?.kind === 'el') focusBoard(sel.file);
  else if (sel?.kind === 'note' && c.notes[sel.id]) {
    const b = noteBox(c.notes[sel.id]);
    fitTo({ x: b.x, y: b.y, w: Math.max(b.w, 200), h: Math.max(b.h, 120) }, 120);
  } else fitAll();
}

export function visibleBoards(): string[] {
  const s = useStore.getState();
  const c = canvasOf(s);
  const view = currentView();
  const { viewport } = s;
  const x0 = -view.x / view.zoom;
  const y0 = -view.y / view.zoom;
  const x1 = x0 + viewport.w / view.zoom;
  const y1 = y0 + viewport.h / view.zoom;
  return c.order.filter((f) => {
    const b = c.boards[f];
    return b && onPage(c, b.page, s.page) && b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0;
  });
}

/** Screen point → canvas point. */
export function toCanvas(sx: number, sy: number): { x: number; y: number } {
  const view = currentView();
  return { x: (sx - view.x) / view.zoom, y: (sy - view.y) / view.zoom };
}
