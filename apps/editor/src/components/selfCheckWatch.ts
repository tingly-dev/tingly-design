/**
 * The timing every kind's Claude Code self-check shares (canvas, slides, docs and motion `selfCheck.ts`):
 * while a run works on the open project, wait until the files have stayed still for `SETTLE`, then let the
 * kind look and write `.runs.json`; one more look as the run ends. A look asked for while one is going runs
 * once more after it. A new run makes the kind forget what it looked at, and so does closing the project.
 * What to look at and what the report says stay with the kind. See .design/agent-tools.md.
 */
import type { ProjectKind } from '@dc/core';
import { isRunning, type DelegateState } from '../store/agent';

/** How long the files must stay still before the project is looked at: Claude writes a page in a few edits. */
export const SETTLE = 1500;

/** The part of the editor's store a watcher reads. */
export interface WatchedState {
  kind: ProjectKind | null;
  project: string | null;
  files: unknown;
  delegates: Pick<DelegateState, 'id' | 'state'>[];
}

export interface WatchedStore<S extends WatchedState> {
  getState(): S;
  subscribe(listener: (s: S, prev: S) => void): () => void;
}

export interface SelfCheck<S extends WatchedState> {
  kind: ProjectKind;
  /** Look at the open project and write the report; called only while this kind's project is open. */
  check(s: S, project: string): Promise<void>;
  /** Forget what was looked at: a new run starts, or the watch stops. */
  reset(): void;
}

/**
 * One watcher per kind, made once at module load (its timer and flags outlive a single watch, as the
 * module-level ones they replace did). Returns the function a kind's app calls on open; it returns the stop.
 */
export function selfCheckWatcher<S extends WatchedState>(store: WatchedStore<S>, { kind, check, reset }: SelfCheck<S>): () => () => void {
  let timer = 0;
  let busy = false;
  let again = false;
  let run: string | null = null;

  async function look(): Promise<void> {
    if (busy) return void (again = true);
    busy = true;
    try {
      const s = store.getState();
      if (!s.project || s.kind !== kind) return;
      await check(s, s.project);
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
    timer = setTimeout(() => void look(), SETTLE) as unknown as number;
  }

  return function watch() {
    const stop = store.subscribe((s, prev) => {
      if (s.kind !== kind) return;
      const now = s.delegates.find(isRunning)?.id ?? null;
      if (now && now !== run) {
        run = now;
        reset();
      }
      const ended = !now && prev.delegates.some(isRunning);
      if ((store.getState().delegates.some(isRunning) && s.files !== prev.files) || (now && !prev.delegates.some((d) => d.id === now)) || ended) schedule();
    });
    return () => {
      stop();
      clearTimeout(timer);
      reset();
      run = null;
    };
  };
}
