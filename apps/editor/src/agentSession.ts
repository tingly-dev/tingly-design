import { useMemo } from 'react';
import { requestsOf } from '@dc/core';
import { agentApi } from './agentApi';
import type { AgentSessionView } from './sdk/runtime';
import { answerRequest, delegateToClaude, interjectDelegate, stopRun } from './claude';
import { useStore } from './store';
import { useTurns } from './turns';

/**
 * The open project's conversation as a host's chat reads and drives it (.design/agent-host-integration.md
 * §6.5): the same state the editor's request bar, run card, conversation column and request cards draw,
 * whether the session is the server's or the host's own (`agentApi`).
 */
/** The view of the open project's conversation, for a host's chat inside `DesignProvider`. */
export function useAgentSession(): AgentSessionView {
  const turns = useTurns();
  const draft = useStore((s) => s.draft);
  const continues = useStore((s) => !!s.conversation);
  return useMemo(() => {
    const running = [...turns].reverse().find((t) => t.state === 'running') ?? null;
    const pending = running ? requestsOf(running.entries).filter((r) => !r.decision).map((r) => r.request) : [];
    return {
      turns,
      running,
      pending,
      continues,
      draft,
      setDraft: (text: string) => useStore.setState({ draft: text }),
      send: (prompt: string) => {
        const s = useStore.getState();
        const sel = s.selection;
        const file = sel && 'file' in sel ? sel.file : undefined;
        return delegateToClaude(file, sel?.kind === 'el' ? sel.tid : null, prompt);
      },
      interject: (text: string) => (running ? interjectDelegate(running.id, text) : Promise.resolve(false)),
      stop: () => stopRun(),
      respond: (requestId, decision) => (running ? answerRequest(running.id, requestId, decision) : Promise.resolve(false)),
      newSession: async () => {
        const project = useStore.getState().project;
        if (!project) return;
        await agentApi().forgetConversation(project);
        useStore.setState({ conversation: null, runHidden: true, lastRun: null });
      },
    };
  }, [turns, draft, continues]);
}
