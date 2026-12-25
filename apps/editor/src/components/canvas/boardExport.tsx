import { fontCss, fontSources } from '@dc/export';
import { boardFileStem, boardPictureWaitMs, canvasBoardStems, canvasExportStem, canvasToMarkdown, exportStem } from '@dc/core';
import { canvasOf, display, toast, useStore } from '../../store';
import { warn } from '../../toasts';
import { t as tr } from '../../i18n';
import { download, downloadUrl } from '../../local';
import { copyMarkdown, withContentWords } from '../../copyMarkdown';
import { copyImage, dataUrlBlob, saveImage } from '../../imageExport';
import { pdfHint, printWindow, savePdf, withWebFonts } from '../../pdfExport';
import { CopyPicture, FilePdf, FileText, Picture } from '../icons';
import type { ExportItem } from '../exportTypes';
import { lastRender, post } from './frameBridge';
import { boardDrawn, ensureBoard, frameReady } from './boardFrames';
import { esc, exportTargets } from './boardRead';
import { focusBoard } from './view';

/**
 * A canvas artboard's exports: the pictures, snapshots and PDFs asked of its frame, and what the
 * shared menu offers. Requests travel by `post` and are answered by an `exported` / `snapshotted`
 * message that settles them by id; the frame itself, its mount queue and its messages stay in
 * `Board.tsx`. Each function is moved from there unchanged.
 */

const exports = new Map<string, (r: { dataUrl?: string; error?: string }) => void>();
const snapshots = new Map<string, (r: { html?: string; size?: [number, number]; error?: string }) => void>();
/** Frames that have answered a picture request: their html-to-image is loaded, so later pictures get the short wait. */
const warmed = new Set<string>();

/**
 * The file stem an artboard's exports use: the canvas's title, then the artboard's title (or its
 * file name). It is the same rule the command line and the MCP tool read through the menu, so a
 * download and the file written to `renders/` name the board alike (`.design/export-image.md` §2).
 */
function boardStem(file: string): string {
  const s = useStore.getState();
  const c = canvasOf(s);
  return canvasBoardStems(c, s.project ?? '').get(file) ?? exportStem([canvasExportStem(c, s.project ?? ''), boardFileStem(file)]);
}

/** The frame answered a picture request: settle it and forget it. */
export function settleExport(id: string, r: { dataUrl?: string; error?: string }): void {
  exports.get(id)?.(r);
  exports.delete(id);
}

/** The frame answered a snapshot request: settle it and forget it. */
export function settleSnapshot(id: string, r: { html?: string; size?: [number, number]; error?: string }): void {
  snapshots.get(id)?.(r);
  snapshots.delete(id);
}

/**
 * Waits until a picture can be taken of this artboard: its frame runs, and the board itself is drawn
 * in it. `ready` alone is not enough — a board added or changed while the page is open is not in the
 * frame's DOM until its render commits, and a picture asked too early finds nothing to take. Each
 * step has its own error, so a failure says whether the frame, the drawing or the picture stopped it.
 */
async function readyToExport(file: string): Promise<void> {
  ensureBoard(file);
  if (!(await frameReady(file))) throw new Error(tr('canvas.export.frameTimeout'));
  const source = display(useStore.getState(), file);
  if (source === undefined || !(await boardDrawn(file, source))) throw new Error(tr('canvas.export.drawTimeout'));
}

/** Font CSS already built, by its sources and characters: a page of boards that share a font fetches it once. */
const builtFonts = new Map<string, Promise<string>>();
/** How long a picture waits for its fonts; a network that does not answer leaves the fallback face, not a picture that never comes. */
const FONT_WAIT_MS = 15000;
/** Every printable ASCII character: text a script writes (a count, a date) is in no source, and these cost little. */
const ASCII = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');

/**
 * The web fonts a board's picture needs, with their files inlined: what its source, the boards it imports
 * and the project's installed design systems name (a `<link>`, an `@import`, an `@font-face`), cut to the
 * characters they can show. The frame loads these for itself, but a picture drawn in a foreignObject cannot,
 * and the frame may not fetch them to inline them, so the editor does it, as it does for a motion frame.
 */
function boardFonts(file: string): Promise<string> {
  const drawn = lastRender(file);
  return fontsForBoards([display(useStore.getState(), file) ?? '', ...Object.values(drawn?.files ?? {})].join('\n'), drawn?.faces, drawn?.base);
}

/** The same fonts for any frame given what it draws: the board sources, installed faces and file address. */
export function fontsForBoards(boards: string, faces?: string, base?: string): Promise<string> {
  const sources = fontSources(`${boards}\n${faces ?? ''}`, base ?? '');
  if (!sources.length) return Promise.resolve('');
  const text = [...new Set(ASCII + boards + boards.toUpperCase() + boards.toLowerCase())].join('');
  const key = JSON.stringify(sources) + text;
  let css = builtFonts.get(key);
  if (!css) {
    if (builtFonts.size > 16) builtFonts.clear();
    let timer: ReturnType<typeof setTimeout> | undefined;
    css = Promise.race([fontCss(sources, text).catch(() => ''), new Promise<string>((resolve) => (timer = setTimeout(() => resolve(''), FONT_WAIT_MS)))]).then((built) => {
      clearTimeout(timer);
      // a build that gave nothing (offline, timed out) is tried again by the next picture
      if (!built) {
        builtFonts.delete(key);
        warn(tr('common.image.fontsNotFetched'));
      }
      return built;
    });
    builtFonts.set(key, css);
  }
  return css;
}

export async function exportPng(file: string, scale = 2, tid?: number): Promise<string> {
  await readyToExport(file);
  const fonts = await boardFonts(file);
  const id = Math.random().toString(36).slice(2);
  // the picture's wait starts here, with the frame ready and the board drawn; the first picture also
  // loads html-to-image in the frame, so it gets the longer cold wait
  const budget = boardPictureWaitMs(!warmed.has(file));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (exports.delete(id), reject(new Error(tr('canvas.export.timeout')))), budget);
    exports.set(id, (r) => {
      clearTimeout(timer);
      warmed.add(file);
      if (r.dataUrl) resolve(r.dataUrl);
      else reject(new Error(r.error ?? tr('canvas.export.failed')));
    });
    post(file, { dc: 'export', id, scale, tid, fontCss: fonts || undefined });
  });
}

/** An artboard as it is drawn now: a standalone page and its size. */
export async function snapshotBoard(file: string): Promise<{ html: string; size: [number, number] }> {
  await readyToExport(file);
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
  const s = useStore.getState();
  const c = canvasOf(s);
  const name = canvasExportStem(c, s.project ?? '');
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
  await copyImage(`${boardStem(file)}${tid === undefined ? '' : `-${tid}`}@2x.png`, async () => dataUrlBlob(await exportPng(file, 2, tid)));
}

/** The same picture the copy gives, as a file: an artboard, or one element in it. */
export async function savePng(file: string, tid?: number): Promise<void> {
  await saveImage(`${boardStem(file)}${tid === undefined ? '' : `-${tid}`}@2x.png`, async () => dataUrlBlob(await exportPng(file, 2, tid)));
}

export async function exportBoard(file: string, kind: 'png1' | 'png2' | 'source') {
  const stem = boardStem(file);
  if (kind === 'source') {
    const src = display(useStore.getState(), file) ?? '';
    const url = URL.createObjectURL(new Blob([src], { type: 'text/html' }));
    downloadUrl(`${stem}.dc.html`, url);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return;
  }
  try {
    downloadUrl(`${stem}${kind === 'png2' ? '@2x' : ''}.png`, await exportPng(file, kind === 'png2' ? 2 : 1));
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/** The canvas (or one artboard) as Markdown: each artboard's text under its name, an adopted work's words written in. */
function canvasMarkdown(only?: string): string {
  const s = useStore.getState();
  const words = withContentWords();
  return canvasToMarkdown(canvasOf(s), (f) => {
    const src = display(s, f);
    return src === undefined ? undefined : words(src);
  }, { only, fallbackTitle: s.project ?? '' });
}

/** The file stem the canvas's Markdown uses: the canvas's title. */
function canvasStem(): string {
  const s = useStore.getState();
  return canvasExportStem(canvasOf(s), s.project ?? '');
}

/**
 * What the shared menu offers for a canvas: the selected artboard (or the only one on the page) as
 * a PNG at both sizes and as its source file, and every artboard on the page as PNG files.
 */
export function canvasExportItems(direct: boolean | null = null): ExportItem[] {
  const s = useStore.getState();
  const { onThisPage, one } = exportTargets(canvasOf(s), s.page, s.selection);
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
  // the text of the work, for reading and pasting: every artboard of the canvas, not only this page's (.design/copy-markdown.md)
  if (canvasOf(s).order.some((f) => canvasOf(s).boards[f])) {
    items.push({ id: 'md', label: tr('common.transfer.label.markdown'), hint: tr('common.transfer.hint.boardsMarkdown'), icon: <FileText />, rule: !one, run: () => download(`${canvasStem()}.md`, canvasMarkdown(), 'text/markdown') });
    if (one) items.push({ id: 'copy-md', label: tr('common.transfer.label.copyMarkdownBoard'), hint: tr('common.transfer.hint.boardCopyMd'), icon: <CopyPicture />, run: async () => void (await copyMarkdown(canvasMarkdown(one), boardStem(one))) });
    items.push({ id: 'copy-md-all', label: tr('common.transfer.label.copyMarkdownAll'), hint: tr('common.transfer.hint.boardsCopyMdAll'), icon: <CopyPicture />, run: async () => void (await copyMarkdown(canvasMarkdown(), canvasStem())) });
  }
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
  // the command line's export runs right after this, so wait for the board itself to be drawn, not just for the frame to run
  try {
    await readyToExport(file);
  } catch {
    return false;
  }
  return true;
}
