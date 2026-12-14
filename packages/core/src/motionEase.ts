/**
 * Easing for motion (`.design/motion-stack.md` §4.2): springs compiled to CSS
 * `linear()` so Web Animations play them as written, and one evaluator for
 * every easing the planner emits, so what is stepped by hand (`count`) and the
 * pure sampler (`motionSample.ts`) follow the browser exactly.
 *
 * Kept apart from `motion.ts` so the sampler and the editor's curve drawing can
 * import it without the whole format module.
 */

// ------------------------------------------------------------------ springs

export interface SpringParams {
  stiffness: number;
  damping: number;
  mass: number;
}

/** The named springs (SwiftUI's vocabulary), by bounce. */
export const NAMED_SPRINGS = { gentle: 0, snappy: 0.15, bouncy: 0.35 } as const;
export type SpringName = keyof typeof NAMED_SPRINGS;

/** How far off the target a spring may be and still count as settled. */
const SETTLE_EPS = 0.001;
/** Points in a compiled `linear()`: enough that a 2 s bounce reads smooth, small enough to keep the CSS short. */
const SPRING_POINTS = 48;

/**
 * A spring said by its bounce (−1…1; 0 critically damped, above 0 overshoots,
 * below 0 overdamped), in SwiftUI's mapping with a 1 s reference: the curve is
 * stretched over the animation's written duration afterwards, so only its shape matters.
 */
export function springOfBounce(bounce: number): SpringParams {
  const b = Math.min(0.95, Math.max(-1, bounce));
  return { stiffness: (2 * Math.PI) ** 2, damping: 4 * Math.PI * (1 - b), mass: 1 };
}

/** Position (0 at rest, 1 at the target) of a spring released from rest, at `t` seconds. Closed form. */
export function springAt(s: SpringParams, t: number): number {
  const w0 = Math.sqrt(s.stiffness / s.mass);
  const zeta = s.damping / (2 * Math.sqrt(s.stiffness * s.mass));
  let y: number; // displacement from the target, -1 at t = 0, no initial velocity
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    y = Math.exp(-zeta * w0 * t) * (-Math.cos(wd * t) - ((zeta * w0) / wd) * Math.sin(wd * t));
  } else if (zeta === 1) {
    y = (-1 - w0 * t) * Math.exp(-w0 * t);
  } else {
    const r = Math.sqrt(zeta * zeta - 1);
    const r1 = -w0 * (zeta - r);
    const r2 = -w0 * (zeta + r);
    const c1 = r2 / (r1 - r2);
    y = c1 * Math.exp(r1 * t) + (-1 - c1) * Math.exp(r2 * t);
  }
  return 1 + y;
}

/** Seconds until the spring stays within `SETTLE_EPS` of its target (capped at 20 s). */
export function springSettle(s: SpringParams): number {
  const dt = 1 / 240;
  let last = 0;
  for (let t = 0; t <= 20; t += dt) if (Math.abs(1 - springAt(s, t)) > SETTLE_EPS) last = t;
  return Math.max(dt, last + dt);
}

/** The spring as evenly spaced points from 0 to 1 over its settle time, the last one exactly 1. */
export function springPoints(s: SpringParams, n = SPRING_POINTS): number[] {
  const settle = springSettle(s);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i === n - 1 ? 1 : springAt(s, (settle * i) / (n - 1)));
  return out;
}

/** CSS `linear()` for a spring, stretched over whatever duration it is given. */
export function springCss(s: SpringParams): string {
  return `linear(${springPoints(s)
    .map((v) => +v.toFixed(4))
    .join(',')})`;
}

const SPRING_FN = /^spring\((-?\d*\.?\d+)(?:,(-?\d*\.?\d+)(?:,(-?\d*\.?\d+))?)?\)$/;
const compiled = new Map<string, string>(); // token → css
const tokens = new Map<string, string>(); // css → token

/**
 * The CSS easing for a spring token, or null: `gentle` / `snappy` / `bouncy`,
 * `spring(bounce)`, `spring(stiffness,damping)` or `spring(stiffness,damping,mass)`.
 * The plain word `spring` is not one of them: it keeps its older cubic-bezier.
 */
export function springEasingOf(token: string): string | null {
  const hit = compiled.get(token);
  if (hit) return hit;
  let params: SpringParams | null = null;
  if (token in NAMED_SPRINGS) params = springOfBounce(NAMED_SPRINGS[token as SpringName]);
  else {
    const m = SPRING_FN.exec(token);
    if (!m) return null;
    const nums = m.slice(1).filter((x) => x != null).map(Number);
    if (nums.length === 1) {
      if (nums[0] < -1 || nums[0] > 1) return null;
      params = springOfBounce(nums[0]);
    } else {
      const [stiffness, damping, mass = 1] = nums;
      if (!(stiffness > 0) || !(damping > 0) || !(mass > 0)) return null;
      params = { stiffness, damping, mass };
    }
  }
  const css = springCss(params);
  compiled.set(token, css);
  if (!tokens.has(css)) tokens.set(css, token);
  return css;
}

/** The token a compiled spring came from (so `formatAnim` writes `snappy`, not 48 numbers), or null. */
export function springTokenOf(css: string): string | null {
  return tokens.get(css) ?? null;
}

/**
 * The bounce of a compiled spring (its CSS, as the planner emits it), or null when the easing is not
 * a spring: the named ones by their value, `spring(b)` as written, and the physical form as
 * `1 − ζ` (its damping ratio), which is what the bounce form maps to.
 */
export function springBounceOf(css: string): number | null {
  const token = tokens.get(css);
  if (!token) return null;
  if (token in NAMED_SPRINGS) return NAMED_SPRINGS[token as SpringName];
  const nums = (SPRING_FN.exec(token)?.slice(1) ?? []).filter((x) => x != null).map(Number);
  if (nums.length === 1) return nums[0];
  const [k, c, m = 1] = nums;
  return k > 0 && c > 0 ? 1 - c / (2 * Math.sqrt(k * m)) : null;
}

// ------------------------------------------------------------------ evaluating

const KEYWORD_BEZIER: Record<string, [number, number, number, number]> = {
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};

/** `cubic-bezier(x1,y1,x2,y2)` at input progress `p`, solving for the curve parameter as browsers do. */
export function cubicBezierAt(x1: number, y1: number, x2: number, y2: number, p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const x = (u: number) => ((ax * u + bx) * u + cx) * u;
  const dx = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  let u = p;
  for (let i = 0; i < 8; i++) {
    const err = x(u) - p;
    if (Math.abs(err) < 1e-7) return ((ay * u + by) * u + cy) * u;
    const d = dx(u);
    if (Math.abs(d) < 1e-6) break;
    u -= err / d;
  }
  let lo = 0;
  let hi = 1;
  u = p;
  for (let i = 0; i < 50; i++) {
    const v = x(u);
    if (Math.abs(v - p) < 1e-7) break;
    if (v < p) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return ((ay * u + by) * u + cy) * u;
}

/** `steps(n, position)` at `p`, per CSS Easing Level 1 (the before flag aside). */
export function stepsAt(n: number, position: string, p: number): number {
  const jumps = position === 'jump-both' ? n + 1 : position === 'jump-none' ? n - 1 : n;
  let step = Math.floor(p * n);
  if (position === 'start' || position === 'jump-start' || position === 'jump-both') step += 1;
  if (p >= 0 && step < 0) step = 0;
  if (step > jumps) step = jumps;
  return jumps > 0 ? step / jumps : p >= 1 ? 1 : 0;
}

/** Points of a CSS `linear()` function with their input positions filled in (0…1). */
export function linearStops(body: string): { p: number; v: number }[] {
  const raw: { v: number; at: (number | null)[] }[] = body.split(',').map((part) => {
    const [v, ...pcts] = part.trim().split(/\s+/);
    return { v: Number(v), at: pcts.map((x) => Number(x.replace('%', '')) / 100) };
  });
  const stops: { p: number | null; v: number }[] = [];
  for (const r of raw) {
    if (!r.at.length) stops.push({ p: null, v: r.v });
    else for (const a of r.at) stops.push({ p: a, v: r.v });
  }
  if (!stops.length) return [];
  if (stops[0].p == null) stops[0].p = 0;
  if (stops[stops.length - 1].p == null) stops[stops.length - 1].p = Math.max(1, ...stops.map((s) => s.p ?? 0));
  // a position never goes back; runs without one are spread evenly between their neighbours
  let max = 0;
  for (const s of stops) if (s.p != null) s.p = max = Math.max(max, s.p);
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].p != null) continue;
    let j = i;
    while (stops[j].p == null) j++;
    const a = stops[i - 1].p!;
    const b = stops[j].p!;
    for (let k = i; k < j; k++) stops[k].p = a + ((b - a) * (k - i + 1)) / (j - i + 1);
  }
  return stops as { p: number; v: number }[];
}

function linearAt(stops: { p: number; v: number }[], p: number): number {
  if (!stops.length) return p;
  if (p <= stops[0].p) return stops[0].v;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (p < b.p || (p === b.p && i === stops.length - 1)) return b.p === a.p ? b.v : a.v + ((b.v - a.v) * (p - a.p)) / (b.p - a.p);
  }
  return stops[stops.length - 1].v;
}

const linearCache = new Map<string, { p: number; v: number }[]>();

/**
 * Output progress of a CSS easing at input progress `p` (clamped to 0…1):
 * keywords, `cubic-bezier(…)`, `steps(…)` and `linear(…)`; anything else is linear.
 */
export function easeAt(easing: string, p: number): number {
  const x = Math.min(1, Math.max(0, p));
  const e = easing.trim();
  if (e === 'linear') return x;
  const kw = KEYWORD_BEZIER[e];
  if (kw) return cubicBezierAt(...kw, x);
  let m = /^cubic-bezier\(([^)]*)\)$/.exec(e);
  if (m) {
    const [a, b, c, d] = m[1].split(',').map(Number);
    return cubicBezierAt(a, b, c, d, x);
  }
  m = /^steps\(\s*(\d+)\s*(?:,\s*([a-z-]+)\s*)?\)$/.exec(e);
  if (m) return stepsAt(Number(m[1]), m[2] ?? 'end', x);
  m = /^linear\((.*)\)$/.exec(e);
  if (m) {
    let stops = linearCache.get(m[1]);
    if (!stops) linearCache.set(m[1], (stops = linearStops(m[1])));
    return linearAt(stops, x);
  }
  return x;
}

// ------------------------------------------------------------------ tokens

/** The easing words a motion file may write, and the CSS each stands for. */
export const EASING_CSS: Readonly<Record<string, string>> = {
  linear: 'linear',
  ease: 'ease',
  'ease-in': 'ease-in',
  'ease-out': 'ease-out',
  'ease-in-out': 'ease-in-out',
  // named curves that read better than numbers
  smooth: 'cubic-bezier(.2,.8,.2,1)',
  snap: 'cubic-bezier(.7,0,.2,1)',
  spring: 'cubic-bezier(.3,1.6,.5,1)',
};

/**
 * A CSS easing for a token, or null. Accepts the names above, cubic-bezier(…) and steps(…),
 * and the springs (`gentle`, `snappy`, `bouncy`, `spring(bounce)`, `spring(k,c[,m])`, compiled
 * to `linear()`), written without spaces.
 */
export function easingOf(token: string): string | null {
  if (Object.prototype.hasOwnProperty.call(EASING_CSS, token)) return EASING_CSS[token];
  const spring = springEasingOf(token);
  if (spring) return spring;
  if (/^cubic-bezier\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*\)$/.test(token)) return token;
  if (/^steps\(\s*\d+\s*(,\s*(start|end|jump-none|jump-both|jump-start|jump-end)\s*)?\)$/.test(token)) return token;
  return null;
}
