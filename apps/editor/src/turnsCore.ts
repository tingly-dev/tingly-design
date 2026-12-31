import type { Turn } from '@dc/core';
import type { DelegateState } from './store/agent';

/**
 * The conversation as the panel reads it: the turns the server kept, with the runs of this
 * session on top of them (a live run knows more than the record of it, and the record
 * knows more than a page that was just opened). See .design/chat-panel.md.
 * The pure half lives here so the store can read it without importing `turns.ts` (whose hook reads the store).
 */

/** A Claude Code run as a turn. */
export function turnOfDelegate(d: DelegateState): Turn {
  return {
    id: d.id,
    agent: 'claude',
    prompt: d.prompt,
    source: d.source ?? 'editor',
    state: d.state === 'start' || d.state === 'progress' ? 'running' : d.state,
    continued: !!d.continued,
    startedAt: d.startedAt,
    ...(d.endedAt ? { endedAt: d.endedAt } : {}),
    entries: d.entries,
    ...(d.result ? { answer: d.result } : {}),
    ...(d.verification ? { verification: d.verification } : {}),
    files: d.files,
  };
}

/** Stored turns, replaced by the live ones with the same id, oldest first. */
export function mergeTurns(stored: Turn[], delegates: DelegateState[]): Turn[] {
  const byId = new Map(stored.map((t) => [t.id, t]));
  const live = delegates.map(turnOfDelegate);
  for (const t of live) {
    if (!t) continue;
    const kept = byId.get(t.id);
    // a page opened mid-run hears the rest of the run, not what came before it (the record it read has that)
    const whole = t.entries.some((e) => e.id === `turn:${t.id}`);
    byId.set(t.id, kept && !whole ? { ...t, entries: [...kept.entries, ...t.entries], files: [...new Set([...kept.files, ...t.files])] } : t);
  }
  return [...byId.values()].sort((a, b) => a.startedAt - b.startedAt);
}
