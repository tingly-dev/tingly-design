/**
 * While Claude Code works on the open motion piece, write `.runs.json` for it: the problems `check`
 * finds in the files, so the delegated run can read a report without running the command line. The
 * pictures a motion piece needs are drawn by `check --snapshots` (covers and the seek check), which
 * the run may run itself; the editor does not render frames behind the person's back.
 * See .design/agent-tools.md.
 */
import { scoreEnabled } from '../../experimental';
import { checkProject, type ProjectProblem } from '@dc/core';
import { api } from '../../api';
import { display, useStore } from '../../store';

/** How long the files must stay still before the piece is checked. */
const SETTLE = 1500;

interface MotionRuns {
  at: string;
  kind: 'motion';
  problems: ProjectProblem[];
}

type State = ReturnType<typeof useStore.getState>;

let timer = 0;
let busy = false;
let again = false;
let run: string | null = null;
let last = '';

function filesOf(s: State): Record<string, string> {
  const files: Record<string, string> = {};
  for (const f of Object.keys(s.files)) {
    const text = display(s, f);
    if (text !== undefined) files[f] = text;
  }
  return files;
}

async function check(): Promise<void> {
  if (busy) return void (again = true);
  busy = true;
  try {
    const s = useStore.getState();
    const project = s.project;
    if (!project || s.kind !== 'motion') return;
    const files = filesOf(s);
    const problems = checkProject('motion', files, { scores: scoreEnabled() });
    // a new "at" on every change, even when the problems are the same: the run waits for a report newer than its edit
    const signature = JSON.stringify(files);
    if (signature === last) return;
    last = signature;
    const report: MotionRuns = { at: new Date().toISOString(), kind: 'motion', problems };
    await api.writeRuns(project, report).catch(() => {});
  } finally {
    busy = false;
    if (again) {
      again = false;
      schedule();
    }
  }
}

function schedule(): void {
  clearTimeout(timer);
  timer = window.setTimeout(() => void check(), SETTLE);
}

const working = () => useStore.getState().delegates.some((d) => d.state === 'start' || d.state === 'progress');

/** Watch the open motion piece while Claude Code works on it (and once more as a run ends). */
export function watchMotion(): () => void {
  const stop = useStore.subscribe((s, prev) => {
    if (s.kind !== 'motion') return;
    const now = s.delegates.find((d) => d.state === 'start' || d.state === 'progress')?.id ?? null;
    if (now && now !== run) {
      run = now;
      last = '';
    }
    const ended = !now && prev.delegates.some((d) => d.state === 'start' || d.state === 'progress');
    if ((working() && s.files !== prev.files) || (now && !prev.delegates.some((d) => d.id === now)) || ended) schedule();
  });
  return () => {
    stop();
    clearTimeout(timer);
    last = '';
    run = null;
  };
}
