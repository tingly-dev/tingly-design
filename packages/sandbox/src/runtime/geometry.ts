import { LOCK_ATTR, rootElement, type StyleSet } from '@dc/core';
import { docFor } from '../template';
import type { Handle, MoveEntry } from './types';

/**
 * The geometry of the artboard runtime: element boxes, the declarations that move them, batch
 * align/distribute, the marquee's hits, overlay boxes and resize handles. The module holds no state;
 * the runtime supplies its source, mount, DOM lookup, lock test and `entryOf` through `GeometryCtx`.
 */

export interface GeometryCtx {
  source: string;
  mount: HTMLElement;
  instances(tid: number): Element[];
  isLocked(el: Element | null | undefined): boolean;
  entryOf(tid: number): MoveEntry | null;
}

export function rectOf(el: Element): DOMRect | null {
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

/** The declarations that put an element's box at a viewport point, keeping its visual width; a flow child becomes absolute. */
export function outSet(e: MoveEntry, targetLeft: number, targetTop: number, source: string): StyleSet | null {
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
    const doc = docFor(source);
    const srcParent = doc.elements[e.tid]?.parent;
    const ps = srcParent?.attrs.find((a) => a.name === 'style')?.value ?? '';
    if (srcParent?.parent && !/(^|;)\s*height\s*:/.test(ps)) parentSet.height = `${Math.round(pr.height)}px`;
  }
  const parentTid = Number(e.parent.getAttribute('data-dc-tid'));
  return { tid: e.tid, set, parentTid: Number.isFinite(parentTid) ? parentTid : null, parentSet };
}

export function moveSets(tids: number[], dx: number, dy: number, ctx: GeometryCtx): StyleSet[] {
  const out: StyleSet[] = [];
  for (const tid of tids) {
    const e = ctx.entryOf(tid);
    if (!e) continue;
    const s = outSet(e, e.rect.left + dx, e.rect.top + dy, ctx.source);
    if (s) out.push(s);
  }
  return out;
}

/** Set a batch's position and size. `x`/`y` are the element's left/top in its own parent, as the panel shows them. */
export function placeSets(tids: number[], x: number | undefined, y: number | undefined, w: number | undefined, h: number | undefined, ctx: GeometryCtx): StyleSet[] {
  const out: StyleSet[] = [];
  for (const tid of tids) {
    const e = ctx.entryOf(tid);
    if (!e) continue;
    let s: StyleSet | null;
    if (x !== undefined || y !== undefined) {
      const pr = e.parent.getBoundingClientRect();
      const baseLeft = pr.left + e.parent.clientLeft - e.parent.scrollLeft;
      const baseTop = pr.top + e.parent.clientTop - e.parent.scrollTop;
      s = outSet(e, x !== undefined ? baseLeft + x : e.rect.left, y !== undefined ? baseTop + y : e.rect.top, ctx.source);
    } else s = { tid, set: {}, parentTid: null, parentSet: {} };
    if (!s) continue;
    if (w !== undefined) s.set.width = `${Math.round(w)}px`;
    if (h !== undefined) s.set.height = `${Math.round(h)}px`;
    if (Object.keys(s.set).length) out.push(s);
  }
  return out;
}

export function alignSets(tids: number[], axis: 'x' | 'y', where: 'start' | 'center' | 'end', ctx: GeometryCtx): StyleSet[] {
  const es = tids.map(ctx.entryOf).filter((e): e is MoveEntry => !!e);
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
    const s = outSet(e, e.rect.left + (axis === 'x' ? delta : 0), e.rect.top + (axis === 'y' ? delta : 0), ctx.source);
    if (s) out.push(s);
  }
  return out;
}

export function distributeSets(tids: number[], axis: 'x' | 'y', ctx: GeometryCtx): StyleSet[] {
  const es = tids.map(ctx.entryOf).filter((e): e is MoveEntry => !!e);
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
    const s = outSet(e, e.rect.left + (axis === 'x' ? delta : 0), e.rect.top + (axis === 'y' ? delta : 0), ctx.source);
    if (s) out.push(s);
  }
  return out;
}

/** What a marquee released at these viewport points touched: outermost elements only, locked ones left out. */
export function marqueeHits(x0: number, y0: number, x1: number, y1: number, ctx: GeometryCtx): number[] {
  const root = rootElement(docFor(ctx.source));
  const rootTid = root?.tid ?? null;
  const hit = new Set<HTMLElement>();
  for (const el of Array.from(ctx.mount.querySelectorAll('[data-dc-tid]')) as HTMLElement[]) {
    const tid = Number(el.getAttribute('data-dc-tid'));
    if (tid === rootTid || ctx.isLocked(el) || el.hasAttribute('data-dc-off')) continue;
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

export function box(r: { left: number; top: number; width: number; height: number }, css: string): string {
  return `<div style="position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;box-sizing:border-box;${css}"></div>`;
}

export function handleSpots(r: DOMRect): { at: Handle; x: number; y: number }[] {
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

export function spotAt(x: number, y: number, spots: { at: Handle; x: number; y: number }[]): Handle | null {
  for (const h of spots) if (Math.abs(x - h.x) <= 6 && Math.abs(y - h.y) <= 6) return h.at;
  return null;
}
