/**
 * The pure player (`.design/motion-stack.md` §5): a scene's plans evaluated
 * with the Web Animations model in plain TypeScript, so anything without a
 * browser (the checker, agent tools, vector exports, tests) can ask what an
 * element looks like at a moment and get what the runtime draws.
 *
 * It plays exactly the `AnimPlan`s `planScene` makes for `sceneAnim.ts`: the
 * same fill per plan (`fillOf`), effects composited in creation order,
 * `replace` setting a channel and `add` stacking on it (translate and rotate
 * add, scale multiplies), keyframe offsets with per-segment easing.
 *
 * Values are what the animations make of a neutral element (opacity 1, no
 * transform, no blur, no clip); a style that already sets one of these is
 * replaced by a `replace` animation and added to by an `add` one, as in the browser.
 */
import type { AnimPlan, ScenePlan } from './motion';
import { CIRCLE_K, countText, keyValue, pieceDelays } from './motion';
import { easeAt } from './motionEase';
import { CAMERA_FIT, formatColor, mixColor, parseColor } from './motionVocab';
import { viewSection } from './motionScroll';

/** What one piece of a split text (`data-split`, `type caret`) shows. */
export interface PieceValues {
  opacity: number;
  x: number;
  y: number;
  scale: number;
  rotate: number;
  blur: number;
  clip: number;
}

/**
 * An element's values: translation in px (`x`, `y`), scale, rotation in
 * degrees, blur radius in px, right clip inset 0 (all shown) to 100 (all
 * hidden) for `wipe` and `type`, and what the vocabulary of layer 02 adds.
 */
export interface MotionValues extends PieceValues {
  /** Progress of a `count` (0…1, eased) when the element counts. */
  count?: number;
  /** Colours, radius and size a key track, a state change or a magic move sets; absent = as the style draws it. Colours as the browser reports them. */
  color?: string;
  background?: string;
  radius?: number;
  width?: number;
  height?: number;
  /** Vertical scale when it differs from `scale` (then the horizontal one): a magic move between boxes of another shape. */
  scaleY?: number;
  /** A circle mask's reveal, 0…100 (`circle` key track); absent = no mask. */
  circle?: number;
  /** How much of a stroke is drawn, 0…100 (`draw` key track); absent = the stroke as styled. */
  draw?: number;
  /** The other insets of a clip (%), when a `clip` key track reveals from somewhere other than the left; absent = 0. */
  clipTop?: number;
  clipBottom?: number;
  clipLeft?: number;
  /** Vertical corner radius when it differs (`rx / ry`, a scaled magic move's corner correction). */
  radiusY?: number;
  /** The text a `data-to` step has put in place. */
  text?: string;
  /** One entry per piece when the text is split (characters or words; lines only when `lines` says how many). */
  parts?: PieceValues[];
  /** Where a caret stands (after `at` pieces) and whether it is lit; absent when it is not on screen. */
  caret?: { at: number; on: boolean };
  /** Flat-3D channels (`rotateX` / `rotateY` in degrees, `z` in px), present only when a track or a depth sets them; drawn through the parent's `data-persp`. */
  rotateX?: number;
  rotateY?: number;
  z?: number;
}

export const NEUTRAL: Readonly<MotionValues> = Object.freeze({ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0, clip: 0 });
const NEUTRAL_PIECE: Readonly<PieceValues> = NEUTRAL;

/** How long a caret is lit, then dark, while nothing is typed. */
export const CARET_BLINK_MS = 530;

/**
 * The fill the runtime gives a plan: an exit, a state change, a path and a
 * replacing key track must not hold their first frame before they start; a
 * text crossfade only dips while it plays; a magic move acts only inside its transition.
 */
export function fillOf(plan: Pick<AnimPlan, 'kind' | 'composite'> & { text?: string; hold?: boolean }): 'both' | 'forwards' | 'none' {
  if (plan.kind === 'magic' || (plan.kind === 'to' && plan.text != null)) return 'none';
  return plan.kind === 'out' || plan.kind === 'to' || plan.kind === 'path' || (plan.kind === 'keys' && plan.composite === 'replace' && !plan.hold) ? 'forwards' : 'both';
}

type NumKey = 'opacity' | 'x' | 'y' | 'scale' | 'scaleY' | 'rotate' | 'rotateX' | 'rotateY' | 'z' | 'blur' | 'clip' | 'circle' | 'draw' | 'clipTop' | 'clipBottom' | 'clipLeft' | 'radius' | 'radiusY' | 'width' | 'height';
type Channels = Partial<Record<NumKey, number>> & { color?: string; background?: string };
const COLOR_KEYS = new Set(['color', 'background']);
/** Channels a plan sets outright even when it composites by adding (CSS adds only lengths, angles and factors here). */
const REPLACED = new Set(['opacity', 'blur', 'clip', 'circle', 'draw', 'clipTop', 'clipBottom', 'clipLeft', 'radius', 'radiusY', 'width', 'height', 'color', 'background']);

/** One keyframe's properties as numbers (and colours). */
export function keyframeChannels(kf: Record<string, string | number>): Channels {
  const out: Channels = {};
  for (const [prop, raw] of Object.entries(kf)) {
    const v = String(raw);
    if (prop === 'opacity') out.opacity = Number(v);
    else if (prop === 'translate') {
      const [x, y = '0'] = v.trim().split(/\s+/);
      out.x = parseFloat(x);
      out.y = parseFloat(y);
    } else if (prop === 'scale') {
      const [sx, sy] = v.trim().split(/\s+/);
      out.scale = parseFloat(sx);
      if (sy != null) out.scaleY = parseFloat(sy);
    } else if (prop === 'rotate') out.rotate = parseFloat(v);
    else if (prop === 'transform') {
      // one flat-3D function per keyframe (`keyValue`): rotateX(a), rotateY(a), translateZ(z)
      const m = /(rotateX|rotateY|translateZ)\(\s*(-?[\d.]+)(?:deg|px)?\s*\)/.exec(v);
      if (m) out[m[1] === 'translateZ' ? 'z' : (m[1] as 'rotateX' | 'rotateY')] = parseFloat(m[2]);
    }
    else if (prop === 'filter') {
      const m = /blur\((-?[\d.]+)px\)/.exec(v);
      if (m) out.blur = Number(m[1]);
    } else if (prop === 'clipPath') {
      // inset(top right bottom left): `wipe` writes 0px for the sides it leaves, a clip track percentages
      const c = /circle\(\s*(-?[\d.]+)%/.exec(v);
      if (c) out.circle = Math.round((Number(c[1]) / CIRCLE_K) * 1000) / 1000;
      const m = /inset\(\s*(-?[\d.]+)(?:px|%)?\s+(-?[\d.]+)%\s+(-?[\d.]+)(?:px|%)?\s+(-?[\d.]+)(?:px|%)?\s*\)/.exec(v);
      if (m) {
        out.clip = Number(m[2]);
        out.clipTop = Number(m[1]);
        out.clipBottom = Number(m[3]);
        out.clipLeft = Number(m[4]);
      }
    } else if (prop === 'strokeDashoffset') out.draw = 100 - parseFloat(v);
    else if (prop === 'color' || prop === 'backgroundColor') {
      const c = parseColor(v);
      if (c) out[prop === 'color' ? 'color' : 'background'] = formatColor(c);
    } else if (prop === 'borderRadius') {
      const [rx, ry] = v.split('/');
      out.radius = parseFloat(rx);
      if (ry != null) out.radiusY = parseFloat(ry);
    }
    else if (prop === 'width' || prop === 'height') out[prop] = parseFloat(v);
  }
  return out;
}

/**
 * Iteration progress of a plan at scene time `t`, or null when it is not in
 * effect (outside its fill). `rest` draws an entrance or exit landed, the way
 * the stage does for a selected element (an entrance done, an exit not begun);
 * key tracks, state changes and paths still follow `t`.
 */
export function planProgress(plan: AnimPlan, t: number, rest = false): number | null {
  const fill = fillOf(plan);
  if (rest && (plan.kind === 'in' || plan.kind === 'out' || plan.kind === 'magic')) return plan.kind === 'in' ? 1 : null;
  const local = t - plan.delay;
  if (local < 0) return fill === 'both' ? 0 : null;
  if (local >= plan.duration) return fill === 'none' ? null : 1;
  return local / plan.duration;
}

/** The keyframe offsets Web Animations computes: missing first / last are 0 / 1, others spaced evenly between known ones. */
function computedOffsets(kfs: Record<string, string | number>[]): number[] {
  const offs: (number | null)[] = kfs.map((k) => (typeof k.offset === 'number' ? k.offset : null));
  if (kfs.length === 1) return [offs[0] ?? 1];
  if (offs[0] == null) offs[0] = 0;
  if (offs[offs.length - 1] == null) offs[offs.length - 1] = 1;
  for (let i = 1; i < offs.length; i++) {
    if (offs[i] != null) continue;
    let j = i;
    while (offs[j] == null) j++;
    const a = offs[i - 1]!;
    const b = offs[j]!;
    for (let k = i; k < j; k++) offs[k] = a + ((b - a) * (k - i + 1)) / (j - i + 1);
  }
  return offs as number[];
}

const NEUTRAL_OF: Record<string, Channels> = {
  translate: { x: 0, y: 0 },
  scale: { scale: 1 },
  rotate: { rotate: 0 },
  transform: { rotateX: 0, rotateY: 0, z: 0 },
  opacity: { opacity: 1 },
  filter: { blur: 0 },
  clipPath: { clip: 0, clipTop: 0, clipBottom: 0, clipLeft: 0 },
};

/** What a property's channels are underneath, for an implicit keyframe. */
function underOf(prop: string, under: Channels | undefined, add: boolean): Channels {
  if (add) return NEUTRAL_OF[prop] ?? {};
  const probe = keyframeChannels({ [prop]: prop === 'translate' ? '0px 0px' : prop === 'color' || prop === 'backgroundColor' ? '#000' : '0' });
  const out: Channels = {};
  for (const k of Object.keys(probe) as (keyof Channels)[]) {
    const v = under?.[k] ?? (NEUTRAL as unknown as Channels)[k];
    if (v != null) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

function lerpChannels(a: Channels, b: Channels, p: number): Channels {
  // a uniform scale meeting a two-axis one keeps its value on both axes
  if (a.scaleY != null || b.scaleY != null) {
    if (a.scale != null) a = { ...a, scaleY: a.scaleY ?? a.scale };
    if (b.scale != null) b = { ...b, scaleY: b.scaleY ?? b.scale };
  }
  const out: Record<string, number | string> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Channels>) {
    const from = a[k];
    const to = b[k];
    if (from == null) {
      // a starting value nobody knows (a colour the style draws): only the arrival is certain
      if (to != null && p >= 1) out[k] = to;
      continue;
    }
    if (to == null) out[k] = from;
    else if (COLOR_KEYS.has(k)) {
      const ca = parseColor(String(from));
      const cb = parseColor(String(to));
      if (ca && cb) {
        const m = mixColor(ca, cb, p);
        const c = (x: number) => Math.min(255, Math.max(0, x));
        out[k] = formatColor({ r: c(m.r), g: c(m.g), b: c(m.b), a: Math.min(1, Math.max(0, m.a)) });
      }
    } else out[k] = (from as number) + ((to as number) - (from as number)) * p;
  }
  return out as Channels;
}

/**
 * The channels a plan's keyframes give at iteration progress `p` (its timing
 * easing applied here), property by property as Web Animations does: a
 * property missing from the first or last keyframe starts or ends at what is
 * underneath (`under`, the values so far; neutral for an additive plan).
 */
export function planChannels(plan: AnimPlan, p: number, under?: Channels): Channels {
  const kfs = plan.keyframes;
  if (!kfs.length) return {};
  const eased = easeAt(plan.easing, p);
  const offs = computedOffsets(kfs);
  const props = new Set(kfs.flatMap((k) => Object.keys(strip(k))));
  const out: Channels = {};
  for (const prop of props) {
    const frames: { o: number; ch: Channels; easing?: string }[] = [];
    kfs.forEach((k, i) => {
      if (prop in k) frames.push({ o: offs[i], ch: keyframeChannels({ [prop]: k[prop] }), easing: typeof k.easing === 'string' ? k.easing : undefined });
    });
    const implicit = () => underOf(prop, under, plan.composite === 'add');
    if (frames[0].o > 0) frames.unshift({ o: 0, ch: implicit() });
    if (frames[frames.length - 1].o < 1) frames.push({ o: 1, ch: implicit() });
    let i = 0;
    while (i < frames.length - 2 && eased >= frames[i + 1].o) i++;
    const a = frames[i];
    const b = frames[i + 1];
    const span = b.o - a.o;
    let local = span > 0 ? (eased - a.o) / span : 1;
    // WAAPI eases the segment leaving a keyframe with that keyframe's own easing
    if (a.easing) local = easeAt(a.easing, local);
    Object.assign(out, lerpChannels(a.ch, b.ch, local));
  }
  return out;
}

function strip(kf: Record<string, string | number>): Record<string, string | number> {
  const { offset: _o, easing: _e, composite: _c, ...rest } = kf;
  return rest;
}

/** A plan's channels at `t` stacked onto `v` (replace sets, add stacks: translate and rotate add, scale multiplies). */
function apply(v: PieceValues & Channels, p: AnimPlan, t: number, landed: boolean) {
  const prog = planProgress(p, t, landed);
  if (prog == null) return;
  const ch = planChannels(p, prog, v);
  const yBefore = v.scaleY ?? v.scale;
  for (const [k, val] of Object.entries(ch) as [keyof Channels, number | string][]) {
    const bag = v as unknown as Record<string, number | string>;
    if (k === 'scaleY') continue;
    if (k === 'scale') {
      // the vertical factor follows the horizontal one unless a two-axis scale says otherwise
      const y = ch.scaleY ?? (val as number);
      v.scale = p.composite === 'replace' ? (val as number) : v.scale * (val as number);
      const ny = p.composite === 'replace' ? y : yBefore * y;
      if (ny !== v.scale) v.scaleY = ny;
      else delete v.scaleY;
    } else if (p.composite === 'replace' || REPLACED.has(k)) bag[k] = val;
    else bag[k] = ((bag[k] as number | undefined) ?? 0) + (val as number);
  }
}

/**
 * A `path` plan as ordinary additive moves once each target's offset from the
 * element is known (`resolve`: the target's centre minus the element's anchor,
 * in px, or null when it cannot be measured; that stop is skipped).
 */
export function pathPlans(plan: AnimPlan, resolve: (target: string) => { dx: number; dy: number } | null): AnimPlan[] {
  const out: AnimPlan[] = [];
  let px = 0;
  let py = 0;
  for (const s of plan.path?.stops ?? []) {
    const d = resolve(s.target);
    if (!d) continue;
    out.push({
      index: plan.index,
      kind: 'path',
      keyframes: [{ translate: '0px 0px' }, { translate: `${d.dx - px}px ${d.dy - py}px` }],
      delay: s.delay,
      duration: s.duration,
      easing: s.easing,
      composite: 'add',
    });
    px = d.dx;
    py = d.dy;
  }
  return out;
}

/** A layout box in the scene's px (transforms left out), as `layoutBox` measures it. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The section's camera (`data-camera`) as additive moves once the boxes are known (`box(i)`:
 * element i's layout box; box(0) is the frame). To centre point C at zoom Z the section moves by
 * Z·(F − C) round its centre F and scales by Z; each shot adds the change from the shot before.
 */
export function cameraPlans(plan: AnimPlan, box: (index: number) => Box | null): AnimPlan[] {
  const frame = box(0);
  if (!frame || !plan.camera) return [];
  const F = { x: frame.w / 2, y: frame.h / 2 };
  const out: AnimPlan[] = [];
  let tx = 0;
  let ty = 0;
  let z = 1;
  for (const s of plan.camera.shots) {
    let C = F;
    let Z = s.zoom === 'fit' ? 1 : s.zoom;
    if (s.index != null) {
      const b = box(s.index);
      if (!b) continue;
      C = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      if (s.zoom === 'fit') Z = b.w > 0 && b.h > 0 ? CAMERA_FIT * Math.min(frame.w / b.w, frame.h / b.h) : 1;
    }
    const nx = Z * (F.x - C.x);
    const ny = Z * (F.y - C.y);
    out.push({
      index: plan.index,
      kind: 'camera',
      keyframes: [
        { translate: '0px 0px', scale: '1' },
        { translate: `${nx - tx}px ${ny - ty}px`, scale: String(Z / z) },
      ],
      delay: s.delay,
      duration: s.duration,
      easing: s.easing,
      composite: 'add',
    });
    tx = nx;
    ty = ny;
    z = Z;
  }
  return out;
}

/**
 * What keeps a screen element (`data-screen`, a child of the section) where it stands without the
 * section's transform: an additive translate, scale and rotation for it at one moment, given the
 * section's values (`section`, round the frame's centre), the element's own (`own`, round its
 * box's centre), the frame and its layout box. The section maps a point p to F + T + A·(p − F)
 * with A its rotation and scale; the element takes the inverse A⁻¹ on top of its own transform and
 * the move that puts its own centre back. Exact for a uniform scale (the camera's); a section
 * scaled unevenly and turned at once is left approximate.
 */
export function screenCounter(section: MotionValues, own: MotionValues, frame: Box, box: Box, depth = 0): { x: number; y: number; scale: number; scaleY?: number; rotate: number } {
  const sx = section.scale;
  const sy = section.scaleY ?? section.scale;
  if (!sx || !sy) return { x: 0, y: 0, scale: 1, rotate: 0 };
  const fx = frame.x + frame.w / 2;
  const fy = frame.y + frame.h / 2;
  const ox = box.x + box.w / 2;
  const oy = box.y + box.h / 2;
  // where the element's centre must stand in the section, so the section puts it back on screen where it was
  // a parallax layer (`depth` d) takes the section's move scaled by d: translation d·T, scale s^d, rotation d·r; depth 0 is the screen
  const dsx = depth === 0 ? 1 : sx ** depth;
  const dsy = depth === 0 ? 1 : sy ** depth;
  const dr = (depth * section.rotate * Math.PI) / 180;
  const cx = ox + own.x - fx;
  const cy = oy + own.y - fy;
  const px = depth * section.x - section.x + dsx * (cx * Math.cos(dr) - cy * Math.sin(dr));
  const py = depth * section.y - section.y + dsy * (cx * Math.sin(dr) + cy * Math.cos(dr));
  const r = (-section.rotate * Math.PI) / 180;
  const qx = (px * Math.cos(r) - py * Math.sin(r)) / sx;
  const qy = (px * Math.sin(r) + py * Math.cos(r)) / sy;
  const zero = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v);
  return {
    x: zero(qx + fx - ox - own.x),
    y: zero(qy + fy - oy - own.y),
    scale: dsx / sx,
    ...(dsy / sy !== dsx / sx ? { scaleY: dsy / sy } : {}),
    rotate: zero(depth * section.rotate - section.rotate),
  };
}

/** Add a screen counter-transform to an element's values (CSS adds translate and rotate, multiplies scale). */
export function withScreen(v: MotionValues, c: ReturnType<typeof screenCounter>): void {
  const sy = (v.scaleY ?? v.scale) * (c.scaleY ?? c.scale);
  v.x += c.x;
  v.y += c.y;
  v.scale *= c.scale;
  if (v.scaleY != null || c.scaleY != null) v.scaleY = sy;
  v.rotate += c.rotate;
}

/**
 * A `morph:#id` step as plans once both boxes are known: one additive move from where the
 * element stands onto the target's top-left (scale and rotation back to none), one replacing
 * change of size to the target's and of corner and colours to the target's own.
 */
export function morphPlans(plan: AnimPlan, box: (index: number) => Box | null): AnimPlan[] {
  const m = plan.morph;
  const own = box(plan.index);
  const tb = m ? box(m.target) : null;
  if (!m || !own || !tb) return [];
  const f = m.from;
  const base = { index: plan.index, kind: 'to' as const, delay: plan.delay, duration: plan.duration, easing: plan.easing };
  const from: Record<string, string> = { width: `${f.width ?? own.w}px`, height: `${f.height ?? own.h}px` };
  const to: Record<string, string> = { width: `${tb.w}px`, height: `${tb.h}px` };
  if (m.look.radius != null) {
    if (f.radius != null) Object.assign(from, keyValue('radius', f.radius));
    Object.assign(to, keyValue('radius', m.look.radius));
  }
  for (const k of ['color', 'background'] as const) {
    const c = m.look[k];
    if (c == null) continue;
    if (f[k] != null) Object.assign(from, keyValue(k, 0, f[k]));
    Object.assign(to, keyValue(k, 0, c));
  }
  return [
    {
      ...base,
      keyframes: [
        { translate: '0px 0px', scale: '1', rotate: '0deg' },
        { translate: `${tb.x - own.x - f.x}px ${tb.y - own.y - f.y}px`, scale: String(f.scale ? 1 / f.scale : 1), rotate: `${-f.rotate}deg` },
      ],
      composite: 'add',
    },
    { ...base, keyframes: [from, to], composite: 'replace' },
  ];
}

/** The text a `to` plan has put in place at `t`, if any: swapped half way through a crossfade, at once without one. */
function toTextAt(p: AnimPlan, t: number): string | undefined {
  return p.kind === 'to' && p.text != null && t >= p.delay + p.duration / 2 ? p.text : undefined;
}

/** The text one element's `data-to` steps show at `t` (scene time), or undefined while it is the written text. */
export function textAt(plans: AnimPlan[], t: number): string | undefined {
  let out: string | undefined;
  for (const p of plans) out = toTextAt(p, t) ?? out;
  return out;
}

/**
 * Where one element's caret stands at `t` (after `at` pieces) and whether it
 * is lit: solid while typing or erasing, blinking otherwise, from the moment
 * typing starts until erasing ends. Null when it has no caret or is off screen.
 */
export function caretAt(plans: AnimPlan[], t: number, landed: boolean, count: number): { at: number; on: boolean } | null {
  const tin = plans.find((p) => p.kind === 'in' && p.pieces?.caret);
  const tout = plans.find((p) => p.kind === 'out' && p.pieces?.caret);
  if (!tin && !tout) return null;
  if (landed) return { at: count, on: true };
  const inP = plans.find((p) => p.kind === 'in' && p.pieces);
  const outP = plans.find((p) => p.kind === 'out' && p.pieces);
  const inD = inP ? pieceDelays(inP, count) : [];
  const outD = outP ? pieceDelays(outP, count) : [];
  const end = (p: AnimPlan | undefined, d: number[]) => (p ? Math.max(...d) + p.duration : -Infinity);
  const inEnd = end(inP, inD);
  const outEnd = end(outP, outD);
  const from = tin ? tin.delay : tout!.delay;
  if (t < from || (tout && t >= outEnd)) return null;
  let at = 0;
  for (let i = 0; i < count; i++) {
    const shown = (!inP || t >= inD[i] + inP.duration) && !(outP && t >= outD[i] + outP.duration);
    if (shown) at = i + 1;
  }
  const typing = (tin && t < inEnd) || (tout && t >= tout.delay);
  if (typing) return { at, on: true };
  // `caret@…`: out from then until an erase takes it up again
  const until = tin?.pieces?.caretUntil;
  if (until != null && t >= until) return null;
  const since = tin && t >= inEnd ? inEnd : from;
  return { at, on: Math.floor((t - since) / CARET_BLINK_MS) % 2 === 0 };
}

export interface SampleOptions {
  /** A path target's offset from element `index`'s anchor, in px; without it paths are left out. */
  path?: (index: number, target: string, anchor: 'center' | 'tip') => { dx: number; dy: number } | null;
  /** How many lines element `index` breaks into; without it line pieces are left out. */
  lines?: (index: number) => number | null;
  /** Element `index`'s layout box (0: the section, the frame); without it the camera and morphs are left out. */
  box?: (index: number) => Box | null;
}

/**
 * Every element's values at scene time `t` (ms from the scene's start).
 * `count` is the number of elements the plan indexes; `rest` holds indexes drawn landed.
 */
export function sampleScene(plan: Pick<ScenePlan, 'plans'>, count: number, t: number, rest?: ReadonlySet<number>, opts: SampleOptions = {}): MotionValues[] {
  const out: MotionValues[] = Array.from({ length: count }, () => ({ ...NEUTRAL }));
  const pieceCounts = new Map<number, number>();
  const screens: AnimPlan[] = [];
  for (const p of plan.plans) {
    const v = out[p.index];
    if (!v) continue;
    if (p.kind === 'screen') {
      screens.push(p);
      continue;
    }
    const landed = rest?.has(p.index) ?? false;
    if (p.kind === 'count') {
      v.count = landed ? 1 : easeAt(p.easing, (t - p.delay) / p.duration);
      continue;
    }
    if (p.kind === 'path') {
      const resolve = opts.path;
      if (resolve) for (const q of pathPlans(p, (target) => resolve(p.index, target, p.path!.anchor))) apply(v, q, t, landed);
      continue;
    }
    if (p.kind === 'camera' || p.morph) {
      const box = opts.box;
      if (box) for (const q of p.kind === 'camera' ? cameraPlans(p, box) : morphPlans(p, box)) apply(v, q, t, landed);
      continue;
    }
    if (p.kind === 'to') v.text = toTextAt(p, t) ?? v.text;
    if (p.pieces) {
      const n = p.pieces.count ?? opts.lines?.(p.index) ?? null;
      if (n == null) continue;
      pieceCounts.set(p.index, n);
      const parts = (v.parts ??= Array.from({ length: n }, () => ({ ...NEUTRAL_PIECE })));
      pieceDelays(p, n).forEach((delay, i) => apply(parts[i], { ...p, delay }, t, landed));
      continue;
    }
    apply(v, p, t, landed);
  }
  for (const [index, n] of pieceCounts) {
    const caret = caretAt(
      plan.plans.filter((p) => p.index === index),
      t,
      rest?.has(index) ?? false,
      n,
    );
    if (caret) out[index].caret = caret;
  }
  // the screen layer goes last, on top of everything else the element does (the runtime creates it last)
  const box = opts.box;
  const frame = box?.(0);
  if (box && frame) {
    const sectionPlans = screens.some((p) => p.pin || p.anchor != null) ? { plans: plan.plans.filter((p) => p.index === 0) } : null;
    const secAt = (at: number) => sampleScene(sectionPlans!, 1, at, undefined, opts)[0];
    for (const p of screens) {
      const b = box(p.index);
      if (b) withScreen(out[p.index], screenCounter(sectionPlans ? viewSection(out[0], secAt, p, t) : out[0], out[p.index], frame, b, p.depth ?? 0));
    }
  }
  // what CSS clamps when it computes the value: a spring may overshoot opacity, never the screen
  for (const v of out) for (const x of [v, ...(v.parts ?? [])]) clamp(x);
  return out;
}

function clamp(v: PieceValues & Pick<MotionValues, 'clipTop' | 'clipBottom' | 'clipLeft' | 'circle' | 'draw'>) {
  v.opacity = Math.min(1, Math.max(0, v.opacity));
  v.blur = Math.max(0, v.blur);
  v.clip = Math.min(100, Math.max(0, v.clip));
  if (v.circle != null) v.circle = Math.min(100, Math.max(0, v.circle));
  if (v.draw != null) v.draw = Math.min(100, Math.max(0, v.draw));
  // the other insets are said only when they hide something
  for (const k of ['clipTop', 'clipBottom', 'clipLeft'] as const) {
    if (v[k] == null) continue;
    const c = Math.min(100, Math.max(0, v[k]!));
    if (c) v[k] = c;
    else delete v[k];
  }
}

/** The text an element shows for its sampled values: a state change's text, a count's number, else its written text. */
export function sampledText(text: string, v: MotionValues): string {
  return v.text ?? (v.count == null ? text : countText(text, v.count));
}
