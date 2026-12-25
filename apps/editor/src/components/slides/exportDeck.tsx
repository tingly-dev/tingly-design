import { deckPlayerCss, deckPlayerScript, longStyleOf, sectionLabels, deckToMarkdown, slideToMarkdown, SLIDE_BASE_CSS, SLIDE_HTML_BASE_CSS, SLIDE_REDUCED_CSS, SLIDE_STILL_CSS, DECK_CSS, isHtmlDeck, showFragments, slideHeadMarkup, deckSize, sceneBaseCss, applyHumanOps, boardFilesFor, boardFrameDoc, boardSize, isBoardEmbedPath, isDashBundlePath, timeSpec, drawSlideArt, paintLayer, parseDc, textBoxIndent, slideFile, EMBED_CSP, fxMarkup, FX_STILL_MS, type HumanOp } from '@dc/core';
import { inertDocument } from '../../editEngine';
import { imageData } from '../../projectPicture';
import { slideImageReader } from './slideImages';
import { inlineFaceMarkup } from './deckFonts';
import { api } from '../../api';
import { deckOf, display, slideIds, toast, useStore } from '../../store';
import { goToSlide, isHidden, notesOf, slideTitle } from './slides';
import { t } from '../../i18n';
import { copyImage, fileStem, htmlToPng, saveImage } from '../../imageExport';
import { SERVER } from '../../base';
import { pdfHint, printWindow, savePdf } from '../../pdfExport';
import type { ExportItem } from '../exportTypes';
import { CopyPicture, FileText, Film, FilePdf, Picture } from '../icons';
import { download } from '../../local';
import { copyMarkdown, withContentWords } from '../../copyMarkdown';
import { exportDeckPptx } from './PptxExportDialog';

/**
 * Downloads: one self-contained HTML file that plays the deck (images inlined,
 * embeds running in sandboxed frames), the same page laid out one slide per
 * page for the browser's Save as PDF, and the speaker notes as text.
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A slide's markup for a standalone page: relative images inlined, embeds as sandboxed srcdoc frames; built-in effects run on their own clock when `live`, else stand still. */
async function standalone(source: string, base: string, read: ReturnType<typeof slideImageReader>, live = false, html = false): Promise<string> {
  // a still of an HTML deck draws its fragments as they end up; the player steps through them
  if (html && !live) source = showFragments(source);
  // the subset's paint order, written out as z-index, and text boxes' list indent
  const ops: HumanOp[] = [];
  for (const el of parseDc(source).elements) {
    const z = paintLayer(el);
    if (z !== undefined) ops.push({ kind: 'style', tid: el.tid, prop: 'z-index', value: String(z) });
    const indent = textBoxIndent(el);
    if (indent !== undefined) ops.push({ kind: 'style', tid: el.tid, prop: '--dc-indent', value: `${indent}px` });
  }
  let out = ops.length ? applyHumanOps(source, ops, inertDocument()).source : source;
  // <x-embed src="uploads/linked/…dash.json"> → the picture kept beside the frozen dashboard (its runtime stays out of a page that stands alone)
  out = out.replace(/<x-embed\b([^>]*?)\bsrc="([^"]+)"([^>]*)>[\s\S]*?<\/x-embed>/g, (m, a: string, src: string, b: string) => {
    if (!isDashBundlePath(src)) return m;
    const poster = /\bdata-poster="([^"]+)"/.exec(a + b)?.[1];
    return `<x-embed${a}${b}>${poster ? `<img src="${poster}" alt="" style="display:block;width:100%;height:100%;object-fit:cover;object-position:top">` : ''}</x-embed>`;
  });
  // images beside the deck
  const srcs = [...new Set([...out.matchAll(/<img\b[^>]*?\bsrc="([^"]+)"/g)].map((m) => m[1]))];
  for (const src of srcs) {
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) continue;
    const d = read ? await read(src).then(imageData).catch(() => { throw new Error(t('slides.pptx.asset')); })
      : await fetch(base + src.replace(/^\.?\//, '')).then(imageData).catch(() => null);
    if (d) out = out.split(`src="${src}"`).join(`src="${d}"`);
  }
  // <x-embed src="uploads/…/X.dc.html"> → an empty frame the page's board script fills in (BOARDS)
  out = out.replace(/<x-embed\b([^>]*?)\bsrc="([^"]+)"([^>]*)>[\s\S]*?<\/x-embed>/g, (m, a: string, src: string, b: string) =>
    isBoardEmbedPath(src) ? `<x-embed${a}data-board="${src}"${b}></x-embed>` : m,
  );
  // <x-embed style="…">inner</x-embed> → a sandboxed frame running the same markup
  out = out.replace(/<x-embed\b(?![^>]*\bdata-board=)([^>]*)>([\s\S]*?)<\/x-embed>/g, (_m, attrs: string, inner: string) => {
    // a built-in effect (data-fx) is handed the preset's page
    const fx = /\bdata-fx="([^"]*)"/.exec(attrs);
    if (fx && !inner.trim()) inner = fxMarkup(fx[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'), live ? { live: true } : { at: FX_STILL_MS }) ?? '';
    const doc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${EMBED_CSP}"><style>html,body{margin:0;background:transparent}</style>${inner}`;
    return `<x-embed${attrs}><iframe sandbox="allow-scripts" srcdoc="${esc(doc)}" style="display:block;width:100%;height:100%;border:0;background:transparent"></iframe></x-embed>`;
  });
  return drawSlideArt(out);
}

/**
 * Artboards imported from a canvas, run in the exported page: the artboard
 * runtime is written into the page once (#dc-boards), and each embed gets a
 * frame running it, sized to cover the embed. A moving artboard loops from
 * when its slide shows; printing, it stands at its still.
 */
const BOARDS = `
(function(){
  var el=document.getElementById('dc-boards');if(!el)return;
  var d=JSON.parse(el.textContent),live=!document.documentElement.hasAttribute('data-print');
  [].forEach.call(document.querySelectorAll('x-embed[data-board]'),function(x){
    var src=x.getAttribute('data-board'),b=d.boards[src];if(!b)return;
    var w=parseFloat(x.style.width)||b.size[0],h=parseFloat(x.style.height)||b.size[1];
    var k=Math.max(w/b.size[0],h/b.size[1]);
    var f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.setAttribute('tabindex','-1');
    f.style.cssText='position:absolute;left:0;top:0;border:0;background:transparent;transform-origin:0 0;width:'+b.size[0]+'px;height:'+b.size[1]+'px;transform:translate('+(w-b.size[0]*k)/2+'px,'+(h-b.size[1]*k)/2+'px) scale('+k+')';
    x.style.overflow='hidden';
    var props={};try{props=JSON.parse(x.getAttribute('data-props')||'{}')}catch(e){}
    addEventListener('message',function(e){
      if(e.source!==f.contentWindow||!e.data||e.data.dc!=='ready')return;
      f.contentWindow.postMessage({dc:'render',file:src,source:d.files[src],files:d.files,props:props,mode:'play',selected:null},'*');
      if(!live||!b.moving)return;
      var host=x.closest('.dc-slide-host'),t0=null;
      (function tick(now){var on=!host||host.hasAttribute('data-vis');if(on&&t0===null)t0=now;if(!on)t0=null;if(on)f.contentWindow.postMessage({dcMotion:'seek',t:now-t0,n:-1},'*');requestAnimationFrame(tick)})(performance.now());
    });
    f.srcdoc=d.doc;x.appendChild(f);
  });
})();`;

/** The data BOARDS runs on, as a script element; empty when no slide embeds an artboard. */
async function boardData(sources: string[]): Promise<string> {
  const s = useStore.getState();
  // a frozen dashboard is not run in a page that stands alone: its kept picture is shown (standalone)
  const files = Object.fromEntries(Object.entries(boardFilesFor(sources, (p) => display(s, p))).filter(([f]) => !isDashBundlePath(f)));
  const embedded = Object.keys(files).filter((f) => sources.some((src) => src.includes(`src="${f}"`)));
  if (!embedded.length) return '';
  const runtime = await fetch(`${SERVER}/sandbox/runtime.js`).then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.statusText))));
  const boards = Object.fromEntries(
    embedded.map((f) => {
      const props = parseDc(files[f]).props;
      return [f, { size: boardSize(props) ?? [1280, 720], moving: !!timeSpec(props) }];
    }),
  );
  const json = JSON.stringify({ doc: boardFrameDoc({ inline: runtime }), files, boards }).replace(/</g, '\\u003c');
  return `<script type="application/json" id="dc-boards">${json}</script>`;
}

/** The base styles a deck's slides are drawn on: an HTML deck's browser defaults, or the inline subset's. */
function slideBaseOf(deck: ReturnType<typeof deckOf>, W: number, H: number): string {
  return sceneBaseCss(W, H, isHtmlDeck(deck) ? SLIDE_HTML_BASE_CSS : SLIDE_BASE_CSS);
}

/** The deck's typefaces and (an HTML deck) its shared deck.css, after the base styles so its rules win. */
function deckHead(deck: ReturnType<typeof deckOf>): string {
  const s = useStore.getState();
  return slideHeadMarkup(deck, (p) => (p === DECK_CSS ? display(s, DECK_CSS) : undefined));
}

const playerLabels = () => ({
  view: t('slides.export.playerView'),
  overview: t('slides.export.playerOverview'),
  auto: t('slides.export.playerAuto'),
  notes: t('slides.export.playerNotes'),
  fullscreen: t('slides.export.playerFullscreen'),
  page: t('slides.export.playerPage'),
  long: t('slides.export.playerLong'),
  landscape: t('slides.export.playerLandscape'),
  dismiss: t('slides.export.playerDismiss'),
});

/** `player` plays the deck; `print` lays it out one slide per page and prints itself; `pdf` is the same layout without the script, for the server's Chrome. */
async function buildHtml(mode: 'player' | 'print' | 'pdf', notes = false): Promise<string> {
  const print = mode !== 'player';
  const s = useStore.getState();
  const deck = deckOf(s);
  const [W, H] = deckSize(deck);
  const base = s.project ? api.rawBase(s.project) : '';
  const read = slideImageReader(s.project);
  const html = isHtmlDeck(deck);
  const ids = slideIds(s).filter((id) => !isHidden(id));
  const parts: string[] = [];
  const sources: string[] = [];
  const sec = sectionLabels(deck, ids);
  for (const id of ids) {
    const src = display(s, slideFile(id));
    if (src) {
      // speaker notes stay in the project unless the person asked for them in the file
      const body = notes ? src : src.replace(/<aside\b[\s\S]*?<\/aside>/gi, '');
      sources.push(body);
      parts.push(`<div class="dc-slide-host" data-slide="${esc(id)}"${sec[id] ? ` data-sec="${esc(sec[id])}"` : ''}>${await standalone(body, base, read, !print, html)}</div>`);
    }
  }
  const boards = await boardData(sources);
  // the file stands alone: fonts written in, so it opens offline; those that cannot be are named
  let head = deckHead(deck);
  if (!print) {
    const faces = await inlineFaceMarkup(deck, base);
    head = [faces.markup, deckHead({ ...deck, faces: {} })].filter(Boolean).join('\n');
    if (faces.online.length) toast(t('slides.export.fontsOnline', { families: faces.online.join(', ') }));
  }
  const page = print
    ? `@page{size:${W}px ${H}px;margin:0}html,body{margin:0;background:#fff}.deck>.dc-slide-host{break-after:page}`
    : deckPlayerCss(W, H);
  return `<!doctype html>
<html${print ? ' data-print' : ' data-mode="play"'}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(deck.title)}</title>
<style>${slideBaseOf(deck, W, H)}${html ? (print ? SLIDE_STILL_CSS : SLIDE_REDUCED_CSS) : ''}${page}</style>
${head}
</head>
<body>
<div class="deck">
${parts.join('\n')}
</div>
${boards ? `${boards}\n<script>${BOARDS}</script>` : ''}
${mode === 'print' ? '<script>addEventListener("load",function(){setTimeout(function(){print()},800)})</script>' : mode === 'player' ? `<script>${deckPlayerScript(W, H, { notes, labels: playerLabels(), style: longStyleOf(deck) })}</script>` : ''}
</body>
</html>
`;
}

/** The whole deck as Markdown (the download and "Copy all as Markdown"), an adopted deck's words written in. */
function deckMarkdown(): string {
  const s = useStore.getState();
  const words = withContentWords();
  const slides = slideIds(s).flatMap((id) => {
    const source = display(s, slideFile(id));
    return source ? [{ id, source: words(source) }] : [];
  });
  return deckToMarkdown(deckOf(s), slides, { notesLabel: t('slides.export.mdNotes') });
}

/** The slide at `id` (null: the first), or the whole deck, on the clipboard as Markdown. */
function copyDeckMarkdown(which: string | null | true): Promise<boolean> {
  const s = useStore.getState();
  const stem = fileStem(deckOf(s).title, 'deck');
  if (which === true) return copyMarkdown(deckMarkdown(), stem);
  const id = which ?? slideIds(s)[0];
  const source = id ? display(s, slideFile(id)) : undefined;
  return copyMarkdown(source ? slideToMarkdown(withContentWords()(source), { notesLabel: t('slides.export.mdNotes') }) : '', `${stem}-${id ?? 'slide'}`);
}

export async function exportDeck(kind: 'pdf' | 'html' | 'htmlNotes' | 'md' | 'notes'): Promise<void> {
  const s = useStore.getState();
  const deck = deckOf(s);
  const name = (deck.title || 'deck').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'deck';
  try {
    if (kind === 'notes') {
      const text = slideIds(s)
        .map((id, i) => {
          const src = display(s, slideFile(id));
          return `${i + 1}. ${slideTitle(src, id)}\n${notesOf(src) || t('slides.export.noNotes')}\n`;
        })
        .join('\n');
      return download(t('slides.export.notesFile', { name }), new Blob([text], { type: 'text/plain;charset=utf-8' }));
    }
    if (kind === 'md') return download(`${name}.md`, new Blob([deckMarkdown()], { type: 'text/markdown;charset=utf-8' }));
    if (kind === 'html' || kind === 'htmlNotes') return download(`${name}.html`, new Blob([await buildHtml('player', kind === 'htmlNotes')], { type: 'text/html' }));
    // Chrome on the machine prints it and the file is saved; with none, the browser's print window opens and the person picks Save as PDF
    await savePdf(`${name}.pdf`, {
      html: await buildHtml('pdf'),
      paper: 'page',
      print: async () => {
        if (printWindow(await buildHtml('print'))) toast(t('slides.export.savePdf'));
      },
    });
  } catch (e) {
    toast((e as Error).message, 'error');
  }
}

/** One slide drawn on its own page, at the slide's size. Embeds are separate frames and come out empty. `inspect` sees the laid-out page before it is drawn (the open deck's self-check). */
export async function slidePng(id: string, scale: number, inspect?: (win: Window) => void): Promise<Blob> {
  const s = useStore.getState();
  const deck = deckOf(s);
  const [W, H] = deckSize(deck);
  const src = display(s, slideFile(id));
  if (!src) throw new Error(id);
  const base = s.project ? api.rawBase(s.project) : '';
  const read = slideImageReader(s.project);
  const htmlDeck = isHtmlDeck(deck);
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${slideBaseOf(deck, W, H)}${htmlDeck ? SLIDE_STILL_CSS : ''}html,body{margin:0;background:#fff}</style>${deckHead(deck)}</head><body><div class="dc-slide-host">${await standalone(src, base, read, false, htmlDeck)}</div></body></html>`;
  return htmlToPng(html, { width: W, height: H, scale, inspect, base });
}

/** The slide at `id` (null: the first; true: every shown slide) as PNG files. */
export async function exportSlideImages(which: string | null | true): Promise<void> {
  const s = useStore.getState();
  const stem = fileStem(deckOf(s).title, 'deck');
  const ids = which === true ? slideIds(s).filter((id) => !isHidden(id)) : [which ?? slideIds(s)[0]];
  for (const [i, id] of ids.entries()) {
    const n = which === true ? i + 1 : slideIds(s).indexOf(id) + 1;
    if (!(await saveImage(t('common.image.fileSlide', { name: stem, n }), () => slidePng(id, 1)))) return;
  }
  if (ids.length > 1) toast(t('slides.export.imagesDone', { total: ids.length }));
}

/** The slide at `id` (null: the first) on the clipboard. */
function copySlideImage(which: string | null): Promise<boolean> {
  const s = useStore.getState();
  const id = which ?? slideIds(s)[0];
  return copyImage(t('common.image.fileSlide', { name: fileStem(deckOf(s).title, 'deck'), n: slideIds(s).indexOf(id) + 1 }), () => slidePng(id, 2));
}

/** Shows one slide, by its id or its number in the deck (headless.ts). */
export function pickSlide(what: string): boolean {
  const ids = slideIds(useStore.getState());
  const id = ids.includes(what) ? what : /^\d+$/.test(what) ? ids[Number(what) - 1] : undefined;
  if (!id) return false;
  goToSlide(id);
  return true;
}

/**
 * What the menu offers for a deck, in the order people ask for it: the one-file PDF first.
 * `onConvertMotion` adds "Convert to Motion…" as its own family at the end: conversion makes
 * another project rather than a file, and it is the only path there, so it lives in this menu
 * instead of a separate top-bar icon (.design/deck-to-motion.md).
 */
export function slidesExportItems(direct: boolean | null, onConvertMotion?: () => void): ExportItem[] {
  return [
    { id: 'pdf', label: t('common.transfer.label.pdf'), hint: pdfHint(t('common.transfer.hint.slidesPdf'), direct), icon: <FilePdf />, run: () => exportDeck('pdf') },
    { id: 'pptx', label: t('slides.pptx.label'), hint: t('slides.pptx.hint'), icon: <FileText />, run: exportDeckPptx },
    { id: 'png', label: t('common.transfer.label.png'), hint: t('common.transfer.hint.slideOne'), icon: <Picture />, run: () => exportSlideImages(useStore.getState().slide) },
    { id: 'copy-png', label: t('common.transfer.label.copyPng'), hint: t('common.transfer.hint.slideOne'), icon: <CopyPicture />, run: async () => void (await copySlideImage(useStore.getState().slide)) },
    { id: 'pngs', label: t('common.transfer.label.pngs'), hint: t('common.transfer.hint.slidesEvery'), icon: <Picture />, run: () => exportSlideImages(true) },
    { id: 'html', label: t('common.transfer.label.html'), hint: t('common.transfer.hint.slidesHtml'), icon: <FileText />, rule: true, run: () => exportDeck('html') },
    { id: 'html-notes', label: t('common.transfer.label.htmlNotes'), hint: t('common.transfer.hint.slidesHtmlNotes'), icon: <FileText />, run: () => exportDeck('htmlNotes') },
    { id: 'md', label: t('common.transfer.label.markdown'), hint: t('common.transfer.hint.slidesMarkdown'), icon: <FileText />, run: () => exportDeck('md') },
    { id: 'copy-md', label: t('common.transfer.label.copyMarkdownSlide'), hint: t('common.transfer.hint.slideCopyMd'), icon: <CopyPicture />, run: async () => void (await copyDeckMarkdown(useStore.getState().slide)) },
    { id: 'copy-md-all', label: t('common.transfer.label.copyMarkdownAll'), hint: t('common.transfer.hint.slidesCopyMdAll'), icon: <CopyPicture />, run: async () => void (await copyDeckMarkdown(true)) },
    { id: 'notes', label: t('common.transfer.label.notes'), hint: t('common.transfer.hint.slidesNotes'), icon: <FileText />, run: () => exportDeck('notes') },
    ...(onConvertMotion
      ? [{ id: 'convert-motion', label: t('slides.convert.button'), hint: t('slides.convert.buttonHint'), icon: <Film />, rule: true, run: onConvertMotion }]
      : []),
  ];
}
