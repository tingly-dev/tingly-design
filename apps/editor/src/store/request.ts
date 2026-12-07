import { changeScope, followUpFor, isStream, mergeChange, rebaseSwap, type ConfigChange, type ProjectKind, type Turn } from '@dc/core';
import { api } from '../api';
import { chatFits, KIND_PANE_IDS, rememberChat, rememberPane, type PaneId } from '../panes';
import { writePref } from '../local';
import { t } from '../i18n';

/**
 * The request bar and conversation, and the shell around them: settings changed by hand and the
 * follow-up they offer, the bar folded, the fast model's run becoming a turn, undoing a Claude Code
 * run, and the conversation / right-pane toggles with what is remembered. The store supplies reads,
 * writes, its subscriptions and the edit / turn actions as `RequestCtx`, so this module imports no
 * module that comes back to `store.ts`; the timing stays exactly where it was.
 */

/** The fields these actions read; the store's State satisfies it. */
export interface RequestState {
  changes: ConfigChange[];
  followUp: ConfigChange | null;
  fast: { status: 'idle' | 'running' | 'done' | 'error' | 'delegated'; startedAt?: number };
  project: string | null;
  delegates: RequestDelegate[];
  kind: ProjectKind | null;
  pane: PaneId | null;
  chatOpen: boolean;
}

/** A run as undo touches it: what it changed, before and after. */
export interface RequestDelegate {
  id: string;
  undone?: boolean;
  before: Record<string, string | null>;
  after: Record<string, string>;
}

export interface RequestCtx {
  get(): RequestState;
  set(patch: Record<string, unknown>): void;
  update(fn: (s: RequestState) => Record<string, unknown>): void;
  subscribe(fn: (s: RequestState, prev: RequestState) => void): void;
  /** the turn a finished fast-model run becomes, if it is one */
  fastTurn(fast: RequestState['fast']): Turn | null;
  endTurn(turn: Turn): void;
  deleteFile(file: string): Promise<boolean>;
  edit(file: string, apply: (src: string) => string, opts: { actor: 'undo'; summary: string; undoable: boolean }): void;
}

/** A setting changed by hand: Claude Code hears of it with the next request, and the bar offers a follow-up when the change is worth one. */
export function recordChangeIn(change: ConfigChange, offer: boolean, ctx: RequestCtx): void {
  ctx.update((s) => {
    const scope = changeScope(change);
    const same = (c: ConfigChange) => changeScope(c) === scope;
    const before = s.changes.find(same);
    const merged = mergeChange(before, change);
    const rest = s.changes.filter((c) => !same(c));
    // edits to tokens come in streams: the offer shows for the first one since Claude last ran, and a dismissal holds
    const quiet = isStream(change) && !!before;
    const offered = !!merged && offer && !quiet && !!followUpFor(merged);
    return {
      changes: (merged ? [...rest, merged] : rest).slice(-20),
      followUp: offered ? merged : s.followUp && same(s.followUp) ? (quiet ? merged : null) : s.followUp,
      // the offer is the point of the change: show it even to a bar folded to its pill (the folded preference stays)
      ...(offered ? { barCollapsed: false } : {}),
    };
  });
}

/** A change that no longer holds (a design system taken out again): neither the offer nor the report of it stays. */
export function forgetChangeIn(scope: string, ctx: RequestCtx): void {
  ctx.update((s) => ({ changes: s.changes.filter((c) => changeScope(c) !== scope), followUp: s.followUp && changeScope(s.followUp) === scope ? null : s.followUp }));
}

export function dismissFollowUpIn(ctx: RequestCtx): void {
  ctx.set({ followUp: null });
}

export function setBarCollapsedIn(on: boolean, ctx: RequestCtx): void {
  writePref('dc.barCollapsed', on ? '1' : '0');
  ctx.set({ barCollapsed: on, historyOpen: false });
}

// a fast-model request is one store value; when it ends it becomes a turn, kept here and by the server
const settled = new Set<number>();

export function watchFast(ctx: RequestCtx): void {
  ctx.subscribe((s, prev) => {
    if (s.fast === prev.fast || !s.fast.startedAt) return;
    // a hand-over to Claude Code is Claude Code's turn, not the fast model's
    if (s.fast.status === 'delegated') settled.add(s.fast.startedAt);
    if (s.fast.status !== 'done' && s.fast.status !== 'error') return;
    if (settled.has(s.fast.startedAt)) return;
    const turn = ctx.fastTurn(s.fast);
    if (!turn) return;
    settled.add(s.fast.startedAt);
    ctx.endTurn(turn);
    if (s.project) api.keepTurn(s.project, turn);
  });
}

/** Put back every file a Claude Code run changed, as it was before the run; files it created are removed. */
export function undoDelegateIn(id: string, ctx: RequestCtx): void {
  const d = ctx.get().delegates.find((x) => x.id === id);
  if (!d || d.undone) return;
  for (const [file, after] of Object.entries(d.after)) {
    const before = d.before[file];
    if (before === null) void ctx.deleteFile(file);
    else if (before !== undefined) ctx.edit(file, (src) => rebaseSwap(src, after, before), { actor: 'undo', summary: t('app.journal.undoClaude'), undoable: false });
  }
  ctx.update((s) => ({ delegates: s.delegates.map((x) => (x.id === id ? { ...x, undone: true } : x)) }));
}

// remember which pane is open, per kind and browser; the conversation is one setting for every kind
export function watchPanes(ctx: RequestCtx): void {
  ctx.subscribe((st, prev) => {
    if (st.kind && st.kind === prev.kind && st.pane !== prev.pane) rememberPane(st.kind, st.pane);
    if (st.chatOpen !== prev.chatOpen) rememberChat(st.chatOpen);
  });
}

/** Open or close the conversation column on the left; a window too narrow to hold it stays closed. */
export function toggleChatIn(ctx: RequestCtx): void {
  ctx.update((s) => {
    if (!s.kind) return {};
    if (s.chatOpen) return { chatOpen: false };
    // opening reads the record and may bring a new result; it is on screen from now on
    return chatFits(s.kind, s.pane) ? { chatOpen: true, chatNote: null } : {};
  });
}

/** Show a pane (a request, a link from a file chip or a comment): never closes it. */
export function openPaneIn(id: PaneId, ctx: RequestCtx): void {
  ctx.update((s) => (s.kind && KIND_PANE_IDS[s.kind].includes(id) ? { pane: id } : {}));
}

/** Open a pane, or close it when it is the one open. */
export function togglePaneIn(id: PaneId, ctx: RequestCtx): void {
  // leaving a review brings the inspector back: it is the mode that was put on top of it
  ctx.update((s) => (s.kind && KIND_PANE_IDS[s.kind].includes(id) ? { pane: s.pane === id ? (id === 'review' ? 'inspector' : null) : id } : {}));
}
