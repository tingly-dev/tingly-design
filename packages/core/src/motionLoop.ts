/**
 * Loops and text scrambles (`.design/motion-loops-text.md`): both are written as the ordinary
 * attributes the rest of the stack plays (`data-keys` repeated over the span, `data-to` text steps), so
 * the sampler, the runtime, the exports and the seek gate need nothing new and every frame is a pure
 * function of the time. Pure: keys and text in, keys and steps out.
 */
import type { Key } from './motion';
import type { ToStep } from './motionVocab';

/** Most keys one track may hold: a loop over a long scene stays readable and cheap to plan. */
export const MAX_LOOP_KEYS = 600;
/** The shortest cycle: two keys closer than this cannot be told apart at video frame rates. */
export const MIN_CYCLE_MS = 40;

export const LOOP_MODES = ['loop', 'pingpong'] as const;
export type LoopMode = (typeof LOOP_MODES)[number];

const mirrorEase = (e: string | undefined): string | undefined => (e === 'ease-in' ? 'ease-out' : e === 'ease-out' ? 'ease-in' : e);

export type LoopResult = { ok: true; keys: Key[]; cycles: number } | { ok: false; detail: string };

/**
 * The track `cycle` (one pass from its first key to its last) repeated: `loop` runs it again from the
 * start (a track that ends where it began joins seamlessly, any other jumps back in 1 ms), `pingpong`
 * runs it back and forth (a pass in reverse swaps ease-in and ease-out so it is the same motion
 * reversed). It runs whole cycles from the first key until `until` (ms) or for `cycles` of them.
 */
export function loopKeys(cycle: Key[], mode: LoopMode, o: { until?: number; cycles?: number }): LoopResult {
  if (cycle.length < 2) return { ok: false, detail: 'a loop needs a track of at least two keys: one cycle' };
  if (cycle.some((k) => k.ref)) return { ok: false, detail: 'the cycle has a time written as a reference; give it times in ms first' };
  const t0 = cycle[0].t;
  const period = cycle[cycle.length - 1].t - t0;
  if (period < MIN_CYCLE_MS) return { ok: false, detail: `one cycle is ${period} ms long; it needs at least ${MIN_CYCLE_MS} ms` };
  for (let i = 1; i < cycle.length; i++) if (cycle[i].t <= cycle[i - 1].t) return { ok: false, detail: 'the cycle’s keys must go forward in time' };
  let n: number;
  if (o.cycles != null) {
    if (!Number.isInteger(o.cycles) || o.cycles < 1) return { ok: false, detail: '“cycles” is a whole number from 1' };
    n = o.cycles;
  } else {
    if (o.until == null || !Number.isFinite(o.until)) return { ok: false, detail: 'say how long it runs: “until” (ms) or “cycles”' };
    n = Math.floor((o.until - t0) / period + 1e-9);
    if (n < 1) return { ok: false, detail: `“until” leaves no room for one cycle (${period} ms from ${t0} ms)` };
  }
  const last = cycle[cycle.length - 1];
  const colour = cycle[0].c !== undefined;
  const same = colour ? cycle[0].c === last.c : cycle[0].v === last.v;
  const out: Key[] = cycle.map((k) => ({ ...k }));
  for (let c = 1; c < n; c++) {
    const base = t0 + c * period;
    if (mode === 'pingpong') {
      const back = c % 2 === 1;
      for (let j = 1; j < cycle.length; j++) {
        const src = back ? cycle[cycle.length - 1 - j] : cycle[j];
        const t = back ? base + (last.t - src.t) : base + (src.t - t0);
        const ease = back ? mirrorEase(cycle[cycle.length - j].easing) : src.easing;
        out.push({ t, v: src.v, ...(src.c !== undefined ? { c: src.c } : {}), ...(ease ? { easing: ease } : {}) });
      }
    } else {
      for (let j = same ? 1 : 0; j < cycle.length; j++) {
        const k = cycle[j];
        const jump = j === 0;
        out.push({ t: jump ? base + 1 : base + (k.t - t0), v: k.v, ...(k.c !== undefined ? { c: k.c } : {}), ...(jump ? { easing: 'steps(1)' } : k.easing ? { easing: k.easing } : {}) });
      }
    }
    if (out.length > MAX_LOOP_KEYS) return { ok: false, detail: `${n} cycles of ${period} ms make more than ${MAX_LOOP_KEYS} keys; use a longer cycle or fewer cycles` };
  }
  return { ok: true, keys: out, cycles: n };
}

// ------------------------------------------------------------------ scramble

export const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=?';
export const MAX_SCRAMBLE_STEPS = 200;

/** A small seeded generator (mulberry32): the same seed always scrambles the same way, so every frame is reproducible. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type ScrambleResult = { ok: true; steps: ToStep[] } | { ok: false; detail: string };

/**
 * The text steps of a decode: from `start`, every `step` ms the text shows its first characters as
 * they are and the rest as random glyphs (spaces and line breaks stay), the settled part growing
 * left to right until `start + duration`, where the text is as written.
 */
export function scrambleSteps(text: string, o: { start: number; duration: number; step: number; seed: number; chars?: string }): ScrambleResult {
  const glyphs = [...text];
  if (!glyphs.some((g) => /\S/.test(g))) return { ok: false, detail: 'there is no text to scramble' };
  const pool = [...(o.chars ?? SCRAMBLE_CHARS)];
  if (!pool.length) return { ok: false, detail: '“chars” has no characters' };
  if (!(o.step >= 16) || !(o.duration >= o.step)) return { ok: false, detail: 'the step is at least 16 ms and no longer than the duration' };
  const n = Math.floor(o.duration / o.step);
  if (n > MAX_SCRAMBLE_STEPS) return { ok: false, detail: `${n} steps is too many (at most ${MAX_SCRAMBLE_STEPS}); raise “step” or shorten “duration”` };
  const rnd = seeded(o.seed);
  const steps: ToStep[] = [];
  for (let i = 0; i < n; i++) {
    const settled = Math.floor((glyphs.length * i) / n);
    const shown = glyphs.map((g, j) => (j < settled || /\s/.test(g) ? g : pool[Math.floor(rnd() * pool.length)])).join('');
    steps.push({ at: Math.round(o.start + i * o.step), duration: 0, easing: 'ease-in-out', set: {}, text: shown });
  }
  steps.push({ at: Math.round(o.start + o.duration), duration: 0, easing: 'ease-in-out', set: {}, text });
  return { ok: true, steps };
}
