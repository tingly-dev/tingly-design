/**
 * What a delegated run still takes from the person's own Claude Code `settings.json`
 * (.design/agent-scope.md). The run loads no setting source (`--setting-sources ""`), so that no
 * permission rule or hook of anyone's widens its file boundary; the connection the person set up there
 * is handed back explicitly: environment variables, the model and the commands that produce
 * credentials. Nothing else is read out of the file. Pure: the backend reads the file and applies this.
 */

/** Settings that only say how to get a credential: passed on with `--settings`. */
const CREDENTIAL_SETTINGS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh'];

/** Variables that choose where requests go and who they are from: the run's own connection replaces them. */
const CONNECTION_ENV = /^(ANTHROPIC_(BASE_URL|AUTH_TOKEN|API_KEY|CUSTOM_HEADERS|(BEDROCK|VERTEX|FOUNDRY)_.*)|CLAUDE_CODE_(USE|SKIP)_(BEDROCK|VERTEX|FOUNDRY)(_AUTH)?|CLAUDE_CODE_OAUTH_TOKEN)$/;

export interface UserClaudeCarry {
  env: Record<string, string>;
  /** the model the file names, or '' */
  model: string;
  /** the `--settings` object, or null when there is nothing to pass */
  settings: Record<string, string> | null;
}

/**
 * `text` is the file's content. `ownConnection` says the run brings its own address and key, so the
 * file's are left out, with the commands that would produce another credential.
 */
export function userClaudeCarry(text: string, ownConnection: boolean): UserClaudeCarry {
  const none: UserClaudeCarry = { env: {}, model: '', settings: null };
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return none;
  }
  if (!file || typeof file !== 'object') return none;
  const o = file as Record<string, unknown>;
  const env: Record<string, string> = {};
  if (o.env && typeof o.env === 'object') {
    for (const [k, v] of Object.entries(o.env)) {
      if (ownConnection && CONNECTION_ENV.test(k)) continue;
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') env[k] = String(v);
    }
  }
  const settings: Record<string, string> = {};
  if (!ownConnection) for (const k of CREDENTIAL_SETTINGS) if (typeof o[k] === 'string' && o[k]) settings[k] = o[k] as string;
  return { env, model: typeof o.model === 'string' ? o.model : '', settings: Object.keys(settings).length ? settings : null };
}
