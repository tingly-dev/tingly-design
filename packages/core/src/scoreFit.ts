/**
 * Which tempo and start make a score's section boundaries fall on the piece's turning points
 * (`.design/music-score.md` §7): a section is a whole number of bars, so a boundary can only land
 * where the bar lines are. Given the times that matter (scene starts, named beats), this searches
 * tempo, meter and the clip's start for the grid whose bar lines are closest to them and says how far
 * each one still is. Pure; the command line's `score fit` and the skill's worked example read it.
 */

/** A time the music should turn on (milliseconds from the piece's start), with a name for the section it starts. */
export interface FitCut {
  at: number;
  name?: string;
}

export interface FitOptions {
  /** Tempo range searched, inclusive. Default 70–150. */
  bpm?: [number, number];
  /** Where the tempo is happiest when several fit equally well. Default 110. */
  prefer?: number;
  /** The piece's length in ms; the last section runs to here. Default: the last cut plus one bar. */
  duration?: number;
}

export interface FitSection {
  name: string;
  bars: number;
  /** The cut this section was built for, in ms (the first section has none unless a cut sits on the start). */
  cut?: number;
  /** Where its first bar line really falls in the piece, ms. */
  lands: number;
  /** `lands − cut`: negative = the music turns early. */
  error?: number;
}

export interface FitCandidate {
  bpm: number;
  meter: [number, 4];
  /** The clip's `start` in seconds: the score's first bar line. */
  start: number;
  barMs: number;
  sections: FitSection[];
  /** Cuts that fall in the same bar as the one before (a bar cannot hold two section starts). */
  shared: number[];
  /** Worst distance from a cut to its bar line, ms. */
  worst: number;
  /** The clip's `duration` in seconds when the piece's length is known: the sections can run past it, and a `fadeOut` needs the clip to end where the piece does. */
  clipDuration?: number;
}

const METERS = [4, 3, 6];
/** Penalty (ms², comparable to a squared error) for leaving 4/4. */
const METER_COST = 2500;

/** The best few grids for these cuts, best first; empty when there is nothing to fit. */
export function fitScoreGrid(cuts: FitCut[], o: FitOptions = {}): FitCandidate[] {
  const list = [...cuts].filter((c) => Number.isFinite(c.at) && c.at > 0).sort((a, b) => a.at - b.at);
  if (!list.length) return [];
  const [lo, hi] = o.bpm ?? [70, 150];
  const prefer = o.prefer ?? 110;
  const found: { cost: number; bpm: number; m: number; s: number }[] = [];
  for (const m of METERS) {
    for (let bpm = lo; bpm <= hi + 1e-9; bpm += 0.5) {
      const bar = (m * 60000) / bpm;
      let best: { cost: number; s: number } | null = null;
      for (const anchor of list) {
        const s = anchor.at % bar;
        let sq = 0;
        for (const c of list) {
          const x = (c.at - s) / bar;
          const e = c.at < s ? s - c.at : Math.abs(x - Math.round(x)) * bar;
          sq += e * e;
        }
        const cost = sq + s * s * 0.002 + Math.abs(bpm - prefer) * 2 + (m === 4 ? 0 : METER_COST);
        if (!best || cost < best.cost) best = { cost, s };
      }
      if (best) found.push({ cost: best.cost, bpm, m, s: best.s });
    }
  }
  found.sort((a, b) => a.cost - b.cost);
  const picked: typeof found = [];
  for (const f of found) {
    if (picked.some((p) => p.m === f.m && Math.abs(p.bpm - f.bpm) < 4)) continue;
    picked.push(f);
    if (picked.length === 4) break;
  }
  return picked.map((f) => build(list, f.bpm, f.m, f.s, o.duration));
}

function build(cuts: FitCut[], bpm: number, m: number, s: number, duration?: number): FitCandidate {
  const bar = (m * 60000) / bpm;
  const sections: FitSection[] = [];
  const shared: number[] = [];
  let at = 0; // bars from the start
  let worst = 0;
  let pending: string | undefined;
  for (const [ci, c] of cuts.entries()) {
    const n = Math.max(0, Math.round((c.at - s) / bar));
    const lands = Math.round(s + n * bar);
    const error = lands - c.at;
    worst = Math.max(worst, Math.abs(error));
    const name = c.name ?? `turn${ci + 1}`;
    if (n === 0) {
      pending = name; // sits on the first bar line: the first section carries its name
      if (!sections.length) sections.push({ name, bars: 0, cut: c.at, lands, error });
      continue;
    }
    if (n <= at) {
      shared.push(c.at);
      continue;
    }
    if (!sections.length) sections.push({ name: pending ?? 'intro', bars: 0, lands: Math.round(s) });
    sections[sections.length - 1].bars = n - at;
    sections.push({ name, bars: 0, cut: c.at, lands, error });
    at = n;
  }
  if (!sections.length) sections.push({ name: pending ?? 'intro', bars: 0, lands: Math.round(s) });
  const end = duration ?? cuts[cuts.length - 1].at + bar;
  sections[sections.length - 1].bars = Math.max(1, Math.ceil((end - s - at * bar - 1) / bar));
  return { bpm, meter: [m, 4], start: +(s / 1000).toFixed(3), barMs: Math.round(bar), sections, shared, worst: Math.round(worst), ...(duration != null ? { clipDuration: +Math.max(0.1, (duration - s) / 1000).toFixed(3) } : {}) };
}
