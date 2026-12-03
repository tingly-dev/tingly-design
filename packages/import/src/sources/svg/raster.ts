import type { XElement, XNode } from '../../model';
import { svgMarkup } from './serialize';

/**
 * A fallback that stays as inline SVG is editable (one element, still a
 * vector) and exact. A very large one is not: hundreds of shapes under a
 * filter freeze selection and make every rerender expensive. Those are
 * drawn once as PNGs instead, which the report calls what they are:
 * pictures that cannot be taken apart. The decision is data here; drawing
 * and uploading belong to the caller (the editor's canvas, or Chrome in
 * the CLI).
 */

/** A fallback this big is worth a picture rather than inline SVG. */
export const RASTER_MIN_ELEMENTS = 80;
/** …or this much drawing content (bytes of markup, styles excluded). */
export const RASTER_MIN_BYTES = 24_000;

export interface RasterTarget {
  node: XElement;
  /** the standalone SVG to draw */
  markup: string;
  width: number;
  height: number;
  /** the SVG feature that forced the fallback (filter, mask, clipPath, path…) */
  reason: string;
  /** drawable elements inside it */
  elements: number;
  /** a meaningful file stem, e.g. "brand-logo-filter-1" */
  name: string;
}

/** Drawable elements below a node: its `<style>` and `<defs>` are resources, not marks. */
function drawables(n: XNode): number {
  if (n.kind !== 'el') return 0;
  if (n.ns === 'svg' && (n.tag === 'style' || n.tag === 'defs')) return 0;
  return 1 + n.children.reduce((sum, c) => sum + drawables(c), 0);
}

/** Bytes of markup that are drawing, not the copied stylesheet. */
function contentBytes(n: XNode): number {
  if (n.kind === 'text') return n.text.length;
  if (n.ns === 'svg' && n.tag === 'style') return 0;
  return n.tag.length + 8 + n.attrs.reduce((s, [k, v]) => s + k.length + v.length + 4, 0) + n.style.length + n.children.reduce((s, c) => s + contentBytes(c), 0);
}

/**
 * Every fallback under `root` that is large enough to be a picture. `stem`
 * comes from the imported file's name, so kept PNGs read like the drawing
 * they came from ("brand-logo-filter-1.png").
 */
export function collectRasterTargets(root: XElement, stem = 'drawing'): RasterTarget[] {
  const out: RasterTarget[] = [];
  const visit = (n: XNode) => {
    if (n.kind !== 'el') return;
    const hint = n.svgFallback;
    if (hint) {
      const elements = drawables(n);
      const bytes = contentBytes(n);
      if (elements >= RASTER_MIN_ELEMENTS || bytes >= RASTER_MIN_BYTES) {
        const index = out.length + 1;
        const reason = hint.reason.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'vector';
        out.push({
          node: n,
          markup: svgMarkup(n, Math.max(1, Math.round(hint.width)), Math.max(1, Math.round(hint.height))),
          width: Math.max(1, hint.width),
          height: Math.max(1, hint.height),
          reason: hint.reason,
          elements,
          name: `${stem}-${reason}-${index}`,
        });
        return;
      }
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  return out;
}

/** Replace a node in the tree with the picture drawn for it. */
export function replaceRaster(root: XElement, target: RasterTarget, src: string, alt: string): boolean {
  const replace = (n: XElement): boolean => {
    const i = n.children.findIndex((c) => c === target.node);
    if (i >= 0) {
      n.children[i] = { kind: 'el', tag: 'img', ns: 'html', attrs: [['src', src], ['alt', alt]], style: target.node.style, children: [], box: target.node.box };
      return true;
    }
    for (const c of n.children) if (c.kind === 'el' && replace(c)) return true;
    return false;
  };
  return replace(root);
}
