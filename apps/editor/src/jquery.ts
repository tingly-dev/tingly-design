import { splitStatements } from '@dc/core';
import { ExecSession, replay } from './executor';
import { t } from './i18n';
import { enqueueResult } from './editEngine';
import { display, useStore } from './store';
import type { JqLine } from './store/agent';

/**
 * jQuery typed by hand in the Code tab: each statement runs on a sandboxed copy of the file and
 * the new source is saved like any other edit once the last one succeeds.
 */

const get = useStore.getState;
const set = useStore.setState;

function setJq(patch: Partial<ReturnType<typeof get>['jq']>) {
  set((s) => ({ jq: { ...s.jq, ...patch } }));
}
function pushLine(l: JqLine) {
  set((s) => ({ jq: { ...s.jq, lines: [...s.jq.lines, l].slice(-80) } }));
}
function setDraft(file: string, source: string | undefined) {
  set((s) => {
    const drafts = { ...s.drafts };
    if (source === undefined) delete drafts[file];
    else drafts[file] = source;
    return { drafts };
  });
}

export async function runJQuery(file: string, code: string): Promise<void> {
  const base = display(get(), file);
  if (base === undefined) return;
  const statements = splitStatements(code);
  if (!statements.length) return;
  setJq({ status: 'running', file, prompt: code, lines: [], note: undefined, startedAt: Date.now(), endedAt: undefined, changed: false });
  set({ lastRun: { kind: 'jq' }, runHidden: false });
  try {
    const { session } = await ExecSession.begin(base);
    let out: string = base;
    const done: string[] = [];
    for (const s of statements) {
      const r = await session.run(s);
      pushLine({ code: s, ok: r.ok, error: r.error });
      if (!r.ok) {
        setDraft(file, undefined);
        setJq({ status: 'error', note: r.error, endedAt: Date.now() });
        return;
      }
      if (r.log) setJq({ note: r.log });
      done.push(s);
      out = r.source;
      setDraft(file, out);
    }
    setDraft(file, undefined);
    enqueueResult(file, base, out, (src) => replay(done, src), {
      actor: 'jquery',
      summary: t('app.journal.jqStatements', { count: done.length }),
      prompt: code.slice(0, 400),
    });
    setJq({ status: 'done', endedAt: Date.now(), changed: out !== base });
  } catch (e) {
    setDraft(file, undefined);
    setJq({ status: 'error', note: (e as Error).message, endedAt: Date.now() });
  }
}
