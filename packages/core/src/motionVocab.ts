/**
 * The choreography and state vocabulary of a scene (`.design/motion-stack.md` §4.3):
 * `data-stagger` on a parent, `data-split` (and the `caret` of `type` / `erase`),
 * `data-to` state changes, `data-path` anchors, and the colours that key tracks and
 * state changes carry. Pure parsing and arithmetic: `planScene` (motion.ts) turns
 * these into plans, `sceneAnim.ts` plays them, `motionSample.ts` samples them.
 *
 * Kept apart from `motion.ts` so it can be read without the format module (and
 * so `motion.ts` can import it without the two importing each other).
 */
import { easeAt, easingOf } from './motionEase';
import { parseTime } from './motionTime';

// ------------------------------------------------------------------ order

export const STAGGER_FROM = ['start', 'center', 'end', 'edges'] as const;
export type StaggerFrom = (typeof STAGGER_FROM)[number];

/** `from-center` and the like, as written in `data-stagger` and `data-split`. */
function fromWord(tok: string): StaggerFrom | null {
  const m = /^from-(start|center|end|edges)$/.exec(tok);
  return m ? (m[1] as StaggerFrom) : null;
}

/**
 * How much later each of `n` items starts, `each` ms per step of distance from
 * where the order begins (GSAP's `from`): `start` 0,1,2…; `end` the reverse;
 * `center` outwards from the middle; `edges` inwards from both ends. An easing
 * spreads the same total unevenly (`ease-in` bunches the first ones).
 */
export function staggerOffsets(n: number, each: number, from: StaggerFrom = 'start', easing: string | null = null): number[] {
  if (n <= 0) return [];
  const mid = (n - 1) / 2;
  const raw = Array.from({ length: n }, (_, i) =>
    from === 'end' ? n - 1 - i : from === 'center' ? Math.abs(i - mid) : from === 'edges' ? mid - Math.abs(i - mid) : i,
  );
  const lo = Math.min(...raw);
  const d = raw.map((x) => x - lo);
  const max = Math.max(...d);
  if (!easing || max <= 0) return d.map((x) => x * each);
  return d.map((x) => easeAt(easing, x / max) * max * each);
}

// ------------------------------------------------------------------ stagger

export const DEFAULT_STAGGER_MS = 100;

export interface StaggerSpec {
  /** Ms between one child's start and the next. */
  each: number;
  from: StaggerFrom;
  /** Where the first child starts, from the scene; null = the parent's entrance, else the next automatic slot. */
  start: number | null;
  /** Spreads the starts along a curve; null = evenly. */
  easing: string | null;
}

/** `data-stagger="80ms [from-center] [@1s] [ease-in]"` on a parent. */
export function parseStagger(v: string | undefined): StaggerSpec | { error: string } | null {
  if (v == null || !v.trim()) return null;
  const spec: StaggerSpec = { each: DEFAULT_STAGGER_MS, from: 'start', start: null, easing: null };
  for (const tok of v.trim().split(/\s+/)) {
    if (tok.startsWith('@')) {
      const t = parseTime(tok.slice(1));
      if (t == null || t < 0) return { error: `bad start "${tok}"` };
      spec.start = t;
      continue;
    }
    const t = parseTime(tok);
    if (t != null) {
      if (t < 0) return { error: `bad step "${tok}"` };
      spec.each = t;
      continue;
    }
    const f = fromWord(tok);
    if (f) {
      spec.from = f;
      continue;
    }
    const e = easingOf(tok);
    if (e) spec.easing = e;
    else return { error: `unknown word "${tok}"` };
  }
  return spec;
}

/** Back to the attribute, leaving out the defaults. */
export function formatStagger(s: StaggerSpec, token: (css: string) => string = (c) => c): string {
  const out = [fmtMs(s.each)];
  if (s.from !== 'start') out.push(`from-${s.from}`);
  if (s.start != null) out.push(`@${fmtMs(s.start)}`);
  if (s.easing) out.push(token(s.easing));
  return out.join(' ');
}

function fmtMs(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000}s` : ms < 1000 ? `${ms}ms` : `${+(ms / 1000).toFixed(3)}s`;
}

// ------------------------------------------------------------------ split

export const SPLIT_BY = ['chars', 'words', 'lines'] as const;
export type SplitBy = (typeof SPLIT_BY)[number];

/** The step between pieces when `data-split` names none. */
export const SPLIT_EACH: Readonly<Record<SplitBy, number>> = { chars: 30, words: 80, lines: 150 };

export interface SplitSpec {
  by: SplitBy;
  /** Ms between pieces; null = `SPLIT_EACH[by]`. */
  each: number | null;
  from: StaggerFrom;
}

/** `data-split="words [60ms] [from-center]"`. */
export function parseSplit(v: string | undefined): SplitSpec | { error: string } | null {
  if (v == null || !v.trim()) return null;
  const [by, ...rest] = v.trim().split(/\s+/);
  if (!(SPLIT_BY as readonly string[]).includes(by)) return { error: `split by chars, words or lines, not "${by}"` };
  const spec: SplitSpec = { by: by as SplitBy, each: null, from: 'start' };
  for (const tok of rest) {
    const t = parseTime(tok);
    if (t != null && t >= 0) {
      spec.each = t;
      continue;
    }
    const f = fromWord(tok);
    if (f) spec.from = f;
    else return { error: `unknown word "${tok}"` };
  }
  return spec;
}

/** A text as words and the white space between them, in order (white space is kept as written, never a piece). */
export function splitWords(text: string): { text: string; space: boolean }[] {
  const out: { text: string; space: boolean }[] = [];
  for (const m of text.matchAll(/(\s+)|(\S+)/g)) out.push({ text: m[0], space: m[1] != null });
  return out;
}

type Segmenter = { segment(s: string): Iterable<{ segment: string }> };
let graphemer: Segmenter | null | undefined;

/** The characters a person sees in a word: grapheme clusters where the platform segments them, code points otherwise. */
export function graphemes(word: string): string[] {
  if (graphemer === undefined) {
    const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => Segmenter }).Segmenter;
    graphemer = Seg ? new Seg(undefined, { granularity: 'grapheme' }) : null;
  }
  return graphemer ? Array.from(graphemer.segment(word), (s) => s.segment) : Array.from(word);
}

/** How many pieces a text splits into; null for lines, which only layout knows. */
export function pieceCount(text: string, by: SplitBy): number | null {
  if (by === 'lines') return null;
  const words = splitWords(text).filter((w) => !w.space);
  return by === 'words' ? words.length : words.reduce((n, w) => n + graphemes(w.text).length, 0);
}

// ------------------------------------------------------------------ colour

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = { transparent: '#0000', black: '#000', white: '#fff' };

/** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` (commas or spaces) and three names; null otherwise. */
export function parseColor(v: string | undefined): Rgba | null {
  if (!v) return null;
  let s = v.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  m = /^rgba?\(([^)]*)\)$/.exec(s);
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length !== 3 && parts.length !== 4) return null;
  const ch = parts.slice(0, 3).map((p) => (p.endsWith('%') ? (parseFloat(p) * 255) / 100 : parseFloat(p)));
  const a = parts[3] == null ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  if ([...ch, a].some((x) => !Number.isFinite(x))) return null;
  const c = (x: number) => Math.min(255, Math.max(0, x));
  return { r: c(ch[0]), g: c(ch[1]), b: c(ch[2]), a: Math.min(1, Math.max(0, a)) };
}

/** The way the browser reports a computed colour: `rgb(r, g, b)`, or `rgba(r, g, b, a)` when not opaque. */
export function formatColor(c: Rgba): string {
  const n = (x: number) => +x.toFixed(3);
  return c.a >= 1 ? `rgb(${n(c.r)}, ${n(c.g)}, ${n(c.b)})` : `rgba(${n(c.r)}, ${n(c.g)}, ${n(c.b)}, ${n(c.a)})`;
}

/** Colours mixed as CSS animates legacy sRGB colours: premultiplied by alpha. */
export function mixColor(from: Rgba, to: Rgba, p: number): Rgba {
  const a = from.a + (to.a - from.a) * p;
  if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const ch = (k: 'r' | 'g' | 'b') => (from[k] * from.a + (to[k] * to.a - from[k] * from.a) * p) / a;
  return { r: ch('r'), g: ch('g'), b: ch('b'), a };
}

// ------------------------------------------------------------------ state changes

/** What a `data-to` step may change: the text, and the properties key tracks animate. */
export const TO_PROPS = ['text', 'opacity', 'x', 'y', 'scale', 'rotate', 'blur', 'color', 'background', 'radius', 'width', 'height'] as const;
export type ToProp = (typeof TO_PROPS)[number];
export const COLOR_PROPS = ['color', 'background'] as const;

export interface ToStep {
  /** Ms from the scene's start. */
  at: number;
  /** 0 = a cut; otherwise styles move over it and text crossfades (swapped half way). */
  duration: number;
  easing: string;
  text?: string;
  set: Partial<Record<Exclude<ToProp, 'text'>, number | string>>;
}

export const DEFAULT_TO_EASING = 'ease-in-out';

/** Split on `sep` outside single or double quotes. */
function splitOutside(s: string, sep: string): string[] {
  const out: string[] = [];
  let q = '';
  let cur = '';
  for (const ch of s) {
    if (q) {
      if (ch === q) q = '';
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
    } else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

function unquote(s: string): string {
  const t = s.trim();
  return t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0] ? t.slice(1, -1) : t;
}

/**
 * `data-to="@2s text:Done; background:#16a34a | @3s 300ms smooth; x:40"`: steps
 * separated by `|`, each a time (`@`), an optional duration and easing, then
 * `prop:value` declarations separated by `;`. A text with `;` or `|` in it is quoted.
 */
export function parseTo(v: string | undefined): ToStep[] | { error: string } {
  const out: ToStep[] = [];
  if (!v?.trim()) return out;
  for (const raw of splitOutside(v, '|')) {
    const decls = splitOutside(raw, ';');
    const first = decls[0].trim();
    const head = /^(@\S+)((?:\s+[^\s:;'"]+(?=\s|$))*)\s*(.*)$/.exec(first);
    if (!head) return { error: `a step starts with its time, "@2s", not "${first}"` };
    const at = parseTime(head[1].slice(1));
    if (at == null || at < 0) return { error: `bad time "${head[1]}"` };
    const step: ToStep = { at, duration: 0, easing: DEFAULT_TO_EASING, set: {} };
    for (const tok of head[2].trim().split(/\s+/).filter(Boolean)) {
      const t = parseTime(tok);
      if (t != null && t >= 0) step.duration = t;
      else {
        const e = easingOf(tok);
        if (!e) return { error: `unknown word "${tok}"` };
        step.easing = e;
      }
    }
    const list = [head[3], ...decls.slice(1)].map((d) => d.trim()).filter(Boolean);
    if (!list.length) return { error: `step at ${head[1]} changes nothing` };
    for (const d of list) {
      const m = /^([a-z]+)\s*:([\s\S]*)$/.exec(d);
      if (!m) return { error: `bad change "${d}"` };
      const prop = m[1] as ToProp;
      const value = m[2].trim();
      if (!(TO_PROPS as readonly string[]).includes(prop)) return { error: `unknown property "${m[1]}"` };
      if (prop === 'text') step.text = unquote(m[2]);
      else if ((COLOR_PROPS as readonly string[]).includes(prop)) {
        if (!parseColor(value)) return { error: `bad colour "${value}"` };
        step.set[prop] = value;
      } else {
        const n = /^(-?[\d.]+)(px|deg)?$/.exec(value);
        if (!n || Number.isNaN(Number(n[1]))) return { error: `bad value "${value}" for ${prop}` };
        step.set[prop] = Number(n[1]);
      }
    }
    if (out.length && at < out[out.length - 1].at) return { error: `step at ${head[1]} goes back in time` };
    out.push(step);
  }
  return out;
}

// ------------------------------------------------------------------ paths

export const DEFAULT_PATH_MS = 600;
export const DEFAULT_PATH_EASING = 'ease-in-out';

export interface PathStop {
  /** The `id` of the element to move to. */
  target: string;
  duration: number;
  /** When the move starts, from the scene; null = as the previous move ends. */
  start: number | null;
  easing: string;
}

export interface PathSpec {
  /** Which point of the moving element lands on each target's centre: its centre, or its top-left corner (a pointer's tip). */
  anchor: 'center' | 'tip';
  stops: PathStop[];
}

/** `data-path="[tip] #btn [600ms] [@1s] [smooth], #cta @2.6s"`: moves to other elements, in order. */
export function parsePath(v: string | undefined): PathSpec | { error: string } | null {
  if (v == null || !v.trim()) return null;
  const spec: PathSpec = { anchor: 'center', stops: [] };
  const parts = v.split(',');
  for (let i = 0; i < parts.length; i++) {
    const toks = parts[i].trim().split(/\s+/).filter(Boolean);
    if (i === 0 && (toks[0] === 'tip' || toks[0] === 'center')) spec.anchor = toks.shift() as PathSpec['anchor'];
    const target = toks.shift();
    if (!target || !/^#[A-Za-z][\w-]*$/.test(target)) return { error: `a stop names an element, "#id", not "${target ?? ''}"` };
    const stop: PathStop = { target: target.slice(1), duration: DEFAULT_PATH_MS, start: null, easing: DEFAULT_PATH_EASING };
    for (const tok of toks) {
      if (tok.startsWith('@')) {
        const t = parseTime(tok.slice(1));
        if (t == null || t < 0) return { error: `bad start "${tok}"` };
        stop.start = t;
        continue;
      }
      const t = parseTime(tok);
      if (t != null) {
        if (t <= 0) return { error: `bad duration "${tok}"` };
        stop.duration = t;
        continue;
      }
      const e = easingOf(tok);
      if (e) stop.easing = e;
      else return { error: `unknown word "${tok}"` };
    }
    spec.stops.push(stop);
  }
  return spec;
}

// ------------------------------------------------------------------ back to the attributes

/** `data-split` back to its attribute, leaving out the defaults. */
export function formatSplit(s: SplitSpec): string {
  const out: string[] = [s.by];
  if (s.each != null) out.push(fmtMs(s.each));
  if (s.from !== 'start') out.push(`from-${s.from}`);
  return out.join(' ');
}

/** A `data-to` text, quoted when it would not read back as written. */
function quoteText(t: string): string {
  if (t === t.trim() && !/[;|"']/.test(t) && t !== '') return t;
  return t.includes('"') ? `'${t}'` : `"${t}"`;
}

/** `data-to` back to its attribute (`@2s 300ms smooth; text:Done; x:40 | @3s; background:#16a34a`). */
export function formatTo(steps: ToStep[], token: (css: string) => string = (c) => c): string {
  return steps
    .map((s) => {
      let head = `@${fmtMs(s.at)}`;
      if (s.duration > 0) head += ` ${fmtMs(s.duration)}`;
      if (s.easing !== DEFAULT_TO_EASING && s.easing !== easingOf(DEFAULT_TO_EASING)) head += ` ${token(s.easing)}`;
      const decls: string[] = [];
      if (s.text != null) decls.push(`text:${quoteText(s.text)}`);
      for (const [k, v] of Object.entries(s.set)) if (v != null) decls.push(`${k}:${v}`);
      return [head, ...decls].join('; ');
    })
    .join(' | ');
}

/** `data-path` back to its attribute (`tip #btn @1.4s, #cta 800ms smooth`). */
export function formatPath(p: PathSpec, token: (css: string) => string = (c) => c): string {
  return p.stops
    .map((s, i) => {
      const out: string[] = [];
      if (i === 0 && p.anchor === 'tip') out.push('tip');
      out.push(`#${s.target}`);
      if (s.duration !== DEFAULT_PATH_MS) out.push(fmtMs(s.duration));
      if (s.start != null) out.push(`@${fmtMs(s.start)}`);
      if (s.easing !== DEFAULT_PATH_EASING && s.easing !== easingOf(DEFAULT_PATH_EASING)) out.push(token(s.easing));
      return out.join(' ');
    })
    .join(', ');
}
