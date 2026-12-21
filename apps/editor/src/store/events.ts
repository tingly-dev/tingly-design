import { isDataPath, participantOf, type Participant, type PointerTarget } from '@dc/core';
import type { StoreApi } from 'zustand';
import type { ProjectState } from './files';
import type { AgentState } from './agent';
import { creditWrite, delegateEventPatch, type DelegateState } from './agent';
import { CLIENT_ID, type ServerEvent } from '../api';
import { t } from '../i18n';

type EventState = ProjectState & AgentState;

/** File and run events can affect multiple slices in a single store update. */
export interface EventCtx {
  get: StoreApi<EventState>['getState'];
  set: StoreApi<EventState>['setState'];
  toast(text: string, kind: 'info' | 'error'): void;
  endTurn(d: DelegateState): void;
  pointChange(who: Participant, file: string, before: string | undefined, after: string): void;
  showPointer(participant: Participant, target: PointerTarget | null): void;
  emitAssetsChanged(): void;
  emitDataChanged(path?: string): void;
  /** `path`: the asset that changed; none for a change only the folder's lists show */
  bumpAssetRev(path?: string): void;
}

export function handleEvent(e: ServerEvent, ctx: EventCtx): void {
  if (e.type === 'file') {
    const was = ctx.get().files[e.path]?.server;
    // someone else's write: their pointer goes to what it changed (before the views take the new text in)
    const who = was?.version === e.version ? null : participantOf(e.actor, e.by, CLIENT_ID);
    if (who) ctx.pointChange(who, e.path, was?.content, e.content);
    ctx.set((s) => {
      const cur = s.files[e.path];
      if (cur?.server?.version === e.version) return {};
      const files = { ...s.files, [e.path]: { server: { content: e.content, version: e.version }, pending: cur?.pending ?? [] } };
      if (e.actor !== 'claude') return { files };
      return { files, ...creditWrite(s.delegates, e.path, cur?.server?.content ?? null, e.content) };
    });
  } else if (e.type === 'delete') {
    ctx.set((s) => {
      const files = { ...s.files };
      delete files[e.path];
      return { files };
    });
  } else if (e.type === 'assets') {
    ctx.emitAssetsChanged();
    if (e.path && !isDataPath(e.path)) ctx.bumpAssetRev(e.path);
    if (ctx.get().kind === 'dashboard') ctx.emitDataChanged(e.path);
  } else if (e.type === 'entries') {
    // a file the editor does not track (a tool's data beside the project's files): the files pane re-lists
    ctx.bumpAssetRev();
  } else if (e.type === 'pointer') {
    ctx.showPointer(e.participant, e.target);
  } else if (e.type === 'journal') {
    ctx.set((s) => (s.journal.some((j) => j.id === e.entry.id) ? {} : { journal: [...s.journal, e.entry].slice(-500) }));
  } else if (e.type === 'delegate') {
    const now = Date.now();
    ctx.set((s) => delegateEventPatch(s, e, now));
    if (e.state === 'done' || e.state === 'error' || e.state === 'stopped') {
      const d = ctx.get().delegates.find((x) => x.id === e.id);
      if (d) ctx.endTurn(d);
    }
    if (e.state === 'done' || e.state === 'error') {
      const ok = e.state === 'done';
      // the feed above the prompt already says so; a toast is for when no feed is on screen
      if (!ctx.get().feeds) ctx.toast(ok ? t('app.delegate.done', { text: (e.text ?? '').slice(0, 120) }) : t('app.delegate.failed', { text: (e.text ?? '').slice(0, 200) }), ok ? 'info' : 'error');
    }
  }
}
