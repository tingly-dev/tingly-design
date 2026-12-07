import { isDataPath, participantOf, type FileState, type JournalEntry, type Participant, type PointerTarget, type ProjectKind } from '@dc/core';
import { CLIENT_ID, type ServerEvent } from '../api';
import { t } from '../i18n';

/**
 * One server event applied to the store: a file written or deleted, assets / entries changed, a
 * pointer announced, a journal line, or a Claude Code run reporting. The store supplies every read,
 * write and follow-up action as `EventCtx`, so this module imports no module that comes back to
 * `store.ts`; the branch order, the before/after bookkeeping and the turn / toast timing are the
 * same as they were in the store.
 */

/** The fields the branches read; the store's State satisfies it. */
export interface EventState {
  files: Record<string, { server: FileState | null; pending: unknown[] }>;
  delegates: EventDelegate[];
  journal: JournalEntry[];
  kind: ProjectKind | null;
  fast: { status: 'idle' | 'running' | 'done' | 'error' | 'delegated' };
  feeds: number;
}

/** A run as these branches touch it: its outcome and the files it changed. */
export interface EventDelegate {
  id: string;
  state: 'start' | 'progress' | 'done' | 'error' | 'stopped';
  endedAt?: number;
  files: string[];
  before: Record<string, string | null>;
  after: Record<string, string>;
}

type DelegateEvent = Extract<ServerEvent, { type: 'delegate' }>;

export interface EventCtx {
  get(): EventState;
  set(patch: Record<string, unknown>): void;
  update(fn: (s: EventState) => Record<string, unknown>): void;
  toast(text: string, kind: 'info' | 'error'): void;
  delegatePatch(s: EventState, e: DelegateEvent, now: number): Record<string, unknown>;
  endTurn(d: EventDelegate): void;
  setFastDone(ok: boolean): void;
  creditedRun(list: EventDelegate[]): number;
  pointChange(who: Participant, file: string, before: string | undefined, after: string): void;
  showPointer(participant: Participant, target: PointerTarget | null): void;
  emitAssetsChanged(): void;
  emitDataChanged(path?: string): void;
  bumpAssetRev(): void;
}

export function handleEvent(e: ServerEvent, ctx: EventCtx): void {
  if (e.type === 'file') {
    const was = ctx.get().files[e.path]?.server;
    // someone else's write: their pointer goes to what it changed (before the views take the new text in)
    const who = was?.version === e.version ? null : participantOf(e.actor, e.by, CLIENT_ID);
    if (who) ctx.pointChange(who, e.path, was?.content, e.content);
    ctx.update((s) => {
      const cur = s.files[e.path];
      if (cur?.server?.version === e.version) return {};
      const files = { ...s.files, [e.path]: { server: { content: e.content, version: e.version }, pending: cur?.pending ?? [] } };
      const run = e.actor === 'claude' ? ctx.creditedRun(s.delegates) : -1;
      if (run < 0) return { files };
      // remember the file as it was before this run first touched it, so the run can be undone
      const delegates = [...s.delegates];
      const d = { ...delegates[run] };
      if (!(e.path in d.before)) d.before = { ...d.before, [e.path]: cur?.server?.content ?? null };
      d.after = { ...d.after, [e.path]: e.content };
      if (!d.files.includes(e.path)) d.files = [...d.files, e.path];
      delegates[run] = d;
      return { files, delegates };
    });
  } else if (e.type === 'delete') {
    ctx.update((s) => {
      const files = { ...s.files };
      delete files[e.path];
      return { files };
    });
  } else if (e.type === 'assets') {
    ctx.emitAssetsChanged();
    if (e.path && !isDataPath(e.path)) ctx.bumpAssetRev();
    if (ctx.get().kind === 'dashboard') ctx.emitDataChanged(e.path);
  } else if (e.type === 'entries') {
    // a file the editor does not track (a tool's data beside the project's files): the files pane re-lists
    ctx.bumpAssetRev();
  } else if (e.type === 'pointer') {
    ctx.showPointer(e.participant, e.target);
  } else if (e.type === 'journal') {
    ctx.update((s) => (s.journal.some((j) => j.id === e.entry.id) ? {} : { journal: [...s.journal, e.entry].slice(-500) }));
  } else if (e.type === 'delegate') {
    const now = Date.now();
    ctx.update((s) => ctx.delegatePatch(s, e, now));
    if (e.state === 'done' || e.state === 'error' || e.state === 'stopped') {
      const d = ctx.get().delegates.find((x) => x.id === e.id);
      if (d) ctx.endTurn(d);
    }
    if (e.state === 'done' || e.state === 'error') {
      const ok = e.state === 'done';
      if (ctx.get().fast.status === 'delegated') ctx.setFastDone(ok);
      // the feed above the prompt already says so; a toast is for when no feed is on screen
      if (!ctx.get().feeds) ctx.toast(ok ? t('app.delegate.done', { text: (e.text ?? '').slice(0, 120) }) : t('app.delegate.failed', { text: (e.text ?? '').slice(0, 200) }), ok ? 'info' : 'error');
    }
  }
}
