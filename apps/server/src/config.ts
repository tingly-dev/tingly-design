import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrateSaved, sanitizeSaved, type AiSaved } from '@dc/core';
import { CONFIG_FILE, LEGACY_AI_FILE } from './paths';

/**
 * The one configuration file (`DC_CONFIG`): every setting the server used to read from
 * its own environment variable lives here now (`.design/config-env.md`). Only the launch
 * contract stays in the environment: `DC_CONFIG`, `DC_ROOT`, `PORT`, `DC_HOST`,
 * `DC_BASE_PATH`, `DC_EXIT_WITH_STDIN`, `DC_PROJECTS`, and the model keys a deployment
 * injects (`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`, `DC_CLAUDE_API_KEY`,
 * `DC_IMAGE_API_KEY`); those are resolved here with the environment winning over the file.
 *
 * The file is read once at start-up. The AI settings dialog writes only the `ai` section,
 * keeping every other section. A flat `ai.json` from an earlier version is migrated once
 * into `ai` and rewritten; after that the old shape is never read again.
 */

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'silent';
export type LogFormat = 'text' | 'json';

/** Today's saved AI settings, plus the host's default model for every Claude Code tab. */
export interface ConfigAi extends AiSaved {
  /** the model `claude` is given when the active tab has none (`DC_DELEGATE_MODEL` used to do this) */
  delegateModel?: string;
}

export interface Config {
  version: 1;
  editor: {
    /** a preset name, inline JSON, or a path to a `.json` file (read at start-up) */
    theme?: unknown;
    /** `en`, `zh`, or a tag such as `zh-CN` */
    lang?: string;
  };
  server: {
    links: boolean;
    frameAncestors: string;
    /** launch defaults; `PORT` / `DC_HOST` / `DC_BASE_PATH` / `DC_EXIT_WITH_STDIN` win */
    port?: number;
    host: string;
    basePath: string;
    exitWithStdin: boolean;
  };
  log: {
    level?: LogLevel;
    format?: LogFormat;
  };
  tools: {
    chrome?: string;
    chromeSandbox: boolean;
    /** flags added to every Chrome launch (`--chrome-arg` is the command line's way, this the file's) */
    chromeArgs?: string[];
    ffmpeg?: string;
    /** a folder holding the score sound bank (`score-bank.sf3`, and `score-piano.sf3` for the piano); when set, the only place looked in (`scoreBank.ts`) */
    scoreBank?: string;
  };
  versions: {
    everyMs?: number;
    debounceMs?: number;
    keep?: number;
    days?: number;
  };
  ai: ConfigAi;
  /** Features in trial, off unless named here (`experimental.score`) or in `DC_EXPERIMENTAL` (`.design/music-score.md` §12). */
  experimental: { score: boolean };
}

const LEVELS: readonly LogLevel[] = ['error', 'warn', 'info', 'debug', 'silent'];
const FORMATS: readonly LogFormat[] = ['text', 'json'];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);

const DEFAULT_CONFIG: Config = {
  version: 1,
  editor: {},
  server: { links: true, frameAncestors: '', host: '127.0.0.1', basePath: '', exitWithStdin: false },
  log: {},
  tools: { chromeSandbox: true },
  versions: {},
  ai: {},
  experimental: { score: false },
};

export interface LoadedConfig {
  config: Config;
  /** the file's own top-level object, when it was read as a new-shape config; a save merges into this, never into {@link config} */
  raw?: Record<string, unknown>;
  warnings: string[];
  /** the file was a flat `ai.json` (or the older shared connection) and was read as `ai` */
  legacy: boolean;
}

/** The config a first start writes: small enough to read, with one section to discover the rest. */
const newFile = (): Config => ({ ...DEFAULT_CONFIG, server: { ...DEFAULT_CONFIG.server }, tools: { ...DEFAULT_CONFIG.tools }, ai: {}, experimental: { ...DEFAULT_CONFIG.experimental } });

function basePathOf(value: unknown): string {
  const raw = process.env.DC_BASE_PATH !== undefined ? process.env.DC_BASE_PATH : typeof value === 'string' ? value : '';
  const v = raw.trim().replace(/\/+$/, '');
  if (!v) return '';
  if (!/^(\/[A-Za-z0-9._~-]+)+$/.test(v)) throw new Error(`DC_BASE_PATH / server.basePath must look like /design, got ${JSON.stringify(raw)}`);
  return v;
}

function frameAncestorsOf(value: unknown): string {
  const v = typeof value === 'string' ? value.trim() : '';
  if (/[\r\n]/.test(v)) throw new Error('server.frameAncestors must be a single line');
  return v;
}

function exitWithStdinOf(value: unknown): boolean {
  if (process.env.DC_EXIT_WITH_STDIN !== undefined) return process.env.DC_EXIT_WITH_STDIN === '1';
  return bool(value) ?? false;
}

function portOf(value: unknown): number | undefined {
  if (process.env.PORT !== undefined) {
    const n = Number(process.env.PORT);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  return num(value);
}

function langOf(value: unknown): string | undefined {
  return text(value);
}

function aiOf(raw: unknown, warnings: string[], legacy: boolean): ConfigAi {
  const ai = (legacy ? migrateSaved(raw) : sanitizeSaved(raw)) as ConfigAi;
  const dm = text(isObject(raw) ? raw.delegateModel : undefined);
  if (dm && !/[\r\n]/.test(dm)) ai.delegateModel = dm;
  return ai;
}

/**
 * The server section: the launch-contract environment wins over the file, which wins over
 * the built-in default. Used both for a file that was read and for a start with no file.
 */
function serverOf(file: Record<string, unknown>): Config['server'] {
  return {
    links: bool(file.links) ?? true,
    frameAncestors: frameAncestorsOf(file.frameAncestors),
    port: portOf(file.port),
    host: process.env.DC_HOST?.trim() || text(file.host) || '127.0.0.1',
    basePath: basePathOf(file.basePath),
    exitWithStdin: exitWithStdinOf(file.exitWithStdin),
  };
}

/** Trial features: the file's `experimental` section, or `DC_EXPERIMENTAL=score,…` in the environment (either turns one on). */
function experimentalOf(file: Record<string, unknown>): Config['experimental'] {
  const named = (process.env.DC_EXPERIMENTAL ?? '').split(',').map((x) => x.trim().toLowerCase());
  return { score: bool(file.score) === true || named.includes('score') };
}

/** No file to read: the defaults, with the launch-contract environment applied. */
function envDefaults(): Config {
  return { ...newFile(), server: serverOf({}), experimental: experimentalOf({}) };
}

/** Read any shape into the typed config; the environment wins for the launch-contract fields. */
export function normalizeConfig(raw: unknown, warnings: string[] = []): { config: Config; legacy: boolean } {
  const o = isObject(raw) ? raw : {};
  const legacy = !('version' in o) && !['editor', 'server', 'log', 'tools', 'versions', 'ai'].some((k) => k in o);
  if (legacy) warnings.push('config.legacy: read a flat ai.json as the ai section; it is rewritten on the next start');
  const editor = isObject(o.editor) ? o.editor : {};
  const log = isObject(o.log) ? o.log : {};
  const tools = isObject(o.tools) ? o.tools : {};
  const versions = isObject(o.versions) ? o.versions : {};
  const aiRaw = legacy ? o : isObject(o.ai) ? o.ai : {};
  const level = text(log.level) as LogLevel | undefined;
  const format = text(log.format) as LogFormat | undefined;
  const config: Config = {
    version: 1,
    editor: { theme: editor.theme, lang: langOf(editor.lang) },
    server: serverOf(isObject(o.server) ? o.server : {}),
    log: {
      level: level && LEVELS.includes(level) ? level : undefined,
      format: format && FORMATS.includes(format) ? format : undefined,
    },
    tools: {
      chrome: text(tools.chrome),
      chromeSandbox: bool(tools.chromeSandbox) ?? true,
      // only when there is something to pass: a file without flags keeps the shape it had
      ...(Array.isArray(tools.chromeArgs) && tools.chromeArgs.some((a) => typeof a === 'string' && a.trim())
        ? { chromeArgs: tools.chromeArgs.filter((a): a is string => typeof a === 'string').map((a) => a.trim()).filter((a) => a && !/[\r\n\0]/.test(a)).slice(0, 64) }
        : {}),
      ffmpeg: text(tools.ffmpeg),
      scoreBank: text(tools.scoreBank),
    },
    versions: {
      everyMs: num(versions.everyMs),
      debounceMs: num(versions.debounceMs),
      keep: num(versions.keep),
      days: num(versions.days),
    },
    ai: aiOf(aiRaw, warnings, legacy),
    experimental: experimentalOf(isObject(o.experimental) ? o.experimental : {}),
  };
  return { config, legacy };
}

function readJson(file: string): { raw?: unknown; error?: string } {
  try {
    return { raw: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/**
 * Read the config (never writing). A missing file falls back to a legacy `ai.json` if one
 * is there, otherwise to the defaults; a malformed file is reported and the defaults are used.
 */
export function loadConfig(file: string = CONFIG_FILE, legacyFile: string = LEGACY_AI_FILE): LoadedConfig {
  const warnings: string[] = [];
  if (existsSync(file)) {
    const { raw, error } = readJson(file);
    if (error) {
      warnings.push(`config.unreadable: ${file}: ${error}`);
      return { config: envDefaults(), warnings, legacy: false };
    }
    const { config, legacy } = normalizeConfig(raw, warnings);
    return { config, raw: legacy ? undefined : isObject(raw) ? raw : undefined, warnings, legacy };
  }
  if (legacyFile !== file && existsSync(legacyFile)) {
    const { raw, error } = readJson(legacyFile);
    if (!error) {
      warnings.push(`config.migrated: ${legacyFile} → ${file} (ai section)`);
      return { ...normalizeConfig(raw, warnings), warnings, legacy: true };
    }
    warnings.push(`config.unreadable: ${legacyFile}: ${error}`);
  }
  return { config: envDefaults(), warnings, legacy: false };
}

/** Write the whole file atomically, owner-only (it can hold keys). */
export function writeConfig(file: string, config: Config): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * First start: write a default config, or rewrite a legacy flat `ai.json` as the new shape.
 * Best effort — a read-only folder keeps serving with the defaults and says why.
 */
export function ensureConfigFile(file: string = CONFIG_FILE, legacyFile: string = LEGACY_AI_FILE): { written: boolean; warnings: string[] } {
  const warnings: string[] = [];
  if (existsSync(file)) {
    const { raw, error } = readJson(file);
    if (error) {
      warnings.push(`config.unreadable: ${file}: ${error}`);
      return { written: false, warnings };
    }
    const { config, legacy } = normalizeConfig(raw, warnings);
    if (!legacy) return { written: false, warnings };
    try {
      // a flat ai.json only holds AI settings; write the built-in sections, never this run's environment
      writeConfig(file, { ...newFile(), ai: config.ai });
      return { written: true, warnings };
    } catch (e) {
      warnings.push(`config.unwritable: ${file}: ${(e as Error).message}`);
      return { written: false, warnings };
    }
  }
  const fromLegacy = legacyFile !== file && existsSync(legacyFile) ? readJson(legacyFile) : null;
  if (fromLegacy && !fromLegacy.error) {
    try {
      const { config } = normalizeConfig(fromLegacy.raw, warnings);
      writeConfig(file, { ...newFile(), ai: config.ai });
      warnings.push(`config.migrated: ${legacyFile} → ${file} (ai section)`);
      return { written: true, warnings };
    } catch (e) {
      warnings.push(`config.unwritable: ${file}: ${(e as Error).message}`);
      return { written: false, warnings };
    }
  }
  try {
    writeConfig(file, newFile());
    return { written: true, warnings };
  } catch (e) {
    warnings.push(`config.unwritable: ${file}: ${(e as Error).message}`);
    return { written: false, warnings };
  }
}

const loaded = loadConfig();

/** The resolved config for this process. */
export const CONFIG = loaded.config;
/** The file as it was read, so a save can keep its other sections verbatim (no runtime environment). */
const FILE_RAW = loaded.raw;
/** What the loader found odd (an unreadable file, a legacy shape); the server logs these once it has a log. */
export const CONFIG_WARNINGS = loaded.warnings;

/**
 * The AI dialog's save: replace the `ai` section. Every other section is written exactly as the
 * file had it — the launch contract's environment applied to this process is never saved, so a
 * value such as `DC_HOST=0.0.0.0` does not survive the next start.
 */
export function saveAiSection(ai: ConfigAi): void {
  CONFIG.ai = ai;
  const base = (FILE_RAW ?? newFile()) as Config;
  writeConfig(CONFIG_FILE, { ...base, version: 1, ai });
}

export { CONFIG_FILE, LEGACY_AI_FILE };

/** The `tools` settings a launch needs, read from the file as it is now. */
export interface ToolsConfig {
  chrome?: string;
  chromeArgs: string[];
  chromeSandbox: boolean;
}

/**
 * Read the `tools` section without the rest of the config: Chrome can be pointed somewhere
 * while the server runs, and the next probe should see it (the full config is read once at start).
 */
export function readToolsConfig(file: string = CONFIG_FILE): ToolsConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { chromeArgs: [], chromeSandbox: true };
  }
  const tools = isObject(raw) && isObject(raw.tools) ? raw.tools : {};
  const chrome = text(tools.chrome);
  const args = Array.isArray(tools.chromeArgs) ? tools.chromeArgs.filter((a): a is string => typeof a === 'string').map((a) => a.trim()).filter((a) => a && !/[\r\n\0]/.test(a)).slice(0, 64) : [];
  return {
    ...(chrome && !/[\r\n\0]/.test(chrome) ? { chrome } : {}),
    chromeArgs: args,
    chromeSandbox: bool(tools.chromeSandbox) ?? true,
  };
}

let toolsRead: { version: string; value: ToolsConfig } | null = null;

/** `readToolsConfig`, kept until the file changes. */
export function toolsConfig(file: string = CONFIG_FILE): ToolsConfig {
  let version = 'missing';
  try {
    const s = statSync(file);
    version = `${s.mtimeMs}:${s.size}`;
  } catch {
    // no file: the defaults
  }
  if (toolsRead?.version === version) return toolsRead.value;
  const value = readToolsConfig(file);
  toolsRead = { version, value };
  return value;
}
