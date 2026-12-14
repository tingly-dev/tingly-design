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
import { countText } from './motion';
import { easeAt } from './motionEase';
import { mixColor } from './motionMagic';

export interface MotionValues {
  opacity: number;
  /** Translation in px. */
  x: number;
  y: number;
  scale: number;
  /** Degrees. */
  rotate: number;
  /** Blur radius in px. */
  blur: number;
  /** Right inset of the clip, 0 (all shown) to 100 (all hidden), for `wipe` and `type`. */
  clip: number;
  /** Progress of a `count` (0…1, eased) when the element counts. */
  count?: number;
  /** Vertical scale when it differs from `scale` (then the horizontal one): a magic move between boxes of another shape. */
  scaleY?: number;
  /** Colours and corner radius (px) a magic move tweens; absent outside it. */
  color?: string;
  background?: string;
  radius?: number;
  /** Vertical corner radius when it differs (`rx / ry`, a scaled magic move's corner correction). */
  radiusY?: number;
}

export const NEUTRAL: Readonly<MotionValues> = Object.freeze({ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0, clip: 0 });

/**
 * The fill the runtime gives a plan: an exit (and a replacing key track) must not hold its first frame before it starts;
 * a magic move acts only inside its transition.
 */
export function fillOf(plan: Pick<AnimPlan, 'kind' | 'composite'>): 'both' | 'forwards' | 'none' {
  if (plan.kind === 'magic') return 'none';
  return plan.kind === 'out' || (plan.kind === 'keys' && plan.composite === 'replace') ? 'forwards' : 'both';
}

type Channels = Partial<Omit<MotionValues, 'count'>>;

/** One keyframe's properties as numbers. */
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
    } else if (prop === 'color') out.color = v;
    else if (prop === 'backgroundColor') out.background = v;
    else if (prop === 'borderRadius') {
      const [rx, ry] = v.split('/');
      out.radius = parseFloat(rx);
      if (ry != null) out.radiusY = parseFloat(ry);
    }
    else if (prop === 'rotate') out.rotate = parseFloat(v);
    else if (prop === 'filter') {
      const m = /blur\((-?[\d.]+)px\)/.exec(v);
      if (m) out.blur = Number(m[1]);
    } else if (prop === 'clipPath') {
      const m = /inset\(\s*[\d.]+px\s+(-?[\d.]+)%/.exec(v);
      if (m) out.clip = Number(m[1]);
    }
  }
  return out;
}

/**
 * Iteration progress of a plan at scene time `t`, or null when it is not in
 * effect: before its delay without a backwards fill. `rest` draws it landed,
 * the way the stage does for a selected element (an entrance done, an exit not begun).
 */
export function planProgress(plan: AnimPlan, t: number, rest = false): number | null {
  const fill = fillOf(plan);
  if (rest && plan.kind !== 'keys') return plan.kind === 'out' || plan.kind === 'magic' ? null : 1;
  const local = t - plan.delay;
  if (local < 0) return fill === 'both' ? 0 : null;
  if (local >= plan.duration) return fill === 'none' ? null : 1;
  return local / plan.duration;
}

/** The channels a plan's keyframes give at iteration progress `p` (its timing easing applied here). */
export function planChannels(plan: AnimPlan, p: number): Channels {
  const kfs = plan.keyframes;
  if (!kfs.length) return {};
  const eased = easeAt(plan.easing, p);
  const offsets = kfs.map((k, i) => (typeof k.offset === 'number' ? k.offset : kfs.length === 1 ? 1 : i / (kfs.length - 1)));
  let i = 0;
  while (i < kfs.length - 2 && eased >= offsets[i + 1]) i++;
  if (kfs.length === 1) return keyframeChannels(strip(kfs[0]));
  const a = keyframeChannels(strip(kfs[i]));
  const b = keyframeChannels(strip(kfs[i + 1]));
  const span = offsets[i + 1] - offsets[i];
  let local = span > 0 ? (eased - offsets[i]) / span : 1;
  // WAAPI eases the segment leaving a keyframe with that keyframe's own easing
  if (typeof kfs[i].easing === 'string') local = easeAt(String(kfs[i].easing), local);
  const out: Record<string, number | string> = {};
  for (const k of Object.keys(a) as (keyof Channels)[]) {
    const from = a[k]!;
    const to = b[k] ?? from;
    out[k] = typeof from === 'string' ? mixColor(from, String(to), local) : from + ((to as number) - from) * local;
  }
  // a uniform scale meeting a two-axis one keeps its value on both axes
  if (a.scaleY != null || b.scaleY != null) {
    const ay = a.scaleY ?? a.scale ?? 1;
    const by = b.scaleY ?? b.scale ?? ay;
    out.scaleY = ay + (by - ay) * local;
  }
  return out as Channels;
}

function strip(kf: Record<string, string | number>): Record<string, string | number> {
  const { offset: _o, easing: _e, composite: _c, ...rest } = kf;
  return rest;
}

/**
 * Every element's values at scene time `t` (ms from the scene's start).
 * `count` is the number of elements the plan indexes; `rest` holds indexes drawn landed.
 */
export function sampleScene(plan: Pick<ScenePlan, 'plans'>, count: number, t: number, rest?: ReadonlySet<number>): MotionValues[] {
  const out: MotionValues[] = Array.from({ length: count }, () => ({ ...NEUTRAL }));
  for (const p of plan.plans) {
    const v = out[p.index];
    if (!v) continue;
    const landed = rest?.has(p.index) ?? false;
    if (p.kind === 'count') {
      v.count = landed ? 1 : easeAt(p.easing, (t - p.delay) / p.duration);
      continue;
    }
    const prog = planProgress(p, t, landed);
    if (prog == null) continue;
    const ch = planChannels(p, prog);
    const yBefore = v.scaleY ?? v.scale;
    for (const [k, val] of Object.entries(ch) as [keyof Channels, number & string][]) {
      if (k === 'scaleY') continue;
      if (k === 'color' || k === 'background' || k === 'radius' || k === 'radiusY') v[k] = val;
      else if (k === 'scale') {
        const y = ch.scaleY ?? val;
        v.scale = p.composite === 'replace' ? val : v.scale * val;
        const ny = p.composite === 'replace' ? y : yBefore * y;
        if (ny !== v.scale) v.scaleY = ny;
        else delete v.scaleY;
      } else if (p.composite === 'replace' || k === 'opacity' || k === 'blur' || k === 'clip') v[k] = val;
      else v[k] += val;
    }
  }
  // what CSS clamps when it computes the value: a spring may overshoot opacity, never the screen
  for (const v of out) {
    v.opacity = Math.min(1, Math.max(0, v.opacity));
    v.blur = Math.max(0, v.blur);
    v.clip = Math.min(100, Math.max(0, v.clip));
  }
  return out;
}

/** The text a counting element shows for its sampled values (its written text when it does not count). */
export function sampledText(text: string, v: MotionValues): string {
  return v.count == null ? text : countText(text, v.count);
}
