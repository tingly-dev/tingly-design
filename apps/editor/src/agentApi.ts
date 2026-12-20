import type { AgentSessionApi } from '@dc/core';
import { api } from './api';
import { hostAgentSession } from './sdk/runtime';

/**
 * The agent's conversation, one way in (.design/agent-host-integration.md §6.5): every call the editor
 * makes about the agent goes through here, to the host's own session when it brings one
 * (`DesignProvider`'s `agent.session`), else to the server's routes. A host session is the host's
 * record: the server runs nothing and writes no transcript for it.
 */
export const agentApi = (): AgentSessionApi => hostAgentSession() ?? api;
