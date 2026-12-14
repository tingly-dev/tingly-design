/**
 * Pure helpers behind the motion editor's layer-04 controls (`.design/
 * motion-stack.md` §6): the curve a timing token draws, the bounce of a
 * spring and the token a dragged bounce writes, the writes that stagger a
 * multi-selection, a transition rewritten without losing its easing, and the
 * magic-move pairs a transition marker lists. Each returns data (attribute
 * writes, points, pairs); the editor draws and writes them.
 */
import type { DcDoc } from './parse';
import type { HumanOp } from './ops';
import {
  AUTO_START_MS,
  TRANSITION_KINDS,
  easingTokenOf,
  formatAnim,
  formatTime,
  parseAnim,
  parseTime,
  planScene,
  sceneElements,
  trackValueAt,
  withKeyAt,
  type AnimSpec,
  type KeyTrack,
  type MotionPreset,
} from './motion';
import { NAMED_SPRINGS, easeAt, easingOf, type SpringName } from './motionEase';
import { matchMagic, type MagicPair } from './motionMagic';
import { formatStagger, parseStagger } from './motionVocab';

// ------------------------------------------------------------------ curves

/** The easings offered as one-click chips in the curve editor, in the order they are drawn. */
export const CURVE_CHIPS = ['linear', 'ease-out', 'ease-in-out', 'smooth', 'gentle', 'snappy', 'bouncy'] as const;

/** Points of an easing's curve, `n + 1` of them from progress 0 to 1, evaluated exactly as the sampler plays it. */
export function curvePoints(css: string, n = 48): { p: number; v: number }[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const p = i / n;
    return { p, v: easeAt(css, p) };
  });
}

/** The value range a curve covers (always holding 0…1), so an overshoot is drawn inside the box. */
export function curveRange(points: { v: number }[]): { min: number; max: number } {
  let min = 0;
  let max = 1;
  for (const { v } of points) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

const SPRING_BOUNCE = /^spring\(\s*(-?[\d.]+)\s*\)$/;

/** The bounce a spring token says (`gentle` 0, `snappy` 0.15, `bouncy` 0.35, `spring(b)` b); null for any other token. */
export function bounceOf(token: string): number | null {
  if (Object.prototype.hasOwnProperty.call(NAMED_SPRINGS, token)) return NAMED_SPRINGS[token as SpringName];
  const m = SPRING_BOUNCE.exec(token);
  if (!m) return null;
  const b = Number(m[1]);
  return Number.isFinite(b) && b >= -1 && b <= 1 ? b : null;
}

/** The highest bounce the editor's handle writes: past it a spring rings for longer than any entrance lasts. */
export const MAX_EDIT_BOUNCE = 0.8;

/** The token for a bounce: a named spring when it is one exactly, else `spring(b)` with two decimals. */
export function bounceToken(b: number): string {
  const v = Math.round(Math.min(MAX_EDIT_BOUNCE, Math.max(0, b)) * 100) / 100;
  for (const [name, nb] of Object.entries(NAMED_SPRINGS)) if (nb === v) return name;
  return `spring(${v})`;
}

// ------------------------------------------------------------------ stagger

/** What staggering a selection writes: on the common parent (`data-stagger`) or explicit starts. */
export interface StaggerPlan {
  via: 'parent' | 'starts';
  ops: HumanOp[];
  /** Where the first entrance starts, scene ms. */
  base: number;
}

/**
 * The writes that make the selected elements (`tids`, any order) enter `each`
 * ms apart in source order, as one edit. When they share a parent and are all
 * of its children that enter, the parent gets `data-stagger` and their own
 * `@start`s go (so moving the parent's start moves the group); otherwise each
 * gets an explicit `@start`. The group keeps the first entrance where it is;
 * an element with no entrance gets the preset the others use (or `rise`).
 */
export function staggerPlan(doc: DcDoc, tids: number[], each: number, format: string, formats: string[]): StaggerPlan | { error: 'few' | 'section' | 'bad' } {
  const section = doc.elements.find((e) => e.tag === 'section' && !e.parent);
  const els = [...new Set(tids)].map((t) => doc.elements[t]).filter(Boolean).sort((a, b) => a.tid - b.tid);
  if (els.length < 2) return { error: 'few' };
  if (!section || els.some((e) => e === section)) return { error: 'section' };
  if (!Number.isFinite(each) || each < 0) return { error: 'bad' };
  const step = Math.round(each);
  // where each selected element enters now, as the planner places it in this format
  const shown = sceneElements(doc, format, formats);
  const duration = parseTime(shown[0]?.element.attrs['data-duration']) ?? 4000;
  const plan = planScene(
    shown.map((x) => x.element),
    duration,
  );
  const startOf = new Map<number, number>();
  for (const p of plan.plans) if (p.kind === 'in' && !startOf.has(shown[p.index].el.tid)) startOf.set(shown[p.index].el.tid, p.delay);
  const raw = (tid: number) => Object.fromEntries(doc.elements[tid].attrs.map((a) => [a.name, a.value]));
  const specs = els.map((e) => {
    const s = parseAnim(raw(e.tid)['data-in'], 'in');
    return s && !('error' in s) ? s : null;
  });
  const known = els.map((e) => startOf.get(e.tid)).filter((x): x is number => x != null);
  const base = known.length ? Math.min(...known) : AUTO_START_MS;
  const preset: MotionPreset = specs.find((s) => s)?.preset ?? 'rise';
  const fresh = (): AnimSpec => {
    const s = parseAnim(preset, 'in') as AnimSpec;
    return { ...s };
  };
  const parent = els[0].parent;
  const sameParent = !!parent && els.every((e) => e.parent === parent);
  const selected = new Set(els.map((e) => e.tid));
  const enteringSiblings = sameParent ? doc.elements.filter((e) => e.parent === parent && raw(e.tid)['data-in']?.trim()) : [];
  const ops: HumanOp[] = [];
  if (sameParent && enteringSiblings.every((e) => selected.has(e.tid))) {
    const old = parseStagger(raw(parent!.tid)['data-stagger']);
    const prev = old && !('error' in old) ? old : null;
    // a parent that enters itself carries the group; otherwise the group keeps its first start
    const parentEnters = !!raw(parent!.tid)['data-in']?.trim();
    const value = formatStagger({ each: step, from: prev?.from ?? 'start', start: parentEnters ? null : base, easing: prev?.easing ?? null }, easingTokenOf);
    ops.push({ kind: 'attr', tid: parent!.tid, name: 'data-stagger', value });
    els.forEach((e, i) => {
      const spec = specs[i] ?? fresh();
      const next = formatAnim({ ...spec, start: null }, 'in');
      if (next !== raw(e.tid)['data-in']) ops.push({ kind: 'attr', tid: e.tid, name: 'data-in', value: next });
    });
    return { via: 'parent', ops, base };
  }
  els.forEach((e, i) => {
    const spec = specs[i] ?? fresh();
    ops.push({ kind: 'attr', tid: e.tid, name: 'data-in', value: formatAnim({ ...spec, start: base + i * step }, 'in') });
  });
  return { via: 'starts', ops, base };
}

// ------------------------------------------------------------------ transitions

/**
 * A `data-transition` value with its kind and / or duration replaced and its
 * easing kept (`magic 800ms snappy` → `magic 600ms snappy`) unless `easingToken`
 * replaces it (null drops it); null for a cut.
 */
export function withTransition(value: string | undefined, kind: string | null, duration: number | null | undefined, easingToken?: string | null): string | null {
  const [k0, ...rest] = (value ?? '').trim().split(/\s+/).filter(Boolean);
  let dur: number | null = null;
  let easing: string | null = null;
  for (const tok of rest) {
    const t = parseTime(tok);
    if (t != null && dur == null) dur = t;
    else if (easingOf(tok) && !easing) easing = tok;
  }
  const k = kind ?? k0 ?? 'cut';
  if (!(TRANSITION_KINDS as readonly string[]).includes(k) || k === 'cut') return null;
  const d = duration === undefined ? dur : duration;
  const e = easingToken === undefined ? easing : easingToken;
  return [k, d ? formatTime(d) : null, e].filter(Boolean).join(' ');
}

/** The easing token a `data-transition` names, if any. */
export function transitionEasingToken(value: string | undefined): string | null {
  for (const tok of (value ?? '').trim().split(/\s+/).slice(1)) if (parseTime(tok) == null && easingOf(tok)) return tok;
  return null;
}

// ------------------------------------------------------------------ magic pairs

/** One magic-move pair as the editor shows it: the elements (by tid) in the leaving and the arriving scene file. */
export interface MagicPairView extends MagicPair {
  fromTid: number;
  toTid: number;
  fromTag: string;
  toTag: string;
}

/** Which elements a magic move between two scenes carries across, and the notes on the ones it cannot. */
export function magicPairsOf(out: DcDoc, inn: DcDoc, format: string, formats: string[]): { pairs: MagicPairView[]; notes: { scene: 'out' | 'in'; tid: number; message: string }[] } {
  const a = sceneElements(out, format, formats);
  const b = sceneElements(inn, format, formats);
  const { pairs, issues } = matchMagic(
    a.map((x) => x.element),
    b.map((x) => x.element),
  );
  return {
    pairs: pairs.map((p) => ({ ...p, fromTid: a[p.from].el.tid, toTid: b[p.to].el.tid, fromTag: a[p.from].el.tag, toTag: b[p.to].el.tag })),
    notes: issues.map((i) => ({ scene: i.scene, tid: (i.scene === 'out' ? a : b)[i.index]?.el.tid ?? -1, message: i.message })),
  };
}

// ------------------------------------------------------------------ motion path

/**
 * The key tracks after a motion path's key dot at `t` moved by `dx` / `dy`
 * px: each axis's key there moves by its delta (added where the track has
 * none at `t`). An axis with no track yet gets one keyed at the other axis's
 * times, still at 0 except at `t`, so the path keeps its shape elsewhere.
 */
export function withPathKeyMoved(tracks: KeyTrack[], t: number, dx: number, dy: number, tol: number): KeyTrack[] {
  let out = tracks;
  for (const [prop, d] of [
    ['x', dx],
    ['y', dy],
  ] as const) {
    if (!d) continue;
    const track = out.find((x) => x.prop === prop);
    if (track) {
      out = withKeyAt(out, prop, t, Math.round((trackValueAt(track.keys, t) + d) * 100) / 100, tol);
      continue;
    }
    const other = out.find((x) => x.prop === (prop === 'x' ? 'y' : 'x'));
    const times = [...new Set([...(other?.keys.map((k) => k.t) ?? [0]), Math.max(0, Math.round(t / 10) * 10)])].sort((a, b) => a - b);
    out = [...out, { prop, keys: times.map((kt) => ({ t: kt, v: Math.abs(kt - t) <= tol ? d : 0 })) }];
  }
  return out;
}
