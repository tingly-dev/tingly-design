import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { BOX_KEY_FIELD, KEY_FIELDS, TINGLY_BOX_URL, cleanUrl, migrateSaved, resolveAi, sanitizeSaved, type AiEnv, type AiResolved, type AiSaved, type KeyFrom } from '@dc/core';
import { CONFIG_FILE } from './layout';

/**
 * The server's side of the AI settings (.design/ai-settings.md): reads the environment and the saved
 * file, hands out the model client and the environment for `claude`, and keeps the key to itself.
 * The logic of which value wins is in packages/core/src/aiConfig.ts.
 */

const FILE = CONFIG_FILE;

const env = (): AiEnv => ({
  baseUrl: process.env.ANTHROPIC_BASE_URL,
  key: process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY,
  claudeBaseUrl: process.env.DC_CLAUDE_BASE_URL,
  claudeKey: process.env.DC_CLAUDE_API_KEY || process.env.DC_CLAUDE_AUTH_TOKEN,
  claudeModel: process.env.DC_DELEGATE_MODEL,
  claudeCommand: process.env.DC_CLAUDE_COMMAND || process.env.DC_CLAUDE_BIN,
  imageBaseUrl: process.env.DC_IMAGE_BASE_URL,
  imageKey: process.env.DC_IMAGE_API_KEY,
  imageModel: process.env.DC_IMAGE_MODEL,
  imageEnabled: process.env.DC_IMAGE_ENABLED,
});

let saved: AiSaved | null = null;

async function loadSaved(): Promise<AiSaved> {
  if (saved) return saved;
  try {
    // a file the first dialog wrote (one shared connection) is read as three cards; it is rewritten on the next save
    saved = migrateSaved(JSON.parse(await readFile(FILE, 'utf8')));
  } catch {
    saved = {};
  }
  return saved;
}
await loadSaved();

type KeyField = (typeof KEY_FIELDS)[number];
/** The address each saved key was given for (the Tingly Box token has Box's own, fixed). */
const KEY_ADDRESS: Record<KeyField, 'claudeBaseUrl' | 'imageBaseUrl' | null> = { claudeBoxKey: null, claudeKey: 'claudeBaseUrl', imageKey: 'imageBaseUrl' };
/** A saved key stays only while its card still points at the address it was saved for: another address gets no key it was not given for. */
const keptKey = (f: KeyField, next: AiSaved): string => {
  const a = KEY_ADDRESS[f];
  return saved?.[f] && (!a || cleanUrl(saved[a]) === cleanUrl(next[a])) ? saved[f]! : '';
};

/** A draft is the dialog's whole state (a blank field is a default), so only the keys it does not carry come from the saved file. */
export const aiResolved = (draft?: AiSaved): AiResolved =>
  resolveAi(env(), draft ? { ...Object.fromEntries(KEY_FIELDS.filter((f) => keptKey(f, draft)).map((f) => [f, keptKey(f, draft)])), ...draft } : { ...saved });

/** A draft with the tokens its `keyFrom` hands over: a card takes another card's token (typed in the dialog, or already saved). */
export function withKeyFrom(draft: AiSaved, keyFrom: KeyFrom = {}): AiSaved {
  const out = { ...draft };
  const held = (f: KeyField) => draft[f] || saved?.[f] || '';
  for (const [to, from] of Object.entries(keyFrom) as [keyof KeyFrom, NonNullable<KeyFrom[keyof KeyFrom]>][]) {
    if (to === from || !BOX_KEY_FIELD[to] || !BOX_KEY_FIELD[from]) continue;
    const key = held(BOX_KEY_FIELD[from]);
    if (key) out[BOX_KEY_FIELD[to]] = key;
  }
  return out;
}

/** The host's key stands in for a custom Claude Code address's, as `ANTHROPIC_*` always did. */
const hostKey = (): string => (env().key ?? '').trim();
const secret = (field: KeyField, draft?: AiSaved): string => (draft ? draft[field] || keptKey(field, draft) : saved?.[field]) || '';

/** Write the file (the keys are in it: only the owner reads it) and make the next request read the new settings. */
async function persist(next: AiSaved): Promise<void> {
  saved = next;
  await mkdir(dirname(FILE), { recursive: true });
  const tmp = `${FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  await rename(tmp, FILE);
}

/** `reset` forgets every saved value, tokens too; otherwise a token the save does not carry is kept (the dialog never reads one back). */
export async function saveAi(next: AiSaved, opts: { reset?: boolean; keyFrom?: KeyFrom } = {}): Promise<void> {
  const clean = sanitizeSaved(withKeyFrom(next, opts.keyFrom));
  if (!opts.reset) for (const f of KEY_FIELDS) if (!clean[f] && keptKey(f, clean)) clean[f] = keptKey(f, clean);
  await persist(clean);
}

/** The fields the Claude Code card owns; "Restore default" forgets them so the host's environment (or the resolved default) applies again. */
const CLAUDE_FIELDS = ['claudeMode', 'claudeBaseUrl', 'claudeKey', 'claudeBoxKey', 'claudeBoxModel', 'claudeProfile', 'claudeModel'] as const;

/** Forget the Claude Code connection and let it resolve again: the command, which belongs to this machine, stays. */
export async function resetClaude(): Promise<void> {
  const next: AiSaved = { ...saved };
  for (const f of CLAUDE_FIELDS) delete next[f];
  await persist(next);
}

/** Where image requests go (an OpenAI-compatible base URL), with which key and model; null while image generation is off. */
export function imageEndpoint(draft?: AiSaved): { baseUrl: string; key: string; model: string } | null {
  const r = aiResolved(draft).image;
  if (!r.active) return null;
  // a host that fixed Tingly Box as its gateway lends that one token to Box's image address
  const key = (env().imageKey ?? '').trim() || secret('imageKey', draft) || (r.key.source === 'env' ? hostKey() : '');
  return { baseUrl: r.baseUrl.value, key, model: r.model.value };
}

/** The key a host gave for Claude Code itself (`DC_CLAUDE_API_KEY` / `DC_CLAUDE_AUTH_TOKEN`). */
const claudeEnvKey = (): string => (process.env.DC_CLAUDE_API_KEY || process.env.DC_CLAUDE_AUTH_TOKEN || '').trim();

/** What `claude` is started with, by the tab chosen: its own sign-in leaves the environment alone, the others point it at an address with a key. */
export function claudeLaunch(): { env: Record<string, string>; unset: string[]; model: string } {
  const c = aiResolved().claude;
  // a model the host named is passed on even to the sign-in; the tabs' own defaults only make sense through their connection
  const model = c.mode.value === 'local' ? (c.model.source === 'env' ? c.model.value : '') : c.model.value;
  // the sign-in is the claude command's own: a key or address in this server's environment must not take its place
  if (c.mode.value === 'local') return { env: {}, unset: ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'], model };
  const out: Record<string, string> = {};
  if (c.launchUrl) out.ANTHROPIC_BASE_URL = c.launchUrl;
  const key =
    c.mode.value === 'box'
      ? secret('claudeBoxKey') || (c.box.key.source === 'env' ? hostKey() : '')
      : c.custom.key.source === 'env'
        ? // a key Claude Code only has under its own name still has to reach it as the token Claude Code reads
          claudeEnvKey()
        : secret('claudeKey');
  // the default endpoint takes an API key; a gateway takes the token header. A host's own variables are already in the environment.
  if (key) out[c.launchUrl ? 'ANTHROPIC_AUTH_TOKEN' : 'ANTHROPIC_API_KEY'] = key;
  // what the tab does not set is not left to the environment either: its own token, not a host's key meant for another address
  const own = c.mode.value === 'box' || (c.mode.source !== 'env' && c.custom.key.source !== 'env');
  const unset = own ? ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY'].filter((k) => !(k in out)) : [];
  return { env: out, unset, model };
}

export async function boxReachable(): Promise<boolean> {
  try {
    await fetch(TINGLY_BOX_URL, { signal: AbortSignal.timeout(800) });
    return true;
  } catch {
    return false;
  }
}
