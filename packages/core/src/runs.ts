/**
 * The latest look at what a run drew, written by an open editor (or, for a kind with no open editor,
 * returned by `check`) into the project's `.runs.json` and read by the delegated Claude Code and the
 * editor's run card (.design/agent-tools.md). Local to this machine, never tracked or archived.
 *
 * Kinds that have written a report for longer keep their own shapes — a deck's `slides`/`deck`, a
 * dashboard's `errors`/`drawn` — so `countRuns` reads all of them and the run card can say
 * "checked, 0 errors, 3 warnings" without knowing the kind.
 */
import type { ProjectProblem } from './project';

export const RUNS_FILE = '.runs.json';

/** One board, slide, tab or scene the report looked at, and the picture kept for it under `renders/look/`. */
export interface RunsLook {
  /** the board, slide, tab or scene the picture is of (its id or file) */
  pick: string;
  file: string;
  /** the kept picture, relative to the project folder */
  picture?: string;
  /** what the layout probe found in that page (slide and canvas writers keep the findings as they are) */
  problems?: unknown[];
}

/** The common report: the problems `check` found in the files, plus what was drawn. */
export interface RunsReport {
  at: string;
  kind?: string;
  problems?: ProjectProblem[];
  looks?: RunsLook[];
  /** a deck's report (slides/selfCheck.ts) */
  slides?: { id?: string; file?: string; picture?: string; problems?: unknown[] }[];
  deck?: unknown[];
  /** a dashboard's report (dash/dash.ts) */
  errors?: unknown[];
  drawn?: unknown[];
  /** anything else a writer keeps; readers ignore it */
  [key: string]: unknown;
}

/**
 * How a run's verification ended: `verified` when a fresh report (or a successful `check`) says
 * there is no error, `failed` when a check or export failed or the report has errors, and
 * `unverified` when the run left no evidence it looked at all.
 */
export interface Verification {
  state: 'verified' | 'unverified' | 'failed';
  errors?: number;
  warnings?: number;
  pictures?: number;
  /** why it failed, or why there is no evidence (the CLI's own message, at most a line) */
  reason?: string;
  /** when the report used was written */
  at?: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const level = (p: unknown): string => (isObject(p) && typeof p.level === 'string' ? p.level : 'warning');

/**
 * What a report says, whatever kind wrote it: errors, warnings and kept pictures. Null when it
 * has no shape this module knows, so an unknown writer never makes a run look checked.
 */
export function countRuns(report: unknown): { errors: number; warnings: number; pictures: number } | null {
  if (!isObject(report)) return null;
  const r = report as RunsReport;
  const problems = arr(r.problems);
  const looks = arr(r.looks);
  // the common shape, and the canvas/docs/motion writers
  if (problems.length || looks.length || Array.isArray(r.problems)) {
    let errors = 0;
    let warnings = 0;
    for (const p of problems) (level(p) === 'error' ? errors++ : warnings++);
    let pictures = 0;
    for (const l of looks) {
      if (isObject(l) && typeof l.picture === 'string' && l.picture) pictures++;
      for (const p of arr(isObject(l) ? l.problems : undefined)) (level(p) === 'error' ? errors++ : warnings++);
    }
    return { errors, warnings, pictures };
  }
  // a deck's report
  if (Array.isArray(r.slides) || Array.isArray(r.deck)) {
    let warnings = 0;
    let pictures = 0;
    for (const s of arr(r.slides)) {
      if (!isObject(s)) continue;
      warnings += arr(s.problems).length;
      if (typeof s.picture === 'string' && s.picture) pictures++;
    }
    warnings += arr(r.deck).length;
    return { errors: 0, warnings, pictures };
  }
  // a dashboard's report
  if (Array.isArray(r.errors)) return { errors: r.errors.length, warnings: arr(r.drawn).length, pictures: 0 };
  return null;
}

/** Whether a report was written at or after `since` (a run's start, with a second of slack). */
export function runsSince(report: unknown, since: number): boolean {
  if (!isObject(report) || typeof report.at !== 'string') return false;
  const at = Date.parse(report.at);
  return Number.isFinite(at) && at >= since - 1000;
}
