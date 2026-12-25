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
import { display, useStore, type State } from '../../store';
import { selfCheckWatcher } from '../selfCheckWatch';


interface MotionRuns {
  at: string;
  kind: 'motion';
  problems: ProjectProblem[];
}

let last = '';

function filesOf(s: State): Record<string, string> {
  const files: Record<string, string> = {};
  for (const f of Object.keys(s.files)) {
    const text = display(s, f);
    if (text !== undefined) files[f] = text;
  }
  return files;
}

async function check(s: State, project: string): Promise<void> {
  const files = filesOf(s);
  const problems = checkProject('motion', files, { scores: scoreEnabled() });
  // a new "at" on every change, even when the problems are the same: the run waits for a report newer than its edit
  const signature = JSON.stringify(files);
  if (signature === last) return;
  last = signature;
  const report: MotionRuns = { at: new Date().toISOString(), kind: 'motion', problems };
  await api.writeRuns(project, report).catch(() => {});
}

/** Forget the last report: a new run, or the piece closes. */
function reset(): void {
  last = '';
}

/** Watch the open motion piece while Claude Code works on it (and once more as a run ends). */
export const watchMotion = selfCheckWatcher(useStore, { kind: 'motion', check, reset });
