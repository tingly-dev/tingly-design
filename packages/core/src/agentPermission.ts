/**
 * The permission mode a delegated run starts Claude Code in (`--permission-mode`,
 * .design/agent-scope.md). The run carries no rules of this product's own: as in a Tingly Box Projects
 * thread, the mode the person picks is the limit. Pure, so the Go backend runs it through Goja.
 */

/** The modes a request may ask for: Claude Code's, as Tingly Box's backend lists them. */
export const AGENT_PERMISSION_MODES = ['default', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions'] as const;
export type AgentPermissionMode = (typeof AGENT_PERMISSION_MODES)[number];

/** A run's mode when the request names none (Tingly Box's `DefaultThreadPermissionMode`). */
export const AGENT_PERMISSION_DEFAULT: AgentPermissionMode = 'auto';

/**
 * The mode a run falls back to when Claude Code cannot have the one asked for. It starts an `auto` the
 * model does not support in `default` without a word (its init message says so), which would ask before
 * every edit; Tingly Box's engine moves it to `acceptEdits`, the closest mode that does not.
 */
export const AGENT_PERMISSION_FALLBACK: Partial<Record<AgentPermissionMode, AgentPermissionMode>> = { auto: 'acceptEdits' };

/** The modes the request bar offers, in Tingly Box's order (`THREAD_PERMISSION_MODES`). */
export const AGENT_PERMISSION_CHOICES: readonly AgentPermissionMode[] = ['default', 'auto', 'bypassPermissions'];

/** The mode a request asks for, or the default when it names none or one Claude Code does not take. */
export function agentPermissionMode(asked: unknown): AgentPermissionMode {
  return (AGENT_PERMISSION_MODES as readonly unknown[]).includes(asked) ? (asked as AgentPermissionMode) : AGENT_PERMISSION_DEFAULT;
}
