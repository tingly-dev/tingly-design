/**
 * The connection a delegated run is given when this product chooses it (.design/agent-scope.md). A run
 * loads the person's own Claude Code settings like any session, and their `settings.json` `env` wins
 * over the process environment, so a gateway or key chosen in the AI settings dialog would lose to an
 * address they set there. Passed with `--settings`, which wins over the settings files, it holds.
 * Pure: the backend writes the file.
 */

/** Variables that choose where requests go and who they are from, or switch to a cloud provider. */
const CONNECTION_ENV = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'];

/**
 * The `--settings` object for a run whose connection is chosen here (`own`), or null when it is left to
 * the person's own sign-in and settings. Every connection variable the run does not set is set empty, so
 * none of the person's (a gateway, a cloud provider) reaches it.
 */
export function connectionSettings(launch: { env: Record<string, string>; own: boolean }): { env: Record<string, string> } | null {
  if (!launch.own) return null;
  return { env: { ...Object.fromEntries(CONNECTION_ENV.map((k) => [k, ''])), ...launch.env } };
}
