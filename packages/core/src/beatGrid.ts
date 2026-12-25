/**
 * The beat grid of a motion piece (`.design/motion-enhancement-2026-12.md` §6, `.design/motion-beats.md`):
 * a beat table (`audio/<name>.beats.json`, the shape `score beats` writes: `{bpm, beats, downbeats,
 * sections}` in ms from the music's own start) placed on the piece's timeline, so a scene can say
 * `@beat:16`, `@bar:5` or `@section:chorus+200ms` instead of a number. The table is copied into
 * `motion.json`'s `grid` (with the clip's `start` / `offset`) by `setGrid`, so every reader, the player,
 * the sampler and the exports, plans from the same numbers with no file to fetch. Pure.
 *
 * Analysis (finding beats in a recording) is not here: it is the I/O side's job to decode and any
 * implementation's to write a table; this module only reads one and counts on it.
 */

export interface BeatTable {
  bpm?: number;
  /** Every beat, ms from the music's start. */
  beats: number[];
  /** The first beat of every bar, ms. */
  downbeats: number[];
  sections: { name: string; at: number; end?: number; energy?: number }[];
}

/** A beat table a project keeps: `audio/<name>.beats.json`. */
export const isBeatsPath = (p: string): boolean => /^audio\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}\.beats\.json$/.test(p);

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const list = (v: unknown): number[] | null => (Array.isArray(v) && v.every(num) ? [...(v as number[])].sort((a, b) => a - b) : null);

/** A beat table as text (a `*.beats.json` file, or `score beats --json`'s `{beats: {…}}`), or what is wrong with it. */
export function parseBeatTable(text: string | undefined): BeatTable | { error: string } {
  let j: unknown;
  try {
    j = JSON.parse(text ?? '');
  } catch {
    return { error: 'not valid JSON' };
  }
  if (j && typeof j === 'object' && 'beats' in (j as object) && !Array.isArray((j as { beats: unknown }).beats) && typeof (j as { beats: unknown }).beats === 'object') j = (j as { beats: unknown }).beats;
  if (!j || typeof j !== 'object') return { error: 'expected an object with "beats"' };
  const o = j as Record<string, unknown>;
  const beats = list(o.beats);
  if (!beats?.length) return { error: '"beats" is a list of times in ms' };
  const downbeats = o.downbeats === undefined ? [beats[0]] : list(o.downbeats);
  if (!downbeats) return { error: '"downbeats" is a list of times in ms' };
  const sections: BeatTable['sections'] = [];
  if (o.sections !== undefined) {
    if (!Array.isArray(o.sections)) return { error: '"sections" is a list of {name, at}' };
    for (const s of o.sections as Record<string, unknown>[]) {
      if (!s || typeof s.name !== 'string' || !num(s.at)) return { error: 'each section has a "name" and an "at" in ms' };
      sections.push({ name: s.name, at: s.at, ...(num(s.end) ? { end: s.end } : {}), ...(typeof s.energy === 'number' ? { energy: s.energy } : {}) });
    }
  }
  return { ...(num(o.bpm) ? { bpm: o.bpm } : {}), beats, downbeats, sections };
}

/** A table placed on a piece: times in the piece's authored milliseconds (what `data-in` starts are written in). */
export interface MotionGrid extends BeatTable {
  /** Where the table came from (`audio/x.beats.json` or `scores/x.score.json`), for refreshing it. */
  src?: string;
  /** The clip's `start` and `offset`, seconds: the table's time T is on the finished video at `start + T/1000 − offset`. */
  start?: number;
  offset?: number;
}

export function parseGrid(raw: unknown): MotionGrid | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const t = parseBeatTable(JSON.stringify(o));
  if ('error' in t) return undefined;
  return { ...t, ...(typeof o.src === 'string' ? { src: o.src } : {}), ...(num(o.start) && o.start ? { start: o.start } : {}), ...(num(o.offset) && o.offset ? { offset: o.offset } : {}) };
}

/** The grid in a scene's own time: ms from the scene's start (`sceneStart`, authored ms), with the piece's `speed` taken out. Beats before the scene are kept (negative) so counting never shifts. */
export interface SceneGrid {
  beats: number[];
  downbeats: number[];
  sections: { name: string; at: number }[];
}

export function sceneGridOf(g: MotionGrid | undefined, sceneStart: number, speed = 1): SceneGrid | undefined {
  if (!g) return undefined;
  const place = (t: number) => Math.round((((g.start ?? 0) * 1000 + t - (g.offset ?? 0) * 1000) * speed - sceneStart) * 10) / 10;
  return { beats: g.beats.map(place), downbeats: g.downbeats.map(place), sections: g.sections.map((s) => ({ name: s.name, at: place(s.at) })) };
}

export type GridRef = { kind: 'beat' | 'bar'; n: number } | { kind: 'section'; name: string };

/** `beat:16`, `bar:5`, `section:chorus` (no offset, no `@`) or null. Counting starts at 1. */
export function parseGridRef(s: string): GridRef | null {
  const m = /^(beat|bar):(\d+)$/.exec(s);
  if (m) return Number(m[2]) >= 1 ? { kind: m[1] as 'beat' | 'bar', n: Number(m[2]) } : null;
  const n = /^section:([a-z][a-z0-9-]*)$/.exec(s);
  return n ? { kind: 'section', name: n[1] } : null;
}

export function formatGridRef(r: GridRef): string {
  return r.kind === 'section' ? `section:${r.name}` : `${r.kind}:${r.n}`;
}

/** Ms from the scene's start where a grid reference lands, or why it cannot. */
export function gridAt(g: SceneGrid | undefined, r: GridRef): { at: number } | { error: string } {
  if (!g) return { error: 'the piece has no beat grid (setGrid reads one from a beats file or a score)' };
  if (r.kind === 'section') {
    const s = g.sections.find((x) => x.name === r.name);
    return s ? { at: s.at } : { error: `no section "${r.name}" in the beat grid (${g.sections.map((x) => x.name).join(', ') || 'none'})` };
  }
  const at = (r.kind === 'beat' ? g.beats : g.downbeats)[r.n - 1];
  return at == null ? { error: `the beat grid has only ${(r.kind === 'beat' ? g.beats : g.downbeats).length} ${r.kind === 'beat' ? 'beats' : 'bars'}` } : { at };
}

/** The grid lines of one density inside a scene (`0 … duration`), ms from the scene's start: every beat, every half beat, or every bar. */
export function gridLines(g: SceneGrid, density: 'beat' | 'half' | 'bar', duration: number): { at: number; ref: string; off: number }[] {
  const out: { at: number; ref: string; off: number }[] = [];
  if (density === 'bar') g.downbeats.forEach((at, i) => void (at >= 0 && at <= duration && out.push({ at, ref: `bar:${i + 1}`, off: 0 })));
  else
    g.beats.forEach((at, i) => {
      if (at >= 0 && at <= duration) out.push({ at, ref: `beat:${i + 1}`, off: 0 });
      if (density === 'half' && i + 1 < g.beats.length) {
        const mid = Math.round((at + g.beats[i + 1]) / 2);
        if (mid >= 0 && mid <= duration) out.push({ at: mid, ref: `beat:${i + 1}`, off: mid - at });
      }
    });
  return out.sort((a, b) => a.at - b.at);
}

export interface GridTick {
  /** Ms on the axis the grid was placed on. */
  at: number;
  kind: 'beat' | 'bar' | 'section';
  /** The bar's number (counting from 1) for `bar`. */
  n?: number;
  name?: string;
}

/**
 * What the timeline draws for a beat grid inside `from … to`: every beat, every bar line (a beat that
 * starts a bar is the bar, not a second tick) and the sections. Sorted by time.
 */
export function gridTicks(g: SceneGrid | undefined, from: number, to: number): GridTick[] {
  if (!g) return [];
  const inside = (t: number) => t >= from && t <= to;
  const out: GridTick[] = [];
  const bars = new Set<number>();
  g.downbeats.forEach((at, i) => {
    bars.add(Math.round(at));
    if (inside(at)) out.push({ at, kind: 'bar', n: i + 1 });
  });
  for (const at of g.beats) if (inside(at) && !bars.has(Math.round(at))) out.push({ at, kind: 'beat' });
  for (const s of g.sections) if (inside(s.at)) out.push({ at: s.at, kind: 'section', name: s.name });
  return out.sort((a, b) => a.at - b.at || (a.kind === 'section' ? -1 : 1));
}

/** Every time a drag may snap to: the beats, bar lines and section starts inside `from … to`, in ms, sorted and without repeats. */
export function gridSnapPoints(g: SceneGrid | undefined, from: number, to: number): number[] {
  return [...new Set(gridTicks(g, from, to).map((t) => t.at))].sort((a, b) => a - b);
}
