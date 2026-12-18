/**
 * While Claude Code works on the open doc, look at what it wrote: each changed tab is drawn as the
 * Export menu draws it, the layout probe runs in that page, a picture is kept in `renders/look/`,
 * and the findings go to `.runs.json` for the delegated run (DOCS_SYSTEM's RUNS_NOTE). The same
 * shape as a deck's report, so the run card can count errors and warnings. See .design/agent-tools.md.
 */
import { DOC_FULL_COLUMN, DOC_INDEX, checkProject, docColumnOf, layoutProbe, parseDoc, tabFile, tabOrder, type LayoutFinding, type ProjectProblem } from '@dc/core';
import { api } from '../../api';
import { display, useStore } from '../../store';
import { htmlToPng } from '../../imageExport';
import { docHtml } from './docHtml';
import { currentDocLook } from './docLookState';

/** How long the files must stay still before the doc is looked at. */
const SETTLE = 1500;
/** A doc page is long: a picture for reading, not printing. */
const SCALE = 0.6;

interface DocLook {
  pick: string;
  file: string;
  picture?: string;
  problems: LayoutFinding[];
}

interface DocRuns {
  at: string;
  kind: 'docs';
  problems: ProjectProblem[];
  looks: DocLook[];
}

type State = ReturnType<typeof useStore.getState>;

const looked = new Map<string, { source: string; look: DocLook }>();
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

/** Draw one tab, probe it and keep its picture. */
async function lookAt(project: string, id: string): Promise<DocLook> {
  const d = parseDoc(display(useStore.getState(), DOC_INDEX) ?? '');
  const column = docColumnOf(d.settings.width, currentDocLook().look.column);
  let found: LayoutFinding[] = [];
  const png = await htmlToPng(docHtml(d, id), {
    width: (column ?? DOC_FULL_COLUMN) + 48,
    scale: SCALE,
    inspect: (win) => {
      try {
        found = ((win as Window & { eval(code: string): unknown }).eval(layoutProbe(false, false, false)) as LayoutFinding[]) ?? [];
      } catch {
        found = [];
      }
    },
  });
  const name = id.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'tab';
  const saved = await api
    .putSlidePicture(project, name, png)
    .then((r) => r.path)
    .catch(() => undefined);
  return { pick: id, file: tabFile(id), ...(saved ? { picture: saved } : {}), problems: found };
}

/** Look at every tab that changed since it was last looked at, then write the report. */
async function check(): Promise<void> {
  if (busy) return void (again = true);
  busy = true;
  try {
    const s = useStore.getState();
    const project = s.project;
    if (!project || s.kind !== 'docs') return;
    const d = parseDoc(display(s, DOC_INDEX) ?? '');
    const ids = tabOrder(d).map((t) => t.id);
    for (const id of [...looked.keys()]) if (!ids.includes(id)) looked.delete(id);
    let changed = false;
    for (const id of ids) {
      const source = display(s, tabFile(id));
      if (source === undefined || looked.get(id)?.source === source) continue;
      const look = await lookAt(project, id).catch(() => null);
      if (look) looked.set(id, { source, look });
      else looked.delete(id);
      changed = true;
    }
    const problems = checkProject('docs', filesOf(s));
    const looks = ids.map((id) => looked.get(id)?.look).filter((x): x is DocLook => !!x);
    const signature = JSON.stringify({ problems, looks });
    if (!changed && signature === last) return;
    last = signature;
    const report: DocRuns = { at: new Date().toISOString(), kind: 'docs', problems, looks };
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

/** Watch the open doc while Claude Code works on it (and once more as a run ends). */
export function watchDocs(): () => void {
  const stop = useStore.subscribe((s, prev) => {
    if (s.kind !== 'docs') return;
    const now = s.delegates.find((d) => d.state === 'start' || d.state === 'progress')?.id ?? null;
    if (now && now !== run) {
      run = now;
      looked.clear();
      last = '';
    }
    const ended = !now && prev.delegates.some((d) => d.state === 'start' || d.state === 'progress');
    if ((working() && s.files !== prev.files) || (now && !prev.delegates.some((d) => d.id === now)) || ended) schedule();
  });
  return () => {
    stop();
    clearTimeout(timer);
    looked.clear();
    last = '';
    run = null;
  };
}
