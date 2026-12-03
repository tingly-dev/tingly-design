import type { SvgConversion, XElement, XNode } from '../../model';
import { xMarkup } from './serialize';

/**
 * An SVG drawing → canvas elements: absolute-positioned divs and small inline
 * <svg> paths, with their transforms flattened into the artboard's coordinates.
 *
 * This is the SVG source's conversion layer, next to PPTX's shape mapping:
 * basic shapes become CSS boxes, text becomes editable text, images become
 * <img>, and anything that CSS cannot hold faithfully (a path, a filter, a
 * mask) stays a small inline <svg> of its own so it can still be selected,
 * moved and coloured one at a time. Nothing here touches the DOM beyond
 * reading it; the output is the same page model every source produces.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

export interface SvgConvertOptions {
  width: number;
  height: number;
  /** stop after this many converted elements (default 6000) */
  maxElements?: number;
}

export interface SvgConverted {
  children: XElement[];
  report: SvgConversion;
}

interface Mat {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
const IDENT: Mat = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const mul = (m: Mat, n: Mat): Mat => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f,
});
const tr = (x: number, y: number): Mat => ({ ...IDENT, e: x, f: y });
const sc = (x: number, y = x): Mat => ({ ...IDENT, a: x, d: y });
const point = (m: Mat, x: number, y: number): [number, number] => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
/** A number as a CSS/SVG value: at most two decimals, no trailing zeros. */
const num = (v: number): string => String(Math.round(v * 100) / 100);

const UNIT: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };
/** `12`, `1in`, `50%` (of `ref`) → px; null when unparseable. */
function len(v: string | null | undefined, ref = 0): number | null {
  if (v === null || v === undefined) return null;
  const m = /^\s*(-?[0-9.]+(?:e[-+]?\d+)?)\s*(%|[a-z]*)\s*$/i.exec(v);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  if (m[2] === '%') return ref ? (n / 100) * ref : null;
  const f = UNIT[m[2].toLowerCase()];
  return f === undefined ? null : n * f;
}
const attr = (el: Element, name: string): string | null => el.getAttribute(name);
const numAttr = (el: Element, name: string, ref = 0, fallback = 0): number => len(attr(el, name), ref) ?? fallback;

function parseTransform(text: string | null): Mat {
  if (!text) return IDENT;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let out = IDENT;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const args = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let t = IDENT;
    if (m[1] === 'matrix' && args.length >= 6) t = { a: args[0], b: args[1], c: args[2], d: args[3], e: args[4], f: args[5] };
    else if (m[1] === 'translate' && args.length >= 1) t = tr(args[0], args[1] ?? 0);
    else if (m[1] === 'scale' && args.length >= 1) t = sc(args[0], args[1] ?? args[0]);
    else if (m[1] === 'rotate' && args.length >= 1) {
      const r = (args[0] * Math.PI) / 180;
      const cos = Math.cos(r), sin = Math.sin(r);
      const rot: Mat = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      t = args.length >= 3 ? mul(mul(tr(args[1], args[2]), rot), tr(-args[1], -args[2])) : rot;
    } else if (m[1] === 'skewX' && args.length >= 1) t = { ...IDENT, c: Math.tan((args[0] * Math.PI) / 180) };
    else if (m[1] === 'skewY' && args.length >= 1) t = { ...IDENT, b: Math.tan((args[0] * Math.PI) / 180) };
    out = mul(out, t);
  }
  return out;
}

function parseViewBox(v: string | null): [number, number, number, number] | null {
  if (!v) return null;
  const n = v.trim().split(/[\s,]+/).map(Number);
  return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? [n[0], n[1], n[2], n[3]] : null;
}

/** viewBox → the artboard's px, honouring preserveAspectRatio. */
function viewBoxMatrix(svg: Element, width: number, height: number): Mat {
  const vb = parseViewBox(attr(svg, 'viewBox'));
  if (!vb) return IDENT;
  const [x, y, w, h] = vb;
  const par = attr(svg, 'preserveAspectRatio') ?? 'xMidYMid meet';
  if (/\bnone\b/.test(par)) {
    const sx = width / w, sy = height / h;
    return { a: sx, b: 0, c: 0, d: sy, e: -x * sx, f: -y * sy };
  }
  const slice = /\bslice\b/.test(par);
  const s = slice ? Math.max(width / w, height / h) : Math.min(width / w, height / h);
  const dx = width - w * s, dy = height - h * s;
  const ax = /\bxMin/.test(par) ? 0 : /\bxMax/.test(par) ? dx : dx / 2;
  const ay = /\bYMin/.test(par) ? 0 : /\bYMax/.test(par) ? dy : dy / 2;
  return { a: s, b: 0, c: 0, d: s, e: ax - x * s, f: ay - y * s };
}

// ---------------------------------------------------------------- styles

/** Properties SVG passes down to children. */
const INHERITED = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing',
  'color', 'visibility', 'dominant-baseline', 'text-decoration',
]);

interface Style {
  fill?: string;
  'fill-opacity'?: string;
  'fill-rule'?: string;
  stroke?: string;
  'stroke-width'?: string;
  'stroke-opacity'?: string;
  'stroke-linecap'?: string;
  'stroke-linejoin'?: string;
  'stroke-dasharray'?: string;
  'font-family'?: string;
  'font-size'?: string;
  'font-weight'?: string;
  'font-style'?: string;
  'text-anchor'?: string;
  'letter-spacing'?: string;
  color?: string;
  visibility?: string;
  'dominant-baseline'?: string;
  'text-decoration'?: string;
  opacity?: string;
  display?: string;
  filter?: string;
  mask?: string;
  'clip-path'?: string;
  'marker-start'?: string;
  'marker-mid'?: string;
  'marker-end'?: string;
}

const OWN = new Set(['opacity', 'display', 'filter', 'mask', 'clip-path', 'marker-start', 'marker-mid', 'marker-end']);
const KEEP = new Set([...INHERITED, ...OWN]);

function decls(text: string): [string, string][] {
  const out: [string, string][] = [];
  let depth = 0, quote = '', cur = '';
  const flush = () => {
    const i = cur.indexOf(':');
    if (i > 0) out.push([cur.slice(0, i).trim().toLowerCase(), cur.slice(i + 1).trim()]);
    cur = '';
  };
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ';' && depth === 0) { flush(); continue; }
    cur += c;
  }
  flush();
  return out;
}

interface CssRule {
  selectors: string[];
  body: [string, string][];
  order: number;
}

function selectorMatches(sel: string, el: Element): boolean | null {
  const s = sel.trim();
  if (!s) return null;
  if (s === '*') return true;
  const id = /^#([\w-]+)$/.exec(s);
  if (id) return el.getAttribute('id') === id[1];
  const cls = /^(?:([a-zA-Z][\w-]*))?((?:\.[\w-]+)+)$/.exec(s);
  if (cls) {
    if (cls[1] && el.localName !== cls[1].toLowerCase()) return false;
    const names = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    return cls[2].slice(1).split('.').every((c) => names.includes(c));
  }
  if (/^[a-zA-Z][\w-]*$/.test(s)) return el.localName === s.toLowerCase();
  return null;
}

/** Every element the whole document's <style> blocks match, in cascade order. */
function styleRules(doc: Document): { rules: CssRule[]; dropped: number } {
  const rules: CssRule[] = [];
  let dropped = 0;
  let order = 0;
  for (const style of Array.from(doc.getElementsByTagNameNS(SVG_NS, 'style'))) {
    const text = (style.textContent ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const selectors = m[1].split(',').map((x) => x.trim()).filter(Boolean);
      const body = decls(m[2]);
      const ok = selectors.map((s) => s).filter((s) => !/[\s>+~:[\]()]/.test(s) || s === '*');
      if (ok.length !== selectors.length) dropped += selectors.length - ok.length;
      if (ok.length) rules.push({ selectors: ok, body, order: order++ });
    }
  }
  return { rules, dropped };
}

function styleOf(el: Element, inherited: Style, rules: CssRule[]): Style {
  const out: Style = {};
  for (const k of INHERITED) if (inherited[k as keyof Style] !== undefined) (out as Record<string, string | undefined>)[k] = inherited[k as keyof Style];
  // presentation attributes
  for (const k of KEEP) {
    const v = attr(el, k);
    if (v !== null) (out as Record<string, string | undefined>)[k] = v.trim();
  }
  // stylesheet rules, by specificity then order
  const apply = (body: [string, string][]) => {
    for (const [k, v] of body) if (KEEP.has(k)) (out as Record<string, string | undefined>)[k] = v;
  };
  const matched: { rule: CssRule; spec: number }[] = [];
  for (const rule of rules) {
    let best = -1;
    for (const sel of rule.selectors) {
      const m = selectorMatches(sel, el);
      if (m) {
        const spec = (sel.match(/#/g)?.length ?? 0) * 100 + (sel.match(/\./g)?.length ?? 0) * 10 + (sel === '*' ? 0 : 1);
        best = Math.max(best, spec);
      }
    }
    if (best >= 0) matched.push({ rule, spec: best });
  }
  matched.sort((a, b) => a.spec - b.spec || a.rule.order - b.rule.order);
  for (const { rule } of matched) apply(rule.body);
  // the element's own style attribute wins
  apply(decls(attr(el, 'style') ?? ''));
  return out;
}

const isNone = (v: string | undefined) => !v || v.trim() === 'none' || v.trim() === 'transparent';
const opacityOf = (v: string | undefined): number => {
  const n = v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
};

function parseColor(c: string): [number, number, number] | null {
  const s = c.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
  m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

/** A colour at `opacity`, as rgba when it can be read; otherwise as written. */
function withOpacity(color: string, opacity: number): string {
  if (opacity >= 1) return color;
  const rgb = parseColor(color);
  return rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${num(Math.max(0, opacity))})` : color;
}

// ---------------------------------------------------------------- gradients

function byId(doc: Document, id: string): Element | null {
  return doc.getElementById(id) ?? Array.from(doc.getElementsByTagName('*')).find((e) => e.getAttribute('id') === id) ?? null;
}

function stopElements(grad: Element, depth = 0): Element[] {
  const own = Array.from(grad.children).filter((c) => c.localName === 'stop');
  if (!own.length && depth < 4) {
    const href = (attr(grad, 'href') ?? hrefOf(grad))?.replace(/^#/, '');
    const base = href ? grad.ownerDocument?.getElementById(href) : null;
    if (base) return stopElements(base, depth + 1);
  }
  return own;
}

function stopsOf(grad: Element, depth = 0): string[] {
  const spec = stopSpecs(grad, depth);
  if (!spec) return plainStops(grad, depth);
  return linearStops(spec) ?? spec.map((s) => `${withOpacity(`#${s.rgb.map(hex2of).join('')}`, s.a)} ${num(s.p * 100)}%`);
}

function plainStops(grad: Element, depth = 0): string[] {
  return stopElements(grad, depth).map((s) => {
    const off = (attr(s, 'offset') ?? '0').trim();
    const p = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
    const color = attr(s, 'stop-color') ?? 'black';
    return `${withOpacity(color, opacityOf(attr(s, 'stop-opacity') ?? undefined))} ${num(Math.min(1, Math.max(0, p)) * 100)}%`;
  });
}

interface StopSpec {
  p: number;
  rgb: [number, number, number];
  a: number;
}

const hex2of = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');

function stopSpecs(grad: Element, depth = 0): StopSpec[] | null {
  const out: StopSpec[] = [];
  for (const s of stopElements(grad, depth)) {
    const off = (attr(s, 'offset') ?? '0').trim();
    const p = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
    const color = attr(s, 'stop-color') ?? 'black';
    const rgb = parseColor(color);
    if (!rgb) return null; // a named colour we do not parse: use the stops as written
    const a = colorAlpha(color) * opacityOf(attr(s, 'stop-opacity') ?? undefined);
    out.push({ p: Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0)), rgb, a: Math.min(1, Math.max(0, a)) });
  }
  return out;
}

const toLinear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number): number => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055;
  return c * 255;
};

/**
 * SVG gradients interpolate in linearRGB by default; CSS interpolates in
 * sRGB. Sampling the linear ramp at its midpoints and writing those as sRGB
 * stops makes the CSS gradient follow the SVG one closely.
 */
function linearStops(spec: StopSpec[]): string[] | null {
  if (spec.length < 2) return null;
  const sorted = [...spec].sort((a, b) => a.p - b.p);
  const out: string[] = [];
  const push = (p: number, rgb: [number, number, number], a: number) => {
    const color = a >= 0.999 ? `#${rgb.map(hex2of).join('')}` : `rgba(${rgb.map((n) => Math.round(n)).join(',')},${num(a)})`;
    const at = `${num(Math.min(1, Math.max(0, p)) * 100)}%`;
    if (out.length && out[out.length - 1].endsWith(` ${at}`)) out[out.length - 1] = `${color} ${at}`;
    else out.push(`${color} ${at}`);
  };
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    push(a.p, a.rgb, a.a);
    const b = sorted[i + 1];
    if (!b) break;
    const linA = a.rgb.map(toLinear), linB = b.rgb.map(toLinear);
    for (const t of [0.25, 0.5, 0.75]) {
      const rgb = linA.map((v, k) => fromLinear(v + (linB[k] - v) * t)) as [number, number, number];
      push(a.p + (b.p - a.p) * t, rgb, a.a + (b.a - a.a) * t);
    }
  }
  return out;
}
const hrefOf = (el: Element): string | null => el.getAttributeNS?.(XLINK_NS, 'href') ?? el.getAttribute('xlink:href') ?? null;

function frac(v: string | null, def: number): number {
  if (v === null) return def;
  const s = v.trim();
  if (s === '') return def;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return def;
  return s.endsWith('%') ? n / 100 : n;
}

/** `url(#id)` → a CSS gradient for the div's box, or null when it cannot be read. */
function gradientCss(url: string, box: Box | null, doc: Document): string | null {
  const id = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/.exec(url.trim())?.[1];
  if (!id) return null;
  const g = byId(doc, id);
  if (!g || (g.localName !== 'linearGradient' && g.localName !== 'radialGradient')) return null;
  const stops = stopsOf(g);
  return stops.length ? gradientFromStops(g, box, stops) : null;
}

/** A linear/radial gradient for a box from stop strings already in CSS form. */
function gradientFromStops(g: Element, box: Box | null, stops: string[]): string | null {
  if (!stops.length) return null;
  const units = attr(g, 'gradientUnits') ?? 'objectBoundingBox';
  const rel = (v: string | null, origin: number, size: number, def: number): number => {
    if (v === null) return def;
    const n = frac(v, def);
    return units === 'userSpaceOnUse' && box ? (n - origin) / (size || 1) : n;
  };
  if (g.localName === 'radialGradient') {
    const cx = rel(attr(g, 'cx'), box?.x ?? 0, box?.w ?? 1, 0.5);
    const cy = rel(attr(g, 'cy'), box?.y ?? 0, box?.h ?? 1, 0.5);
    // SVG's circle in a normalised box maps to an ellipse in px; CSS percentages are per axis
    let rx = 50, ry = 50;
    if (units === 'userSpaceOnUse' && box) {
      const r = frac(attr(g, 'r'), 0.5 * Math.min(box.w, box.h));
      rx = (r / (box.w || 1)) * 100;
      ry = (r / (box.h || 1)) * 100;
    } else {
      const r = frac(attr(g, 'r'), 0.5) * 100;
      rx = r;
      ry = r;
    }
    return `radial-gradient(ellipse ${num(rx)}% ${num(ry)}% at ${num(cx * 100)}% ${num(cy * 100)}%, ${stops.join(', ')})`;
  }
  const x1 = rel(attr(g, 'x1'), box?.x ?? 0, box?.w ?? 1, 0);
  const y1 = rel(attr(g, 'y1'), box?.y ?? 0, box?.h ?? 1, 0);
  const x2 = rel(attr(g, 'x2'), box?.x ?? 0, box?.w ?? 1, 1);
  const y2 = rel(attr(g, 'y2'), box?.y ?? 0, box?.h ?? 1, 0);
  const dx = (x2 - x1) * (box?.w ?? 1), dy = (y2 - y1) * (box?.h ?? 1);
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return `linear-gradient(90deg, ${stops.join(', ')})`;
  const angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return `linear-gradient(${num(angle)}deg, ${stops.join(', ')})`;
}

/** A paint value with `currentColor` resolved against the inherited `color`. */
function resolvePaint(v: string | undefined, st: Style): string | undefined {
  if (v && v.trim().toLowerCase() === 'currentcolor') return st.color?.trim() || '#000000';
  return v;
}

function paint(value: string | undefined, opacity: string | undefined, box: Box | null, doc: Document, st?: Style): string {
  const v = (st ? resolvePaint(value, st) : value)?.trim() || '#000000';
  if (v === 'none' || v === 'transparent') return 'transparent';
  if (v.startsWith('url(')) return gradientCss(v, box, doc) ?? 'transparent';
  return withOpacity(v, opacityOf(opacity));
}

function strokePaint(st: Style): string | null {
  const v = resolvePaint(st.stroke, st)?.trim();
  if (isNone(v)) return null;
  if (v!.startsWith('url(')) return null; // gradient strokes stay in the vector fallback
  return withOpacity(v!, opacityOf(st['stroke-opacity']));
}

// ---------------------------------------------------------------- css feature mapping

/** The uniform scale (and rotation) of a matrix, or null when it also skews / scales unevenly. */
function similarity(m: Mat): { s: number; angle: number } | null {
  const l1 = Math.hypot(m.a, m.b), l2 = Math.hypot(m.c, m.d);
  if (Math.abs(l1 - l2) > 1e-6 * Math.max(1, l1)) return null;
  if (Math.abs(m.a * m.c + m.b * m.d) > 1e-6 * Math.max(1, l1 * l1)) return null;
  return { s: l1, angle: (Math.atan2(m.b, m.a) * 180) / Math.PI };
}

const KAPPA = 0.5522847498307936;

function rectPath(b: Box, rx: number, ry: number): string {
  const { x, y, w, h } = b;
  if (rx <= 0 && ry <= 0) return `M ${num(x)} ${num(y)} H ${num(x + w)} V ${num(y + h)} H ${num(x)} Z`;
  const ax = Math.min(rx, w / 2), ay = Math.min(ry, h / 2), kx = KAPPA * ax, ky = KAPPA * ay;
  return (
    `M ${num(x + ax)} ${num(y)} H ${num(x + w - ax)} C ${num(x + w - ax + kx)} ${num(y)} ${num(x + w)} ${num(y + ay - ky)} ${num(x + w)} ${num(y + ay)}` +
    ` V ${num(y + h - ay)} C ${num(x + w)} ${num(y + h - ay + ky)} ${num(x + w - ax + kx)} ${num(y + h)} ${num(x + w - ax)} ${num(y + h)}` +
    ` H ${num(x + ax)} C ${num(x + ax - kx)} ${num(y + h)} ${num(x)} ${num(y + h - ay + ky)} ${num(x)} ${num(y + h - ay)}` +
    ` V ${num(y + ay)} C ${num(x)} ${num(y + ay - ky)} ${num(x + ax - kx)} ${num(y)} ${num(x + ax)} ${num(y)} Z`
  );
}

function ellipsePath(b: Box): string {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, rx = b.w / 2, ry = b.h / 2;
  const kx = KAPPA * rx, ky = KAPPA * ry;
  return (
    `M ${num(cx)} ${num(cy - ry)}` +
    ` C ${num(cx + kx)} ${num(cy - ry)} ${num(cx + rx)} ${num(cy - ky)} ${num(cx + rx)} ${num(cy)}` +
    ` C ${num(cx + rx)} ${num(cy + ky)} ${num(cx + kx)} ${num(cy + ry)} ${num(cx)} ${num(cy + ry)}` +
    ` C ${num(cx - kx)} ${num(cy + ry)} ${num(cx - rx)} ${num(cy + ky)} ${num(cx - rx)} ${num(cy)}` +
    ` C ${num(cx - rx)} ${num(cy - ky)} ${num(cx - kx)} ${num(cy - ry)} ${num(cx)} ${num(cy - ry)} Z`
  );
}

function pointsPath(points: number[], close: boolean): string | null {
  if (points.length < 4) return null;
  let d = `M ${num(points[0])} ${num(points[1])}`;
  for (let i = 2; i + 1 < points.length; i += 2) d += ` L ${num(points[i])} ${num(points[i + 1])}`;
  return close ? `${d} Z` : d;
}

/** A clip-path shape as path data in its own user coordinates, or null when it is not one we read. */
function shapePathData(el: Element): string | null {
  const tag = el.localName;
  if (tag === 'rect') {
    const b = { x: numAttr(el, 'x'), y: numAttr(el, 'y'), w: numAttr(el, 'width'), h: numAttr(el, 'height') };
    if (b.w <= 0 || b.h <= 0) return null;
    const rx = numAttr(el, 'rx', 0, numAttr(el, 'ry')), ry = numAttr(el, 'ry', 0, rx);
    return rectPath(b, rx, ry);
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const b = userBox(el);
    return b && b.w > 0 && b.h > 0 ? ellipsePath(b) : null;
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const n = (attr(el, 'points') ?? '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    return pointsPath(n, tag === 'polygon');
  }
  if (tag === 'path') return (attr(el, 'd') ?? '').trim() || null;
  return null;
}

/**
 * Path data under an affine transform. Commands that name points are traced in
 * their own coordinates and each absolute point is mapped; arcs keep their
 * radii and rotation only under a similarity (scale + rotate + translate).
 */
function transformPath(d: string, m: Mat): string | null {
  const tokens = d.match(/[a-zA-Z]|-?[0-9.]+(?:e[-+]?\d+)?/g) ?? [];
  if (!tokens.length) return null;
  const sim = similarity(m);
  const out: string[] = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
  const read = (): number => {
    const v = Number(tokens[i++]);
    return Number.isFinite(v) ? v : NaN;
  };
  const at = (px: number, py: number): [number, number] => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f];
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) return null;
    const c = cmd, C = c.toUpperCase(), rel = C !== 'Z' && c === c.toLowerCase();
    if (C === 'Z') {
      out.push(c);
      x = sx;
      y = sy;
      cmd = '';
      continue;
    }
    if (C === 'M' || C === 'L' || C === 'T') {
      const nx = read(), ny = read();
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
      const px = rel ? x + nx : nx, py = rel ? y + ny : ny;
      const [tx, ty] = at(px, py);
      out.push(`${c} ${num(tx)} ${num(ty)}`);
      x = px;
      y = py;
      if (C === 'M') {
        sx = x;
        sy = y;
        cmd = rel ? 'l' : 'L';
      }
    } else if (C === 'H' || C === 'V') {
      const v = read();
      if (!Number.isFinite(v)) return null;
      const px = C === 'H' ? (rel ? x + v : v) : x, py = C === 'V' ? (rel ? y + v : v) : y;
      const [tx, ty] = at(px, py);
      out.push(`L ${num(tx)} ${num(ty)}`);
      x = px;
      y = py;
    } else if (C === 'C') {
      const p: number[] = [];
      for (let k = 0; k < 6; k++) p.push(read());
      if (p.some((n) => !Number.isFinite(n))) return null;
      const pts = [0, 2, 4].map((k) => at(rel ? x + p[k] : p[k], rel ? y + p[k + 1] : p[k + 1]));
      out.push(`${c} ${pts.map(([tx, ty]) => `${num(tx)} ${num(ty)}`).join(' ')}`);
      x = rel ? x + p[4] : p[4];
      y = rel ? y + p[5] : p[5];
    } else if (C === 'S' || C === 'Q') {
      const p: number[] = [];
      for (let k = 0; k < 4; k++) p.push(read());
      if (p.some((n) => !Number.isFinite(n))) return null;
      const pts = [0, 2].map((k) => at(rel ? x + p[k] : p[k], rel ? y + p[k + 1] : p[k + 1]));
      out.push(`${c} ${pts.map(([tx, ty]) => `${num(tx)} ${num(ty)}`).join(' ')}`);
      x = rel ? x + p[2] : p[2];
      y = rel ? y + p[3] : p[3];
    } else if (C === 'A') {
      if (!sim) return null;
      const rx = read(), ry = read(), rot = read(), laf = read(), sf = read(), ex0 = read(), ey0 = read();
      if ([rx, ry, rot, laf, sf, ex0, ey0].some((n) => !Number.isFinite(n))) return null;
      const px = rel ? x + ex0 : ex0, py = rel ? y + ey0 : ey0;
      const [tx, ty] = at(px, py);
      out.push(`${c} ${num(rx * sim.s)} ${num(ry * sim.s)} ${num(rot + sim.angle)} ${laf} ${sf} ${num(tx)} ${num(ty)}`);
      x = px;
      y = py;
    } else return null;
  }
  return out.join(' ');
}

interface ClipCss {
  /** `clip-path: …;`, absent when the element has no clip */
  css?: string;
  bad?: boolean;
}

/**
 * A clip path as a CSS `path()` in the element's own local px: `toLocal`
 * maps the clipped shape's user coordinates to that box, and `unitBox` is
 * the element's user-space box for `clipPathUnits="objectBoundingBox"`.
 */
function clipPathCss(el: Element, st: Style, ctx: Ctx, toLocal: Mat, unitBox: Box | null): ClipCss {
  const raw = st['clip-path'];
  if (!raw || raw.trim() === 'none') return {};
  const id = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/.exec(raw.trim())?.[1];
  if (!id) return { bad: true };
  const cp = byId(ctx.doc, id);
  if (!cp || cp.localName !== 'clipPath') return { bad: true };
  const shapes = Array.from(cp.children).filter((c) => c.localName !== 'title' && c.localName !== 'desc');
  if (!shapes.length || shapes.length > 8) return { bad: true };
  const units = attr(cp, 'clipPathUnits') ?? 'userSpaceOnUse';
  const cpT = parseTransform(attr(cp, 'transform'));
  const parts: string[] = [];
  for (const shape of shapes) {
    const d = shapePathData(shape);
    if (!d) return { bad: true };
    const shapeT = mul(cpT, parseTransform(attr(shape, 'transform')));
    let mm: Mat;
    if (units === 'objectBoundingBox') {
      if (!unitBox || unitBox.w <= 0 || unitBox.h <= 0) return { bad: true };
      mm = mul(toLocal, mul(shapeT, { a: unitBox.w, b: 0, c: 0, d: unitBox.h, e: unitBox.x, f: unitBox.y }));
    } else mm = mul(toLocal, shapeT);
    const t = transformPath(d, mm);
    if (!t) return { bad: true };
    parts.push(t);
  }
  ctx.mapped.clipPath = (ctx.mapped.clipPath ?? 0) + 1;
  return { css: `clip-path:path("${parts.join(' ')}")` };
}

interface MaskCss {
  css?: string[];
  /** the mask paints the element fully visible, so it can be dropped */
  none?: boolean;
  bad?: boolean;
}

const MASK_EPS = 0.5;
const covers = (b: Box, u: Box) => b.x <= u.x + MASK_EPS && b.y <= u.y + MASK_EPS && b.x + b.w >= u.x + u.w - MASK_EPS && b.y + b.h >= u.y + u.h - MASK_EPS;

/** A colour's alpha, from rgba()/#rrggbbaa; 1 when it says nothing. */
function colorAlpha(c: string): number {
  const s = c.trim();
  const rgba = /^rgba\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*([\d.]+)\s*\)$/i.exec(s);
  if (rgba) return Math.min(1, Math.max(0, parseFloat(rgba[1])));
  const hex = /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.exec(s);
  if (hex) return parseInt(hex[1].length === 4 ? hex[1].slice(3) + hex[1].slice(3) : hex[1].slice(6, 8), 16) / 255;
  return 1;
}

const luminance = (c: string): number => {
  const rgb = parseColor(c);
  if (!rgb) return 1; // a named or unsupported colour: assume white, the common mask background
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
};

/** A mask's coverage (0–1) from a colour: luminance by default, alpha for mask-type="alpha". */
function maskCoverage(color: string, opacity: number, type: string): number {
  const a = colorAlpha(color) * opacity;
  return Math.min(1, Math.max(0, (type === 'alpha' ? 1 : luminance(color)) * a));
}

function maskCss(st: Style, ctx: Ctx, unitBox: Box | null): MaskCss {
  const raw = st.mask;
  if (!raw || raw.trim() === 'none') return {};
  const id = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/.exec(raw.trim())?.[1];
  if (!id) return { bad: true };
  const mask = byId(ctx.doc, id);
  if (!mask || mask.localName !== 'mask') return { bad: true };
  const type = (attr(mask, 'mask-type') ?? 'luminance').toLowerCase();
  const contentUnits = attr(mask, 'maskContentUnits') ?? 'userSpaceOnUse';
  const kids = Array.from(mask.children).filter((c) => c.localName !== 'title' && c.localName !== 'desc');
  if (kids.length !== 1) return { bad: true };
  const cover = kids[0];
  const cst = styleOf(cover, {}, ctx.rules);
  let userCover: Box | null = null;
  if (cover.localName === 'rect' || cover.localName === 'image') {
    const b = userBox(cover);
    if (b) {
      if (contentUnits === 'objectBoundingBox' && unitBox) userCover = { x: unitBox.x + b.x * unitBox.w, y: unitBox.y + b.y * unitBox.h, w: b.w * unitBox.w, h: b.h * unitBox.h };
      else userCover = b;
      if (unitBox && !covers(userCover, unitBox)) return { bad: true };
    }
  } else return { bad: true };

  if (cover.localName === 'image') {
    const href = (attr(cover, 'href') ?? hrefOf(cover))?.trim();
    if (!href) return { bad: true };
    const image = `url("${href}")`;
    return { css: [`-webkit-mask-image:${image}`, `mask-image:${image}`, 'mask-size:100% 100%', '-webkit-mask-size:100% 100%', 'mask-repeat:no-repeat', '-webkit-mask-repeat:no-repeat'] };
  }
  const fill = cst.fill?.trim();
  if (!fill) return { bad: true };
  if (fill.startsWith('url(')) {
    const g = byId(ctx.doc, /^url\(\s*['"]?#([^'")\s]+)/.exec(fill)?.[1] ?? '');
    if (!g || (g.localName !== 'linearGradient' && g.localName !== 'radialGradient')) return { bad: true };
    const op = opacityOf(cst['fill-opacity']);
    const stops = stopElements(g).map((s) => {
      const off = (attr(s, 'offset') ?? '0').trim();
      const p = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
      const color = attr(s, 'stop-color') ?? 'black';
      const a = maskCoverage(color, opacityOf(attr(s, 'stop-opacity') ?? undefined) * op, type);
      return `rgba(0,0,0,${num(a)}) ${num(Math.min(1, Math.max(0, p)) * 100)}%`;
    });
    if (!stops.length) return { bad: true };
    const grad = gradientFromStops(g, unitBox, stops);
    if (!grad) return { bad: true };
    return { css: [`-webkit-mask-image:${grad}`, `mask-image:${grad}`, 'mask-size:100% 100%', '-webkit-mask-size:100% 100%', 'mask-repeat:no-repeat', '-webkit-mask-repeat:no-repeat'] };
  }
  const a = maskCoverage(fill, opacityOf(cst['fill-opacity']), type);
  if (a >= 0.999) return { none: true };
  const grad = `linear-gradient(rgba(0,0,0,${num(a)}), rgba(0,0,0,${num(a)}))`;
  return { css: [`-webkit-mask-image:${grad}`, `mask-image:${grad}`, 'mask-size:100% 100%', '-webkit-mask-size:100% 100%', 'mask-repeat:no-repeat', '-webkit-mask-repeat:no-repeat'] };
}

interface FilterCss {
  css?: string;
  bad?: boolean;
}

function filterCss(st: Style, ctx: Ctx, scale: number): FilterCss {
  const raw = st.filter;
  if (!raw || raw.trim() === 'none') return {};
  const id = /^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)$/.exec(raw.trim())?.[1];
  if (!id) return { bad: true };
  const filter = byId(ctx.doc, id);
  if (!filter || filter.localName !== 'filter') return { bad: true };
  const prims = Array.from(filter.children).filter((c) => c.localName !== 'title' && c.localName !== 'desc');
  const out: string[] = [];
  for (const p of prims) {
    if (p.localName === 'feGaussianBlur') {
      const sd = (attr(p, 'stdDeviation') ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (!sd.length || sd.some((n) => !Number.isFinite(n) || n < 0)) return { bad: true };
      if (sd.length > 1 && Math.abs(sd[0] - sd[1]) > 1e-6) return { bad: true };
      if (sd[0] > 0) out.push(`blur(${num(sd[0] * scale)}px)`);
    } else if (p.localName === 'feDropShadow') {
      const dx = numAttr(p, 'dx') * scale, dy = numAttr(p, 'dy') * scale, blur = numAttr(p, 'stdDeviation') * scale;
      const color = withOpacity(attr(p, 'flood-color') ?? '#000000', opacityOf(attr(p, 'flood-opacity') ?? undefined));
      out.push(`drop-shadow(${num(dx)}px ${num(dy)}px ${num(blur)}px ${color})`);
    } else return { bad: true };
  }
  return out.length ? { css: `filter:${out.join(' ')}` } : {};
}

interface PatternCss {
  image?: string;
  size?: string;
  position?: string;
  bad?: boolean;
}

function patternCss(url: string, ctx: Ctx, unitBox: Box | null, scale: number): PatternCss {
  const id = /^url\(\s*['"]?#([^'")\s]+)/.exec(url.trim())?.[1];
  if (!id) return { bad: true };
  const pattern = byId(ctx.doc, id);
  if (!pattern || pattern.localName !== 'pattern') return { bad: true };
  if (attr(pattern, 'patternTransform')) return { bad: true }; // a skewed tile cannot be a CSS background
  let source = pattern;
  if (!Array.from(source.children).some((c) => c.localName !== 'title' && c.localName !== 'desc')) {
    const href = (attr(pattern, 'href') ?? hrefOf(pattern))?.replace(/^#/, '');
    const base = href ? byId(ctx.doc, href) : null;
    if (base && base.localName === 'pattern' && !attr(base, 'patternTransform')) source = base;
  }
  const units = attr(source, 'patternUnits') ?? 'objectBoundingBox';
  const contentUnits = attr(source, 'patternContentUnits') ?? 'userSpaceOnUse';
  const rawW = numAttr(source, 'width'), rawH = numAttr(source, 'height');
  const tw = units === 'objectBoundingBox' && unitBox ? rawW * unitBox.w : rawW;
  const th = units === 'objectBoundingBox' && unitBox ? rawH * unitBox.h : rawH;
  if (!(tw > 0) || !(th > 0) || tw > 10000 || th > 10000) return { bad: true };
  const ox = units === 'objectBoundingBox' && unitBox ? unitBox.x + numAttr(source, 'x') * unitBox.w : numAttr(source, 'x');
  const oy = units === 'objectBoundingBox' && unitBox ? unitBox.y + numAttr(source, 'y') * unitBox.h : numAttr(source, 'y');
  const kids = Array.from(source.children).filter((c) => !['title', 'desc', 'style'].includes(c.localName));
  if (!kids.length) return { bad: true };
  const styles = Array.from(ctx.doc.getElementsByTagNameNS(SVG_NS, 'style')).map((s) => xMarkup({ kind: 'el', tag: 'style', ns: 'svg', attrs: [], style: '', children: [{ kind: 'text', text: s.textContent ?? '' }], box: boxOf(0) }));
  const defs = referencedDefs(source, ctx.doc).map((d) => copyDom(d)).filter((x): x is XElement => !!x).map(xMarkup);
  const vw = contentUnits === 'objectBoundingBox' ? 1 : tw, vh = contentUnits === 'objectBoundingBox' ? 1 : th;
  const tile = `<svg xmlns="http://www.w3.org/2000/svg" width="${num(tw)}" height="${num(th)}" viewBox="0 0 ${num(vw)} ${num(vh)}">${styles.join('')}${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${kids.map((k) => xMarkup(copyDom(k) as XElement)).join('')}</svg>`;
  if (tile.length > 120_000) return { bad: true };
  const dx = unitBox ? (ox - unitBox.x) * scale : 0, dy = unitBox ? (oy - unitBox.y) * scale : 0;
  return { image: `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(tile)}")`, size: `${num(tw * scale)}px ${num(th * scale)}px`, position: `${num(dx)}px ${num(dy)}px` };
}

interface Features {
  css: string[];
  unsupported?: string;
}

/**
 * The CSS properties that replace an SVG feature on a div: a filter, a mask
 * and (for a box) a pattern fill. Anything CSS cannot hold is named.
 * `fillMode` says what a pattern fill means here: a box paints it as its
 * background, text cannot hold one, and a group leaves it to its children.
 */
function features(st: Style, ctx: Ctx, unitBox: Box | null, scale: number, fillMode: 'background' | 'flag' | 'ignore'): Features {
  const css: string[] = [];
  if (st['marker-start'] || st['marker-mid'] || st['marker-end']) return { css, unsupported: 'marker' };
  const stroke = resolvePaint(st.stroke, st)?.trim();
  if (stroke?.startsWith('url(')) return { css, unsupported: 'paint' };
  const filter = filterCss(st, ctx, scale);
  if (filter.bad) return { css, unsupported: 'filter' };
  if (filter.css) { css.push(filter.css); ctx.mapped.filter = (ctx.mapped.filter ?? 0) + 1; }
  const mask = maskCss(st, ctx, unitBox);
  if (mask.bad) return { css, unsupported: 'mask' };
  if (mask.css) { css.push(...mask.css); ctx.mapped.mask = (ctx.mapped.mask ?? 0) + 1; }
  const fill = resolvePaint(st.fill, st)?.trim();
  if (fill?.startsWith('url(') && patternFill(fill, ctx)) {
    if (fillMode === 'flag') return { css, unsupported: 'pattern' };
    if (fillMode === 'background') {
      const pat = patternCss(fill, ctx, unitBox, scale);
      if (pat.bad) return { css, unsupported: 'pattern' };
      css.push(`background-image:${pat.image}`, 'background-repeat:repeat', `background-size:${pat.size}`, `background-position:${pat.position}`);
      ctx.mapped.pattern = (ctx.mapped.pattern ?? 0) + 1;
    }
  }
  return { css, unsupported: undefined };
}

function patternFill(url: string, ctx: Ctx): boolean {
  const id = /^url\(\s*['"]?#([^'")\s]+)/.exec(url.trim())?.[1];
  return !!id && byId(ctx.doc, id)?.localName === 'pattern';
}

// ---------------------------------------------------------------- geometry

interface Box { x: number; y: number; w: number; h: number }

function userBox(el: Element): Box | null {
  const tag = el.localName;
  if (tag === 'rect') return { x: numAttr(el, 'x'), y: numAttr(el, 'y'), w: numAttr(el, 'width'), h: numAttr(el, 'height') };
  if (tag === 'circle') {
    const r = numAttr(el, 'r');
    return { x: numAttr(el, 'cx') - r, y: numAttr(el, 'cy') - r, w: r * 2, h: r * 2 };
  }
  if (tag === 'ellipse') {
    const rx = numAttr(el, 'rx'), ry = numAttr(el, 'ry', 0, rx);
    return { x: numAttr(el, 'cx') - rx, y: numAttr(el, 'cy') - ry, w: rx * 2, h: ry * 2 };
  }
  if (tag === 'line') {
    const x1 = numAttr(el, 'x1'), y1 = numAttr(el, 'y1'), x2 = numAttr(el, 'x2'), y2 = numAttr(el, 'y2');
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }
  if (tag === 'polyline' || tag === 'polygon') {
    const n = (attr(el, 'points') ?? '').trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (n.length < 2) return null;
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i + 1 < n.length; i += 2) { xs.push(n[i]); ys.push(n[i + 1]); }
    return bounds(xs, ys);
  }
  if (tag === 'path') return pathBox(attr(el, 'd') ?? '');
  if (tag === 'image') return { x: numAttr(el, 'x'), y: numAttr(el, 'y'), w: numAttr(el, 'width'), h: numAttr(el, 'height') };
  if (tag === 'text') {
    const size = numAttr(el, 'font-size', 0, 16);
    const text = el.textContent ?? '';
    const x = numAttr(el, 'x'), y = numAttr(el, 'y');
    const anchor = attr(el, 'text-anchor') ?? 'start';
    const w = Math.max(size * 0.6 * text.length, size);
    return { x: anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x, y: y - size, w, h: size * 1.3 };
  }
  return null;
}

function bounds(xs: number[], ys: number[]): Box | null {
  if (!xs.length) return null;
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** A path's coordinate points (on-curve and control), enough for a bounding box. */
function pathBox(d: string): Box | null {
  if (!d) return null;
  const tokens = d.match(/[a-zA-Z]|-?[0-9.]+(?:e[-+]?\d+)?/g) ?? [];
  const xs: number[] = [], ys: number[] = [];
  let i = 0, x = 0, y = 0, startX = 0, startY = 0, cmd = '';
  const push = (px: number, py: number) => { xs.push(px); ys.push(py); x = px; y = py; };
  const next = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) { cmd = tokens[i++]; if (!tokens[i] && cmd.toUpperCase() === 'Z') { push(startX, startY); } }
    const rel = cmd === cmd.toLowerCase();
    const c = cmd.toUpperCase();
    if (c === 'M' || c === 'L' || c === 'T') {
      const nx = next(), ny = next();
      push(rel ? x + nx : nx, rel ? y + ny : ny);
      if (c === 'M') { startX = x; startY = y; cmd = rel ? 'l' : 'L'; }
    } else if (c === 'H') { const nx = next(); push(rel ? x + nx : nx, y); }
    else if (c === 'V') { const ny = next(); push(x, rel ? y + ny : ny); }
    else if (c === 'C') {
      const x1 = next(), y1 = next(), x2 = next(), y2 = next(), x3 = next(), y3 = next();
      xs.push(rel ? x + x1 : x1, rel ? x + x2 : x2); ys.push(rel ? y + y1 : y1, rel ? y + y2 : y2);
      push(rel ? x + x3 : x3, rel ? y + y3 : y3);
    } else if (c === 'S' || c === 'Q') {
      const x1 = next(), y1 = next(), x2 = next(), y2 = next();
      xs.push(rel ? x + x1 : x1); ys.push(rel ? y + y1 : y1);
      push(rel ? x + x2 : x2, rel ? y + y2 : y2);
    } else if (c === 'A') {
      const rx = next(), ry = next(); next(); next(); next();
      const nx = next(), ny = next();
      // the arc's extent is bounded by its radii around the endpoint and the previous point; overestimate a little
      const ex = rel ? x + nx : nx, ey = rel ? y + ny : ny;
      xs.push(x - rx, x + rx, ex - rx, ex + rx); ys.push(y - ry, y + ry, ey - ry, ey + ry);
      push(ex, ey);
    } else if (c === 'Z') { push(startX, startY); }
    else next();
  }
  return bounds(xs, ys);
}

/** An element's box in the current container's coordinates (axis-aligned). */
function bbox(el: Element, m: Mat, depth = 0): Box | null {
  if (depth > 30) return null;
  const tag = el.localName;
  const own = userBox(el);
  if (own) {
    const corners = [point(m, own.x, own.y), point(m, own.x + own.w, own.y), point(m, own.x, own.y + own.h), point(m, own.x + own.w, own.y + own.h)];
    return bounds(corners.map((p) => p[0]), corners.map((p) => p[1]));
  }
  if (tag === 'g' || tag === 'a' || tag === 'svg') {
    const boxes: Box[] = [];
    for (const c of Array.from(el.children)) {
      const cm = mul(m, parseTransform(attr(c, 'transform')));
      const b = bbox(c, tag === 'svg' ? mul(cm, nestedSvgMatrix(c)) : cm, depth + 1);
      if (b) boxes.push(b);
    }
    if (!boxes.length) return null;
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  if (tag === 'use') {
    const href = (attr(el, 'href') ?? hrefOf(el))?.replace(/^#/, '');
    const target = href ? byId(el.ownerDocument!, href) : null;
    if (target) return bbox(target, mul(m, tr(numAttr(el, 'x'), numAttr(el, 'y'))), depth + 1);
  }
  return null;
}

function nestedSvgMatrix(svg: Element): Mat {
  const vb = parseViewBox(attr(svg, 'viewBox'));
  const w = numAttr(svg, 'width'), h = numAttr(svg, 'height');
  let m = tr(numAttr(svg, 'x'), numAttr(svg, 'y'));
  if (vb && w && h) m = mul(m, mul(tr(-vb[0], -vb[1]), sc(w / vb[2], h / vb[3])));
  return m;
}

// ---------------------------------------------------------------- output helpers

interface Placed {
  css: string;
  /** px per user unit (average), for stroke widths written in user units */
  scale: number;
  /** the element's box in the current container's px */
  box: Box;
  /** true when the box was written as an axis-aligned left/top/width/height */
  axis: boolean;
}

function place(own: Box, m: Mat): Placed {
  const axis = Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 && m.a > 0 && m.d > 0;
  if (axis) {
    const box = { x: m.e + m.a * own.x, y: m.f + m.d * own.y, w: m.a * own.w, h: m.d * own.h };
    return {
      css: `position:absolute;left:${num(box.x)}px;top:${num(box.y)}px;width:${num(Math.max(0, box.w))}px;height:${num(Math.max(0, box.h))}px`,
      scale: (m.a + m.d) / 2,
      box,
      axis: true,
    };
  }
  const corners = [point(m, own.x, own.y), point(m, own.x + own.w, own.y), point(m, own.x, own.y + own.h), point(m, own.x + own.w, own.y + own.h)];
  const box = bounds(corners.map((p) => p[0]), corners.map((p) => p[1])) ?? { x: 0, y: 0, w: own.w, h: own.h };
  const values = [m.a, m.b, m.c, m.d, m.e, m.f].map(num).join(',');
  return {
    css: `position:absolute;left:0px;top:0px;width:${num(Math.max(0, own.w))}px;height:${num(Math.max(0, own.h))}px;transform:matrix(${values}) translate(${num(own.x)}px, ${num(own.y)}px);transform-origin:0 0`,
    scale: Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)),
    box,
    axis: false,
  };
}

interface Ctx {
  width: number;
  height: number;
  max: number;
  count: number;
  shapes: number;
  text: number;
  images: number;
  vectors: number;
  unsupported: Map<string, number>;
  /** a few fallback elements named for the report, so people can find them on the canvas */
  items: string[];
  /** SVG features replaced by CSS, by name, and how often */
  mapped: Record<string, number>;
  /** elements being expanded by <use>, so a cycle stops */
  uses: Set<Element>;
  fonts: Set<string>;
  rules: CssRule[];
  doc: Document;
}

function bad(ctx: Ctx, reason: string, el?: Element): void {
  ctx.unsupported.set(reason, (ctx.unsupported.get(reason) ?? 0) + 1);
  if (el && ctx.items.length < 12) {
    const id = el.getAttribute('id');
    const label = el.getAttribute('aria-label') || el.getAttribute('data-name');
    // a group usually has no name: its place on the drawing is what finds it
    const at = !id && !label && (el.localName === 'g' || el.localName === 'svg') ? bbox(el, IDENT) : null;
    const fallback = at ? `${el.localName} at ${Math.round(at.x)},${Math.round(at.y)}` : el.localName;
    const line = `${reason}: ${id ? `#${id}` : label || fallback}`;
    if (!ctx.items.includes(line)) ctx.items.push(line);
  }
}

const SKIP = new Set(['title', 'desc', 'metadata', 'defs', 'symbol', 'clipPath', 'mask', 'pattern', 'linearGradient', 'radialGradient', 'filter', 'stop', 'style', 'script', 'foreignObject']);
const TEXTY = new Set(['text', 'tspan', 'textPath', 'style', 'title', 'desc']);

function convertNode(el: Element, base: Mat, inherited: Style, ctx: Ctx, depth = 0): XNode[] {
  if (el.namespaceURI !== SVG_NS) return [];
  const tag = el.localName;
  if (SKIP.has(tag)) return [];
  if (depth > 40 || ctx.count >= ctx.max) return [];
  const st = styleOf(el, inherited, ctx.rules);
  if (st.display === 'none' || st.visibility === 'hidden') return [];
  const m = mul(base, parseTransform(attr(el, 'transform')));
  if (tag === 'g' || tag === 'a') return group(el, m, st, ctx, depth);
  if (tag === 'svg') return convertNodeChildren(el, mul(m, nestedSvgMatrix(el)), st, ctx, depth);
  if (tag === 'use') return use(el, m, st, ctx, depth);
  if (tag === 'text') return text(el, m, st, ctx, depth);
  if (tag === 'image') return image(el, m, st, ctx);
  if (tag === 'rect' || tag === 'circle' || tag === 'ellipse' || tag === 'line') return boxShape(el, m, st, ctx);
  if (tag === 'polyline' || tag === 'polygon' || tag === 'path') {
    ctx.count++; ctx.shapes++; ctx.vectors++;
    return [vector(el, m, st, ctx, 'path')];
  }
  bad(ctx, tag, el);
  return [vector(el, m, st, ctx, tag)];
}

function convertNodeChildren(el: Element, base: Mat, st: Style, ctx: Ctx, depth: number): XNode[] {
  const out: XNode[] = [];
  for (const c of Array.from(el.children)) out.push(...convertNode(c, base, st, ctx, depth + 1));
  return out;
}

function group(el: Element, m: Mat, st: Style, ctx: Ctx, depth: number): XNode[] {
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const unit = bbox(el, IDENT);
  const feat = features(st, ctx, unit, scale, 'ignore');
  if (feat.unsupported) { ctx.vectors++; bad(ctx, feat.unsupported, el); return [vector(el, m, st, ctx, feat.unsupported)]; }
  const box = bbox(el, m) ?? { x: 0, y: 0, w: ctx.width, h: ctx.height };
  const clip = clipPathCss(el, st, ctx, mul(tr(-box.x, -box.y), m), unit);
  if (clip.bad) { ctx.vectors++; bad(ctx, 'clipPath', el); return [vector(el, m, st, ctx, 'clipPath')]; }
  const opacity = opacityOf(st.opacity);
  if (opacity >= 1 && !clip.css && !feat.css.length) return convertNodeChildren(el, m, st, ctx, depth);
  const css = [`position:absolute`, `left:${num(box.x)}px`, `top:${num(box.y)}px`, `width:${num(Math.max(0.01, box.w))}px`, `height:${num(Math.max(0.01, box.h))}px`];
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);
  if (clip.css) css.push(clip.css);
  css.push(...feat.css);
  const children = convertNodeChildren(el, mul(tr(-box.x, -box.y), m), st, ctx, depth);
  ctx.count++;
  return [{ kind: 'el', tag: 'div', ns: 'html', attrs: [], style: css.join(';') + ';', children, box: boxOf(0, 'block') }];
}

function boxShape(el: Element, m: Mat, st: Style, ctx: Ctx): XNode[] {
  const own = userBox(el);
  if (!own) return [];
  const placed = place(own, m);
  const scale = placed.axis ? placed.scale : 1;
  const feat = features(st, ctx, own, scale, 'background');
  if (feat.unsupported) { ctx.shapes++; ctx.vectors++; bad(ctx, feat.unsupported, el); return [vector(el, m, st, ctx, feat.unsupported)]; }
  // axis placement: the div is already in px at the transformed position; otherwise its local space is the user's
  const toLocal = placed.axis ? mul(m, tr(-own.x, -own.y)) : tr(-own.x, -own.y);
  const clip = clipPathCss(el, st, ctx, toLocal, own);
  if (clip.bad) { ctx.shapes++; ctx.vectors++; bad(ctx, 'clipPath', el); return [vector(el, m, st, ctx, 'clipPath')]; }
  ctx.shapes++;
  const box = placed.box;
  const css = [placed.css];
  const sw = numAttr(el, 'stroke-width', 0, 1);
  const stroke = strokePaint(st);
  const fill = resolvePaint(st.fill, st)?.trim();
  const pattern = !!fill && fill.startsWith('url(') && patternFill(fill, ctx);
  css.push(pattern ? 'background-color:transparent' : `background:${paint(st.fill, st['fill-opacity'], own, ctx.doc, st)}`);
  const opacity = opacityOf(st.opacity);
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);

  if (stroke && sw > 0) {
    const width = sw * scale;
    const dash = dashStyle(st['stroke-dasharray'], sw);
    css.push(`border:${num(width)}px ${dash} ${stroke}`);
    css.push('box-sizing:border-box');
    if (placed.axis) {
      const half = width / 2;
      css.push(`left:${num(box.x - half)}px`, `top:${num(box.y - half)}px`, `width:${num(Math.max(0, box.w + width))}px`, `height:${num(Math.max(0, box.h + width))}px`);
    }
  }
  if (el.localName === 'circle' || el.localName === 'ellipse') css.push('border-radius:50%');
  else if (el.localName === 'rect') {
    const rx = numAttr(el, 'rx', 0, numAttr(el, 'ry'));
    if (rx > 0) css.push(`border-radius:${num(rx * scale)}px`);
  }
  if (clip.css) css.push(clip.css);
  css.push(...feat.css);
  if (el.localName === 'line') {
    // a line is a thin rotated bar between its two transformed ends
    const x1 = numAttr(el, 'x1'), y1 = numAttr(el, 'y1'), x2 = numAttr(el, 'x2'), y2 = numAttr(el, 'y2');
    const [ax, ay] = point(m, x1, y1), [bx, by] = point(m, x2, y2);
    const width = Math.max(sw * scale, 0.5);
    const length = Math.hypot(bx - ax, by - ay);
    const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
    const kept = css.filter((d) => !/^(left|top|width|height|transform):/.test(d) && !d.startsWith('border') && !d.startsWith('box-sizing') && !d.startsWith('background'));
    kept.push(`left:${num(ax)}px`, `top:${num(ay - width / 2)}px`, `width:${num(length)}px`, `height:${num(width)}px`);
    kept.push(`background:${stroke ?? 'transparent'}`);
    kept.push(`transform:rotate(${num(angle)}deg)`, 'transform-origin:0 50%');
    return [div(kept, ctx)];
  }
  return [div(css, ctx)];
}

function dashStyle(dash: string | undefined, sw: number): string {
  const v = (dash ?? '').trim();
  if (!v || v === 'none') return 'solid';
  const first = Number(v.split(/[\s,]+/)[0]);
  if (!Number.isFinite(first)) return 'solid';
  return first <= sw * 1.2 ? 'dotted' : 'dashed';
}

function div(css: string[], ctx: Ctx): XElement {
  ctx.count++;
  return { kind: 'el', tag: 'div', ns: 'html', attrs: [], style: css.join(';') + ';', children: [], box: boxOf(0, 'block') };
}

function boxOf(height = 0, display = 'inline') {
  return { top: 0, height, marginTop: 0, marginBottom: 0, display, whiteSpace: 'normal' };
}

// ---------------------------------------------------------------- text

interface Run { text: string; style: Style; x: number; y: number }

function textRuns(el: Element, base: Style, x0: number, y0: number, ctx: Ctx, out: Run[], depth = 0): void {
  if (depth > 10) return;
  let x = x0, y = y0;
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === 3 || c.nodeType === 4) {
      const t = c.textContent ?? '';
      if (t) out.push({ text: t, style: base, x, y });
    } else if (c.nodeType === 1) {
      const e = c as Element;
      const st = styleOf(e, base, ctx.rules);
      const nx = attr(e, 'x') !== null ? numAttr(e, 'x') : x + (attr(e, 'dx') !== null ? numAttr(e, 'dx') : 0);
      const ny = attr(e, 'y') !== null ? numAttr(e, 'y') : y + (attr(e, 'dy') !== null ? numAttr(e, 'dy') : 0);
      if (e.localName === 'tspan') { textRuns(e, st, nx, ny, ctx, out, depth + 1); x = nx; }
      else textRuns(e, st, nx, ny, ctx, out, depth + 1);
    }
  }
}

function fontScaleOf(st: Style): number {
  const f = st['font-size'];
  if (!f) return 16;
  return len(f) ?? 16;
}

function text(el: Element, m: Mat, st: Style, ctx: Ctx, depth: number): XNode[] {
  if (Array.from(el.getElementsByTagNameNS(SVG_NS, 'textPath')).length) { ctx.vectors++; bad(ctx, 'textPath', el); return [vector(el, m, st, ctx, 'textPath')]; }
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const feat = features(st, ctx, null, scale, 'flag');
  if (feat.unsupported) { ctx.vectors++; bad(ctx, feat.unsupported, el); return [vector(el, m, st, ctx, feat.unsupported)]; }
  const baseX = numAttr(el, 'x'), baseY = numAttr(el, 'y');
  const runs: Run[] = [];
  textRuns(el, st, baseX, baseY, ctx, runs);
  if (!runs.some((r) => r.text.trim())) return [];
  ctx.text++;
  const size = fontScaleOf(st);
  const fam = st['font-family'];
  if (fam) for (const f of fam.split(',')) { const name = f.trim().replace(/^['"]|['"]$/g, ''); if (name) ctx.fonts.add(name); }

  // rows by baseline; each row becomes one editable text element
  const rows = new Map<number, Run[]>();
  for (const r of runs) {
    const key = Math.round(r.y * 100) / 100;
    const list = rows.get(key) ?? [];
    list.push(r);
    rows.set(key, list);
  }
  const out: XNode[] = [];
  for (const [y, list] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
    const x = list[0]?.x ?? baseX;
    out.push(textRow(el, m, st, ctx, x, y, size, list, depth, feat.css));
  }
  return out;
}

function textRow(el: Element, m: Mat, st: Style, ctx: Ctx, x: number, y: number, size: number, runs: Run[], _depth: number, featureCss: string[]): XElement {
  const anchor = st['text-anchor'] ?? 'start';
  const dominant = st['dominant-baseline'] ?? '';
  const baseline = /middle|central/.test(dominant) ? 0.5 : /hanging/.test(dominant) ? 0 : 0.8;
  const top = y - size * baseline;
  const own: Box = { x, y: top, w: 0, h: size };
  const placed = place(own, m);
  const scale = placed.axis ? placed.scale : 1;
  const anchorShift = anchor === 'middle' ? ' translateX(-50%)' : anchor === 'end' ? ' translateX(-100%)' : '';
  const gradient = st.fill?.trim().startsWith('url(') ? gradientCss(st.fill, own, ctx.doc) : null;
  const css: string[] = ['position:absolute'];
  if (placed.axis) {
    css.push(`left:${num(placed.box.x)}px`, `top:${num(placed.box.y)}px`, `font-size:${num(size * scale)}px`);
    if (anchorShift) css.push(`transform:${anchorShift.trim()}`);
  } else {
    const mat = [m.a, m.b, m.c, m.d, m.e, m.f].map(num).join(',');
    css.push('left:0px', 'top:0px', 'width:auto', 'height:auto', `font-size:${num(size)}px`);
    css.push(`transform:matrix(${mat}) translate(${num(x)}px, ${num(top)}px)${anchorShift}`, 'transform-origin:0 0');
  }
  css.push('line-height:1', 'white-space:pre', `color:${gradient ? 'transparent' : paint(st.fill, st['fill-opacity'], own, ctx.doc, st)}`);
  if (st['font-family']) css.push(`font-family:${st['font-family']}`);
  if (st['font-weight']) css.push(`font-weight:${st['font-weight']}`);
  if (st['font-style']) css.push(`font-style:${st['font-style']}`);
  if (st['letter-spacing']) { const ls = len(st['letter-spacing']); if (ls !== null) css.push(`letter-spacing:${num(ls * scale)}px`); else css.push(`letter-spacing:${st['letter-spacing']}`); }
  if (st['text-decoration']) css.push(`text-decoration:${st['text-decoration']}`);
  const fillNone = isNone(st.fill);
  if (fillNone) {
    const stroke = strokePaint(st);
    if (stroke) { css.push('color:transparent', `-webkit-text-stroke:${num(numAttr(el, 'stroke-width', 0, 1) * scale)}px ${stroke}`); }
  }
  if (gradient) css.push(`background:${gradient}`, 'background-clip:text', '-webkit-background-clip:text');
  const opacity = opacityOf(st.opacity);
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);
  css.push(...featureCss);
  const baseSize = size;
  const children: XNode[] = runs.map((r) => {
    const diff = runStyleDiff(r.style, st, baseSize, scale);
    return diff ? { kind: 'el', tag: 'span', ns: 'html', attrs: [], style: diff, children: [{ kind: 'text', text: r.text }], box: boxOf(0) } : { kind: 'text', text: r.text };
  });
  ctx.count++;
  return { kind: 'el', tag: 'div', ns: 'html', attrs: [], style: css.join(';') + ';', children, box: boxOf(0, 'block') };
}

function runStyleDiff(run: Style, base: Style, baseSize: number, scale = 1): string | null {
  const css: string[] = [];
  const runFill = resolvePaint(run.fill, run);
  const baseFill = resolvePaint(base.fill, base);
  if (runFill !== baseFill) css.push(`color:${runFill === 'none' ? 'transparent' : withOpacity(runFill ?? '#000', opacityOf(run['fill-opacity']))}`);
  if (run['font-weight'] !== base['font-weight'] && run['font-weight']) css.push(`font-weight:${run['font-weight']}`);
  if (run['font-style'] !== base['font-style'] && run['font-style']) css.push(`font-style:${run['font-style']}`);
  const rs = fontScaleOf(run);
  if (Math.abs(rs - baseSize) > 0.01) css.push(`font-size:${num(rs * scale)}px`);
  if (run['letter-spacing'] && run['letter-spacing'] !== base['letter-spacing']) css.push(`letter-spacing:${run['letter-spacing']}`);
  if (run['text-decoration'] && run['text-decoration'] !== base['text-decoration']) css.push(`text-decoration:${run['text-decoration']}`);
  return css.length ? css.join(';') + ';' : null;
}

// ---------------------------------------------------------------- image

function image(el: Element, m: Mat, st: Style, ctx: Ctx): XNode[] {
  const href = (attr(el, 'href') ?? hrefOf(el))?.trim();
  if (!href) return [];
  const own = userBox(el);
  if (!own) return [];
  const placed = place(own, m);
  const scale = placed.axis ? placed.scale : 1;
  const feat = features(st, ctx, own, scale, 'ignore');
  if (feat.unsupported) { ctx.vectors++; bad(ctx, feat.unsupported, el); return [vector(el, m, st, ctx, feat.unsupported)]; }
  const toLocal = placed.axis ? mul(m, tr(-own.x, -own.y)) : tr(-own.x, -own.y);
  const clip = clipPathCss(el, st, ctx, toLocal, own);
  if (clip.bad) { ctx.vectors++; bad(ctx, 'clipPath', el); return [vector(el, m, st, ctx, 'clipPath')]; }
  const par = attr(el, 'preserveAspectRatio') ?? 'xMidYMid meet';
  const fit = /\bnone\b/.test(par) ? 'fill' : /\bslice\b/.test(par) ? 'cover' : 'contain';
  const pos = /\bxMin/.test(par) ? 'left' : /\bxMax/.test(par) ? 'right' : 'center';
  const vpos = /\bYMin/.test(par) ? 'top' : /\bYMax/.test(par) ? 'bottom' : 'center';
  const css = [placed.css, `object-fit:${fit}`, `object-position:${pos} ${vpos}`];
  const opacity = opacityOf(st.opacity);
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);
  if (clip.css) css.push(clip.css);
  css.push(...feat.css);
  ctx.count++; ctx.images++;
  return [{
    kind: 'el', tag: 'img', ns: 'html',
    attrs: [['src', href], ['alt', attr(el, 'aria-label') ?? '']],
    style: css.join(';') + ';', children: [], box: boxOf(0, 'inline-block'),
  }];
}

// ---------------------------------------------------------------- use

function use(el: Element, m: Mat, st: Style, ctx: Ctx, depth: number): XNode[] {
  const raw = (attr(el, 'href') ?? hrefOf(el))?.trim();
  if (!raw || !raw.startsWith('#')) { ctx.vectors++; bad(ctx, 'use', el); return [vector(el, m, st, ctx, 'use')]; }
  const target = byId(ctx.doc, raw.slice(1));
  if (!target) { ctx.vectors++; bad(ctx, 'use', el); return [vector(el, m, st, ctx, 'use')]; }
  if (ctx.uses.has(target) || ctx.uses.size > 20) { bad(ctx, 'use', el); return []; } // a cycle: stop, do not loop
  const x = numAttr(el, 'x'), y = numAttr(el, 'y');
  let base = mul(m, tr(x, y));
  ctx.uses.add(target);
  try {
    if (target.localName === 'symbol') {
      const vb = parseViewBox(attr(target, 'viewBox'));
      const w = numAttr(el, 'width', 0, vb ? vb[2] : 0);
      const h = numAttr(el, 'height', 0, vb ? vb[3] : 0);
      if (vb && w && h) base = mul(base, mul(tr(-vb[0], -vb[1]), sc(w / vb[2], h / vb[3])));
      return convertNodeChildren(target, base, st, ctx, depth + 1);
    }
    return convertNode(target, base, st, ctx, depth + 1);
  } finally {
    ctx.uses.delete(target);
  }
}

// ---------------------------------------------------------------- vector fallback

/** Attributes a copied element keeps: no scripts, no private namespaces, no ids that could collide. */
function cleanAttrs(el: Element, dropTransform: boolean): [string, string][] {
  const out: [string, string][] = [];
  for (const a of Array.from(el.attributes)) {
    const name = a.name;
    if (/^on/i.test(name)) continue;
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
    if (a.namespaceURI && a.namespaceURI !== XLINK_NS) continue;
    if (name.includes(':') && !name.startsWith('xml:') && name !== 'xlink:href') continue;
    if (dropTransform && name === 'transform') continue;
    out.push([name === 'xlink:href' ? 'href' : name, a.value]);
  }
  return out;
}

function copyDom(el: Element, dropTransform = false, depth = 0): XElement | null {
  if (depth > 60) return null;
  if (el.namespaceURI !== SVG_NS) return null;
  const tag = el.localName;
  if (tag === 'script' || tag === 'foreignObject') return null;
  const children: XNode[] = [];
  for (const c of Array.from(el.childNodes)) {
    if (c.nodeType === 1) {
      const x = copyDom(c as Element, false, depth + 1);
      if (x) children.push(x);
    } else if ((c.nodeType === 3 || c.nodeType === 4) && (TEXTY.has(tag) || c.textContent?.trim())) {
      children.push({ kind: 'text', text: c.textContent ?? '' });
    }
  }
  return { kind: 'el', tag, ns: 'svg', attrs: cleanAttrs(el, dropTransform), style: '', children, box: boxOf(0) };
}

/** Every id a subtree names with url(#…) or href="#…", resolved recursively. */
function referencedDefs(el: Element, doc: Document): Element[] {
  const out: Element[] = [];
  const seen = new Set<Element>();
  const visit = (node: Element, depth: number) => {
    if (depth > 20) return;
    const texts = [node.getAttribute('style') ?? '', ...Array.from(node.attributes).map((a) => a.value)];
    for (const t of texts) {
      const re = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(t))) add(m[1], depth);
      const direct = /^#([\w-]+)$/.exec(t.trim());
      if (direct) add(direct[1], depth);
    }
    for (const c of Array.from(node.children)) visit(c, depth + 1);
  };
  const add = (id: string, depth: number) => {
    const d = byId(doc, id);
    if (d && !seen.has(d)) { seen.add(d); out.push(d); visit(d, depth + 1); }
  };
  visit(el, 0);
  return out;
}

function vector(el: Element, m: Mat, st: Style, ctx: Ctx, reason = 'vector'): XElement {
  ctx.count++;
  const box = bbox(el, m) ?? { x: 0, y: 0, w: ctx.width, h: ctx.height };
  const w = Math.max(0.01, box.w), h = Math.max(0.01, box.h);
  const mat = [m.a, m.b, m.c, m.d, m.e, m.f].map(num).join(' ');
  const children: XNode[] = [];
  const defs = referencedDefs(el, ctx.doc);
  if (defs.length) {
    children.push({
      kind: 'el', tag: 'defs', ns: 'svg', attrs: [], style: '', box: boxOf(0),
      children: defs.map((d) => copyDom(d)).filter((x): x is XElement => !!x),
    });
  }
  for (const style of Array.from(ctx.doc.getElementsByTagNameNS(SVG_NS, 'style'))) {
    const copy = copyDom(style);
    if (copy) children.push(copy);
  }
  const copied = copyDom(el, true);
  if (copied) {
    // its own styles as attributes, so it renders without the document's cascade
    const fill = resolvePaint(st.fill, st)?.trim();
    const strokeValue = resolvePaint(st.stroke, st)?.trim();
    if (fill) addAttr(copied, 'fill', fill);
    if (st['fill-opacity']) addAttr(copied, 'fill-opacity', st['fill-opacity']);
    if (st['fill-rule']) addAttr(copied, 'fill-rule', st['fill-rule']);
    if (strokeValue) addAttr(copied, 'stroke', strokeValue);
    if (st['stroke-width']) addAttr(copied, 'stroke-width', st['stroke-width']);
    if (st['stroke-opacity']) addAttr(copied, 'stroke-opacity', st['stroke-opacity']);
    if (st['stroke-dasharray']) addAttr(copied, 'stroke-dasharray', st['stroke-dasharray']);
    if (st['stroke-linecap']) addAttr(copied, 'stroke-linecap', st['stroke-linecap']);
    if (st['stroke-linejoin']) addAttr(copied, 'stroke-linejoin', st['stroke-linejoin']);
    children.push({
      kind: 'el', tag: 'g', ns: 'svg', attrs: [['transform', `translate(${num(-box.x)} ${num(-box.y)}) matrix(${mat})`]],
      style: '', children: [copied], box: boxOf(0),
    });
  }
  return {
    kind: 'el', tag: 'svg', ns: 'svg',
    attrs: [['viewBox', `0 0 ${num(w)} ${num(h)}`], ['preserveAspectRatio', 'none']],
    style: `position:absolute;left:${num(box.x)}px;top:${num(box.y)}px;width:${num(w)}px;height:${num(h)}px;overflow:visible;`,
    children, box: boxOf(0, 'inline-block'),
    svgFallback: { reason, width: w, height: h },
  };
}

function addAttr(el: XElement, name: string, value: string): void {
  const i = el.attrs.findIndex(([k]) => k === name);
  if (i >= 0) el.attrs[i] = [name, value];
  else el.attrs.push([name, value]);
}

// ---------------------------------------------------------------- entry

const SKIPPED_AT_ROOT = new Set(['title', 'desc', 'metadata', 'defs', 'style', 'script', 'foreignObject', 'symbol', 'clipPath', 'mask', 'pattern', 'linearGradient', 'radialGradient', 'filter', 'stop']);

export function convertSvg(svg: Element, opts: SvgConvertOptions): SvgConverted | null {
  const doc = svg.ownerDocument;
  if (!doc) return null;
  const { rules, dropped } = styleRules(doc);
  const ctx: Ctx = {
    width: opts.width,
    height: opts.height,
    max: opts.maxElements ?? 6000,
    count: 0,
    shapes: 0,
    text: 0,
    images: 0,
    vectors: 0,
    unsupported: new Map(),
    items: [],
    mapped: {},
    uses: new Set(),
    fonts: new Set(),
    rules,
    doc,
  };
  const base = viewBoxMatrix(svg, opts.width, opts.height);
  const inherited: Style = {};
  const children: XElement[] = [];
  for (const c of Array.from(svg.children)) {
    if (SKIPPED_AT_ROOT.has(c.localName)) continue;
    for (const n of convertNode(c, base, inherited, ctx)) if (n.kind === 'el') children.push(n);
  }
  if (!children.length) return null;
  if (dropped) ctx.unsupported.set('selector', (ctx.unsupported.get('selector') ?? 0) + dropped);
  return {
    children,
    report: {
      converted: true,
      shapes: ctx.shapes,
      text: ctx.text,
      images: ctx.images,
      vectors: ctx.vectors,
      unsupported: Object.fromEntries(ctx.unsupported),
      unsupportedItems: ctx.items,
      mapped: ctx.mapped,
      fonts: [...ctx.fonts],
    },
  };
}
