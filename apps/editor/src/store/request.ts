import { changeScope, followUpFor, isStream, mergeChange, type ConfigChange, type ProjectKind, type Turn } from '@dc/core';
import { api } from '../api';
import { writePref } from '../local';
/**
 * The request bar and conversation, and the shell around them: settings changed by hand and the
 * follow-up they offer, the bar folded, undoing a Claude Code run, and the conversation / right-pane
 * toggles with what is remembered. The store supplies reads,
 * writes, its subscriptions and the turn action as `RequestCtx`, so this module imports no
 * module that comes back to `store.ts`; the timing stays exactly where it was.
 */

/** The fields these actions read; the store's State satisfies it. */
export interface RequestState {
  changes: ConfigChange[];
  followUp: ConfigChange | null;
  project: string | null;
  delegates: RequestDelegate[];
  kind: ProjectKind | null;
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
  endTurn(turn: Turn): void;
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
