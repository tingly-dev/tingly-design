import { changeScope, followUpFor, isStream, mergeChange, type ConfigChange } from '@dc/core';
import type { StoreApi } from 'zustand';
import type { AgentState } from './agent';
import { writePref } from '../local';

export function requestActions(set: StoreApi<AgentState>['setState']) {
  /** A setting changed by hand: Claude Code hears of it with the next request, and the bar offers a follow-up when the change is worth one. */
  function recordChange(change: ConfigChange, offer = true): void {
    set((s) => {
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
  function forgetChange(scope: string): void {
    set((s) => ({ changes: s.changes.filter((c) => changeScope(c) !== scope), followUp: s.followUp && changeScope(s.followUp) === scope ? null : s.followUp }));
  }

  function dismissFollowUp(): void {
    set({ followUp: null });
  }

  function setBarCollapsed(on: boolean): void {
    writePref('dc.barCollapsed', on ? '1' : '0');
    set({ barCollapsed: on, historyOpen: false });
  }

  return { recordChange, forgetChange, dismissFollowUp, setBarCollapsed };
}
