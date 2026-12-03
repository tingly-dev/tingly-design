import type { SvgConversion, XElement, XNode } from '../../model';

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

function stopsOf(grad: Element, depth = 0): string[] {
  const own = Array.from(grad.children).filter((c) => c.localName === 'stop');
  if (!own.length && depth < 4) {
    const href = (attr(grad, 'href') ?? hrefOf(grad))?.replace(/^#/, '');
    const base = href ? grad.ownerDocument?.getElementById(href) : null;
    if (base) return stopsOf(base, depth + 1);
  }
  return own.map((s) => {
    const off = (attr(s, 'offset') ?? '0').trim();
    const p = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
    const color = attr(s, 'stop-color') ?? 'black';
    const op = opacityOf(attr(s, 'stop-opacity') ?? undefined);
    return `${withOpacity(color, op)} ${num(Math.min(1, Math.max(0, p)) * 100)}%`;
  });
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
    return `radial-gradient(circle at ${num(cx * 100)}% ${num(cy * 100)}%, ${stops.join(', ')})`;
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

function paint(value: string | undefined, opacity: string | undefined, box: Box | null, doc: Document): string {
  const v = value?.trim() || '#000000';
  if (v === 'none' || v === 'transparent') return 'transparent';
  if (v.startsWith('url(')) return gradientCss(v, box, doc) ?? 'transparent';
  return withOpacity(v, opacityOf(opacity));
}

function strokePaint(st: Style): string | null {
  const v = st.stroke?.trim();
  if (isNone(v)) return null;
  if (v!.startsWith('url(')) return null; // gradient strokes stay in the vector fallback
  return withOpacity(v!, opacityOf(st['stroke-opacity']));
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
  fonts: Set<string>;
  rules: CssRule[];
  doc: Document;
}

function bad(ctx: Ctx, reason: string): void {
  ctx.unsupported.set(reason, (ctx.unsupported.get(reason) ?? 0) + 1);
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
    return [vector(el, m, st, ctx)];
  }
  bad(ctx, tag);
  return [vector(el, m, st, ctx)];
}

function convertNodeChildren(el: Element, base: Mat, st: Style, ctx: Ctx, depth: number): XNode[] {
  const out: XNode[] = [];
  for (const c of Array.from(el.children)) out.push(...convertNode(c, base, st, ctx, depth + 1));
  return out;
}

function unsupportedForDiv(st: Style, ctx: Ctx): string | null {
  if (st.filter && st.filter.trim() !== 'none') return 'filter';
  if (st.mask && st.mask.trim() !== 'none') return 'mask';
  if (st['marker-start'] || st['marker-mid'] || st['marker-end']) return 'marker';
  if (st.stroke?.trim().startsWith('url(')) return 'paint';
  if (patternFill(st.fill, ctx) || patternFill(st.stroke, ctx)) return 'pattern';
  return null;
}

function patternFill(url: string | undefined, ctx: Ctx): boolean {
  const id = url ? /^url\(\s*['"]?#([^'")\s]+)/.exec(url.trim())?.[1] : undefined;
  return !!id && byId(ctx.doc, id)?.localName === 'pattern';
}

function group(el: Element, m: Mat, st: Style, ctx: Ctx, depth: number): XNode[] {
  const unsupported = unsupportedForDiv(st, ctx);
  if (unsupported) { ctx.vectors++; bad(ctx, unsupported); return [vector(el, m, st, ctx)]; }
  const clip = clipRect(el, st, m, ctx);
  if (clip === 'bad') { ctx.vectors++; bad(ctx, 'clipPath'); return [vector(el, m, st, ctx)]; }
  const opacity = opacityOf(st.opacity);
  const wrap = opacity < 1 || clip !== null;
  if (!wrap) return convertNodeChildren(el, m, st, ctx, depth);
  const box = bbox(el, m) ?? { x: 0, y: 0, w: ctx.width, h: ctx.height };
  const css = [`position:absolute`, `left:${num(box.x)}px`, `top:${num(box.y)}px`, `width:${num(Math.max(0.01, box.w))}px`, `height:${num(Math.max(0.01, box.h))}px`];
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);
  if (clip) {
    const inset = insetOf(box, clip, 1);
    css.push(inset ? `clip-path:inset(${inset})` : 'overflow:hidden');
  }
  const children = convertNodeChildren(el, mul(tr(-box.x, -box.y), m), st, ctx, depth);
  ctx.count++;
  return [{ kind: 'el', tag: 'div', ns: 'html', attrs: [], style: css.join(';') + ';', children, box: boxOf(0, 'block') }];
}

/** The clip rect in the current container's coordinates; null when the group has no clip. */
function clipRect(el: Element, st: Style, m: Mat, ctx: Ctx): Box | 'bad' | null {
  const raw = st['clip-path'];
  if (!raw || raw.trim() === 'none') return null;
  const id = /^url\(\s*['"]?#([^'")\s]+)/.exec(raw.trim())?.[1];
  if (!id) return 'bad';
  const cp = byId(ctx.doc, id);
  if (!cp || cp.localName !== 'clipPath') return 'bad';
  const shapes = Array.from(cp.children).filter((c) => c.localName !== 'title' && c.localName !== 'desc');
  if (shapes.length !== 1 || shapes[0].localName !== 'rect') return 'bad';
  const r = shapes[0];
  const rm = mul(m, parseTransform(attr(r, 'transform')));
  const box = { x: numAttr(r, 'x'), y: numAttr(r, 'y'), w: numAttr(r, 'width'), h: numAttr(r, 'height') };
  const corners = [point(rm, box.x, box.y), point(rm, box.x + box.w, box.y), point(rm, box.x, box.y + box.h), point(rm, box.x + box.w, box.y + box.h)];
  return bounds(corners.map((p) => p[0]), corners.map((p) => p[1]));
}

function insetOf(box: Box, clip: Box, scale: number): string | null {
  const top = clip.y - box.y, left = clip.x - box.x;
  const right = box.x + box.w - (clip.x + clip.w), bottom = box.y + box.h - (clip.y + clip.h);
  if (clip.w <= 0 || clip.h <= 0) return '0 0 100% 100%';
  const parts = [Math.max(0, top), Math.max(0, right), Math.max(0, bottom), Math.max(0, left)].map((v) => `${num(v * scale)}px`);
  return parts.join(' ');
}

function boxShape(el: Element, m: Mat, st: Style, ctx: Ctx): XNode[] {
  const unsupported = unsupportedForDiv(st, ctx);
  if (unsupported) { ctx.shapes++; ctx.vectors++; bad(ctx, unsupported); return [vector(el, m, st, ctx)]; }
  const clip = clipRect(el, st, m, ctx);
  if (clip === 'bad') { ctx.shapes++; ctx.vectors++; bad(ctx, 'clipPath'); return [vector(el, m, st, ctx)]; }
  const own = userBox(el);
  if (!own) return [];
  ctx.shapes++;
  const placed = place(own, m);
  const box = placed.box;
  const css = [placed.css];
  const scale = placed.scale;
  const sw = numAttr(el, 'stroke-width', 0, 1);
  const stroke = strokePaint(st);
  const bg = paint(st.fill, st['fill-opacity'], own, ctx.doc);
  css.push(`background:${bg}`);
  const opacity = opacityOf(st.opacity);
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);

  if (stroke && sw > 0) {
    const width = sw * (placed.axis ? scale : 1);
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
    if (rx > 0) css.push(`border-radius:${num(rx * (placed.axis ? scale : 1))}px`);
  }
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
  if (clip) {
    const inset = insetOf(placed.box, clip, 1);
    if (inset) css.push(`clip-path:inset(${inset})`);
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
  if (Array.from(el.getElementsByTagNameNS(SVG_NS, 'textPath')).length) { ctx.vectors++; bad(ctx, 'textPath'); return [vector(el, m, st, ctx)]; }
  const unsupported = unsupportedForDiv(st, ctx);
  if (unsupported) { ctx.vectors++; bad(ctx, unsupported); return [vector(el, m, st, ctx)]; }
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
    out.push(textRow(el, m, st, ctx, x, y, size, list, depth));
  }
  return out;
}

function textRow(el: Element, m: Mat, st: Style, ctx: Ctx, x: number, y: number, size: number, runs: Run[], _depth: number): XElement {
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
  css.push('line-height:1', 'white-space:pre', `color:${gradient ? 'transparent' : paint(st.fill, st['fill-opacity'], own, ctx.doc)}`);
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

  // runs: plain text, or a span when a tspan changes something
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
  if (run.fill !== base.fill) css.push(`color:${run.fill === 'none' ? 'transparent' : withOpacity(run.fill ?? '#000', opacityOf(run['fill-opacity']))}`);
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
  const unsupported = unsupportedForDiv(st, ctx);
  if (unsupported) { ctx.vectors++; bad(ctx, unsupported); return [vector(el, m, st, ctx)]; }
  const own = userBox(el);
  if (!own) return [];
  const placed = place(own, m);
  const par = attr(el, 'preserveAspectRatio') ?? 'xMidYMid meet';
  const fit = /\bnone\b/.test(par) ? 'fill' : /\bslice\b/.test(par) ? 'cover' : 'contain';
  const pos = /\bxMin/.test(par) ? 'left' : /\bxMax/.test(par) ? 'right' : 'center';
  const vpos = /\bYMin/.test(par) ? 'top' : /\bYMax/.test(par) ? 'bottom' : 'center';
  const css = [placed.css, `object-fit:${fit}`, `object-position:${pos} ${vpos}`];
  const opacity = opacityOf(st.opacity);
  if (opacity < 1) css.push(`opacity:${num(opacity)}`);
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
  if (!raw || !raw.startsWith('#')) { ctx.vectors++; bad(ctx, 'use'); return [vector(el, m, st, ctx)]; }
  const target = byId(ctx.doc, raw.slice(1));
  if (!target) { ctx.vectors++; bad(ctx, 'use'); return [vector(el, m, st, ctx)]; }
  const x = numAttr(el, 'x'), y = numAttr(el, 'y');
  let base = mul(m, tr(x, y));
  if (target.localName === 'symbol') {
    const vb = parseViewBox(attr(target, 'viewBox'));
    const w = numAttr(el, 'width', 0, vb ? vb[2] : 0);
    const h = numAttr(el, 'height', 0, vb ? vb[3] : 0);
    if (vb && w && h) base = mul(base, mul(tr(-vb[0], -vb[1]), sc(w / vb[2], h / vb[3])));
    return convertNodeChildren(target, base, st, ctx, depth + 1);
  }
  return convertNode(target, base, st, ctx, depth + 1);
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

function vector(el: Element, m: Mat, st: Style, ctx: Ctx): XElement {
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
    const fill = st.fill?.trim();
    if (fill) addAttr(copied, 'fill', fill);
    if (st['fill-opacity']) addAttr(copied, 'fill-opacity', st['fill-opacity']);
    if (st['fill-rule']) addAttr(copied, 'fill-rule', st['fill-rule']);
    if (st.stroke) addAttr(copied, 'stroke', st.stroke.trim());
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
      fonts: [...ctx.fonts],
    },
  };
}
