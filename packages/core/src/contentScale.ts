/**
 * Scaling a selection's content, like Figma's Scale tool (`.design/content-scale.md`).
 *
 * A resize changes a box; a scale multiplies the box and everything inside it by the same factor:
 * offsets, sizes, type, line height, radii, borders, shadows, padding and gaps. The source file is
 * rewritten as ordinary inline styles, so what comes out is still editable text, pictures stay
 * pictures, and one call is one undoable change.
 *
 * The arithmetic is `adaptStyle`'s (`.design/size-adapt.md`): horizontal lengths follow `kx`,
 * vertical ones `ky`, everything without an axis the smaller of the two; holes, percentages,
 * `calc()` and `var()` are left as written. `scaleContent` adds what a per-selection scale needs on
 * top: only the chosen subtree, a root that keeps (or moves to hold) its anchor, and size
 * attributes (`<svg>`, `<img>`, `<iframe>`, a selected SVG shape).
 */
import { parseDc, type DcAttr, type DcElement, type DcNode, type Range } from './parse';
import { getStyle, setStyle } from './style';
import { adaptStyle, type Size } from './sizeAdapt';

/** What a person can ask for: 25% to 400%, the same range the inspector enforces. */
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;

/**
 * Which point of the selection stays put, as a fraction of its box: 0 keeps the left/top edge,
 * 1 the right/bottom edge, 0.5 the centre.
 */
export interface ScaleAnchor {
  x: number;
  y: number;
}

export interface ScaleOptions {
  /** Defaults to the top-left corner. */
  anchor?: ScaleAnchor;
  /** The selection's rendered size; needed to move its own offset when the anchor is not its top-left. */
  rect?: Size;
}

export interface ScaleResult {
  source: string;
  changed: boolean;
  summary: string;
}

type Edit = { start: number; end: number; text: string };
type Replacement = { range: Range; text: string };

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function isElement(n: DcNode): n is DcElement {
  return n.kind === 'el';
}

/** The value part of `name="value"` inside the attribute's own range. */
function valueRange(source: string, a: DcAttr): Range | null {
  if (!a.range) return null;
  const raw = source.slice(a.range.start, a.range.end);
  const eq = raw.indexOf('=');
  if (eq < 0) return null;
  let i = eq + 1;
  while (i < raw.length && /\s/.test(raw[i])) i++;
  const q = raw[i];
  if (q === '"' || q === "'") {
    const end = raw.indexOf(q, i + 1);
    return end < 0 ? null : { start: a.range.start + i + 1, end: a.range.start + end };
  }
  return { start: a.range.start + i, end: a.range.end };
}

const NUMERIC = /^-?\d+(?:\.\d+)?$/;
const PX = /^(-?\d+(?:\.\d+)?)px$/;

function pxValue(v: string | undefined): number | null {
  const m = v === undefined ? null : PX.exec(v.trim());
  return m ? parseFloat(m[1]) : null;
}

const BOX_ATTRS = new Set(['width', 'height']);
/** Lengths in an SVG's own user space; a selected shape or group scales these. */
const SVG_GEOMETRY = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'stroke-width', 'font-size', 'letter-spacing', 'stroke-dashoffset',
]);
/** Elements whose `width`/`height` attributes are the pixel size of the box. */
const SIZED_HTML = new Set(['img', 'iframe', 'video', 'audio', 'canvas', 'object', 'embed', 'input', 'table', 'td', 'th', 'col', 'colgroup', 'x-embed']);

/** Which factor an SVG attribute follows: its own axis, or the smaller one for a radius, stroke or type. */
function attrFactor(name: string, kx: number, ky: number): number {
  if (name === 'x' || name === 'x1' || name === 'x2' || name === 'cx' || name === 'rx' || name === 'width' || name === 'letter-spacing') return kx;
  if (name === 'y' || name === 'y1' || name === 'y2' || name === 'cy' || name === 'ry' || name === 'height') return ky;
  return Math.min(kx, ky);
}

function scaleAttrs(source: string, el: DcElement, names: Set<string>, kx: number, ky: number): Replacement[] {
  const out: Replacement[] = [];
  for (const a of el.attrs) {
    if (!names.has(a.name) || !NUMERIC.test(a.value.trim())) continue;
    const n = parseFloat(a.value);
    if (!Number.isFinite(n)) continue;
    const range = valueRange(source, a);
    if (range) out.push({ range, text: fmt(n * attrFactor(a.name, kx, ky)) });
  }
  return out;
}

/** A missing `viewBox` on an outer `<svg>`, from the box it had before scaling, so its vectors follow the box. */
function viewBoxFor(source: string, el: DcElement, kx: number, ky: number): Replacement | null {
  void kx;
  void ky;
  if (el.attrs.some((a) => a.name === 'viewBox')) return null;
  const style = el.attrs.find((a) => a.name === 'style')?.value ?? '';
  const num = (name: string) => {
    const a = el.attrs.find((x) => x.name === name);
    return a && NUMERIC.test(a.value.trim()) ? parseFloat(a.value) : pxValue(getStyle(style, name));
  };
  const w = num('width');
  const h = num('height');
  if (!(w && h)) return null;
  const at = el.startTag.end - 1;
  // `<svg … />` puts the attribute before the slash
  const before = source[at - 1] === '/' && /[\s"']/.test(source[at - 2] ?? '') ? at - 1 : at;
  return { range: { start: before, end: before }, text: ` viewBox="0 0 ${fmt(w)} ${fmt(h)}"` };
}

/**
 * Keep (or move) the selection's own offset when the scaling is anchored away from its top-left.
 * `left`/`top` (and `right`/`bottom`) are restored to what they were, then moved so the anchor
 * point stays where it is on screen.
 */
function anchorRoot(style: string, original: string, kx: number, ky: number, anchor: ScaleAnchor, rect: Size | undefined): string {
  let out = style;
  const left = pxValue(getStyle(original, 'left'));
  const top = pxValue(getStyle(original, 'top'));
  const right = pxValue(getStyle(original, 'right'));
  const bottom = pxValue(getStyle(original, 'bottom'));
  const dx = rect ? anchor.x * rect[0] * (1 - kx) : 0;
  const dy = rect ? anchor.y * rect[1] * (1 - ky) : 0;
  const dxRight = rect ? (1 - anchor.x) * rect[0] * (1 - kx) : 0;
  const dyBottom = rect ? (1 - anchor.y) * rect[1] * (1 - ky) : 0;
  if (left !== null && left !== undefined) out = setStyle(out, 'left', `${fmt(left + dx)}px`);
  else if (right !== null && right !== undefined) out = setStyle(out, 'right', `${fmt(right + dxRight)}px`);
  if (top !== null && top !== undefined) out = setStyle(out, 'top', `${fmt(top + dy)}px`);
  else if (bottom !== null && bottom !== undefined) out = setStyle(out, 'bottom', `${fmt(bottom + dyBottom)}px`);
  return out;
}

/**
 * `source` with the element `tid` (and everything inside it) scaled by `kx` and `ky`. Descendants
 * scale their offsets and sizes; the selected element itself stays where it is unless `opts.anchor`
 * or `opts.rect` asks it to hold another corner. `tid === null` scales every element in the file
 * (the whole artboard; `adaptSize` does the same with the page size left to the caller).
 */
export function scaleContent(source: string, tid: number | null, kx: number, ky: number, opts: ScaleOptions = {}): ScaleResult {
  const anchor = opts.anchor ?? { x: 0, y: 0 };
  if (!(kx > 0 && ky > 0) || (kx === 1 && ky === 1)) return { source, changed: false, summary: '' };
  const doc = parseDc(source);
  const root = tid === null ? null : doc.elements[tid];
  if (tid !== null && !root) return { source, changed: false, summary: '' };
  // a selection inside an SVG (a shape or group): its geometry attributes are lengths too
  const shapeMode = !!root && root.ns === 'svg' && root.tag !== 'svg';
  const edits: Edit[] = [];

  const add = (r: Replacement | null) => {
    if (r) edits.push({ start: r.range.start, end: r.range.end, text: r.text });
  };

  const walk = (el: DcElement, isRoot: boolean, insideSvg: boolean) => {
    const outerSvg = el.ns === 'svg' && el.tag === 'svg' && !insideSvg && !shapeMode;
    if (outerSvg) {
      for (const r of scaleAttrs(source, el, BOX_ATTRS, kx, ky)) add(r);
      add(viewBoxFor(source, el, kx, ky));
    } else if (shapeMode && el.ns === 'svg') {
      for (const r of scaleAttrs(source, el, SVG_GEOMETRY, kx, ky)) add(r);
    } else if (el.ns === 'html' && SIZED_HTML.has(el.tag)) {
      for (const r of scaleAttrs(source, el, BOX_ATTRS, kx, ky)) add(r);
    }
    // a drawing inside an outer SVG scales with its viewBox, not declaration by declaration
    if (!insideSvg || shapeMode) {
      const a = el.attrs.find((x) => x.name === 'style');
      if (a?.range && !/&[a-z#]/i.test(a.value)) {
        let next = adaptStyle(a.value, kx, ky);
        if (isRoot) next = anchorRoot(next, a.value, kx, ky, anchor, opts.rect);
        if (next !== a.value) {
          const range = valueRange(source, a);
          if (range) edits.push({ start: range.start, end: range.end, text: next });
        }
      }
    }
    for (const child of el.children) if (isElement(child)) walk(child, false, insideSvg || outerSvg);
  };

  if (root) walk(root, true, false);
  else for (const child of doc.children) if (isElement(child)) walk(child, false, false);

  let out = source;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  const x = Math.round(kx * 100);
  const y = Math.round(ky * 100);
  const what = tid === null ? 'artboard' : `#dc${tid}`;
  return { source: out, changed: out !== source, summary: `scaled ${what} ${x === y ? `${x}%` : `${x}% × ${y}%`}` };
}
