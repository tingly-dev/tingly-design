import type { Mode, ReviewPin, RuntimePointer } from '@dc/core';
import { box, handleSpots, rectOf } from './geometry';
import type { Handle, Resize } from './types';

/**
 * What the artboard runtime draws over the page in edit mode: hover and selection boxes, resize
 * handles, the marquee, the template indicator, review pins, prototype-link badges and the live
 * pointers of everyone else changing the page. The module holds no state; the runtime passes the
 * values each frame reads and the few it writes back (`setSpots`, the overlay element, the pointer
 * nodes). The strings built here are the overlay's contract, so they are not to be reshaped.
 */

export const BLUE = '#2f6fed';
const AMBER = '#d97706';

/** The remarks' pins: a numbered amber disc hung on each element's top left corner, a blue ring on the one being written. */
export function drawPins(pins: ReviewPin[], unit: number, instances: (tid: number) => Element[]): string[] {
  const size = 22 * unit;
  const out: string[] = [];
  for (const pin of pins) {
    const el = instances(pin.tid)[0];
    const r = el ? rectOf(el) : null;
    if (!r) continue;
    // mostly outside the element's corner, so the words under it stay readable
    const x = Math.max(0, r.left - size * 0.7);
    const y = Math.max(0, r.top - size * 0.7);
    const ring = pin.focus ? `0 0 0 ${3 * unit}px #fff,0 0 0 ${4.5 * unit}px ${BLUE}` : `0 0 0 ${2 * unit}px #fff`;
    out.push(
      `<div style="position:fixed;left:${x}px;top:${y}px;width:${size}px;height:${size}px;border-radius:50%;background:${AMBER};color:#fff;box-shadow:${ring};font:600 ${12 * unit}px/${size}px system-ui;text-align:center">${pin.n}</div>`,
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

export interface OverlayCtx {
  /** the file's current mode and what it has selected or is pointing at */
  mode: Mode;
  editing: HTMLElement | null;
  hover: number | null;
  externalHover: number | null;
  selected: number | null;
  selection: number[];
  /** review mode: nothing is selected, and the remarks hang as pins */
  reviewOn: boolean;
  pins: ReviewPin[];
  reviewUnit: number;
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  indicator: { x: number; y: number; w: number; h: number } | null;
  dragActive: boolean;
  groupDragActive: boolean;
  resize: Resize | null;
  /** the handles the hit test uses; recomputed whenever no resize is in flight */
  setSpots(spots: { at: Handle; x: number; y: number }[]): void;
  instances(tid: number): Element[];
  resizable(tid: number | null): boolean;
  linkTarget(el: Element): string;
  isLocked(el: Element | null | undefined): boolean;
  overlay: HTMLElement;
}

export function drawBoxes(ctx: OverlayCtx): void {
  const out: string[] = [];
  if (!ctx.resize) ctx.setSpots([]);
  const marked = new Set<Element>();
  const badgeFor = (el: Element) => {
    const host = (el.matches('[data-goto], a[href]') ? el : el.closest('[data-goto], a[href]')) as Element | null;
    if (!host || marked.has(host) || !ctx.linkTarget(host)) return;
    const hr = rectOf(host);
    if (!hr) return;
    marked.add(host);
    out.push(linkBadge(hr));
  };
  if (ctx.mode === 'edit' && !ctx.editing) {
    const hover = ctx.externalHover ?? ctx.hover;
    if (hover !== null && hover !== ctx.selected) {
      for (const el of ctx.instances(hover)) {
        const r = rectOf(el);
        if (r) out.push(box(r, `border:1px solid ${BLUE}`));
        badgeFor(el);
      }
    }
    if (!ctx.reviewOn && ctx.selection.length) {
      // a box round every selected element; the primary one is stronger and, alone, carries the resize handles
      const primary = ctx.selected;
      for (const tid of ctx.selection) {
        // during a drag the picked element is drawn where the pointer put it: reading its box every
        // frame would force a layout of the whole page, the one thing a drag must not do
        if ((ctx.dragActive && tid === primary) || ctx.groupDragActive) continue;
        const els = ctx.instances(tid);
        for (const el of els) {
          const r = rectOf(el);
          if (!r) continue;
          out.push(box(r, `border:${tid === primary ? 1.5 : 1}px solid ${BLUE}`));
          badgeFor(el);
        }
        if (tid !== primary || ctx.selection.length > 1 || ctx.dragActive || ctx.groupDragActive) continue;
        if (els.length !== 1) continue;
        const can = ctx.resizable(tid);
        if (can && !ctx.resize) ctx.setSpots(handleSpots(rectOf(els[0]) ?? new DOMRect()));
        const corners = can ? handleSpots(rectOf(els[0]) ?? new DOMRect()) : ctx.isLocked(els[0]) ? [] : handleSpots(rectOf(els[0]) ?? new DOMRect()).filter((h) => h.at.length === 2);
        for (const { x, y } of corners) {
          out.push(box({ left: x - 3.5, top: y - 3.5, width: 7, height: 7 }, `background:#fff;border:1.5px solid ${BLUE}`));
        }
      }
    }
    if (ctx.marquee) out.push(box({ left: ctx.marquee.x0, top: ctx.marquee.y0, width: ctx.marquee.x1 - ctx.marquee.x0, height: ctx.marquee.y1 - ctx.marquee.y0 }, `border:1px solid ${BLUE};background:rgba(47,111,237,0.08)`));
    if (ctx.reviewOn) out.push(...drawPins(ctx.pins, ctx.reviewUnit, ctx.instances));
    if (ctx.indicator) out.push(box({ left: ctx.indicator.x, top: ctx.indicator.y, width: ctx.indicator.w, height: ctx.indicator.h }, `background:${BLUE};border-radius:1px`));
    if (ctx.resize?.active) {
      const r = ctx.resize.el.getBoundingClientRect();
      for (const g of ctx.resize.guides) out.push(box(g.axis === 'x' ? { left: g.at, top: 0, width: 1, height: innerHeight } : { left: 0, top: g.at, width: innerWidth, height: 1 }, `background:#e5484d`));
      const x = Math.round(ctx.resize.kx * 100);
      const y = Math.round(ctx.resize.ky * 100);
      const label = ctx.resize.scale ? (x === y ? `${x}%` : `${x}% × ${y}%`) : `${ctx.resize.w} × ${ctx.resize.h}`;
      out.push(
        `<div style="position:fixed;left:${r.left + r.width / 2}px;top:${r.bottom + 8}px;transform:translateX(-50%);padding:2px 6px;border-radius:4px;background:${BLUE};color:#fff;font:600 12px/1.4 system-ui;white-space:nowrap">${label}</div>`,
      );
    }
  }
  const html = out.join('');
  if (ctx.overlay.innerHTML !== html) ctx.overlay.innerHTML = html;
}

// ---------------------------------------------------------- live pointers

export interface PointerNode {
  node: HTMLDivElement;
  drawn: string;
  fresh: boolean;
}

const GLIDE = 'left .35s cubic-bezier(.2,.8,.2,1),top .35s cubic-bezier(.2,.8,.2,1)';
const CURSOR_PATH = 'M1 1v14l3.6-3.4L7.2 18l2.6-1.1L7.3 10.6H12z';

/**
 * Who else is changing this page, and where (`.design/live-pointers.md`): a mouse cursor in each
 * participant's colour, its name on a pill beside it, resting at the lower right corner of the
 * element it changed, which keeps a faint frame in the same colour. Each pointer is one node that
 * keeps its place between frames, so moving to another element glides there and going idle fades
 * out. The runtime owns the layer and the node map and passes them in.
 */
/** a looking participant's mark instead of the arrow: an eye (outline and pupil) in the same 14x20 box */
const EYE_PATH = 'M0.5 9c2.2-4 4.4-5.6 6.5-5.6S11.3 5 13.5 9c-2.2 4-4.4 5.6-6.5 5.6S2.7 13 0.5 9zM7 7.2a1.8 1.8 0 1 0 .01 0z';

export function drawPointers(pointers: { list: RuntimePointer[]; unit: number }, layer: HTMLElement, pointerNodes: Map<string, PointerNode>, instances: (tid: number) => Element[]): void {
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
      layer.appendChild(node);
      at = { node, drawn: '', fresh: true };
      pointerNodes.set(p.id, at);
    }
    const pad = 3 * u;
    // the cursor's tip rests on the element's lower right corner, pulled inside when the page edge is too near for its name
    const nameW = (p.label.length * 6.4 + 12) * u;
    const tipX = Math.min(r.right, Math.max(r.left, innerWidth - nameW - 16 * u));
    const tipY = Math.min(r.bottom, Math.max(r.top, innerHeight - 34 * u));
    const key = [r.left, r.top, r.width, r.height, tipX, tipY, p.color, p.label, p.fading, u, at.fresh, p.mode ?? 'write'].join('|');
    if (key === at.drawn) continue;
    at.drawn = key;
    const [frame, cursor] = Array.from(at.node.children) as HTMLElement[];
    at.node.style.cssText = `position:fixed;left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + 2 * pad}px;height:${r.height + 2 * pad}px;opacity:${at.fresh || p.fading ? 0 : 1};transition:${at.fresh ? 'none' : `${GLIDE},width .35s cubic-bezier(.2,.8,.2,1),height .35s cubic-bezier(.2,.8,.2,1),opacity ${p.fading ? '1.2s' : '.15s'} ease`}`;
    if (p.fading) at.node.dataset.fading = '';
    else delete at.node.dataset.fading;
    frame.style.cssText = `position:absolute;inset:0;border:${1.5 * u}px ${p.mode === 'read' ? 'dashed' : 'solid'} ${p.color}${p.mode === 'read' ? '66' : '88'};border-radius:${4 * u}px;background:${p.mode === 'read' ? 'none' : `${p.color}10`}`;
    cursor.style.cssText = `position:absolute;left:${tipX - r.left + pad}px;top:${tipY - r.top + pad}px;transition:${at.fresh ? 'none' : GLIDE}`;
    const svg = cursor.firstElementChild as SVGElement;
    svg.style.cssText = `position:absolute;left:${-1 * u}px;top:${-1 * u}px;width:${14 * u}px;height:${20 * u}px;overflow:visible;filter:drop-shadow(0 ${u}px ${2 * u}px rgba(0,0,0,.3))`;
    const path = svg.firstElementChild as SVGElement;
    path.setAttribute('d', p.mode === 'read' ? EYE_PATH : CURSOR_PATH);
    path.setAttribute('fill-rule', 'evenodd');
    path.style.cssText = `fill:${p.color};stroke:#fff;stroke-width:1.2;stroke-linejoin:round`;
    const name = cursor.lastElementChild as HTMLElement;
    name.textContent = p.label;
    name.style.cssText = `position:absolute;left:${12 * u}px;top:${15 * u}px;white-space:nowrap;background:${p.mode === 'read' ? `${p.color}cc` : p.color};color:#fff;font:600 ${11 * u}px/1.5 system-ui,sans-serif;padding:0 ${6 * u}px;border-radius:${9 * u}px ${9 * u}px ${9 * u}px ${2 * u}px;box-shadow:0 ${u}px ${3 * u}px rgba(0,0,0,.22)`;
    // drawn once in place unseen, then shown: it fades in where it lands instead of flying in from a corner
    if (at.fresh) at.fresh = false;
  }
  for (const [id, at] of pointerNodes) {
    if (seen.has(id)) continue;
    at.node.remove();
    pointerNodes.delete(id);
  }
}
