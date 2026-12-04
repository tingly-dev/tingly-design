import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { locateClaude, validBaseUrl, windowsCmdLine, type AiSaved, type ClaudeLocation } from '@dc/core';
import { aiResolved } from './aiconfig';
import { logInfo, logWarn } from './log';

/**
 * Where the `claude` command is, and how to run it (.design/claude-locate.md).
 *
 * The setting wins over the environment's own; when neither answers, the command is looked for on the PATH
 * (with PATHEXT on Windows) and in the folders the installers use. The first one that answers `--version`
 * is used. A saved path that stopped working falls back, and says so, instead of being silently replaced.
 *
 * On Windows npm writes `claude.cmd`, which neither `CreateProcess` nor a bare `spawn` can start: it goes
 * through `cmd.exe` with a properly escaped command line. A `.ps1` goes through PowerShell. Multi-line text
 * never goes on that command line; the delegate passes the prompt on stdin and the system prompt in a file.
 */

export type ClaudeCommand = ClaudeLocation;

const win = (): boolean => process.platform === 'win32';
const comspec = (): string => process.env.ComSpec || process.env.COMSPEC || 'cmd.exe';
export const isBatchFile = (p: string): boolean => /\.(cmd|bat)$/i.test(p);
export const isPowerShellFile = (p: string): boolean => /\.ps1$/i.test(p);

const verbose = { timeout: 5000, encoding: 'utf8' as const, windowsHide: true };

/**
 * npm's `claude.cmd` shim runs `node`, and a GUI-started server may have a PATH without it.
 * The node running this server is known: put its folder first for the child.
 */
function nodePathEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path';
  const dir = dirname(process.execPath);
  const path = env[key] ?? '';
  if (path.toLowerCase().split(';').includes(dir.toLowerCase())) return env;
  return { ...env, [key]: path ? `${dir};${path}` : dir };
}

/** `cmd.exe /d /s /c "<escaped>"`, as one CreateProcess argument. */
const cmdShell = (path: string, args: string[]): { file: string; args: string[]; windowsVerbatimArguments: true } => ({
  file: comspec(),
  args: ['/d', '/s', '/c', `"${windowsCmdLine(path, args)}"`],
  windowsVerbatimArguments: true,
});

function runPowerShell(path: string, args: string[]) {
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path, ...args]] as const;
}

/** Whether this command runs and says its version (through the same launcher the delegate uses). */
export function probeClaude(path: string): string | null {
  try {
    const opts = win() ? { ...verbose, env: nodePathEnv(process.env) } : verbose;
    let r;
    if (win() && isBatchFile(path)) {
      const shell = cmdShell(path, ['--version']);
      r = spawnSync(shell.file, shell.args, { ...opts, windowsVerbatimArguments: true });
    } else if (win() && isPowerShellFile(path)) {
      const [file, args] = runPowerShell(path, ['--version']);
      r = spawnSync(file, args, opts);
    } else {
      r = spawnSync(path, ['--version'], opts);
    }
    if (r.status !== 0) return null;
    const out = r.stdout ?? '';
    return out.trim().split(/\r?\n/)[0] ?? '';
  } catch {
    return null;
  }
}

/** Start the command the way Windows lets it start, the same way on every call. */
export function spawnClaude(path: string, args: string[], options: SpawnOptions): ChildProcess {
  const env = win() ? nodePathEnv((options.env ?? process.env) as NodeJS.ProcessEnv) : options.env;
  if (win() && isBatchFile(path)) {
    const shell = cmdShell(path, args);
    return spawn(shell.file, shell.args, { ...options, env, windowsVerbatimArguments: true, windowsHide: true });
  }
  if (win() && isPowerShellFile(path)) {
    const [file, shellArgs] = runPowerShell(path, args);
    return spawn(file, shellArgs, { ...options, env, windowsHide: true });
  }
  return spawn(path, args, win() ? { ...options, env, windowsHide: true } : options);
}

/** What answers for this setting (a path or a name; empty means find `claude` on the PATH and in the usual folders). */
export function findClaude(configured: string, source?: 'env' | 'saved'): ClaudeCommand {
  return locateClaude({
    configured,
    configuredSource: source,
    platform: process.platform,
    env: process.env,
    home: homedir(),
    exists: (p) => {
      try {
        return statSync(p).isFile();
      } catch {
        return false;
      }
    },
    probe: probeClaude,
  });
}

let last: { configured: string; source?: 'env' | 'saved'; at: number; found: ClaudeCommand } | null = null;
/** A command that answered stays for as long as the setting is the same; one that did not is asked again after a few seconds, so installing it needs no restart. */
const RETRY_MS = 5000;

/** The command for the saved (or the host's) setting. */
export function claudeCommand(): ClaudeCommand {
  const field = aiResolved().claude.command;
  const source = field.source === 'env' ? ('env' as const) : field.source === 'saved' ? ('saved' as const) : undefined;
  if (last && last.configured === field.value && last.source === source && (last.found.path || Date.now() - last.at < RETRY_MS)) return last.found;
  const found = findClaude(field.value, source);
  last = { configured: field.value, source, at: Date.now(), found };
  logFound(found);
  return found;
}

let logged = '';
/** One line when the outcome changes: the path and how it was found, never the whole PATH or a token. */
function logFound(found: ClaudeCommand): void {
  const sig = JSON.stringify([found.path, found.source, found.stale, found.version]);
  if (sig === logged) return;
  logged = sig;
  if (found.path) logInfo('claude.locate', { path: found.path.replace(homedir(), '~'), source: found.source ?? 'path', version: found.version ?? '', ...(found.stale ? { stale: true } : {}) });
  else logWarn('claude.locate', { source: 'none', searched: 'PATH and usual install folders', ...(found.stale ? { stale: true } : {}) });
}

export interface ClaudeEndpointTest {
  ok: boolean;
  ms: number;
  /** the local sign-in was tested (the command answers), so there is no URL */
  local?: boolean;
  /** the address that was tried (never the token) */
  url?: string;
  /** what it answered, when it answered */
  status?: number;
  error?: 'noCli' | 'badUrl' | 'unreachable' | 'timeout';
}

/**
 * Whether the Claude Code connection this dialog would save answers, without spending a completion: the local
 * sign-in runs `claude --version`, an address gets one GET. Any HTTP answer means it is reachable; the status is
 * returned, so a 404 says the address is wrong rather than that the machine is offline.
 */
export async function testClaudeEndpoint(draft?: AiSaved): Promise<ClaudeEndpointTest> {
  const c = aiResolved(draft).claude;
  const t0 = Date.now();
  if (c.mode.value === 'local') {
    const found = findClaude(c.command.value);
    return found.path ? { ok: true, ms: Date.now() - t0, local: true } : { ok: false, ms: Date.now() - t0, error: 'noCli' };
  }
  const url = c.launchUrl || 'https://api.anthropic.com';
  if (!validBaseUrl(url)) return { ok: false, ms: 0, url, error: 'badUrl' };
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    // any HTTP answer means the address is reachable; the status tells a wrong path from a live gateway
    return { ok: true, ms: Date.now() - t0, url, status: res.status };
  } catch (e) {
    const timeout = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
    return { ok: false, ms: Date.now() - t0, url, error: timeout ? 'timeout' : 'unreachable' };
  }
}
