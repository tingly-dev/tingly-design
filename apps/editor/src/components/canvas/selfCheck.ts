/**
 * While Claude Code works on the open canvas, look at what it drew: each changed artboard is drawn
 * as the Export menu draws it, the layout probe of `check --snapshots` runs in that page, a picture
 * is kept in `renders/look/`, and the findings go to `.runs.json`, where the delegated run reads
 * them (SYSTEM's RUNS_NOTE). The same shape a deck's report has (slides/selfCheck.ts), so the run
 * card can count errors and warnings for every kind. See .design/agent-tools.md.
 */
import { checkProject, layoutProbe, type LayoutFinding, type ProjectProblem } from '@dc/core';
import { api } from '../../api';
import { display, useStore, canvasOf, type State } from '../../store';
import { selfCheckWatcher } from '../selfCheckWatch';
import { htmlToPng } from '../../imageExport';
import { snapshotBoard } from './boardExport';

/** Pictures are for reading, not printing: half the artboard's size. */
const SCALE = 0.5;

interface CanvasLook {
  pick: string;
  file: string;
  picture?: string;
  problems: LayoutFinding[];
}

interface CanvasRuns {
  at: string;
  kind: 'design';
  problems: ProjectProblem[];
  looks: CanvasLook[];
}

const looked = new Map<string, { source: string; look: CanvasLook }>();
let taken = new Set<string>();
let last = '';

/** The text of every file the project holds, as `checkProject` reads it. */
function filesOf(s: State): Record<string, string> {
  const files: Record<string, string> = {};
  for (const f of Object.keys(s.files)) {
    const text = display(s, f);
    if (text !== undefined) files[f] = text;
  }
  return files;
}

/** A name the look route accepts (`[A-Za-z0-9_-]{1,64}.png`), different for boards that sanitize alike. */
function nameFor(file: string): string {
  const stem = file.replace(/\.dc\.html$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'board';
  let name = stem;
  for (let i = 2; taken.has(name); i++) name = `${stem.slice(0, 56)}-${i}`;
  taken.add(name);
  return name;
}

/** Draw one artboard, probe it and keep its picture. Null for a hidden artboard. */
async function lookAt(project: string, file: string): Promise<CanvasLook | null> {
  const board = canvasOf(useStore.getState()).boards[file];
  if (!board || board.hidden) return null;
  const { html, size } = await snapshotBoard(file);
  let found: LayoutFinding[] = [];
  const png = await htmlToPng(html, {
    width: size[0],
    height: size[1],
    scale: SCALE,
    inspect: (win) => {
      try {
        found = ((win as Window & { eval(code: string): unknown }).eval(layoutProbe(true, true, false)) as LayoutFinding[]) ?? [];
      } catch {
        found = [];
      }
    },
  });
  const saved = await api
    .putSlidePicture(project, nameFor(file), png)
    .then((r) => r.path)
    .catch(() => undefined);
  return { pick: file, file, ...(saved ? { picture: saved } : {}), problems: found };
}

/** Look at every artboard that changed since it was last looked at, then write the report. */
async function check(s: State, project: string): Promise<void> {
  const files = Object.keys(s.files).filter((f) => /\.dc\.html$/i.test(f) && !f.includes('/'));
  for (const f of [...looked.keys()]) if (!files.includes(f)) looked.delete(f);
  let changed = false;
  for (const file of files) {
    const source = display(s, file);
    if (source === undefined || looked.get(file)?.source === source) continue;
    const look = await lookAt(project, file).catch(() => null);
    if (look) looked.set(file, { source, look });
    else looked.delete(file);
    changed = true;
  }
  const problems = checkProject('design', filesOf(s));
  const looks = files.map((f) => looked.get(f)?.look).filter((x): x is CanvasLook => !!x);
  const signature = JSON.stringify({ problems, looks });
  if (!changed && signature === last) return;
  last = signature;
  const report: CanvasRuns = { at: new Date().toISOString(), kind: 'design', problems, looks };
  await api.writeRuns(project, report).catch(() => {});
}

/** Forget what was looked at: a new run, or the canvas closes. */
function reset(): void {
  looked.clear();
  taken = new Set();
  last = '';
}

/** Watch the open canvas while Claude Code works on it (and once more as a run ends). */
export const watchCanvas = selfCheckWatcher(useStore, { kind: 'design', check, reset });
