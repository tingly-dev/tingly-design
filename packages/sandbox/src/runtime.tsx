/**
 * The artboard runtime: runs inside a sandboxed iframe, renders one
 * `.dc.html` with React, and turns pointer gestures into editor messages.
 *
 * In edit mode clicks select (they never reach the design's handlers),
 * double-click retypes literal text in place, and hover/selection outlines
 * are drawn here, inside the frame, so they line up at any canvas zoom.
 */
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
  DEFAULT_SCENE_MS,
  HIDE_CSS,
  LOCK_ATTR,
  MAX_SCALE,
  MIN_SCALE,
  SLIDE_BASE_CSS,
  boardTime,
  parseTime,
  timeSpec,
  sceneBaseCss,
  retypeKind,
  editFields,
  planRetype,
  RetypeError,
  rootElement,
  type DcElement,
  type FromRuntime,
  type Inspect,
  type Mode,
  type MotionStageInfo,
  type ReviewPin,
  type RuntimePointer,
  type StyleSet,
  type ToRuntime,
} from '@dc/core';
import { BUILD_CSS, showSteps } from './slide';
import { animateScene, type SceneAnim } from './sceneAnim';
import { answerSnaps } from '@dc/export/snap';
import { answerPptxCapture } from './pptxCapture';
import { post } from './post';
import { Boundary, DcComponent, host, docFor, type Ctx } from './template';

// an artboard embedded in a slide or scene hands the page a picture of itself when it exports (.design/export.md)
answerSnaps();

// ------------------------------------------------------------------- host

interface State {
  file: string;
  source: string;
  files: Record<string, string>;
  props: Record<string, unknown>;
  mode: Mode;
  selected: number | null;
  /** every selected element in this file; `selected` is the primary member */
  selection: number[];
  hover: number | null;
  editing: HTMLElement | null;
  pending: Extract<ToRuntime, { dc: 'render' }> | null;
  slide: { head: string; base: string; still?: boolean; size?: [number, number] } | null;
  /** a canvas artboard: the font faces of the project's installed design systems */
  faces: string;
  base: string;
  /** present mode: how far a slide's builds have played */
  step: number;
  /** a motion scene on the editor stage */
  motion: MotionStageInfo | null;
  /** an artboard that moves with time, drawn inside an embed: the time its host last sought (null = its still) */
  time: number | null;
  ctx(): Ctx;
}

const current: State = {
  file: '',
  source: '',
  files: {},
  props: {},
  mode: 'edit',
  selected: null,
  selection: [],
  hover: null,
  editing: null,
  pending: null,
  slide: null,
  faces: '',
  base: '',
  step: 0,
  motion: null,
  time: null,
  ctx() {
    return {
      tagged: true,
      files: this.files,
      file: this.file,
      mode: this.mode,
      slide: this.slide ? { base: this.slide.base, source: this.source, still: this.slide.still } : undefined,
      base: this.slide ? undefined : this.base || undefined,
      motion: this.slide && this.motion ? { format: this.motion.format, formats: this.motion.formats } : undefined,
    };
  },
};

host.mode = () => current.mode;
host.ctx = () => current.ctx();

const mount = document.getElementById('dc-app')!;
const root = createRoot(mount);
let renderKey = 0;
/** The source whose DOM is actually on screen (React commits asynchronously). */
let committedSource = '';
answerPptxCapture(mount, () => committedSource);
function Committed({ source }: { source: string }) {
  React.useLayoutEffect(() => {
    committedSource = source;
    if (!boardReady && window.parent !== window && !current.slide && timeSpec(docFor(source).props)) {
      // a moving artboard inside an embed: its host may seek it now
      boardReady = true;
      post({ dcMotion: 'embed-ready' } as unknown as FromRuntime);
    }
    if (current.slide && current.mode === 'play') post({ dc: 'steps', total: showSteps(mount, current.step) });
    markLinks();
  }, [source]);
  return null;
}

// hidden elements go everywhere, canvas artboards included (slides and scenes carry it in SLIDE_BASE_CSS)
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: HIDE_CSS }));

// slides: the subset's base styles once, the deck's typefaces whenever they change
let slideStyles: HTMLStyleElement | null = null;
let facesHtml = '';
/** Only font links and @font-face rules come here (`deck.ts` faceMarkup, and a canvas's installed systems). */
function injectFaces(html: string) {
  if (html === facesHtml) return;
  facesHtml = html;
  const holder = document.createElement('template');
  holder.innerHTML = html;
  document.head.querySelectorAll('[data-dc-face]').forEach((n) => n.remove());
  for (const n of Array.from(holder.content.children)) {
    if (n.tagName !== 'LINK' && n.tagName !== 'STYLE') continue;
    n.setAttribute('data-dc-face', '');
    document.head.appendChild(n);
  }
}

function slideHead() {
  if (!slideStyles) {
    slideStyles = document.createElement('style');
    document.head.appendChild(slideStyles);
  }
  const size = current.motion?.size ?? current.slide?.size;
  const css =
    (size ? sceneBaseCss(size[0], size[1], SLIDE_BASE_CSS) : SLIDE_BASE_CSS) + (current.motion ? MOTION_CSS : BUILD_CSS) + 'html,body{background:transparent;overflow:hidden}';
  if (slideStyles.textContent !== css) slideStyles.textContent = css;
  injectFaces(current.slide?.head ?? '');
}

/** A canvas artboard's own font faces: the design systems installed in the project. */
function boardHead() {
  injectFaces(current.faces);
}

function render() {
  const doc = docFor(current.source);
  post({ dc: 'error', message: doc.errors.length ? doc.errors.join('\n') : null });
  if (doc.slide) slideHead();
  else boardHead();
  // an artboard that declares $time draws from a time prop: the one its host sought, else what the editor set, else its still
  const spec = doc.slide ? null : timeSpec(doc.props);
  const props = spec ? { ...current.props, time: boardTime(spec, current.time ?? (current.props.time as number | undefined)) } : current.props;
  // no key on the component: a markup-only source change reconciles onto the drawn DOM (the
  // template's class cache remounts by itself when the page's script changed), so progressive
  // edits land element by element without the artboard — its pictures, embeds and text — flashing
  const body = <DcComponent source={current.source} file={current.file} props={props} ctx={current.ctx()} />;
  const tree = (
    <Boundary key={renderKey} file={current.file}>
      {doc.slide ? <div className="dc-slide-host">{body}</div> : body}
      <Committed source={current.source} />
    </Boundary>
  );
  if (!current.motion) return root.render(tree);
  // a scene's animations hold the page in a state React didn't write: put it back first,
  // and commit at once so no frame shows the scene without its timing
  sceneAnim?.clear();
  sceneAnim = null;
  flushSync(() => root.render(tree));
  animate();
}

// ----------------------------------------------------------------- motion

/** Pointer events follow what is on screen at the playhead; a landed (selected) element always takes them. */
const MOTION_CSS = '[data-dc-off]{pointer-events:none}[data-dc-rest]{pointer-events:auto}';

let sceneAnim: SceneAnim | null = null;
let sceneVisible: { el: Element; from: number; to: number }[] = [];
let sceneEls: Element[] = [];

/** Attach the scene's animations to what React just committed, then show the playhead's time. */
function animate() {
  sceneAnim?.clear();
  const section = mount.querySelector('.dc-slide-host > section');
  if (!section) return;
  const els = [section, ...Array.from(section.querySelectorAll('*'))];
  const duration = parseTime(section.getAttribute('data-duration') ?? undefined) ?? DEFAULT_SCENE_MS;
  sceneEls = els;
  sceneAnim = animateScene(els, 0, duration);
  sceneVisible = sceneAnim.visible;
  showTime();
}

/**
 * Stop the scene at the playhead; the selected element is drawn landed so what
 * you drag is what is written. On the scene's first moment every element is
 * landed, so the scene reads as a page to edit rather than an empty frame.
 */
function showTime() {
  const m = current.motion;
  if (!m || !sceneAnim) return;
  const rest = new Set<Element>(
    m.landed ? sceneEls : current.mode === 'edit' && current.selection.length ? current.selection.flatMap((t) => instances(t)) : [],
  );
  sceneAnim.setTime(m.t, rest);
  for (const { el, from, to } of sceneVisible) {
    const off = !m.landed && (m.t < from || m.t > to);
    if (off) el.setAttribute('data-dc-off', '');
    else el.removeAttribute('data-dc-off');
    if (rest.has(el)) el.setAttribute('data-dc-rest', '');
    else el.removeAttribute('data-dc-rest');
  }
  for (const f of Array.from(mount.querySelectorAll('x-embed[data-seek] > iframe')) as HTMLIFrameElement[]) {
    f.contentWindow?.postMessage({ dcMotion: 'seek', t: m.t, n: -1 }, '*');
  }
}

// a seekable embed that just loaded draws the playhead's time
window.addEventListener('message', (e) => {
  if (e.data?.dcMotion !== 'embed-ready' || !current.motion) return;
  (e.source as Window | null)?.postMessage({ dcMotion: 'seek', t: current.motion.t, n: -1 }, '*');
});

// ---------------------------------------------------------------- overlay

const BLUE = '#2f6fed';
const overlay = document.createElement('div');
overlay.setAttribute('aria-hidden', 'true');
overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
document.documentElement.appendChild(overlay);

let externalHover: number | null = null;
/** Review mode: clicks leave remarks, so nothing is selected, dragged or retyped, and the remarks hang as numbered pins. */
const review: { on: boolean; pins: ReviewPin[]; unit: number } = { on: false, pins: [], unit: 1 };
const AMBER = '#d97706';
let indicator: { x: number; y: number; w: number; h: number } | null = null;

function rectOf(el: Element): DOMRect | null {
  const r = el.getBoundingClientRect();
  if (r.width || r.height) return r;
  // display: contents wrappers (dc-import): union of the children
  let u: DOMRect | null = null;
  for (const c of Array.from(el.children)) {
    const cr = rectOf(c);
    if (!cr) continue;
    if (!u) u = DOMRect.fromRect(cr);
    else {
      const x = Math.min(u.x, cr.x);
      const y = Math.min(u.y, cr.y);
      u = new DOMRect(x, y, Math.max(u.right, cr.right) - x, Math.max(u.bottom, cr.bottom) - y);
    }
  }
  return u;
}

const instances = (tid: number) => Array.from(document.querySelectorAll(`[data-dc-tid="${tid}"]`));

/** A marquee drawn on empty stage space (viewport px), released to select what it touches. */
let marquee: { x0: number; y0: number; x1: number; y1: number; startX: number; startY: number; shift: boolean; meta: boolean; moved: boolean } | null = null;

/** One element in a batch move: its box when the gesture started and the parent the new left/top are measured from. */
interface MoveEntry {
  tid: number;
  el: HTMLElement;
  parent: HTMLElement;
  rect: DOMRect;
  abs: boolean;
  saved: { transform: string; transition: string };
}

/** Dragging a whole selection (with Alt: a copy of it). */
let groupDrag: { entries: MoveEntry[]; start: { x: number; y: number }; dx: number; dy: number; copy: boolean; active: boolean; pointerId: number } | null = null;

function entryOf(tid: number): MoveEntry | null {
  const el = instances(tid)[0] as HTMLElement | undefined;
  const parent = el?.parentElement?.closest('[data-dc-tid]') as HTMLElement | null;
  if (!el || !parent || isLocked(el)) return null;
  return { tid, el, parent, rect: el.getBoundingClientRect(), abs: getComputedStyle(el).position === 'absolute', saved: { transform: el.style.transform, transition: el.style.transition } };
}

/** The declarations that put an element's box at a viewport point, keeping its visual width; a flow child becomes absolute. */
function outSet(e: MoveEntry, targetLeft: number, targetTop: number): StyleSet | null {
  const pr = e.parent.getBoundingClientRect();
  const set: Record<string, string> = {
    left: `${Math.round(targetLeft - pr.left - e.parent.clientLeft + e.parent.scrollLeft)}px`,
    top: `${Math.round(targetTop - pr.top - e.parent.clientTop + e.parent.scrollTop)}px`,
  };
  const parentSet: Record<string, string> = {};
  if (!e.abs) {
    Object.assign(set, { position: 'absolute', width: `${Math.round(e.rect.width)}px`, margin: '0' });
    if (getComputedStyle(e.parent).position === 'static') parentSet.position = 'relative';
    // keep the parent from collapsing now that the element left the flow
    const doc = docFor(current.source);
    const srcParent = doc.elements[e.tid]?.parent;
    const ps = srcParent?.attrs.find((a) => a.name === 'style')?.value ?? '';
    if (srcParent?.parent && !/(^|;)\s*height\s*:/.test(ps)) parentSet.height = `${Math.round(pr.height)}px`;
  }
  const parentTid = Number(e.parent.getAttribute('data-dc-tid'));
  return { tid: e.tid, set, parentTid: Number.isFinite(parentTid) ? parentTid : null, parentSet };
}

function moveSets(tids: number[], dx: number, dy: number): StyleSet[] {
  const out: StyleSet[] = [];
  for (const tid of tids) {
    const e = entryOf(tid);
    if (!e) continue;
    const s = outSet(e, e.rect.left + dx, e.rect.top + dy);
    if (s) out.push(s);
  }
  return out;
}

/** Set a batch's position and size. `x`/`y` are the element's left/top in its own parent, as the panel shows them. */
function placeSets(tids: number[], x?: number, y?: number, w?: number, h?: number): StyleSet[] {
  const out: StyleSet[] = [];
  for (const tid of tids) {
    const e = entryOf(tid);
    if (!e) continue;
    let s: StyleSet | null;
    if (x !== undefined || y !== undefined) {
      const pr = e.parent.getBoundingClientRect();
      const baseLeft = pr.left + e.parent.clientLeft - e.parent.scrollLeft;
      const baseTop = pr.top + e.parent.clientTop - e.parent.scrollTop;
      s = outSet(e, x !== undefined ? baseLeft + x : e.rect.left, y !== undefined ? baseTop + y : e.rect.top);
    } else s = { tid, set: {}, parentTid: null, parentSet: {} };
    if (!s) continue;
    if (w !== undefined) s.set.width = `${Math.round(w)}px`;
    if (h !== undefined) s.set.height = `${Math.round(h)}px`;
    if (Object.keys(s.set).length) out.push(s);
  }
  return out;
}

function alignSets(tids: number[], axis: 'x' | 'y', where: 'start' | 'center' | 'end'): StyleSet[] {
  const es = tids.map(entryOf).filter((e): e is MoveEntry => !!e);
  if (es.length < 2) return [];
  const lo = (e: MoveEntry) => (axis === 'x' ? e.rect.left : e.rect.top);
  const hi = (e: MoveEntry) => (axis === 'x' ? e.rect.right : e.rect.bottom);
  let min = Infinity;
  let max = -Infinity;
  for (const e of es) {
    min = Math.min(min, lo(e));
    max = Math.max(max, hi(e));
  }
  const out: StyleSet[] = [];
  for (const e of es) {
    const delta = where === 'start' ? min - lo(e) : where === 'end' ? max - hi(e) : (min + max) / 2 - (lo(e) + hi(e)) / 2;
    const s = outSet(e, e.rect.left + (axis === 'x' ? delta : 0), e.rect.top + (axis === 'y' ? delta : 0));
    if (s) out.push(s);
  }
  return out;
}

function distributeSets(tids: number[], axis: 'x' | 'y'): StyleSet[] {
  const es = tids.map(entryOf).filter((e): e is MoveEntry => !!e);
  if (es.length < 3) return [];
  const centre = (e: MoveEntry) => (axis === 'x' ? e.rect.left + e.rect.width / 2 : e.rect.top + e.rect.height / 2);
  const sorted = [...es].sort((a, b) => centre(a) - centre(b));
  const first = centre(sorted[0]);
  const last = centre(sorted[sorted.length - 1]);
  const gap = (last - first) / (sorted.length - 1);
  const out: StyleSet[] = [];
  for (let i = 1; i < sorted.length - 1; i++) {
    const e = sorted[i];
    const delta = first + gap * i - centre(e);
    const s = outSet(e, e.rect.left + (axis === 'x' ? delta : 0), e.rect.top + (axis === 'y' ? delta : 0));
    if (s) out.push(s);
  }
  return out;
}

/** What a marquee released at these viewport points touched: outermost elements only, locked ones left out. */
function marqueeHits(x0: number, y0: number, x1: number, y1: number): number[] {
  const root = rootElement(docFor(current.source));
  const rootTid = root?.tid ?? null;
  const hit = new Set<HTMLElement>();
  for (const el of Array.from(mount.querySelectorAll('[data-dc-tid]')) as HTMLElement[]) {
    const tid = Number(el.getAttribute('data-dc-tid'));
    if (tid === rootTid || el.closest(`[${LOCK_ATTR}]`) || el.hasAttribute('data-dc-off')) continue;
    const r = rectOf(el);
    if (!r || (!r.width && !r.height)) continue;
    // touched (Figma's rule): any overlap counts
    if (r.right < x0 || r.left > x1 || r.bottom < y0 || r.top > y1) continue;
    hit.add(el);
  }
  const tids = new Set<number>();
  for (const el of hit) {
    let anc = el.parentElement?.closest('[data-dc-tid]') as HTMLElement | null;
    let nested = false;
    while (anc) {
      if (hit.has(anc)) {
        nested = true;
        break;
      }
      anc = (anc.parentElement?.closest('[data-dc-tid]') as HTMLElement | null | undefined) ?? null;
    }
    if (!nested) tids.add(Number(el.getAttribute('data-dc-tid')));
  }
  return [...tids];
}

function box(r: { left: number; top: number; width: number; height: number }, css: string): string {
  return `<div style="position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;box-sizing:border-box;${css}"></div>`;
}

/** The remarks' pins: a numbered amber disc hung on each element's top left corner, a blue ring on the one being written. */
function drawPins(): string[] {
  const size = 22 * review.unit;
  const out: string[] = [];
  for (const pin of review.pins) {
    const el = instances(pin.tid)[0];
    const r = el ? rectOf(el) : null;
    if (!r) continue;
    // mostly outside the element's corner, so the words under it stay readable
    const x = Math.max(0, r.left - size * 0.7);
    const y = Math.max(0, r.top - size * 0.7);
    const ring = pin.focus ? `0 0 0 ${3 * review.unit}px #fff,0 0 0 ${4.5 * review.unit}px ${BLUE}` : `0 0 0 ${2 * review.unit}px #fff`;
    out.push(
      `<div style="position:fixed;left:${x}px;top:${y}px;width:${size}px;height:${size}px;border-radius:50%;background:${AMBER};color:#fff;box-shadow:${ring};font:600 ${12 * review.unit}px/${size}px system-ui;text-align:center">${pin.n}</div>`,
    );
  }
  return out;
}

/** A small chain mark on a hotspot's top-right corner while editing, so a link is visible before presenting. */
function linkBadge(r: DOMRect): string {
  const s = 18;
  const x = Math.max(0, r.right - s + 2);
  const y = Math.max(0, r.top - 2);
  const icon = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M6.5 9.5l3-3M8.2 5.8l.6-.6a2.4 2.4 0 013.4 3.4l-.6.6M5.2 9.4l-.6.6a2.4 2.4 0 003.4 3.4l.6-.6" fill="none" stroke="#2f6fed" stroke-width="1.6" stroke-linecap="round"/></svg>';
  return `<div data-dc-link-badge="" style="position:fixed;left:${x}px;top:${y}px;width:${s}px;height:${s}px;box-sizing:border-box;border-radius:50%;background:#fff;border:1.5px solid ${BLUE};display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.18)">${icon}</div>`;
}

function drawBoxes() {
  const out: string[] = [];
  if (!resize) spots = [];
  const marked = new Set<Element>();
  const badgeFor = (el: Element) => {
    const host = (el.matches('[data-goto], a[href]') ? el : el.closest('[data-goto], a[href]')) as Element | null;
    if (!host || marked.has(host) || !linkTarget(host)) return;
    const hr = rectOf(host);
    if (!hr) return;
    marked.add(host);
    out.push(linkBadge(hr));
  };
  if (current.mode === 'edit' && !current.editing) {
    const hover = externalHover ?? current.hover;
    if (hover !== null && hover !== current.selected) {
      for (const el of instances(hover)) {
        const r = rectOf(el);
        if (r) out.push(box(r, `border:1px solid ${BLUE}`));
        badgeFor(el);
      }
    }
    if (!review.on && current.selection.length) {
      // a box round every selected element; the primary one is stronger and, alone, carries the resize handles
      const primary = current.selected;
      for (const tid of current.selection) {
        const els = instances(tid);
        for (const el of els) {
          const r = rectOf(el);
          if (!r) continue;
          out.push(box(r, `border:${tid === primary ? 1.5 : 1}px solid ${BLUE}`));
          badgeFor(el);
        }
        if (tid !== primary || current.selection.length > 1 || drag?.active || groupDrag?.active) continue;
        if (els.length !== 1) continue;
        const can = resizable(tid);
        if (can && !resize) spots = handleSpots(rectOf(els[0]) ?? new DOMRect());
        const corners = can ? handleSpots(rectOf(els[0]) ?? new DOMRect()) : isLocked(els[0]) ? [] : handleSpots(rectOf(els[0]) ?? new DOMRect()).filter((h) => h.at.length === 2);
        for (const { x, y } of corners) {
          out.push(box({ left: x - 3.5, top: y - 3.5, width: 7, height: 7 }, `background:#fff;border:1.5px solid ${BLUE}`));
        }
      }
    }
    if (marquee) out.push(box({ left: marquee.x0, top: marquee.y0, width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0 }, `border:1px solid ${BLUE};background:rgba(47,111,237,0.08)`));
    if (review.on) out.push(...drawPins());
    if (indicator) out.push(box({ left: indicator.x, top: indicator.y, width: indicator.w, height: indicator.h }, `background:${BLUE};border-radius:1px`));
    if (resize?.active) {
      const r = resize.el.getBoundingClientRect();
      for (const g of resize.guides) out.push(box(g.axis === 'x' ? { left: g.at, top: 0, width: 1, height: innerHeight } : { left: 0, top: g.at, width: innerWidth, height: 1 }, `background:#e5484d`));
      const x = Math.round(resize.kx * 100);
      const y = Math.round(resize.ky * 100);
      const label = resize.scale ? (x === y ? `${x}%` : `${x}% × ${y}%`) : `${resize.w} × ${resize.h}`;
      out.push(
        `<div style="position:fixed;left:${r.left + r.width / 2}px;top:${r.bottom + 8}px;transform:translateX(-50%);padding:2px 6px;border-radius:4px;background:${BLUE};color:#fff;font:600 12px/1.4 system-ui;white-space:nowrap">${label}</div>`,
      );
    }
  }
  const html = out.join('');
  if (overlay.innerHTML !== html) overlay.innerHTML = html;
}
// ---------------------------------------------------------- live pointers

/**
 * Who else is changing this page, and where (`.design/live-pointers.md`): a mouse cursor in each participant's
 * colour, its name on a pill beside it, resting at the lower right corner of the element it changed, which keeps
 * a faint frame in the same colour so it is clear what the cursor points at. Each pointer is one node that keeps
 * its place between frames, so moving to another element glides there and going idle fades out. Under the
 * selection, never in the way of a click, and left out of every export like the selection overlay.
 */
const pointerLayer = document.createElement('div');
pointerLayer.setAttribute('aria-hidden', 'true');
pointerLayer.dataset.dcPointers = '';
pointerLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
document.documentElement.insertBefore(pointerLayer, overlay);
const pointers: { list: RuntimePointer[]; unit: number } = { list: [], unit: 1 };
const pointerNodes = new Map<string, { node: HTMLDivElement; drawn: string; fresh: boolean }>();
const GLIDE = 'left .35s cubic-bezier(.2,.8,.2,1),top .35s cubic-bezier(.2,.8,.2,1)';
const CURSOR_PATH = 'M1 1v14l3.6-3.4L7.2 18l2.6-1.1L7.3 10.6H12z';

function drawPointers() {
  const seen = new Set<string>();
  const u = pointers.unit;
  for (const p of pointers.list) {
    const el = instances(p.tid)[0];
    const r = el ? rectOf(el) : null;
    if (!r) continue;
    seen.add(p.id);
    let at = pointerNodes.get(p.id);
    if (!at) {
      const node = document.createElement('div');
      node.dataset.dcPointer = p.id;
      node.innerHTML = `<div></div><div><svg viewBox="0 0 14 20" aria-hidden="true"><path d="${CURSOR_PATH}"/></svg><span></span></div>`;
      pointerLayer.appendChild(node);
      at = { node, drawn: '', fresh: true };
      pointerNodes.set(p.id, at);
    }
    const pad = 3 * u;
    // the cursor's tip rests on the element's lower right corner, pulled inside when the page edge is too near for its name
    const nameW = (p.label.length * 6.4 + 12) * u;
    const tipX = Math.min(r.right, Math.max(r.left, innerWidth - nameW - 16 * u));
    const tipY = Math.min(r.bottom, Math.max(r.top, innerHeight - 34 * u));
    const key = [r.left, r.top, r.width, r.height, tipX, tipY, p.color, p.label, p.fading, u, at.fresh].join('|');
    if (key === at.drawn) continue;
    at.drawn = key;
    const [frame, cursor] = Array.from(at.node.children) as HTMLElement[];
    at.node.style.cssText = `position:fixed;left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + 2 * pad}px;height:${r.height + 2 * pad}px;opacity:${at.fresh || p.fading ? 0 : 1};transition:${at.fresh ? 'none' : `${GLIDE},width .35s cubic-bezier(.2,.8,.2,1),height .35s cubic-bezier(.2,.8,.2,1),opacity ${p.fading ? '1.2s' : '.15s'} ease`}`;
    if (p.fading) at.node.dataset.fading = '';
    else delete at.node.dataset.fading;
    frame.style.cssText = `position:absolute;inset:0;border:${1.5 * u}px solid ${p.color}88;border-radius:${4 * u}px;background:${p.color}10`;
    cursor.style.cssText = `position:absolute;left:${tipX - r.left + pad}px;top:${tipY - r.top + pad}px;transition:${at.fresh ? 'none' : GLIDE}`;
    const svg = cursor.firstElementChild as SVGElement;
    svg.style.cssText = `position:absolute;left:${-1 * u}px;top:${-1 * u}px;width:${14 * u}px;height:${20 * u}px;overflow:visible;filter:drop-shadow(0 ${u}px ${2 * u}px rgba(0,0,0,.3))`;
    const path = svg.firstElementChild as SVGElement;
    path.style.cssText = `fill:${p.color};stroke:#fff;stroke-width:1.2;stroke-linejoin:round`;
    const name = cursor.lastElementChild as HTMLElement;
    name.textContent = p.label;
    name.style.cssText = `position:absolute;left:${12 * u}px;top:${15 * u}px;white-space:nowrap;background:${p.color};color:#fff;font:600 ${11 * u}px/1.5 system-ui,sans-serif;padding:0 ${6 * u}px;border-radius:${9 * u}px ${9 * u}px ${9 * u}px ${2 * u}px;box-shadow:0 ${u}px ${3 * u}px rgba(0,0,0,.22)`;
    // drawn once in place unseen, then shown: it fades in where it lands instead of flying in from a corner
    if (at.fresh) at.fresh = false;
  }
  for (const [id, at] of pointerNodes) {
    if (seen.has(id)) continue;
    at.node.remove();
    pointerNodes.delete(id);
  }
}

(function loop() {
  drawBoxes();
  drawPointers();
  requestAnimationFrame(loop);
})();

/** What a click lands on: the element under the pointer (a slide's text box as a whole), or the nearest one outside a locked branch. */
function tidOf(target: EventTarget | null): number | null {
  let el = (target as Element | null)?.closest?.('[data-dc-tid]') ?? null;
  // a slide's text box is one box: a click on one of its paragraphs picks the box (a double click still types in the paragraph)
  const box = current.slide ? el?.closest('[data-text][data-dc-tid]') : null;
  if (box) el = box;
  const locked = el?.closest(`[${LOCK_ATTR}]`);
  if (locked) el = locked.parentElement?.closest('[data-dc-tid]') ?? null;
  if (!el) return null;
  return Number(el.getAttribute('data-dc-tid'));
}

/** Locked elements (and what's inside them) are not moved, resized or retyped on the stage. */
const isLocked = (el: Element | undefined | null) => !!el?.closest(`[${LOCK_ATTR}]`);

// ---------------------------------------------------------------- inspect

const COMPUTED = [
  'display', 'position', 'flex-direction', 'flex-wrap', 'flex-grow', 'align-items', 'justify-content', 'gap',
  'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color', 'text-align',
  'background-color', 'background-image', 'opacity', 'border-radius', 'border-top-width', 'border-top-style', 'border-top-color',
  'box-shadow', 'left', 'top', 'transform', 'overflow',
];

function opaque(c: string): boolean {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return c !== 'transparent' && c !== '';
  const parts = m[1].split(/[,\s/]+/).filter(Boolean);
  return parts.length < 4 || parseFloat(parts[3]) > 0.5;
}

let lastInspect = '';
function inspect() {
  const tid = current.selected;
  const el = tid === null ? null : (instances(tid)[0] as HTMLElement | undefined);
  let info: Inspect | null = null;
  if (el && tid !== null) {
    const r = rectOf(el) ?? new DOMRect();
    const cs = getComputedStyle(el.style.display === 'contents' && el.firstElementChild ? el.firstElementChild : el);
    const computed: Record<string, string> = {};
    for (const k of COMPUTED) computed[k] = cs.getPropertyValue(k);
    computed['offset-left'] = String(el.offsetLeft);
    computed['offset-top'] = String(el.offsetTop);
    let backdrop = '#ffffff';
    for (let a: Element | null = el; a; a = a.parentElement) {
      const acs = getComputedStyle(a);
      const bg = acs.backgroundColor;
      if (opaque(bg)) {
        backdrop = bg;
        break;
      }
      // a gradient backdrop (slides often have one): its last stop covers the most area
      const stops = /gradient\(/.test(acs.backgroundImage) && acs.backgroundClip !== 'text' ? acs.backgroundImage.match(/rgba?\([^)]*\)/g) : null;
      const last = stops?.filter(opaque).at(-1);
      if (last) {
        backdrop = last;
        break;
      }
    }
    const p = el.parentElement?.closest('[data-dc-tid]') as HTMLElement | null;
    const pcs = p ? getComputedStyle(p) : null;
    const doc = docFor(current.source);
    const srcParent = doc.elements[tid]?.parent ?? null;
    info = {
      tid,
      rect: { x: r.left, y: r.top, w: r.width, h: r.height },
      count: instances(tid).length,
      computed,
      backdrop,
      parent: {
        tid: p ? Number(p.getAttribute('data-dc-tid')) : null,
        display: pcs?.display ?? 'block',
        flexDirection: pcs?.flexDirection ?? 'row',
        position: pcs?.position ?? 'static',
        hasHeight: !!(srcParent && /(^|;)\s*height\s*:/.test(srcParent.attrs.find((a) => a.name === 'style')?.value ?? '')),
      },
    };
  }
  const sig = JSON.stringify(info);
  if (sig !== lastInspect) {
    lastInspect = sig;
    post({ dc: 'inspect', info });
  }
}

let lastCounts = '';
function postCounts() {
  const counts: Record<number, number> = {};
  for (const el of Array.from(document.querySelectorAll('[data-dc-tid]'))) {
    const t = Number(el.getAttribute('data-dc-tid'));
    counts[t] = (counts[t] ?? 0) + 1;
  }
  const sig = JSON.stringify(counts);
  if (sig !== lastCounts) {
    lastCounts = sig;
    post({ dc: 'counts', counts });
  }
}

// layout settles over a few frames (fonts, images): keep the inspection fresh
setInterval(() => {
  if (current.mode === 'edit' && !drag?.active && !resize?.active) {
    inspect();
    postCounts();
  }
}, 250);

// ------------------------------------------------------------- gestures

const inEdit = () => current.mode === 'edit';
/** Editing gestures (drag, resize, retype) are off while a review is being written. */
const editing = () => inEdit() && !review.on;

interface Drag {
  tid: number;
  el: HTMLElement;
  parent: HTMLElement;
  start: { x: number; y: number };
  rect: DOMRect;
  /** the CSS width that keeps the element's visual width (content-box) */
  width: number;
  pointerId: number;
  /** the pointer went past the artboard: the editor draws and lands it (`.design/element-move.md`) */
  out: boolean;
  abs: boolean;
  axis: 'x' | 'y';
  siblings: HTMLElement[];
  active: boolean;
  mode: 'reorder' | 'out';
  drop: { target: number; where: 'before' | 'after' } | null;
  /** Alt held: the drag leaves a copy behind instead of moving (a drag out copies to another artboard) */
  alt: boolean;
  saved: { opacity: string; transform: string; transition: string };
}
let drag: Drag | null = null;
let suppressClick = false;

function draggable(tid: number): boolean {
  const doc = docFor(current.source);
  const el = doc.elements[tid];
  if (!el || !el.parent) return false; // top-level: the artboard itself
  for (let a: DcElement | null = el.parent; a; a = a.parent) if (a.tag === 'sc-for') return false;
  return instances(tid).length === 1 && !isLocked(instances(tid)[0]);
}

/** The source-level sibling of `tid` that contains the rendered element `domTid`. */
function sourceSibling(tid: number, domTid: number): number | null {
  const doc = docFor(current.source);
  const parent = doc.elements[tid]?.parent;
  let el = doc.elements[domTid];
  while (el && el.parent !== parent) el = el.parent as typeof el;
  return el && el.tid !== tid ? el.tid : null;
}

function startDrag(tid: number, e: PointerEvent) {
  const el = instances(tid)[0] as HTMLElement | undefined;
  const parent = el?.parentElement?.closest('[data-dc-tid]') as HTMLElement | null;
  if (!el || !parent) return;
  const cs = getComputedStyle(el);
  const pcs = getComputedStyle(parent);
  const axis: 'x' | 'y' = pcs.display.includes('flex') && !pcs.flexDirection.startsWith('column') ? 'x' : 'y';
  const siblings = (Array.from(parent.querySelectorAll('[data-dc-tid]')) as HTMLElement[]).filter((c) => {
    if (c === el || c.parentElement?.closest('[data-dc-tid]') !== parent) return false;
    const s = getComputedStyle(c);
    return s.position !== 'absolute' && s.position !== 'fixed' && s.display !== 'none';
  });
  const rect = el.getBoundingClientRect();
  const px = (...ps: string[]) => ps.reduce((n, p) => n + (parseFloat(cs.getPropertyValue(p)) || 0), 0);
  const width = cs.boxSizing === 'border-box' ? rect.width : rect.width - px('padding-left', 'padding-right', 'border-left-width', 'border-right-width');
  drag = {
    tid,
    el,
    parent,
    start: { x: e.clientX, y: e.clientY },
    rect,
    width,
    pointerId: e.pointerId,
    out: false,
    abs: cs.position === 'absolute',
    axis,
    siblings,
    active: false,
    mode: 'reorder',
    drop: null,
    alt: e.altKey,
    saved: { opacity: el.style.opacity, transform: el.style.transform, transition: el.style.transition },
  };
}

/** Put the element's own visual back after a drag that is drawn by the editor. */
function restoreDragVisual(d: Drag) {
  d.el.style.opacity = d.saved.opacity;
  d.el.style.transform = d.saved.transform;
  d.el.style.transition = d.saved.transition;
}

const pastEdge = (e: PointerEvent) => e.clientX < 0 || e.clientY < 0 || e.clientX > innerWidth || e.clientY > innerHeight;

function postElDrag(phase: 'start' | 'move' | 'end' | 'cancel', d: Drag, e: PointerEvent) {
  post({
    dc: 'elDrag',
    phase,
    tid: d.tid,
    rect: { x: d.rect.left, y: d.rect.top, w: d.rect.width, h: d.rect.height },
    width: d.width,
    x: e.clientX,
    y: e.clientY,
    // where inside the element it was grabbed: the editor keeps that point under the pointer
    grab: { x: d.start.x - d.rect.left, y: d.start.y - d.rect.top },
    alt: e.altKey,
    shift: e.shiftKey,
  });
}

function moveDrag(e: PointerEvent) {
  const d = drag;
  if (!d) return;
  const dx = e.clientX - d.start.x;
  const dy = e.clientY - d.start.y;
  if (!d.active && Math.hypot(dx, dy) < 4) return;
  if (!d.active) {
    d.active = true;
    d.el.style.transition = 'none';
    // once a drag really starts (not on a plain click): the pointer keeps reporting to this document after it leaves the artboard
    try {
      d.el.setPointerCapture(d.pointerId);
    } catch {
      // no capture (an old browser): the drag simply stops at the artboard's edge
    }
  }
  // out of the artboard: the editor draws the shadow and picks the target artboard
  if (d.out || pastEdge(e)) {
    if (!d.out) {
      d.out = true;
      restoreDragVisual(d);
      d.el.style.transition = 'none';
      d.el.style.opacity = '0.35';
      indicator = null;
      d.drop = null;
      postElDrag('start', d, e);
    } else postElDrag('move', d, e);
    return;
  }
  const pr = d.parent.getBoundingClientRect();
  const outside = e.clientX < pr.left - 16 || e.clientX > pr.right + 16 || e.clientY < pr.top - 16 || e.clientY > pr.bottom + 16;
  d.mode = d.abs || outside || !d.siblings.length ? 'out' : 'reorder';
  d.el.style.transition = 'none';
  if (d.mode === 'out') {
    indicator = null;
    d.drop = null;
    d.el.style.opacity = d.saved.opacity;
    d.el.style.transform = `translate(${dx}px, ${dy}px)`;
    return;
  }
  d.el.style.transform = d.saved.transform;
  d.el.style.opacity = '0.45';
  const p = d.axis === 'x' ? e.clientX : e.clientY;
  let before: HTMLElement | null = null;
  for (const s of d.siblings) {
    const r = s.getBoundingClientRect();
    const mid = d.axis === 'x' ? r.left + r.width / 2 : r.top + r.height / 2;
    if (p < mid) {
      before = s;
      break;
    }
  }
  const ref = before ?? d.siblings[d.siblings.length - 1];
  const rr = ref.getBoundingClientRect();
  const edge = before ? (d.axis === 'x' ? rr.left - 2 : rr.top - 2) : d.axis === 'x' ? rr.right + 1 : rr.bottom + 1;
  indicator =
    d.axis === 'x'
      ? { x: edge - 1, y: rr.top, w: 3, h: rr.height }
      : { x: Math.min(rr.left, d.rect.left), y: edge - 1, w: Math.max(rr.width, d.rect.width), h: 3 };
  const target = sourceSibling(d.tid, Number(ref.getAttribute('data-dc-tid')));
  d.drop = target === null ? null : { target, where: before ? 'before' : 'after' };
}

function endDrag(e: PointerEvent, cancel = false) {
  const d = drag;
  drag = null;
  indicator = null;
  if (!d) return;
  try {
    d.el.releasePointerCapture(d.pointerId);
  } catch {
    // capture was never taken
  }
  const restore = () => {
    d.el.style.opacity = d.saved.opacity;
    d.el.style.transform = d.saved.transform;
    d.el.style.transition = d.saved.transition;
  };
  if (!d.active || cancel) {
    if (d.out) postElDrag('cancel', d, e);
    return restore();
  }
  suppressClick = true;
  // the editor lands the element on another artboard; the source file is written there
  if (d.out) {
    restore();
    postElDrag('end', d, e);
    return;
  }
  if (d.mode === 'reorder') {
    restore();
    // Alt dragged inside a flow: leave a copy next to the original (it does not move in the flow)
    if (d.alt) post({ dc: 'duplicateMoved', sets: [{ tid: d.tid, set: {}, parentTid: null, parentSet: {} }] });
    else if (d.drop) post({ dc: 'move', tid: d.tid, ...d.drop });
    return;
  }
  const dx = e.clientX - d.start.x;
  const dy = e.clientY - d.start.y;
  const pr = d.parent.getBoundingClientRect();
  const left = Math.round(d.rect.left + dx - pr.left - d.parent.clientLeft + d.parent.scrollLeft);
  const top = Math.round(d.rect.top + dy - pr.top - d.parent.clientTop + d.parent.scrollTop);
  const set: Record<string, string> = { left: `${left}px`, top: `${top}px` };
  const parentSet: Record<string, string> = {};
  if (!d.abs) {
    Object.assign(set, { position: 'absolute', width: `${Math.round(d.rect.width)}px`, margin: '0' });
    if (getComputedStyle(d.parent).position === 'static') parentSet.position = 'relative';
    // keep the parent from collapsing now that the element left the flow
    const doc = docFor(current.source);
    const srcParent = doc.elements[d.tid]?.parent;
    const ps = srcParent?.attrs.find((a) => a.name === 'style')?.value ?? '';
    if (srcParent?.parent && !/(^|;)\s*height\s*:/.test(ps)) parentSet.height = `${Math.round(pr.height)}px`;
  }
  const parentTid = Number(d.parent.getAttribute('data-dc-tid'));
  const pid = Number.isFinite(parentTid) ? parentTid : null;
  // Alt held: the original stays and a copy lands where the pointer dropped (a drag out copies to another artboard)
  if (d.alt) post({ dc: 'duplicateMoved', sets: [{ tid: d.tid, set, parentTid: pid, parentSet }] });
  else post({ dc: 'dragout', tid: d.tid, set, parentTid: pid, parentSet });
}

// ------------------------------------------------------------- resizing

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const CURSORS: Record<Handle, string> = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
/** Where the selected element's handles are drawn now. */
let spots: { at: Handle; x: number; y: number }[] = [];

function handleSpots(r: DOMRect): { at: Handle; x: number; y: number }[] {
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return [
    { at: 'nw', x: r.left, y: r.top },
    { at: 'n', x: cx, y: r.top },
    { at: 'ne', x: r.right, y: r.top },
    { at: 'e', x: r.right, y: cy },
    { at: 'se', x: r.right, y: r.bottom },
    { at: 's', x: cx, y: r.bottom },
    { at: 'sw', x: r.left, y: r.bottom },
    { at: 'w', x: r.left, y: cy },
  ];
}

/** Elements with a size of their own: not the board or slide itself, not repeated, not drawn by a component. */
function resizable(tid: number | null): boolean {
  if (tid === null || !draggable(tid)) return false;
  const el = docFor(current.source).elements[tid];
  return !!el && !/^(sc-|dc-import$|helmet$|x-import$|br$|tr$|td$|th$|li$|option$)/.test(el.tag);
}

function spotAt(x: number, y: number): Handle | null {
  for (const h of spots) if (Math.abs(x - h.x) <= 6 && Math.abs(y - h.y) <= 6) return h.at;
  return null;
}

/** True while the editor's Scale tool is on: the handles scale the selection's content. */
let scaleMode = false;

interface Resize {
  tid: number;
  el: HTMLElement;
  at: Handle;
  start: { x: number; y: number };
  rect: DOMRect;
  /** border + padding, when the element's width is its content box */
  extra: { w: number; h: number };
  abs: boolean;
  left: number;
  top: number;
  saved: { width: string; height: string; left: string; top: string; transition: string; transform: string; transformOrigin: string };
  /** the Scale tool: preview by transforming, post a factor */
  scale: boolean;
  active: boolean;
  w: number;
  h: number;
  kx: number;
  ky: number;
  anchor: { x: number; y: number };
  clamped: boolean;
  guides: { axis: 'x' | 'y'; at: number }[];
}
let resize: Resize | null = null;

function startResize(tid: number, at: Handle, e: PointerEvent) {
  const el = instances(tid)[0] as HTMLElement | undefined;
  if (!el) return;
  const cs = getComputedStyle(el);
  const content = cs.boxSizing === 'content-box';
  const sum = (...ps: string[]) => ps.reduce((n, p) => n + (parseFloat(cs.getPropertyValue(p)) || 0), 0);
  const r = el.getBoundingClientRect();
  resize = {
    tid,
    el,
    at,
    start: { x: e.clientX, y: e.clientY },
    rect: r,
    extra: content
      ? { w: sum('padding-left', 'padding-right', 'border-left-width', 'border-right-width'), h: sum('padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width') }
      : { w: 0, h: 0 },
    abs: cs.position === 'absolute',
    left: parseFloat(cs.left) || 0,
    top: parseFloat(cs.top) || 0,
    saved: { width: el.style.width, height: el.style.height, left: el.style.left, top: el.style.top, transition: el.style.transition, transform: el.style.transform, transformOrigin: el.style.transformOrigin },
    scale: scaleMode,
    active: false,
    w: Math.round(r.width),
    h: Math.round(r.height),
    kx: 1,
    ky: 1,
    anchor: { x: 0, y: 0 },
    clamped: false,
    guides: [],
  };
}

/** Edges and centre lines of everything else on the page, to snap a moving edge to. */
function snapLines(self: Element): { x: number[]; y: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const o of Array.from(mount.querySelectorAll('[data-dc-tid]'))) {
    if (o === self || self.contains(o) || o.hasAttribute('data-dc-off')) continue;
    const r = o.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    xs.push(r.left, r.right, r.left + r.width / 2);
    ys.push(r.top, r.bottom, r.top + r.height / 2);
  }
  return { x: xs, y: ys };
}

function moveResize(e: PointerEvent) {
  const d = resize;
  if (!d) return;
  if (d.scale) return moveScale(d, e);
  let dx = e.clientX - d.start.x;
  let dy = e.clientY - d.start.y;
  if (!d.active && Math.hypot(dx, dy) < 2) return;
  d.active = true;
  d.guides = [];
  const east = d.at.includes('e');
  const west = d.at.includes('w');
  const south = d.at.includes('s');
  const north = d.at.includes('n');
  const k = e.altKey ? 2 : 1;
  // snap the moving edge to another element's edge or centre (not with Shift: the ratio wins)
  if (!e.shiftKey) {
    const lines = snapLines(d.el);
    const snap = (edge: number, list: number[]) => {
      let best: number | null = null;
      for (const v of list) if (Math.abs(v - edge) <= 8 && (best === null || Math.abs(v - edge) < Math.abs(best - edge))) best = v;
      return best;
    };
    if (east || west) {
      const edge = east ? d.rect.right + dx : d.rect.left + dx;
      const v = snap(edge, lines.x);
      if (v !== null) {
        dx += v - edge;
        d.guides.push({ axis: 'x', at: v });
      }
    }
    if (north || south) {
      const edge = south ? d.rect.bottom + dy : d.rect.top + dy;
      const v = snap(edge, lines.y);
      if (v !== null) {
        dy += v - edge;
        d.guides.push({ axis: 'y', at: v });
      }
    }
  }
  let w = d.rect.width + (east ? dx : west ? -dx : 0) * k;
  let h = d.rect.height + (south ? dy : north ? -dy : 0) * k;
  if (e.shiftKey && d.rect.width && d.rect.height) {
    const ratio = d.rect.width / d.rect.height;
    if (d.at.length === 2) {
      if (Math.abs(w / d.rect.width) > Math.abs(h / d.rect.height)) h = w / ratio;
      else w = h * ratio;
    } else if (east || west) h = w / ratio;
    else w = h * ratio;
  }
  w = Math.max(8, Math.round(w));
  h = Math.max(8, Math.round(h));
  d.w = w;
  d.h = h;
  const el = d.el;
  el.style.transition = 'none';
  if (east || west || e.shiftKey) el.style.width = `${w - d.extra.w}px`;
  if (north || south || e.shiftKey) el.style.height = `${h - d.extra.h}px`;
  if (d.abs) {
    const gw = w - d.rect.width;
    const gh = h - d.rect.height;
    // the edge that moves is the one dragged (both, from the centre with Alt); the other stays
    if (west || (e.altKey && east)) el.style.left = `${Math.round(d.left - (e.altKey ? gw / 2 : gw))}px`;
    if (north || (e.altKey && south)) el.style.top = `${Math.round(d.top - (e.altKey ? gh / 2 : gh))}px`;
  }
}

/**
 * The Scale tool's drag: transform the element as a preview, anchored at the opposite corner (or
 * the centre with Alt), then hand the editor one factor per axis so the file is rewritten.
 * A corner scales both axes together; an edge scales its own axis only.
 */
function moveScale(d: Resize, e: PointerEvent) {
  const dx = e.clientX - d.start.x;
  const dy = e.clientY - d.start.y;
  if (!d.active && Math.hypot(dx, dy) < 2) return;
  d.active = true;
  const east = d.at.includes('e');
  const west = d.at.includes('w');
  const south = d.at.includes('s');
  const north = d.at.includes('n');
  const corner = d.at.length === 2;
  const centre = e.altKey;
  d.anchor = { x: east ? 0 : west ? 1 : 0.5, y: south ? 0 : north ? 1 : 0.5 };
  const clamp = (k: number) => {
    const c = Math.min(MAX_SCALE, Math.max(MIN_SCALE, k));
    if (c !== k) d.clamped = true;
    return c;
  };
  let kx = 1;
  let ky = 1;
  if (corner) {
    const rx = 1 + (east ? dx : -dx) / Math.max(1, d.rect.width);
    const ry = 1 + (south ? dy : -dy) / Math.max(1, d.rect.height);
    // follow the axis the pointer moved further; both axes then take that one factor
    let k = Math.abs(rx - 1) >= Math.abs(ry - 1) ? rx : ry;
    if (centre) k = 1 + (k - 1) * 2;
    k = clamp(k);
    kx = ky = k;
  } else {
    if (east || west) {
      let k = 1 + (east ? dx : -dx) / Math.max(1, d.rect.width);
      if (centre) k = 1 + (k - 1) * 2;
      kx = clamp(k);
    }
    if (south || north) {
      let k = 1 + (south ? dy : -dy) / Math.max(1, d.rect.height);
      if (centre) k = 1 + (k - 1) * 2;
      ky = clamp(k);
    }
  }
  d.kx = kx;
  d.ky = ky;
  d.w = Math.round(d.rect.width * kx);
  d.h = Math.round(d.rect.height * ky);
  const el = d.el;
  el.style.transition = 'none';
  el.style.transformOrigin = `${d.anchor.x * 100}% ${d.anchor.y * 100}%`;
  el.style.transform = `${d.saved.transform} scale(${kx}, ${ky})`.trim();
}

function endResize(cancel = false) {
  const d = resize;
  resize = null;
  if (!d) return;
  const restore = () => {
    if (!d.el.isConnected) return;
    Object.assign(d.el.style, d.saved);
  };
  if (!d.active || cancel) return restore();
  if (d.scale) {
    restore();
    suppressClick = true;
    if (d.kx !== 1 || d.ky !== 1) {
      post({
        dc: 'scaled',
        tid: d.tid,
        kx: d.kx,
        ky: d.ky,
        anchor: d.anchor,
        rect: { w: d.rect.width, h: d.rect.height },
        clamped: d.clamped,
      });
    }
    return;
  }
  suppressClick = true;
  const set: Record<string, string | null> = {};
  const sized = { w: d.el.style.width !== d.saved.width, h: d.el.style.height !== d.saved.height };
  if (sized.w) set.width = d.el.style.width;
  if (sized.h) set.height = d.el.style.height;
  if (d.abs) {
    if (d.el.style.left !== d.saved.left) set.left = d.el.style.left;
    if (d.el.style.top !== d.saved.top) set.top = d.el.style.top;
  }
  // a size that grows with its parent ("fill") would ignore the new value: it becomes fixed
  const parent = d.el.parentElement?.closest('[data-dc-tid]') as HTMLElement | null;
  const pcs = parent ? getComputedStyle(parent) : null;
  if (pcs?.display.includes('flex')) {
    const row = !pcs.flexDirection.startsWith('column');
    const style = docFor(current.source).elements[d.tid]?.attrs.find((a) => a.name === 'style')?.value ?? '';
    const has = (p: string) => new RegExp(`(^|;)\\s*${p}\\s*:`).test(style);
    if ((row ? sized.w : sized.h) && (has('flex') || has('flex-grow'))) Object.assign(set, { flex: null, 'flex-grow': null });
    if ((row ? sized.h : sized.w) && has('align-self')) set['align-self'] = null;
  }
  post({ dc: 'resize', tid: d.tid, set });
  // a change re-renders the page; if nothing was written, put the element back as it was
  setTimeout(restore, 1500);
}

// ------------------------------------------------------- marquee, group drag

/** A marquee starts on empty stage space; a plain click there still selects the board (the click fires when it did not move). */
function startMarquee(e: PointerEvent) {
  marquee = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, startX: e.clientX, startY: e.clientY, shift: e.shiftKey, meta: e.metaKey || e.ctrlKey, moved: false };
}

function moveMarquee(e: PointerEvent) {
  const m = marquee;
  if (!m) return;
  if (!m.moved && Math.hypot(e.clientX - m.startX, e.clientY - m.startY) < 4) return;
  m.moved = true;
  m.x0 = Math.min(m.startX, e.clientX);
  m.y0 = Math.min(m.startY, e.clientY);
  m.x1 = Math.max(m.startX, e.clientX);
  m.y1 = Math.max(m.startY, e.clientY);
}

function endMarquee(e: PointerEvent, cancel = false) {
  const m = marquee;
  marquee = null;
  if (!m || cancel || !m.moved) return;
  suppressClick = true;
  const x0 = Math.min(m.startX, e.clientX);
  const y0 = Math.min(m.startY, e.clientY);
  const x1 = Math.max(m.startX, e.clientX);
  const y1 = Math.max(m.startY, e.clientY);
  post({ dc: 'marquee', tids: marqueeHits(x0, y0, x1, y1), shift: m.shift, meta: m.meta });
}

function startGroupDrag(e: PointerEvent) {
  const entries: MoveEntry[] = [];
  for (const tid of current.selection) {
    if (!draggable(tid)) continue;
    const en = entryOf(tid);
    if (en) entries.push(en);
  }
  if (!entries.length) return;
  // no pointer capture yet: until the pointer really moves this may be a plain or modified click,
  // and capturing here would retarget that click to the first selected element
  groupDrag = { entries, start: { x: e.clientX, y: e.clientY }, dx: 0, dy: 0, copy: e.altKey, active: false, pointerId: e.pointerId };
}

function moveGroupDrag(e: PointerEvent) {
  const g = groupDrag;
  if (!g) return;
  const dx = e.clientX - g.start.x;
  const dy = e.clientY - g.start.y;
  if (!g.active && Math.hypot(dx, dy) < 4) return;
  if (!g.active) {
    g.active = true;
    // a real drag: the pointer keeps reporting past the artboard's edge
    try {
      g.entries[0].el.setPointerCapture(g.pointerId);
    } catch {
      // no capture (an old browser): the drag simply stops at the artboard's edge
    }
  }
  g.dx = dx;
  g.dy = dy;
  for (const en of g.entries) {
    en.el.style.transition = 'none';
    en.el.style.transform = `${en.saved.transform} translate(${dx}px, ${dy}px)`.trim();
  }
}

function endGroupDrag(e: PointerEvent, cancel = false) {
  const g = groupDrag;
  groupDrag = null;
  if (!g) return;
  if (g.active) {
    try {
      g.entries[0].el.releasePointerCapture(g.pointerId);
    } catch {
      // capture was never taken
    }
  }
  for (const en of g.entries) {
    en.el.style.transform = en.saved.transform;
    en.el.style.transition = en.saved.transition;
  }
  if (!g.active || cancel) return;
  suppressClick = true;
  const dx = e.clientX - g.start.x;
  const dy = e.clientY - g.start.y;
  const sets = g.entries.map((en) => outSet(en, en.rect.left + dx, en.rect.top + dy)).filter((s): s is StyleSet => !!s);
  if (!sets.length) return;
  if (g.copy) post({ dc: 'duplicateMoved', sets });
  else post({ dc: 'styleSets', sets });
}

document.addEventListener(
  'mousemove',
  (e) => {
    if (!editing() || drag || resize || groupDrag || marquee) return;
    const at = spotAt(e.clientX, e.clientY);
    document.documentElement.style.cursor = at ? CURSORS[at] : '';
  },
  true,
);

document.addEventListener(
  'pointerdown',
  (e) => {
    if (!editing()) return;
    if (current.editing?.contains(e.target as Node)) return;
    e.preventDefault();
    if (current.editing) commitText();
    if (e.button !== 0) return;
    const at = spotAt(e.clientX, e.clientY);
    if (at && current.selected !== null) return startResize(current.selected, at, e);
    const root = rootElement(docFor(current.source));
    const tid = tidOf(e.target);
    // empty stage space: a marquee (a plain click there still picks the board)
    if (tid === null || (root && tid === root.tid)) return startMarquee(e);
    // grabbing any selected element drags the whole selection; Alt drags a copy of it
    const inside = current.selection.find((s) => {
      const el = instances(s)[0];
      return !!el && el.contains(e.target as Node);
    });
    if (inside === undefined) return;
    // a multi-selection drags as a group (Alt drags a copy of it); a single element keeps the
    // single drag, whose Alt drag-out copies it to another artboard (`.design/element-move.md`)
    if (current.selection.length > 1) return startGroupDrag(e);
    if (draggable(inside)) startDrag(inside, e);
  },
  true,
);
document.addEventListener('pointermove', (e) => (resize ? moveResize(e) : drag ? moveDrag(e) : groupDrag ? moveGroupDrag(e) : marquee ? moveMarquee(e) : undefined), true);
document.addEventListener('pointerup', (e) => (resize ? endResize() : drag ? endDrag(e) : groupDrag ? endGroupDrag(e) : marquee ? endMarquee(e) : undefined), true);
window.addEventListener('blur', () => {
  if (resize) endResize(true);
  else if (drag) endDrag(new PointerEvent('pointerup'), true);
  else if (groupDrag) endGroupDrag(new PointerEvent('pointerup'), true);
  else if (marquee) endMarquee(new PointerEvent('pointerup'), true);
});

for (const type of ['mousedown', 'mouseup', 'submit', 'auxclick']) {
  document.addEventListener(
    type,
    (e) => {
      if (inEdit() && !current.editing?.contains(e.target as Node)) e.preventDefault();
    },
    true,
  );
}

// ---------------------------------------------------------- prototype links

let lastActivity = 0;
/** At most a few times a second: the pointer moved while presenting. */
function activity() {
  const now = Date.now();
  if (now - lastActivity < 150) return;
  lastActivity = now;
  post({ dc: 'activity' });
}

/** The link an element carries while presenting: `data-goto`, else an `<a>`'s `href`. */
function linkTarget(el: Element): string {
  return (el.getAttribute('data-goto') ?? el.getAttribute('href') ?? '').trim();
}

/** A click or Enter on a link: an in-page anchor scrolls here; anything else is handed to the host to resolve and jump. */
function tapLink(raw: string) {
  if (!raw) return;
  if (raw.startsWith('#')) {
    document.getElementById(raw.slice(1))?.scrollIntoView({ behavior: 'smooth' });
    return;
  }
  post({ dc: 'goto', target: raw });
}

/**
 * Presenting, the elements with a link are real links: Tab reaches them and
 * Enter opens them. Nothing is written to the file; edit mode takes it back.
 */
function markLinks() {
  const links = mount.querySelectorAll<HTMLElement>('[data-goto], a[href]');
  const play = current.mode === 'play';
  for (const el of links) {
    if (play) {
      if (!el.hasAttribute('data-dc-link')) {
        el.setAttribute('data-dc-link', '');
        if (!el.hasAttribute('tabindex')) {
          el.setAttribute('tabindex', '0');
          el.dataset.dcLinkTab = '';
        }
        if (el.tagName !== 'A') el.setAttribute('role', 'link');
      }
      el.style.cursor = 'pointer';
    } else if (el.hasAttribute('data-dc-link')) {
      el.removeAttribute('data-dc-link');
      el.removeAttribute('role');
      if (el.dataset.dcLinkTab !== undefined) {
        el.removeAttribute('tabindex');
        delete el.dataset.dcLinkTab;
      }
      el.style.cursor = '';
    }
  }
}

// a focus ring for the link reached with Tab, in play mode only (not an export)
document.addEventListener('focusin', (e) => {
  if (inEdit()) return;
  const el = (e.target as Element).closest?.('[data-dc-link]') as HTMLElement | null;
  if (el) el.style.outline = `3px solid ${BLUE}`;
});
document.addEventListener('focusout', (e) => {
  const el = (e.target as Element).closest?.('[data-dc-link]') as HTMLElement | null;
  if (el) el.style.outline = '';
});

document.addEventListener(
  'click',
  (e) => {
    if (current.editing?.contains(e.target as Node)) return;
    if (inEdit()) {
      e.preventDefault();
      e.stopPropagation();
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      const tid = tidOf(e.target);
      current.selected = tid;
      // a plain click is a selection of one right away; with a modifier the editor answers with the new set
      if (!e.shiftKey && !e.metaKey && !e.ctrlKey) current.selection = tid === null ? [] : [tid];
      showTime();
      post({ dc: 'select', tid, shift: e.shiftKey, meta: e.metaKey || e.ctrlKey, x: e.clientX, y: e.clientY });
      return;
    }
    // play mode: a hotspot, or (canvas) a hand-written <a href>
    const link = (e.target as Element).closest?.('[data-goto], a[href]') as HTMLElement | null;
    if (link) {
      const raw = linkTarget(link);
      e.preventDefault();
      if (raw) return tapLink(raw);
    }
    // a slide with no link under the click still steps its builds / pages: the left third goes back
    if (current.slide) {
      post({ dc: 'key', key: e.clientX < innerWidth * 0.3 ? 'ArrowLeft' : 'ArrowRight', meta: false, shift: false, alt: false });
      return;
    }
  },
  true,
);

document.addEventListener(
  'contextmenu',
  (e) => {
    if (!inEdit()) return;
    e.preventDefault();
    // reviewing, the menu of what could be done to an element is not on offer
    if (review.on) return;
    const tid = tidOf(e.target);
    if (tid !== current.selected) {
      current.selected = tid;
      showTime();
      post({ dc: 'select', tid, shift: false, meta: false, x: e.clientX, y: e.clientY });
    }
    post({ dc: 'contextmenu', tid, x: e.clientX, y: e.clientY });
  },
  true,
);

document.addEventListener(
  'mousemove',
  (e) => {
    if (!inEdit()) {
      // presenting: the pointer over the slide tells the host to show its controls again
      if (current.mode === 'play') activity();
      return;
    }
    if (drag?.active || resize?.active) return;
    const tid = tidOf(e.target);
    if (tid !== current.hover) {
      current.hover = tid;
      post({ dc: 'hover', tid });
    }
  },
  true,
);
document.addEventListener('mouseleave', () => {
  current.hover = null;
  post({ dc: 'hover', tid: null });
});

function editableTids(): Set<number> {
  const doc = docFor(current.source);
  return new Set(doc.elements.filter((e) => retypeKind(doc, e) !== null).map((e) => e.tid));
}

/** The text of the text node under a point, to find which run of a mixed paragraph was double-clicked. */
function textUnder(x: number, y: number): string | undefined {
  const pos = (document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null }).caretPositionFromPoint?.(x, y);
  const node = pos?.offsetNode ?? document.caretRangeFromPoint?.(x, y)?.startContainer;
  return node?.nodeType === 3 ? node.textContent?.trim() || undefined : undefined;
}

let editingOriginal = '';
function beginText(el: HTMLElement) {
  current.editing = el;
  editingOriginal = el.innerText;
  try {
    el.contentEditable = 'plaintext-only';
  } catch {
    el.contentEditable = 'true';
  }
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.style.outline = `1.5px solid ${BLUE}`;
  el.style.outlineOffset = '1px';
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  el.addEventListener('blur', () => commitText(), { once: true });
}

document.addEventListener(
  'dblclick',
  (e) => {
    if (!editing()) return;
    e.preventDefault();
    e.stopPropagation();
    const el = (e.target as Element).closest?.('[data-dc-tid]') as HTMLElement | null;
    if (!el) return;
    const tid = Number(el.getAttribute('data-dc-tid'));
    if (isLocked(el)) return void post({ dc: 'noedit', tid, why: 'locked' });
    const doc = docFor(current.source);
    if (editableTids().has(tid)) {
      // text made only of values from the script: say so instead of doing nothing
      if (retypeKind(doc, doc.elements[tid]) === 'data') return void post({ dc: 'noedit', tid, why: 'data' });
      return beginText(el);
    }
    // not text: a picture, a link, a card of several parts. The editor opens a form for what it holds, or says it holds nothing
    const src = doc.elements[tid];
    if (!src || !editFields(doc, src).length) return void post({ dc: 'noedit', tid, why: 'nothing' });
    current.selected = tid;
    current.selection = [tid];
    showTime();
    post({ dc: 'select', tid, shift: false, meta: false, x: e.clientX, y: e.clientY });
    const r = rectOf(el);
    post({ dc: 'expand', tid, rect: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : { x: e.clientX, y: e.clientY, w: 0, h: 0 }, near: textUnder(e.clientX, e.clientY) });
  },
  true,
);

function commitText(cancel = false) {
  const el = current.editing;
  if (!el) return;
  current.editing = null;
  el.contentEditable = 'inherit';
  el.style.outline = '';
  el.style.outlineOffset = '';
  const text = el.innerText.replace(/\n$/, '');
  const tid = Number(el.getAttribute('data-dc-tid'));
  const item = el.hasAttribute('data-dc-item') ? Number(el.getAttribute('data-dc-item')) : null;
  const doc = docFor(current.source);
  const mixed = !!doc.elements[tid] && retypeKind(doc, doc.elements[tid]) === 'mixed';
  let refused: RetypeError | null = null;
  if (!cancel && mixed && text !== editingOriginal) {
    try {
      planRetype(doc, doc.elements[tid], editingOriginal, text, item);
    } catch (e) {
      if (!(e instanceof RetypeError)) throw e;
      refused = e;
    }
  }
  if (refused) {
    post({ dc: 'noedit', tid, why: refused.code });
    renderKey++;
    render();
  } else if (!cancel && text !== editingOriginal) post({ dc: 'text', tid, text, from: editingOriginal, item });
  else {
    renderKey++;
    render();
  }
  if (current.pending) {
    const p = current.pending;
    current.pending = null;
    onMessage(p);
  }
}

document.addEventListener(
  'keydown',
  (e) => {
    if (current.editing) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commitText();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        commitText(true);
      }
      return;
    }
    if (drag && e.key === 'Escape') {
      endDrag(new PointerEvent('pointerup'), true);
      return;
    }
    if (resize && e.key === 'Escape') {
      endResize(true);
      return;
    }
    // a link reached with Tab opens with Enter or Space
    if (!inEdit() && (e.key === 'Enter' || e.key === ' ')) {
      const active = document.activeElement as Element | null;
      const link = active?.closest?.('[data-dc-link]');
      if (link) {
        e.preventDefault();
        tapLink(linkTarget(link));
        return;
      }
    }
    const nav = /^(ArrowLeft|ArrowRight|ArrowUp|ArrowDown|PageUp|PageDown|Home|End| |f|F)$/.test(e.key);
    // presenting: Backspace goes back (to the slide a jump came from, else the previous one)
    const back = !!current.slide && current.mode === 'play' && e.key === 'Backspace';
    // playing an artboard, F still reaches the editor (full screen), as it does in a presentation
    const playFull = !current.slide && current.mode === 'play' && (e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey;
    if (!inEdit() && e.key !== 'Escape' && !(current.slide && nav) && !playFull && !back) return;
    if (!inEdit() && (nav || back) && !playFull) e.preventDefault();
    const t = e.target as HTMLElement;
    if (!inEdit() && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (inEdit() && !(e.metaKey || e.ctrlKey) ) e.preventDefault();
    if (inEdit() && (e.metaKey || e.ctrlKey) && /^[cvxzydg=+-]$/i.test(e.key)) e.preventDefault();
    post({ dc: 'key', key: e.key, meta: e.metaKey || e.ctrlKey, shift: e.shiftKey, alt: e.altKey });
  },
  true,
);

window.addEventListener(
  'wheel',
  (e) => {
    if (!inEdit() && !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    post({ dc: 'wheel', dx: e.deltaX * k, dy: e.deltaY * k, ctrl: e.ctrlKey || e.metaKey, x: e.clientX, y: e.clientY });
  },
  { passive: false },
);

// ----------------------------------------------------------------- export

/** What went wrong in a picture: html-to-image rejects with the failing <img>'s load Event, which has no message of its own. */
function exportError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return typeof err === 'string' && err ? err : 'the picture could not be made';
}

async function exportPng(id: string, scale: number, tid?: number) {
  const prevSel = current.selected;
  try {
    const node = (tid === undefined ? mount.querySelector('[data-dc-tid]') : instances(tid)[0]) as HTMLElement | null;
    if (!node) throw new Error('nothing to export');
    const broken = [...node.querySelectorAll('img')].find((i) => i.complete && !i.naturalWidth && i.getAttribute('src'));
    if (broken) throw new Error(`could not load the picture ${broken.getAttribute('src')!.slice(0, 120)}`);
    const { toPng } = await import('html-to-image');
    current.selected = null;
    overlay.innerHTML = '';
    const dataUrl = await toPng(node, { pixelRatio: scale, skipFonts: true, cacheBust: false });
    post({ dc: 'exported', id, dataUrl });
  } catch (err) {
    post({ dc: 'exported', id, error: exportError(err) });
  } finally {
    current.selected = prevSel;
  }
}

/**
 * The artboard as it is drawn now, as a page that stands alone: the document with the selection overlay,
 * scripts and security policy taken out, and the size of the artboard's root. The canvas's PDF lays one of
 * these on each page; what is already drawn needs no runtime.
 */
function snapshot(id: string) {
  try {
    const node = mount.querySelector('[data-dc-tid]') as HTMLElement | null;
    if (!node) throw new Error('nothing to export');
    const broken = [...node.querySelectorAll('img')].find((i) => i.complete && !i.naturalWidth && i.getAttribute('src'));
    if (broken) throw new Error(`could not load the picture ${broken.getAttribute('src')!.slice(0, 120)}`);
    const r = node.getBoundingClientRect();
    const copy = document.documentElement.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('script, meta[http-equiv], [aria-hidden="true"][style*="2147483647"], [data-dc-pointers]').forEach((n) => n.remove());
    // a text being retyped right now is drawn with its editing outline: print it as it will be
    copy.querySelectorAll<HTMLElement>('[contenteditable]').forEach((n) => {
      n.removeAttribute('contenteditable');
      n.style.outline = '';
      n.style.outlineOffset = '';
    });
    post({ dc: 'snapshotted', id, html: `<!doctype html>${copy.outerHTML}`, size: [Math.ceil(r.width), Math.ceil(r.height)] });
  } catch (err) {
    post({ dc: 'snapshotted', id, error: exportError(err) });
  }
}

// --------------------------------------------------------------- messages

function onMessage(m: ToRuntime) {
  if (m.dc === 'render') {
    if (current.editing) {
      current.pending = m;
      return;
    }
    const slide = m.slide ?? null;
    const motion = m.motion ?? null;
    const drawn = (x: MotionStageInfo | null) => (x ? JSON.stringify([x.format, x.formats, x.size]) : '');
    const changed =
      m.source !== current.source ||
      m.files !== current.files ||
      JSON.stringify(m.props) !== JSON.stringify(current.props) ||
      m.mode !== current.mode ||
      JSON.stringify(slide) !== JSON.stringify(current.slide) ||
      (m.faces ?? '') !== current.faces ||
      (m.base ?? '') !== current.base ||
      drawn(motion) !== drawn(current.motion);
    if (m.mode !== current.mode || m.source !== current.source) current.step = 0;
    Object.assign(current, { file: m.file, source: m.source, files: m.files, props: m.props, mode: m.mode, selected: m.selected, selection: m.selection ?? (m.selected != null ? [m.selected] : []), slide, faces: m.faces ?? '', base: m.base ?? '', motion });
    document.documentElement.dataset.mode = m.mode;
    if (changed) render();
    else showTime();
  } else if (m.dc === 'select') {
    current.selected = m.tid;
    current.selection = m.selection ?? (m.tid != null ? [m.tid] : []);
    showTime();
    inspect();
  } else if (m.dc === 'seek') {
    if (current.motion) current.motion = { ...current.motion, t: m.t, landed: m.landed };
    showTime();
  } else if (m.dc === 'hover') {
    externalHover = m.tid;
  } else if (m.dc === 'review') {
    review.on = m.on;
    review.pins = m.pins;
    review.unit = m.unit;
    document.documentElement.style.cursor = m.on ? 'crosshair' : '';
  } else if (m.dc === 'pointers') {
    pointers.list = m.pointers;
    pointers.unit = m.unit;
  } else if (m.dc === 'scaleMode') {
    scaleMode = m.on;
  } else if (m.dc === 'moveSel') {
    post({ dc: 'styleSets', group: m.group, sets: moveSets(m.tids, m.dx, m.dy) });
  } else if (m.dc === 'place') {
    post({ dc: 'styleSets', group: m.group, sets: placeSets(m.tids, m.x, m.y, m.w, m.h) });
  } else if (m.dc === 'align') {
    post({ dc: 'styleSets', group: m.group, sets: alignSets(m.tids, m.axis, m.where) });
  } else if (m.dc === 'distribute') {
    post({ dc: 'styleSets', group: m.group, sets: distributeSets(m.tids, m.axis) });
  } else if (m.dc === 'mode') {
    current.mode = m.mode;
    document.documentElement.dataset.mode = m.mode;
    renderKey++;
    render();
  } else if (m.dc === 'step') {
    current.step = m.step;
    post({ dc: 'steps', total: showSteps(mount, m.step) });
  } else if (m.dc === 'export') {
    void exportPng(m.id, m.scale, m.tid);
  } else if (m.dc === 'snapshot') {
    snapshot(m.id);
  } else if (m.dc === 'measureRoot') {
    // where an element dropped in from another artboard is measured from
    const root = rootElement(docFor(current.source));
    const el = root ? (instances(root.tid)[0] as HTMLElement | undefined) : undefined;
    const r = el?.getBoundingClientRect() ?? DOMRect.fromRect({ x: 0, y: 0, width: innerWidth, height: innerHeight });
    const cs = el ? getComputedStyle(el) : null;
    post({
      dc: 'rootRect',
      id: m.id,
      measure: {
        rect: { x: r.left, y: r.top, w: r.width, h: r.height },
        borderLeft: el ? el.clientLeft : 0,
        borderTop: el ? el.clientTop : 0,
        scrollLeft: el?.scrollLeft ?? 0,
        scrollTop: el?.scrollTop ?? 0,
        position: cs?.position ?? 'static',
      },
    });
  } else if (m.dc === 'edit') {
    // the element may only exist after the render that is on its way
    let tries = 0;
    const tid = m.tid;
    const attempt = () => {
      // tids are positions in the source: only trust them once that source is rendered
      const el = committedSource === current.source ? (instances(tid)[0] as HTMLElement | undefined) : undefined;
      if (el && editableTids().has(tid)) {
        current.selected = tid;
        showTime();
        beginText(el);
      } else if (tries++ < 20) setTimeout(attempt, 50);
    };
    attempt();
  }
}

/**
 * An artboard drawn inside an embed (a slide's or a motion scene's): its host
 * seeks it like any seekable embed. It draws that time at once and answers
 * once the frame has it, so a render waits for the right picture.
 */
let boardReady = false;
function seekBoard(t: number, n: number) {
  current.time = t;
  if (current.source && !docFor(current.source).slide) flushSync(render);
  requestAnimationFrame(() => post({ dcMotion: 'seeked', n } as unknown as FromRuntime));
}

window.addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  const d = e.data as { dcMotion?: string; t?: unknown; n?: unknown } | null;
  if (d && d.dcMotion === 'seek' && typeof d.t === 'number') return seekBoard(d.t, typeof d.n === 'number' ? d.n : -1);
  const m = e.data as ToRuntime;
  if (!m || typeof m !== 'object' || !('dc' in m)) return;
  onMessage(m);
});

window.addEventListener('error', (e) => post({ dc: 'error', message: e.message }));
post({ dc: 'ready' });
