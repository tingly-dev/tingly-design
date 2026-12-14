/**
 * Magic move (`.design/motion-magic.md`): an element with the same identity in
 * the scene leaving and the scene coming in is carried across the transition
 * (position, size, rotation, opacity, colours, radius) instead of cut, the way
 * Keynote's Magic Move and Figma's Smart Animate do.
 *
 * Identity is said, never guessed: `data-match="name"` first, otherwise the
 * element's `id`. A key used twice in one scene matches nothing.
 *
 * The transition stays a fade underneath (the next scene comes in over the one
 * leaving). Each matched pair moves in both scenes at once, the leaving copy
 * from its own place to the new one and the arriving copy from the old place to
 * its own, with the same easing and the same in-between appearance, so the
 * crossfade between the two copies is invisible and one element seems to move.
 * Nothing matched: the plain fade, frame for frame.
 *
 * Pure: matching reads attributes; the plans take a snapshot of each element
 * (its box and appearance). The runtime measures the snapshot in the page; the
 * model (no layout) reads it from inline styles, which knows an absolutely
 * placed box and leaves geometry out otherwise. A snapshot is the element as
 * written; when the scenes' own plans are given, what they leave on screen at
 * the transition's start and end (key tracks, state changes, paths) is laid
 * over it (`snapshotAt`), so a keyed colour or rotation is where the move starts.
 */
import type { AnimPlan, MotionIssue, SceneElement, ScenePlan, SceneWindow } from './motion';
import { planProgress, sampleScene, type MotionValues, type SampleOptions } from './motionSample';
import { parseStyle } from './style';

/** The easing of a transition that names none (the fade's old curve). */
export const TRANSITION_EASING = 'cubic-bezier(.4,0,.2,1)';

/** An element of a scene with its parent's index (the section has none). */
export type MagicElement = SceneElement & { parent?: number };

export interface MagicPair {
  /** The `data-match` name or the `id` both elements carry. */
  key: string;
  by: 'match' | 'id';
  /** Index in the leaving scene's element list. */
  from: number;
  /** Index in the arriving scene's element list. */
  to: number;
}

export interface MagicIssue extends MotionIssue {
  /** Which scene the element is in. */
  scene: 'out' | 'in';
}

/** What a pair interpolates: every field is optional, a channel both sides know is tweened. */
export interface MagicSnapshot {
  /** Layout box in scene px, untransformed. */
  box?: { x: number; y: number; w: number; h: number };
  opacity?: number;
  /** Degrees. */
  rotate?: number;
  color?: string;
  background?: string;
  /** Corner radius, px. */
  radius?: number;
  /** Font size, px: text is scaled by the ratio of the two. */
  fontSize?: number;
  /** The element shows text: its size changes keep the aspect, so the type is not stretched. */
  text?: boolean;
  /** Where its text sits across the box (`text-align`), so text in boxes of other widths moves by that edge. */
  align?: 'start' | 'center' | 'end';
}

/** `text-align` as an edge to move text by. */
export function alignOf(textAlign: string | undefined): MagicSnapshot['align'] {
  const v = (textAlign ?? '').trim();
  return v === 'center' ? 'center' : v === 'right' || v === 'end' ? 'end' : 'start';
}

function keyOf(el: SceneElement): { key: string; by: MagicPair['by'] } | null {
  const m = el.attrs['data-match']?.trim();
  if (m) return { key: m, by: 'match' };
  const id = el.attrs.id?.trim();
  return id ? { key: id, by: 'id' } : null;
}

/**
 * Pair the elements of the leaving scene (`out`) with those of the arriving
 * one (`inn`). Index 0 (the section) never matches. An element with an exit
 * (leaving scene) or an entrance (arriving scene) is not carried: it says how it
 * goes or comes itself. A pair inside a matched ancestor rides with it.
 */
export function matchMagic(out: MagicElement[], inn: MagicElement[]): { pairs: MagicPair[]; issues: MagicIssue[] } {
  const issues: MagicIssue[] = [];
  const index = (els: MagicElement[], scene: MagicIssue['scene']) => {
    const seen = new Map<string, { i: number; by: MagicPair['by'] } | null>();
    els.forEach((el, i) => {
      if (i === 0) return;
      const k = keyOf(el);
      if (!k) return;
      const was = seen.get(k.key);
      if (was === undefined) seen.set(k.key, { i, by: k.by });
      else {
        if (was) issues.push({ scene, index: was.i, level: 'warning', message: `magic: "${k.key}" names more than one element in this scene, so it is not carried` });
        seen.set(k.key, null);
      }
    });
    return seen;
  };
  const a = index(out, 'out');
  const b = index(inn, 'in');
  const raw: MagicPair[] = [];
  for (const [key, x] of a) {
    const y = b.get(key);
    if (!x || !y) continue;
    if (out[x.i].attrs['data-out']) {
      issues.push({ scene: 'out', index: x.i, level: 'warning', message: `magic: "${key}" has data-out, so it leaves instead of moving` });
      continue;
    }
    if (inn[y.i].attrs['data-in']) {
      issues.push({ scene: 'in', index: y.i, level: 'warning', message: `magic: "${key}" has data-in, so it enters instead of moving` });
      continue;
    }
    raw.push({ key, by: x.by === 'match' || y.by === 'match' ? 'match' : 'id', from: x.i, to: y.i });
  }
  const fromSet = new Set(raw.map((p) => p.from));
  const toSet = new Set(raw.map((p) => p.to));
  const insideMatched = (els: MagicElement[], i: number, set: Set<number>) => {
    for (let p = els[i].parent; p != null && p > 0; p = els[p].parent) if (set.has(p)) return true;
    return false;
  };
  const pairs = raw.filter((p) => !insideMatched(out, p.from, fromSet) && !insideMatched(inn, p.to, toSet));
  return { pairs, issues };
}

// ------------------------------------------------------------------ colours

type Rgba = [number, number, number, number];

/** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` (commas or spaces) and `transparent`; null for anything else. */
export function parseRgba(v: string | undefined): Rgba | null {
  const s = (v ?? '').trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(s)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const n = (i: number) => parseInt(full.slice(i * 2, i * 2 + 2), 16);
    return [n(0), n(1), n(2), full.length === 8 ? n(3) / 255 : 1];
  }
  const f = /^rgba?\(([^)]*)\)$/.exec(s);
  if (!f) return null;
  const parts = f[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const num = (p: string, max: number) => (p.endsWith('%') ? (parseFloat(p) / 100) * max : parseFloat(p));
  const c = [num(parts[0], 255), num(parts[1], 255), num(parts[2], 255), parts[3] == null ? 1 : num(parts[3], 1)];
  return c.every((x) => Number.isFinite(x)) ? (c as Rgba) : null;
}

function fmt(n: number): string {
  return String(Math.round(n * 1000) / 1000);
}

/** A colour the way a computed style writes it: `rgb(r, g, b)` or `rgba(r, g, b, a)`. */
export function formatRgba([r, g, b, a]: Rgba): string {
  // channels rounded as Chrome writes an interpolated colour
  const ch = [r, g, b].map((x) => String(Math.round(Math.min(255, Math.max(0, x)))));
  return a >= 1 ? `rgb(${ch.join(', ')})` : `rgba(${ch.join(', ')}, ${fmt(Math.max(0, a))})`;
}

/** Colours mixed as CSS animations mix them: in sRGB with premultiplied alpha. Unreadable colours step at the middle. */
export function mixRgba(from: string, to: string, p: number): string {
  const a = parseRgba(from);
  const b = parseRgba(to);
  if (!a || !b) return p < 0.5 ? from : to;
  const alpha = a[3] + (b[3] - a[3]) * p;
  if (alpha <= 0) return formatRgba([0, 0, 0, 0]);
  const ch = [0, 1, 2].map((i) => (a[i] * a[3] + (b[i] * b[3] - a[i] * a[3]) * p) / alpha);
  return formatRgba([ch[0], ch[1], ch[2], alpha]);
}

// ------------------------------------------------------------------ snapshots

const PX = /^(-?[\d.]+)px$/;

/**
 * What inline styles say about an element, for a reader with no layout: a box
 * when it is placed absolutely with px left / top / width / height, and the
 * appearance it writes. Unwritten opacity and rotation are their defaults.
 */
export function snapshotOf(el: SceneElement): MagicSnapshot {
  const st: Record<string, string> = {};
  for (const d of parseStyle(el.attrs.style ?? '')) if (d.prop) st[d.prop] = d.value.trim();
  const out: MagicSnapshot = {};
  const n = (k: string) => {
    const m = PX.exec(st[k] ?? '');
    return m ? Number(m[1]) : null;
  };
  const [x, y, w, h] = [n('left'), n('top'), n('width'), n('height')];
  if (st.position === 'absolute' && x != null && y != null && w != null && h != null) out.box = { x, y, w, h };
  out.opacity = st.opacity != null && Number.isFinite(Number(st.opacity)) ? Number(st.opacity) : 1;
  const rot = /^(-?[\d.]+)deg$/.exec(st.rotate ?? '') ?? /^rotate\((-?[\d.]+)deg\)$/.exec(st.transform ?? '');
  out.rotate = rot ? Number(rot[1]) : 0;
  if (parseRgba(st.color)) out.color = st.color;
  const bg = st['background-color'] ?? st.background;
  if (parseRgba(bg)) out.background = bg;
  const r = PX.exec(st['border-radius'] ?? '');
  if (r) out.radius = Number(r[1]);
  const fs = PX.exec(st['font-size'] ?? '');
  if (fs) out.fontSize = Number(fs[1]);
  if (el.text?.trim()) {
    out.text = true;
    out.align = alignOf(st['text-align']);
  }
  return out;
}

/** Whether a plan in effect at `t` sets element `index`'s opacity (the sampler reports 1 when nothing does). */
function opacityAnimated(plans: AnimPlan[], index: number, t: number): boolean {
  return plans.some((p) => p.index === index && !p.pieces && p.keyframes.some((k) => 'opacity' in k) && planProgress(p, t) != null);
}

/**
 * The snapshot of an element as written with its sampled values `v` laid over
 * it: translation moves the box, scale (and a keyed width / height) resizes it
 * round where it is drawn, rotation adds, and a colour, a corner or an opacity
 * an animation sets replaces the written one. `opacity` says whether an
 * animation sets the opacity at all.
 */
export function snapshotAt(snap: MagicSnapshot, v: MotionValues, opacity = true): MagicSnapshot {
  const out: MagicSnapshot = { ...snap };
  const sx = v.scale;
  const sy = v.scaleY ?? v.scale;
  if (snap.box) {
    const w = v.width ?? snap.box.w;
    const h = v.height ?? snap.box.h;
    const cx = snap.box.x + w / 2 + v.x;
    const cy = snap.box.y + h / 2 + v.y;
    out.box = { x: cx - (w * sx) / 2, y: cy - (h * sy) / 2, w: w * sx, h: h * sy };
  }
  if (snap.fontSize != null) out.fontSize = snap.fontSize * sy;
  out.rotate = (snap.rotate ?? 0) + v.rotate;
  if (opacity) out.opacity = v.opacity;
  if (v.color) out.color = v.color;
  if (v.background) out.background = v.background;
  if (v.radius != null) out.radius = v.radius;
  return out;
}

// ------------------------------------------------------------------ plans

export interface MagicTiming {
  /** When the transition starts, ms from the leaving scene's start. */
  outDelay: number;
  duration: number;
  easing: string;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** Keyframes a scaled corner is drawn through: the written radius is divided by the scale of the moment, so the corner on screen stays round. */
export const RADIUS_STEPS = 12;

/** How a pair's copies move: the arriving copy from `a`'s place onto `b`, the leaving copy from its own onto `b`'s. */
function movesOf(a: MagicSnapshot, b: MagicSnapshot) {
  const moveIn: Record<string, string> = {};
  const moveOut: Record<string, string> = {};
  const restIn: Record<string, string> = {};
  const restOut: Record<string, string> = {};
  let scaled: { sx: number; sy: number } | null = null;
  if (a.box && b.box && b.box.w > 0 && b.box.h > 0 && a.box.w > 0 && a.box.h > 0) {
    const acx = a.box.x + a.box.w / 2;
    const bcx = b.box.x + b.box.w / 2;
    const dy = a.box.y + a.box.h / 2 - (b.box.y + b.box.h / 2);
    let sx = a.box.w / b.box.w;
    let sy = a.box.h / b.box.h;
    let dxIn = acx - bcx;
    let dxOut = -dxIn;
    if (a.text || b.text) {
      // text keeps its shape: scaled by the height (the size of the type), never stretched,
      // and moved by the edge it is set from, so both copies' lines lie on each other in boxes of other widths
      if (a.fontSize && b.fontSize) sy = a.fontSize / b.fontSize;
      sx = sy;
      const align = a.align === b.align ? (a.align ?? 'start') : 'start';
      if (align === 'start') {
        dxIn = a.box.x + (sx * b.box.w) / 2 - bcx;
        dxOut = b.box.x + a.box.w / (2 * sx) - acx;
      } else if (align === 'end') {
        dxIn = a.box.x + a.box.w - (sx * b.box.w) / 2 - bcx;
        dxOut = b.box.x + b.box.w - a.box.w / (2 * sx) - acx;
      }
    }
    if (!near(dxIn, 0) || !near(dxOut, 0) || !near(dy, 0)) {
      moveIn.translate = `${fmt(dxIn)}px ${fmt(dy)}px`;
      restIn.translate = '0px 0px';
      moveOut.translate = `${fmt(dxOut)}px ${fmt(-dy)}px`;
      restOut.translate = '0px 0px';
    }
    if (!near(sx, 1) || !near(sy, 1)) {
      moveIn.scale = `${fmt(sx)} ${fmt(sy)}`;
      restIn.scale = '1 1';
      moveOut.scale = `${fmt(1 / sx)} ${fmt(1 / sy)}`;
      restOut.scale = '1 1';
      scaled = { sx, sy };
    }
  }
  if (a.rotate != null && b.rotate != null && !near(a.rotate, b.rotate)) {
    moveIn.rotate = `${fmt(a.rotate - b.rotate)}deg`;
    restIn.rotate = '0deg';
    moveOut.rotate = `${fmt(b.rotate - a.rotate)}deg`;
    restOut.rotate = '0deg';
  }
  return { moveIn, moveOut, restIn, restOut, scaled };
}

/**
 * The plans that carry one pair: in each scene up to two `magic` plans, one
 * for the transform (added on what the element already does) and one for its
 * appearance (replacing it only inside the transition). Empty when the two are alike.
 *
 * `a` and `b` are the two copies as the transition starts; `ends` as it ends,
 * when what the scenes animate underneath changes them meanwhile (by default the
 * same). The arriving copy is moved from `a` onto `b`, the leaving copy's added
 * move is reckoned at the end so it lands on the arriving one, and the
 * appearance goes from the leaving copy's start to the arriving copy's end.
 */
export function planMagicPair(pair: MagicPair, a: MagicSnapshot, b: MagicSnapshot, timing: MagicTiming, ends?: { a: MagicSnapshot; b: MagicSnapshot }): { out: AnimPlan[]; in: AnimPlan[] } {
  const res: { out: AnimPlan[]; in: AnimPlan[] } = { out: [], in: [] };
  const base = { kind: 'magic' as const, duration: timing.duration, easing: timing.easing };
  const aEnd = ends?.a ?? a;
  const bEnd = ends?.b ?? b;
  // transform: the arriving copy starts where the leaving one is; the leaving copy ends where the arriving one is
  const start = movesOf(a, b);
  const end = ends ? movesOf(aEnd, bEnd) : start;
  if (Object.keys(start.moveIn).length) res.in.push({ ...base, index: pair.to, keyframes: [start.moveIn, start.restIn], delay: 0, composite: 'add' });
  if (Object.keys(end.moveOut).length) res.out.push({ ...base, index: pair.from, keyframes: [end.restOut, end.moveOut], delay: timing.outDelay, composite: 'add' });
  // appearance: both copies wear the same in-between values
  const from: Record<string, string | number> = {};
  const to: Record<string, string | number> = {};
  if (a.opacity != null && bEnd.opacity != null && !near(a.opacity, bEnd.opacity)) ((from.opacity = a.opacity), (to.opacity = bEnd.opacity));
  if (a.color && bEnd.color && parseRgba(a.color)?.join() !== parseRgba(bEnd.color)?.join()) ((from.color = a.color), (to.color = bEnd.color));
  if (a.background && bEnd.background && parseRgba(a.background)?.join() !== parseRgba(bEnd.background)?.join())
    ((from.backgroundColor = a.background), (to.backgroundColor = bEnd.background));
  const rounded = a.radius != null && bEnd.radius != null && (a.radius > 0 || bEnd.radius > 0);
  const scaled = start.scaled ?? end.scaled;
  if (rounded && !scaled && !near(a.radius!, bEnd.radius!)) ((from.borderRadius = `${fmt(a.radius!)}px`), (to.borderRadius = `${fmt(bEnd.radius!)}px`));
  if (Object.keys(from).length) {
    res.in.push({ ...base, index: pair.to, keyframes: [from, to], delay: 0, composite: 'replace' });
    res.out.push({ ...base, index: pair.from, keyframes: [{ ...from }, { ...to }], delay: timing.outDelay, composite: 'replace' });
  }
  // a scaled box would stretch its corners: each copy writes the radius divided by its scale of the moment
  // (Framer Motion's correction), so both draw the same round corner while the box changes shape
  if (rounded && scaled && !a.text && !b.text) {
    const steps = (scaleAt: (u: number) => [number, number]) =>
      Array.from({ length: RADIUS_STEPS + 1 }, (_, i) => {
        const u = i / RADIUS_STEPS;
        const r = a.radius! + (bEnd.radius! - a.radius!) * u;
        const [kx, ky] = scaleAt(u);
        return { borderRadius: `${fmt(r / kx)}px / ${fmt(r / ky)}px`, offset: u };
      });
    const si = start.scaled ?? { sx: 1, sy: 1 };
    const so = end.scaled ?? { sx: 1, sy: 1 };
    res.in.push({ ...base, index: pair.to, keyframes: steps((u) => [si.sx + (1 - si.sx) * u, si.sy + (1 - si.sy) * u]), delay: 0, composite: 'replace' });
    res.out.push({ ...base, index: pair.from, keyframes: steps((u) => [1 + (1 / so.sx - 1) * u, 1 + (1 / so.sy - 1) * u]), delay: timing.outDelay, composite: 'replace' });
  }
  return res;
}

export interface MagicPlan {
  pairs: MagicPair[];
  /** Plans for the leaving scene (delays from its start). */
  out: AnimPlan[];
  /** Plans for the arriving scene. */
  in: AnimPlan[];
  issues: MagicIssue[];
}

/** A scene's own plans (before this transition's are added) and what its sampler needs from layout. */
export interface MagicScenePlan {
  plan: Pick<ScenePlan, 'plans'>;
  opts?: SampleOptions;
}

/**
 * Everything a `magic` transition adds to its two scenes. `outDuration` is the
 * leaving scene's length; `snap` says what each element looks like as written
 * (inline styles by default, a measurement in the browser). With `scenes`, the
 * two scenes' own plans are sampled at the transition's start and end and laid
 * over the snapshots, so the move starts from what is on screen (a keyed
 * colour, rotation, translation, scale or opacity), not from the written style.
 */
export function planMagic(
  out: MagicElement[],
  inn: MagicElement[],
  outDuration: number,
  transition: Pick<SceneWindow['transition'], 'duration' | 'easing'>,
  snap: (scene: 'out' | 'in', index: number, el: MagicElement) => MagicSnapshot = (_s, _i, el) => snapshotOf(el),
  scenes?: { out: MagicScenePlan; in: MagicScenePlan },
): MagicPlan {
  const { pairs, issues } = matchMagic(out, inn);
  const timing: MagicTiming = { outDelay: outDuration - transition.duration, duration: transition.duration, easing: transition.easing ?? TRANSITION_EASING };
  const res: MagicPlan = { pairs, out: [], in: [], issues };
  if (transition.duration <= 0) return res;
  const cache = new Map<string, MotionValues[]>();
  const at = (side: 'out' | 'in', index: number, t: number, written: MagicSnapshot): MagicSnapshot => {
    const s = scenes?.[side];
    if (!s) return written;
    const k = `${side}@${t}`;
    let values = cache.get(k);
    if (!values) cache.set(k, (values = sampleScene(s.plan, (side === 'out' ? out : inn).length, t, undefined, s.opts)));
    return snapshotAt(written, values[index], opacityAnimated(s.plan.plans, index, t));
  };
  const t0 = timing.outDelay;
  const t1 = timing.outDelay + timing.duration;
  for (const p of pairs) {
    const a = snap('out', p.from, out[p.from]);
    const b = snap('in', p.to, inn[p.to]);
    const plans = scenes
      ? planMagicPair(p, at('out', p.from, t0, a), at('in', p.to, 0, b), timing, { a: at('out', p.from, t1, a), b: at('in', p.to, timing.duration, b) })
      : planMagicPair(p, a, b, timing);
    res.out.push(...plans.out);
    res.in.push(...plans.in);
  }
  return res;
}
