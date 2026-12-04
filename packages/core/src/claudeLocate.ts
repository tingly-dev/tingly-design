/**
 * Where the `claude` command is, on any platform (.design/claude-locate.md).
 *
 * The resolution is pure: the platform, the environment, the home folder, "does this file exist" and
 * "does this command answer --version" are all given by the caller, so every win32 branch is covered by
 * unit tests on Linux. The server supplies the real ones (apps/server/src/claudeBin.ts).
 *
 * Order: the explicit setting (the environment's, else the saved one) -> PATH (with PATHEXT on Windows)
 * -> the folders the installers use. The first command that answers `--version` wins; an explicit setting
 * that no longer answers falls back, but says so (`stale`) instead of being overwritten.
 */

export type ClaudeFoundSource = 'env' | 'saved' | 'path' | 'common';

export interface ClaudeLocation {
  /** the absolute command to run; null when nothing answered */
  path: string | null;
  /** its `--version` line, when it answered */
  version?: string;
  /** where the answer came from: an explicit setting, the PATH, or a usual install folder */
  source?: ClaudeFoundSource;
  /** an explicit setting was tried and did not answer; `path` (if any) is the fallback */
  stale?: string;
}

export interface ClaudeLocateInput {
  /** the explicit setting: the environment's, else the saved one; empty means none */
  configured?: string;
  /** where `configured` came from, for `source` */
  configuredSource?: 'env' | 'saved';
  /** `process.platform` */
  platform: string;
  /** `process.env` */
  env: Record<string, string | undefined>;
  /** the person's home folder */
  home: string;
  /** whether a path is a file */
  exists: (path: string) => boolean;
  /** run `<path> --version`: its first line, or null when the command does not answer */
  probe: (path: string) => string | null;
}

const WIN = 'win32';
const DEFAULT_PATHEXT = ['.COM', '.EXE', '.BAT', '.CMD'];

const sepOf = (platform: string): string => (platform === WIN ? '\\' : '/');

/** Join path parts for a platform (no Node `path` here: core runs in the browser too). */
export function joinPath(platform: string, ...parts: string[]): string {
  const sep = sepOf(platform);
  let out = '';
  for (const raw of parts) {
    if (!raw) continue;
    if (!out) {
      out = raw.replace(/[\\/]+$/, '');
      // a bare root (`/`) keeps its separator; a drive root (`C:\`) becomes `C:` and the next part adds it back
      if (!out && /^[\\/]+$/.test(raw)) out = sep;
      continue;
    }
    const part = raw.replace(/^[\\/]+/, '').replace(/[\\/]+$/, '');
    if (!part) continue;
    out = out === sep ? sep + part : out + sep + part;
  }
  return out;
}

/** An environment variable, case-insensitively on Windows (PATH is `Path` there as often as `PATH`). */
function envOf(platform: string, env: Record<string, string | undefined>, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  if (platform !== WIN) return undefined;
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() === lower) return v;
  return undefined;
}

/** `~`, `%VAR%` and `$VAR` / `${VAR}` in a path a person typed; surrounding quotes are dropped. */
export function expandClaudePath(platform: string, value: string, env: Record<string, string | undefined>, home: string): string {
  let s = value.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1).trim();
  if (s === '~') s = home;
  else if (s.startsWith('~/') || (platform === WIN && s.startsWith('~\\'))) s = joinPath(platform, home, s.slice(2));
  if (platform === WIN) s = s.replace(/%([^%]+)%/g, (whole, name: string) => envOf(platform, env, name) ?? whole);
  s = s.replace(/\$(\w+)|\$\{([^}]+)\}/g, (whole, plain: string | undefined, braced: string | undefined) => envOf(platform, env, plain ?? braced ?? '') ?? whole);
  return s;
}

/** The extensions a command name may carry on this platform, most executable first. */
export function executableSuffixes(platform: string, env: Record<string, string | undefined>): string[] {
  if (platform !== WIN) return [''];
  const raw = envOf(platform, env, 'PATHEXT');
  const list = (raw ?? DEFAULT_PATHEXT.join(';'))
    .split(';')
    .map((e) => e.trim())
    .filter(Boolean);
  return list.length ? list : DEFAULT_PATHEXT;
}

/** A configured command as files to try: itself when it already has an extension, else itself with each suffix. */
function variantsOf(platform: string, env: Record<string, string | undefined>, base: string): string[] {
  if (platform !== WIN) return [base];
  if (/\.[a-z0-9]+$/i.test(base)) return [base];
  return executableSuffixes(platform, env).map((ext) => base + ext);
}

/** The folders the installers use, most likely first (.design/claude-locate.md §2.2). */
export function commonClaudeDirs(platform: string, env: Record<string, string | undefined>, home: string): string[] {
  const e = (name: string) => envOf(platform, env, name);
  const user = e('USERPROFILE') || home;
  if (platform === WIN) {
    // a host may start the server with a trimmed environment: the usual location is still the usual location
    const appData = e('APPDATA') || joinPath(platform, user, 'AppData', 'Roaming');
    const local = e('LOCALAPPDATA') || joinPath(platform, user, 'AppData', 'Local');
    const programData = e('ProgramData');
    const programFiles = e('ProgramFiles');
    return [
      joinPath(platform, user, '.local', 'bin'),
      appData ? joinPath(platform, appData, 'npm') : '',
      local ? joinPath(platform, local, 'npm') : '',
      joinPath(platform, user, '.claude', 'local'),
      joinPath(platform, user, '.claude', 'bin'),
      local ? joinPath(platform, local, 'pnpm') : '',
      appData ? joinPath(platform, appData, 'pnpm') : '',
      local ? joinPath(platform, local, 'Yarn', 'bin') : '',
      local ? joinPath(platform, local, 'Volta', 'bin') : '',
      joinPath(platform, user, '.bun', 'bin'),
      joinPath(platform, user, 'scoop', 'shims'),
      local ? joinPath(platform, local, 'Programs', 'claude') : '',
      local ? joinPath(platform, local, 'Programs', 'claude-code') : '',
      programFiles ? joinPath(platform, programFiles, 'Claude') : '',
      programData ? joinPath(platform, programData, 'chocolatey', 'bin') : '',
    ].filter(Boolean);
  }
  return [
    joinPath(platform, home, '.local', 'bin'),
    joinPath(platform, home, '.claude', 'local'),
    joinPath(platform, home, '.claude', 'bin'),
    joinPath(platform, home, '.bun', 'bin'),
    '/usr/local/bin',
    ...(platform === 'darwin' ? ['/opt/homebrew/bin'] : []),
  ].filter(Boolean);
}

/** Every place the automatic search looks, in order, with where each came from. */
export function claudeCandidates(input: Pick<ClaudeLocateInput, 'platform' | 'env' | 'home'>): { path: string; source: 'path' | 'common' }[] {
  const { platform, env, home } = input;
  const out: { path: string; source: 'path' | 'common' }[] = [];
  const dirs = (envOf(platform, env, 'PATH') ?? '')
    .split(platform === WIN ? ';' : ':')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  for (const dir of dirs) for (const file of variantsOf(platform, env, 'claude')) out.push({ path: joinPath(platform, dir, file), source: 'path' });
  for (const dir of commonClaudeDirs(platform, env, home)) for (const file of variantsOf(platform, env, 'claude')) out.push({ path: joinPath(platform, dir, file), source: 'common' });
  return uniqueBy(platform, out, (c) => c.path);
}

function uniqueBy<T>(platform: string, list: T[], pathOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of list) {
    const key = platform === WIN ? pathOf(item).toLowerCase() : pathOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function firstAnswer(input: ClaudeLocateInput, paths: string[]): { path: string; version: string } | null {
  for (const path of paths) {
    if (!input.exists(path)) continue;
    const version = input.probe(path);
    if (version !== null) return { path, version: version.trim() };
  }
  return null;
}

export function locateClaude(input: ClaudeLocateInput): ClaudeLocation {
  const { platform, env } = input;
  const auto = claudeCandidates(input);
  const configured = (input.configured ?? '').trim();
  if (configured) {
    const value = expandClaudePath(platform, configured, env, input.home);
    const pathLike = /[\\/]/.test(value) || (platform === WIN && /^[a-z]:/i.test(value)) || value.startsWith('~');
    const explicit = pathLike ? variantsOf(platform, env, value) : pathCandidates(platform, env, value);
    const answer = firstAnswer(input, uniqueBy(platform, [...explicit, ...auto.map((c) => c.path)], (p) => p));
    if (answer) {
      // An explicit path that answered is the setting; one found in the fallback is not, and is reported stale.
      const own = explicit.includes(answer.path);
      return own
        ? { path: answer.path, version: answer.version, source: input.configuredSource ?? 'saved' }
        : { path: answer.path, version: answer.version, source: auto.find((c) => c.path === answer.path)?.source ?? 'path', stale: configured };
    }
    return { path: null, stale: configured };
  }
  const answer = firstAnswer(input, auto.map((c) => c.path));
  if (!answer) return { path: null };
  return { path: answer.path, version: answer.version, source: auto.find((c) => c.path === answer.path)?.source ?? 'path' };
}

/** The PATH folders, for one command name (used for an explicit bare name). */
function pathCandidates(platform: string, env: Record<string, string | undefined>, name: string): string[] {
  const dirs = (envOf(platform, env, 'PATH') ?? '')
    .split(platform === WIN ? ';' : ':')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  return dirs.flatMap((dir) => variantsOf(platform, env, joinPath(platform, dir, name)));
}
