import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { InlineRename } from '../InlineRename';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { elementSource, roleOf, rootElement, sandboxDoc, retypeKind, setPropDefault, tweakTextBinding, type BoardEntry, type FromRuntime, type RootMeasure, type ToRuntime, MAX_SCALE, MIN_SCALE } from '@dc/core';
import { canvasOf, display, edit, editElement, parsed, retypeText, toast, useStore } from '../../store';
import { currentView, flushView, focusBoard, gotoBoard, onPage } from './view';
import { insertHtml, scaleBoard, scaleSelection, updateBoard } from '../../actions';
import { boardAt, landOnBoard } from '../../canvasMove';
import { applyMarquee, applySelect, applyStyleSets } from '../../selection';
import { duplicateMoved } from '../../actions';
import { handleWheel } from './Canvas';
import { handleKey, leaveField } from '../../shortcuts';
import { openExpand } from '../../expand';
import { clickRemark, usePins } from '../../review';
import { useRuntimePointers } from '../../pointers';
import { CopyPicture, Download, Expand, FilePdf, FileText, Picture } from '../icons';
import type { ExportItem } from '../FileMenu';
import { Menu, MenuItem } from '../Menu';
import { SERVER } from '../../base';
import { api } from '../../api';
import { t as tr, htmlLang } from '../../i18n';
import { downloadUrl } from '../../local';
import { copyImage, dataUrlBlob, saveImage } from '../../imageExport';
import { pdfHint, printWindow, savePdf, withWebFonts } from '../../pdfExport';
import { installedFaces, useInstalled } from '../ds/ds';

const EMPTY: Record<string, string> = {};
const SNAP = 8;
/** What an artboard may be stretched to (a side, in px). */
const MIN_SIDE = 40;
const MAX_SIDE = 8000;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;

/** Live artboard frames, so the panel, menus and export can talk to them. */
export const frames = new Map<string, HTMLIFrameElement>();
/** Frames whose runtime has said it is ready, so a picture asked of them gets an answer. */
const readyFrames = new Set<string>();
const exports = new Map<string, (r: { dataUrl?: string; error?: string }) => void>();
const snapshots = new Map<string, (r: { html?: string; size?: [number, number]; error?: string }) => void>();
const rootWaits = new Map<string, (m: RootMeasure) => void>();

export function post(file: string, msg: ToRuntime): void {
  frames.get(file)?.contentWindow?.postMessage(msg, '*');
}

// An artboard's iframe is created a few at a time instead of all in one commit: a large canvas
// (hundreds of artboards) otherwise blocks the main thread for about a second while React mounts
// every frame, and the first screen waits behind it (`.design/performance.md`). A board that has
// mounted stays mounted, so panning back to it shows its content at once.
const MOUNT_BATCH = 4;
const boardLive = new Set<string>();
const boardWaiting = new Set<string>();
const boardListeners = new Map<string, Set<() => void>>();
let boardPump = false;

function mountNow(file: string): void {
  if (boardLive.has(file)) return;
  boardLive.add(file);
  boardWaiting.delete(file);
  for (const fn of [...(boardListeners.get(file) ?? [])]) fn();
}

function pumpBoards(): void {
  boardPump = false;
  for (const file of [...boardWaiting].slice(0, MOUNT_BATCH)) mountNow(file);
  if (boardWaiting.size) {
    boardPump = true;
    setTimeout(pumpBoards, 0);
  }
}

function requestBoard(file: string): void {
  if (boardLive.has(file) || boardWaiting.has(file)) return;
  boardWaiting.add(file);
  if (!boardPump) {
    boardPump = true;
    setTimeout(pumpBoards, 0);
  }
}

/** Mount a board's iframe now (an export needs it whether or not it is on screen). */
function ensureBoard(file: string): void {
  boardLive.add(file);
  boardWaiting.delete(file);
  for (const fn of [...(boardListeners.get(file) ?? [])]) fn();
}

function isBoardLive(file: string): boolean {
  return boardLive.has(file);
}

function listenBoard(file: string, fn: () => void): () => void {
  let set = boardListeners.get(file);
  if (!set) boardListeners.set(file, (set = new Set()));
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (!set!.size && boardListeners.get(file) === set) boardListeners.delete(file);
  };
}

/** Ask an artboard where its root element is drawn; a cross-artboard drop needs it to keep the page position. */
export async function measureRoot(file: string): Promise<RootMeasure> {
  const fallback: RootMeasure = { rect: { x: 0, y: 0, w: 0, h: 0 }, borderLeft: 0, borderTop: 0, scrollLeft: 0, scrollTop: 0, position: 'static' };
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const timer = setTimeout(() => (rootWaits.delete(id), resolve(fallback)), 800);
    rootWaits.set(id, (m) => {
      clearTimeout(timer);
      rootWaits.delete(id);
      resolve(m);
    });
    post(file, { dc: 'measureRoot', id });
  });
}

export async function exportPng(file: string, scale = 2, tid?: number): Promise<string> {
  ensureBoard(file);
  await frameReady(file);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (exports.delete(id), reject(new Error(tr('canvas.export.timeout')))), 20000);
    exports.set(id, (r) => {
      clearTimeout(timer);
      if (r.dataUrl) resolve(r.dataUrl);
      else reject(new Error(r.error ?? tr('canvas.export.failed')));
    });
    post(file, { dc: 'export', id, scale, tid });
  });
}

/** Waits until the artboard's frame has said it is ready (`pickBoard` does the same), so a message to it is heard. */
async function frameReady(file: string): Promise<void> {
  for (const until = Date.now() + 20_000; !readyFrames.has(file) && Date.now() < until; ) await new Promise((ok) => setTimeout(ok, 50));
}

/** An artboard as it is drawn now: a standalone page and its size. */
async function snapshotBoard(file: string): Promise<{ html: string; size: [number, number] }> {
  ensureBoard(file);
  await frameReady(file);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (snapshots.delete(id), reject(new Error(tr('canvas.export.timeout')))), 20000);
    snapshots.set(id, (r) => {
      clearTimeout(timer);
      if (r.html && r.size) resolve({ html: r.html, size: r.size });
      else reject(new Error(r.error ?? tr('canvas.export.failed')));
    });
    post(file, { dc: 'snapshot', id });
  });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * Every artboard of the page as one PDF page of its own size, in page order. Each is a frame that holds
 * the artboard exactly as it is drawn (its styles stay its own), so text stays text and shapes stay
 * shapes; `@page` names a size per page, which the server's Chrome prints as it is. `print` adds the
 * script that opens the print dialog, for a machine with no Chrome.
 */
async function canvasPdfHtml(files: string[], title: string, print = false): Promise<string> {
  // each artboard is asked and has its fonts fetched side by side; the pages keep the artboards' order
  const shots = await Promise.all(
    files.map(async (file) => {
      const { html, size } = await snapshotBoard(file);
      return { html: await withWebFonts(html), size };
    }),
  );
  const pages: string[] = [];
  const rules: string[] = [];
  for (const [i, { html, size }] of shots.entries()) {
    const [w, h] = size;
    rules.push(`@page b${i}{size:${w}px ${h}px;margin:0}.b${i}{page:b${i};width:${w}px;height:${h}px}`);
    pages.push(`<div class="pg b${i}"><iframe sandbox="allow-same-origin" scrolling="no" width="${w}" height="${h}" srcdoc="${esc(html)}"></iframe></div>`);
  }
  const auto = print ? '<script>addEventListener("load",function(){setTimeout(function(){print()},1200)})</script>' : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/[<&]/g, '')}</title><style>html,body{margin:0;background:#fff}.pg{overflow:hidden;break-after:page}.pg:last-child{break-after:auto}iframe{display:block;border:0}${rules.join('')}</style></head><body>${pages.join('')}${auto}</body></html>`;
}

/** The PDF of the artboards on this page: saved by the server's Chrome, or the print window when there is none. */
async function exportCanvasPdf(files: string[]): Promise<void> {
  const c = canvasOf(useStore.getState());
  const name = (c.title || 'canvas').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'canvas';
  try {
    await savePdf(`${name}.pdf`, {
      html: () => canvasPdfHtml(files, name),
      paper: 'page',
      fonts: false,
      print: async () => void printWindow(await canvasPdfHtml(files, name, true)),
    });
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/**
 * Put a picture of an artboard, or of one element in it, on the clipboard. The clipboard item takes a
 * promise so the write starts inside the click (Safari drops it otherwise); when the browser refuses an
 * image on the clipboard the picture is downloaded instead and the toast says so.
 */
export async function copyPng(file: string, tid?: number): Promise<void> {
  const stem = file.replace(/\.dc\.html$/, '');
  await copyImage(`${stem}${tid === undefined ? '' : `-${tid}`}@2x.png`, async () => dataUrlBlob(await exportPng(file, 2, tid)));
}

/** The same picture the copy gives, as a file: an artboard, or one element in it. */
export async function savePng(file: string, tid?: number): Promise<void> {
  const stem = file.replace(/\.dc\.html$/, '');
  await saveImage(`${stem}${tid === undefined ? '' : `-${tid}`}@2x.png`, async () => dataUrlBlob(await exportPng(file, 2, tid)));
}

export async function exportBoard(file: string, kind: 'png1' | 'png2' | 'source') {
  const stem = file.replace(/\.dc\.html$/, '');
  if (kind === 'source') {
    const src = display(useStore.getState(), file) ?? '';
    const url = URL.createObjectURL(new Blob([src], { type: 'text/html' }));
    downloadUrl(file, url);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  try {
    downloadUrl(`${stem}${kind === 'png2' ? '@2x' : ''}.png`, await exportPng(file, kind === 'png2' ? 2 : 1));
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/**
 * What the shared menu offers for a canvas: the selected artboard (or the only one on the page) as
 * a PNG at both sizes and as its source file, and every artboard on the page as PNG files.
 */
export function canvasExportItems(direct: boolean | null = null): ExportItem[] {
  const s = useStore.getState();
  const c = canvasOf(s);
  const onThisPage = c.order.filter((f) => c.boards[f] && onPage(c, c.boards[f].page, s.page) && !c.boards[f].hidden);
  const sel = s.selection;
  const one = sel && (sel.kind === 'board' || sel.kind === 'el') && c.boards[sel.file] ? sel.file : onThisPage.length === 1 ? onThisPage[0] : null;
  const items: ExportItem[] = [];
  if (onThisPage.length)
    items.push({ id: 'pdf', label: tr('common.transfer.label.pdf'), hint: pdfHint(tr('common.transfer.hint.boardsPdf'), direct), icon: <FilePdf />, run: () => exportCanvasPdf(onThisPage) });
  if (one) {
    items.push(
      { id: 'png', label: tr('common.transfer.label.png'), hint: tr('common.transfer.hint.boardOne'), icon: <Picture />, rule: onThisPage.length > 0, run: () => exportBoard(one, 'png1') },
      { id: 'png2', label: tr('common.transfer.label.pngRetina'), hint: tr('common.transfer.hint.boardOne'), icon: <Picture />, run: () => exportBoard(one, 'png2') },
      { id: 'copy-png', label: tr('common.transfer.label.copyPng'), hint: tr('common.transfer.hint.boardOne'), icon: <CopyPicture />, run: () => copyPng(one) },
    );
  }
  if (onThisPage.length > 1) {
    items.push({
      id: 'pngs',
      label: tr('common.transfer.label.pngs'),
      hint: tr('common.transfer.hint.boardEvery'),
      icon: <Picture />,
      run: async () => {
        for (const f of onThisPage) await exportBoard(f, 'png1');
      },
    });
  }
  if (one) items.push({ id: 'source', label: tr('common.transfer.label.source'), hint: tr('common.transfer.hint.boardSource'), icon: <FileText />, rule: true, run: () => exportBoard(one, 'source') });
  return items;
}

/**
 * Shows one artboard, by its file (`hero.dc.html`, `hero`) or its title, and waits until it can draw
 * itself: `tingly-design export <canvas> --board` and the pictures of `check --snapshots` (headless.ts).
 */
export async function pickBoard(what: string): Promise<boolean> {
  const c = canvasOf(useStore.getState());
  const want = what.trim().toLowerCase();
  const file = c.order.find((f) => c.boards[f] && (f.toLowerCase() === want || f.replace(/\.dc\.html$/, '').toLowerCase() === want)) ?? c.order.find((f) => c.boards[f]?.title?.trim().toLowerCase() === want);
  // a hidden board is not drawn, so there is no picture of it to take
  if (!file || c.boards[file].hidden) return false;
  focusBoard(file);
  ensureBoard(file);
  useStore.setState({ selection: { kind: 'board', file } });
  for (const until = Date.now() + 20_000; !readyFrames.has(file) && Date.now() < until; ) await new Promise((ok) => setTimeout(ok, 50));
  return true;
}

/** After a move the element's tid changes; find it again by its own source text. */
function follow(file: string, slice: string | null, fallback: number): number {
  const src = display(useStore.getState(), file);
  if (!src || !slice) return fallback;
  const doc = parsed(src);
  return doc.elements.find((e) => src.slice(e.range.start, e.range.end) === slice)?.tid ?? fallback;
}

type Corner = 'nw' | 'ne' | 'sw' | 'se';
type Edge = 'n' | 'e' | 's' | 'w';
const EDGES: Edge[] = ['n', 'e', 's', 'w'];

export const BoardView = memo(function BoardView({ file, entry }: { file: string; entry: BoardEntry }) {
  const { t } = useTranslation();
  const frame = useRef<HTMLIFrameElement>(null);
  // the iframe is mounted a few at a time (see `requestBoard`); the frame's own white box shows meanwhile
  const [live, setLive] = useState(() => isBoardLive(file));
  const [ready, setReady] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [scalePreview, setScalePreview] = useState<{ kx: number; ky: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [exportMenu, setExportMenu] = useState<{ x: number; y: number } | null>(null);
  const pendingEdit = useRef<number | null>(null);
  const source = useStore((s) => display(s, file));
  const drafting = useStore((s) => s.drafts[file] !== undefined);
  const claudeOn = useStore((s) => s.delegates.some((d) => (d.state === 'start' || d.state === 'progress') && d.files.includes(file)));
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const project = useStore((s) => s.project);
  const assetRev = useStore((s) => s.assetRev);

  const installed = useInstalled();
  // a design system's type reaches a canvas through its frames: the artboard files have no <head> of their own
  const faces = useMemo(() => (project ? installedFaces(installed, api.frameBase(project, assetRev)) : ''), [installed, project, assetRev]);
  const selected = useStore((s) => (s.selection?.kind === 'el' && s.selection.file === file ? s.selection.tid : null));
  // every selected element of this artboard, for the multi-select outlines
  const selectionArr = useStore(
    useShallow((s) => s.selected.filter((x) => x.kind === 'el' && x.file === file).map((x) => (x as { tid: number }).tid)),
  );
  const boardSelected = useStore((s) => s.selection?.kind === 'board' && s.selection.file === file);
  const hover = useStore((s) => (s.layerHover?.file === file ? s.layerHover.tid : null));
  const error = useStore((s) => s.runtimeErrors[file]);
  const reviewing = useStore((s) => s.pane === 'review');
  const pins = usePins(file);
  const pointers = useRuntimePointers(file);
  const imports = useStore(
    useShallow((s) => {
      if (!source?.includes('<dc-import')) return EMPTY;
      const out: Record<string, string> = {};
      for (const f of Object.keys(s.files)) if (f.endsWith('.dc.html')) out[f] = display(s, f) ?? '';
      return out;
    }),
  );
  const srcdoc = useMemo(() => sandboxDoc(SERVER, 'runtime', htmlLang()), []);

  // join the queue that mounts the page's iframes a few at a time; ask for it once the board is in
  // (or near) view, so a very large canvas only pays for the artboards around the one being edited
  useEffect(() => {
    if (live) return;
    return listenBoard(file, () => setLive(true));
  }, [file, live]);

  useEffect(() => {
    if (live) return;
    const el = viewRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') return requestBoard(file);
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      requestBoard(file);
    }, { root: el.closest('.canvas'), rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [file, live]);

  useEffect(() => {
    const el = frame.current;
    if (el) frames.set(file, el);
    return () => {
      if (frames.get(file) === el) frames.delete(file), readyFrames.delete(file);
      useStore.setState((st) => (st.moveDrag?.from === file ? { moveDrag: null } : {}));
    };
  }, [file, live]);

  // messages from this frame
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data as FromRuntime;
      if (!m || typeof m !== 'object' || !('dc' in m)) return;
      const s = useStore.getState();
      switch (m.dc) {
        case 'ready':
          readyFrames.add(file);
          setReady(true);
          break;
        case 'select': {
          // reviewing: a click leaves a remark and selects nothing
          if (s.pane === 'review') {
            clickRemark(file, m.tid);
            break;
          }
          if (s.tool === 'text') {
            textTool(m.tid);
            break;
          }
          leaveField();
          applySelect(file, m.tid, { shift: m.shift, meta: m.meta });
          useStore.setState({ menu: null, editingNote: null });
          break;
        }
        case 'marquee':
          if (s.pane === 'review') break;
          leaveField();
          applyMarquee(file, m.tids, m.shift || m.meta);
          useStore.setState({ menu: null, editingNote: null });
          break;
        case 'styleSets':
          applyStyleSets(file, m.sets, m.group, false);
          break;
        case 'duplicateMoved':
          duplicateMoved(file, m.sets);
          break;
        case 'inspect':
          if (!m.info || (s.selection?.kind === 'el' && s.selection.file === file)) useStore.setState({ inspect: m.info });
          break;
        case 'counts':
          useStore.setState((st) => ({ counts: { ...st.counts, [file]: m.counts } }));
          break;
        case 'contextmenu': {
          flushView();
          const r = frame.current.getBoundingClientRect();
          const z = useStore.getState().view.zoom;
          useStore.setState({ menu: { x: r.left + m.x * z, y: r.top + m.y * z } });
          break;
        }
        case 'text': {
          // text that shows a text tweak (`{{heading}}`) is retyped by changing the tweak
          const src = display(s, file);
          const doc = src ? parsed(src) : null;
          const el = doc?.elements.find((e) => e.tid === m.tid);
          const prop = doc && el ? tweakTextBinding(doc, el) : null;
          if (!prop && m.from !== undefined && doc && el && retypeKind(doc, el) === 'mixed') retypeText(file, m.tid, m.from, m.text, m.item ?? null);
          else if (prop) edit(file, (cur) => setPropDefault(cur, prop, m.text).source, { actor: 'human', summary: `tweak ${prop} → ${JSON.stringify(m.text)}` });
          else editElement(file, [{ kind: 'text', tid: m.tid, text: m.text }]);
          break;
        }
        case 'noedit':
          toast(t(`canvas.text.noedit.${m.why}`));
          break;
        case 'expand':
          openExpand(file, m.tid, m.rect, frame.current, m.near);
          break;
        case 'move': {
          const src = display(s, file);
          const slice = src ? elementSource(parsed(src), m.tid) : null;
          if (editElement(file, [{ kind: 'moveTo', tid: m.tid, target: m.target, where: m.where }]))
            useStore.setState({ selection: { kind: 'el', file, tid: follow(file, slice, m.tid) } });
          break;
        }
        case 'resize':
          editElement(file, [{ kind: 'styles', tid: m.tid, set: m.set }]);
          break;
        case 'scaled':
          scaleSelection(m.kx, m.ky, { anchor: m.anchor, rect: [m.rect.w, m.rect.h], clamped: m.clamped });
          break;
        case 'dragout': {
          const ops = [{ kind: 'styles' as const, tid: m.tid, set: m.set }];
          if (m.parentTid !== null && Object.keys(m.parentSet).length) ops.push({ kind: 'styles', tid: m.parentTid, set: m.parentSet });
          editElement(file, ops);
          break;
        }
        case 'exported':
          exports.get(m.id)?.(m);
          exports.delete(m.id);
          break;
        case 'rootRect':
          rootWaits.get(m.id)?.(m.measure);
          break;
        case 'elDrag': {
          // an element being dragged out of this artboard: the canvas draws it and lands it on another
          const c = canvasOf(useStore.getState());
          const b = c.boards[file];
          if (!b) break;
          const at = { x: b.x + m.x, y: b.y + m.y };
          if (m.phase === 'start') {
            const origin = { x: b.x + m.rect.x, y: b.y + m.rect.y };
            useStore.setState({
              moveDrag: { from: file, tid: m.tid, rect: m.rect, width: m.width, at, grab: m.grab, origin, place: { x: at.x - m.grab.x, y: at.y - m.grab.y }, target: null, targetLocked: false, alt: m.alt, shift: m.shift },
            });
            break;
          }
          if (m.phase === 'cancel') {
            useStore.setState({ moveDrag: null });
            break;
          }
          const d = useStore.getState().moveDrag;
          if (!d || d.from !== file) break;
          // the grabbed point stays under the pointer; Shift keeps the movement on one axis
          let px = at.x - d.grab.x;
          let py = at.y - d.grab.y;
          if (m.shift) {
            if (Math.abs(px - d.origin.x) >= Math.abs(py - d.origin.y)) py = d.origin.y;
            else px = d.origin.x;
          }
          const place = { x: px, y: py };
          const target = boardAt(at.x, at.y, file);
          if (m.phase === 'end') {
            useStore.setState({ moveDrag: null });
            if (target && !c.boards[target]?.locked) void landOnBoard(file, d.tid, target, place, d.width, m.alt);
          } else useStore.setState({ moveDrag: { ...d, at, place, target, targetLocked: !!target && !!c.boards[target]?.locked, alt: m.alt, shift: m.shift } });
          break;
        }
        case 'snapshotted':
          snapshots.get(m.id)?.(m);
          snapshots.delete(m.id);
          break;
        case 'wheel': {
          // the frame's point on the canvas, from the view and the artboard's place in it: reading the
          // frame's or the canvas's box here would force a layout on every wheel event
          const v = currentView();
          const left = v.x + entry.x * v.zoom;
          const top = v.y + entry.y * v.zoom;
          handleWheel(m.dx, m.dy, m.ctrl, left + m.x * v.zoom, top + m.y * v.zoom);
          break;
        }
        case 'key':
          handleKey(m.key, m.meta, m.shift, m.alt);
          break;
        case 'error':
          useStore.setState((st) => (st.runtimeErrors[file] === m.message ? {} : { runtimeErrors: { ...st.runtimeErrors, [file]: m.message } }));
          break;
        case 'goto':
        case 'navigate': {
          gotoBoard((m.dc === 'goto' ? m.target : m.href).split('#')[0], file);
          break;
        }
      }
    };
    const textTool = (tid: number | null) => {
      const src = display(useStore.getState(), file);
      if (!src) return;
      const doc = parsed(src);
      const el = tid === null ? rootElement(doc) : doc.elements[tid];
      if (!el) return;
      const container = ['Group', 'Row', 'Column', 'Grid'].includes(roleOf(el)) && el.tag !== 'sc-for';
      const html = `<p style="margin:0;font-size:16px;line-height:1.5">${tr('canvas.text.placeholder')}</p>`;
      const newTid = insertHtml(file, el.tid, container ? 'last' : 'after', html);
      if (newTid !== null) {
        useStore.setState({ selection: { kind: 'el', file, tid: newTid }, tool: 'select' });
        pendingEdit.current = newTid;
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [file]);

  // keep the frame rendering the current source
  useEffect(() => {
    if (!ready || source === undefined) return;
    post(file, { dc: 'render', file, source, files: imports, props: {}, mode, selected, selection: selectionArr, base: project ? api.frameBase(project, assetRev) : undefined, faces });
    if (pendingEdit.current !== null) {
      post(file, { dc: 'edit', tid: pendingEdit.current });
      pendingEdit.current = null;
    }
  }, [ready, source, imports, mode, file, selected, selectionArr, project, assetRev, faces]);

  useEffect(() => {
    if (ready) post(file, { dc: 'hover', tid: hover });
  }, [ready, hover, file]);

  // the Scale tool: the frame's own handles scale its content
  useEffect(() => {
    if (ready) post(file, { dc: 'scaleMode', on: tool === 'scale' && mode === 'edit' });
  }, [ready, tool, mode, file]);

  // review mode and the remarks' pins; `unit` keeps a pin the same size on screen at any zoom. The
  // effect posts on its own inputs and then follows zoom changes through the store, so a canvas of
  // 60 artboards does not re-render or message every frame while the zoom gesture runs.
  useEffect(() => {
    if (!ready) return;
    const send = () => post(file, { dc: 'review', on: reviewing && mode === 'edit', pins: reviewing ? pins : [], unit: Math.min(6, 1 / useStore.getState().view.zoom) });
    send();
    if (!reviewing) return;
    let raf = 0;
    const unsub = useStore.subscribe((s, prev) => {
      if (s.view.zoom === prev.view.zoom || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        send();
      });
    });
    return () => {
      unsub();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ready, reviewing, mode, pins, file]);

  // who else is changing this artboard, and where (live pointers); sized like the pins
  useEffect(() => {
    if (!ready) return;
    const send = () => post(file, { dc: 'pointers', pointers, unit: Math.min(6, 1 / useStore.getState().view.zoom) });
    send();
    if (!pointers.length) return;
    let raf = 0;
    const unsub = useStore.subscribe((s, prev) => {
      if (s.view.zoom === prev.view.zoom || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        send();
      });
    });
    return () => {
      unsub();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ready, pointers, file]);

  const startDrag = (e: React.PointerEvent, kind: 'move' | Corner | Edge) => {
    if (e.button !== 0 || mode === 'play' || useStore.getState().pane === 'review') return;
    e.preventDefault();
    e.stopPropagation();
    useStore.setState({ selection: { kind: 'board', file }, editingNote: null });
    if (entry.locked) return;
    // the Scale tool: a handle scales the frame and its page together instead of cropping it
    const scaling = useStore.getState().tool === 'scale' && kind !== 'move';
    const anchor = { x: kind.includes('e') ? 0 : kind.includes('w') ? 1 : 0.5, y: kind.includes('s') ? 0 : kind.includes('n') ? 1 : 0.5 };
    const z = useStore.getState().view.zoom;
    const sx = e.clientX;
    const sy = e.clientY;
    document.querySelector('.app')?.classList.add('dragging');
    let last = { x: 0, y: 0, w: 0, h: 0 };
    let shown = { kx: 1, ky: 1 };
    let shownAnchor = anchor;
    let clamped = false;
    const move = (ev: PointerEvent) => {
      const rawDx = (ev.clientX - sx) / z;
      const rawDy = (ev.clientY - sy) / z;
      if (scaling) {
        const east = kind.includes('e');
        const west = kind.includes('w');
        const south = kind.includes('s');
        const north = kind.includes('n');
        const fit = (k: number) => {
          const c = Math.min(MAX_SCALE, Math.max(MIN_SCALE, k));
          if (c !== k) clamped = true;
          return c;
        };
        let kx = 1;
        let ky = 1;
        if (kind.length === 2) {
          const rx = 1 + (east ? rawDx : -rawDx) / Math.max(1, entry.w);
          const ry = 1 + (south ? rawDy : -rawDy) / Math.max(1, entry.h);
          let k = Math.abs(rx - 1) >= Math.abs(ry - 1) ? rx : ry;
          if (ev.altKey) k = 1 + (k - 1) * 2;
          kx = ky = fit(k);
        } else {
          if (east || west) kx = fit(1 + (east ? rawDx : -rawDx) / Math.max(1, entry.w));
          if (south || north) ky = fit(1 + (south ? rawDy : -rawDy) / Math.max(1, entry.h));
        }
        shown = { kx, ky };
        shownAnchor = ev.altKey ? { x: 0.5, y: 0.5 } : anchor;
        setScalePreview(shown);
        const el = viewRef.current;
        if (el) {
          el.style.transformOrigin = `${shownAnchor.x * 100}% ${shownAnchor.y * 100}%`;
          el.style.transform = `scale(${kx}, ${ky})`;
        }
        return;
      }
      const dx = snap(rawDx);
      const dy = snap(rawDy);
      if (kind === 'move') last = { x: dx, y: dy, w: 0, h: 0 };
      else {
        last = { x: 0, y: 0, w: 0, h: 0 };
        if (kind.includes('e')) last.w = dx;
        if (kind.includes('s')) last.h = dy;
        if (kind.includes('w')) {
          last.x = dx;
          last.w = -dx;
        }
        if (kind.includes('n')) {
          last.y = dy;
          last.h = -dy;
        }
        // Shift on a corner keeps the artboard's shape: the height follows the width
        if (ev.shiftKey && kind.length === 2) {
          const nw = Math.min(MAX_SIDE, Math.max(MIN_SIDE, entry.w + last.w));
          const dh = Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round((nw * entry.h) / entry.w))) - entry.h;
          last.w = nw - entry.w;
          last.x = kind.includes('w') ? entry.w - nw : 0;
          last.h = dh;
          last.y = kind.includes('n') ? -dh : 0;
        }
      }
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.querySelector('.app')?.classList.remove('dragging');
      setDrag(null);
      setScalePreview(null);
      const el = viewRef.current;
      if (el) {
        el.style.transform = '';
        el.style.transformOrigin = '';
      }
      if (scaling) {
        if (shown.kx === 1 && shown.ky === 1) return;
        if (clamped) toast(t('canvas.scale.range', { min: Math.round(MIN_SCALE * 100), max: Math.round(MAX_SCALE * 100) }));
        scaleBoard(file, shown.kx, shown.ky, shownAnchor);
        return;
      }
      if (!last.x && !last.y && !last.w && !last.h) return;
      updateBoard(
        file,
        {
          x: entry.x + last.x,
          y: entry.y + last.y,
          w: Math.min(MAX_SIDE, Math.max(MIN_SIDE, entry.w + last.w)),
          h: Math.min(MAX_SIDE, Math.max(MIN_SIDE, entry.h + last.h)),
        },
        kind === 'move' ? 'moved' : 'resized',
      );
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const x = entry.x + (drag?.x ?? 0);
  const y = entry.y + (drag?.y ?? 0);
  const w = Math.min(MAX_SIDE, Math.max(MIN_SIDE, entry.w + (drag?.w ?? 0)));
  const h = Math.min(MAX_SIDE, Math.max(MIN_SIDE, entry.h + (drag?.h ?? 0)));
  // screen-constant sizes read `--z`, which `Canvas` keeps current on the DOM instead of re-rendering
  // every artboard and note on each wheel event; this initial value covers the first render
  const z = useStore.getState().view.zoom;
  const title = entry.title || file.replace(/\.dc\.html$/, '');

  return (
    <div
      ref={viewRef}
      className={`board ${boardSelected ? 'selected' : ''} ${drafting ? 'drafting' : ''} ${entry.locked && mode === 'edit' ? 'locked' : ''}`}
      style={{ left: x, top: y, width: w, height: h, ['--z' as string]: String(z), ['--ow' as string]: 'calc(1.5px / var(--z, 1))' }}
      data-board={file}
    >
      <div className="strip" style={{ transform: 'scale(calc(1 / var(--z, 1)))', width: `calc(${w}px * var(--z, 1))` }}>
        {renaming ? (
          <InlineRename allowEmpty value={entry.title ?? ''} label={t('canvas.board.nameLabel')} onCommit={(v) => updateBoard(file, { title: v || undefined }, 'renamed')} onDone={() => setRenaming(false)} />
        ) : (
          <span
            className="t"
            title={t('canvas.board.stripHint', { title, file })}
            onPointerDown={(e) => startDrag(e, 'move')}
            onDoubleClick={() => mode === 'edit' && !entry.locked && setRenaming(true)}
          >
            {title}
          </span>
        )}
        {drafting ? <span className="badge ai">{t('canvas.board.fastAiEditing')}</span> : claudeOn && <span className="badge claude">{t('canvas.board.claudeEditing')}</span>}
        {error && (
          <span className="badge err" title={error}>
            {t('canvas.board.error')}
          </span>
        )}
        <button className="ib sm sb" aria-label={t('canvas.board.fullscreenLabel', { title })} title={t('canvas.board.fullscreen')} onClick={() => useStore.setState({ focused: file })}>
          <Expand />
        </button>
        <button
          className="ib sm sb"
          aria-label={t('canvas.export.boardLabel', { title })}
          title={t('canvas.export.title')}
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setExportMenu({ x: r.right, y: r.bottom + 6 });
          }}
        >
          <Download />
        </button>
      </div>
      <div className="frame" style={{ borderRadius: entry.radius ?? 0 }}>
        {live && <iframe ref={frame} title={title} sandbox="allow-scripts allow-popups" srcDoc={srcdoc} />}
      </div>
      {boardSelected && <div className="outline" />}
      {scalePreview ? (
        <div className="size-badge" style={{ transform: 'scale(calc(1 / var(--z, 1)))', marginBottom: 'calc(34px / var(--z, 1))' }}>
          {Math.round(scalePreview.kx * 100) === Math.round(scalePreview.ky * 100)
            ? `${Math.round(scalePreview.kx * 100)}%`
            : `${Math.round(scalePreview.kx * 100)}% × ${Math.round(scalePreview.ky * 100)}%`}
        </div>
      ) : (
        drag &&
        (drag.w !== 0 || drag.h !== 0) && (
          <div className="size-badge" style={{ transform: 'scale(calc(1 / var(--z, 1)))', marginBottom: 'calc(34px / var(--z, 1))' }}>
            {Math.round(w)} × {Math.round(h)}
          </div>
        )
      )}
      {boardSelected &&
        mode === 'edit' &&
        !entry.locked &&
        EDGES.map((c) => (
          <div
            key={c}
            className={`edge ${c}`}
            style={{
              [c === 'n' || c === 's' ? 'height' : 'width']: 'calc(10px / var(--z, 1))',
              [c === 'n' ? 'top' : c === 's' ? 'bottom' : c === 'w' ? 'left' : 'right']: 'calc(-5px / var(--z, 1))',
              cursor: c === 'n' || c === 's' ? 'ns-resize' : 'ew-resize',
            }}
            onPointerDown={(e) => startDrag(e, c)}
          />
        ))}
      {boardSelected &&
        mode === 'edit' &&
        !entry.locked &&
        (['nw', 'ne', 'sw', 'se'] as Corner[]).map((c) => (
          <div
            key={c}
            className="handle"
            style={{
              left: c.includes('w') ? 'calc(-4px / var(--z, 1))' : undefined,
              right: c.includes('e') ? 'calc(-4px / var(--z, 1))' : undefined,
              top: c.includes('n') ? 'calc(-4px / var(--z, 1))' : undefined,
              bottom: c.includes('s') ? 'calc(-4px / var(--z, 1))' : undefined,
              width: 'calc(8px / var(--z, 1))',
              height: 'calc(8px / var(--z, 1))',
              borderWidth: 'calc(1.5px / var(--z, 1))',
              cursor: c === 'nw' || c === 'se' ? 'nwse-resize' : 'nesw-resize',
            }}
            onPointerDown={(e) => startDrag(e, c)}
          />
        ))}
      {exportMenu && (
        <Menu x={exportMenu.x} y={exportMenu.y} align="right" label={t('canvas.export.title')} onClose={() => setExportMenu(null)}>
          <MenuItem label="PNG" onSelect={() => (setExportMenu(null), void exportBoard(file, 'png1'))} />
          <MenuItem label="PNG @2x" onSelect={() => (setExportMenu(null), void exportBoard(file, 'png2'))} />
          <hr />
          <MenuItem label={t('canvas.export.source')} onSelect={() => (setExportMenu(null), void exportBoard(file, 'source'))} />
        </Menu>
      )}
    </div>
  );
});
