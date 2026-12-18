/**
 * Where the Chrome or Edge on this machine is, without starting it. An explicit setting wins
 * (`--chrome` / `TD_CHROME`, `DC_CHROME`, the configuration's `tools.chrome`), then the
 * environment conventions other tools use (`CHROME_PATH`, `PUPPETEER_EXECUTABLE_PATH`), then
 * Playwright's own cache (where `chrome-headless-shell` usually is on a server or in CI), then
 * the usual install folders and the PATH. A machine needs no configuration to export.
 *
 * `chrome.ts` starts the browser it names; `.design/chrome-launch.md` is the design.
 */
import { execFile } from 'node:child_process';
import { accessSync, constants, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { toolsConfig, type ToolsConfig } from './config';
import { log } from './log';

export type ChromeEnv = Record<string, string | undefined>;

/** Where a browser was found. */
export type ChromeSource = 'td-chrome' | 'dc-chrome' | 'config' | 'chrome-path' | 'puppeteer' | 'playwright' | 'system' | 'path';

export interface ChromeProbe {
  /** The browser to run, or null when there is none. */
  path: string | null;
  source: ChromeSource | null;
  /** The places looked at, in the order they were tried, as someone could type them. */
  searched: string[];
  /** An explicit setting whose value is not a browser: it stops the search rather than being skipped. */
  explicit?: { from: string; value: string };
}

/** What names a source in a message; these are the settings' own names, not prose. */
export const SOURCE_LABEL: Record<ChromeSource, string> = {
  'td-chrome': 'TD_CHROME',
  'dc-chrome': 'DC_CHROME',
  config: 'tools.chrome',
  'chrome-path': 'CHROME_PATH',
  puppeteer: 'PUPPETEER_EXECUTABLE_PATH',
  playwright: 'Playwright cache',
  system: 'usual install folder',
  path: 'PATH',
};

const home = (env: ChromeEnv): string => env.HOME || env.USERPROFILE || homedir();

/** `~` as the person typed it, and a quoted path pasted from a JSON file. */
function expand(value: string, env: ChromeEnv = process.env): string {
  const v = value.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  if (v === '~') return home(env);
  if (v.startsWith('~/') || v.startsWith('~\\')) return join(home(env), v.slice(2));
  return v;
}

function isRunnable(p: string): boolean {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

const isWin = process.platform === 'win32';
const pathSep = isWin ? ';' : ':';

/** A bare name (`chrome`) is looked up the way a shell would; a path is taken as it is. */
function explicitPath(value: string, env: ChromeEnv): string | null {
  const p = expand(value, env);
  if (isAbsolute(p) || /[\\/]/.test(p)) return isRunnable(p) ? p : null;
  return findOnPath(p, env);
}

/** A command name looked up on the PATH, the way a shell would (`PATHEXT` included on Windows). */
export function findOnPath(name: string, env: ChromeEnv = process.env): string | null {
  const exts = isWin ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  const named = /\.[^./\\]+$/.test(name) ? [''] : exts;
  for (const dir of (env.PATH || env.Path || '').split(pathSep)) {
    if (!dir) continue;
    for (const ext of named) {
      const p = join(dir, name + ext);
      if (isRunnable(p)) return p;
    }
  }
  return null;
}

/**
 * The fixed folders of this machine that no environment variable moves: a container's shared
 * Playwright folder and the browsers' install folders. An argument of `probeChrome`, so a test can
 * describe a machine without them instead of finding the browser the test machine happens to have.
 */
export interface ChromeMachine {
  /** Playwright caches outside the person's home, after the ones the environment names. */
  playwrightRoots: string[];
  /** Install folders tried before the PATH. */
  installs: (env: ChromeEnv) => string[];
}

/** This machine, as the running server sees it. */
export const THIS_MACHINE: ChromeMachine = {
  // a container image may put Playwright's browsers here instead of the cache
  playwrightRoots: process.platform === 'linux' ? ['/opt/pw-browsers'] : [],
  installs: (env) => systemCandidates(env),
};

/** Playwright's cache roots, most specific first: one the person named, then this system's own. */
function playwrightRoots(env: ChromeEnv, machine: ChromeMachine): string[] {
  const out: string[] = [];
  const custom = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  // `0` keeps the browsers inside the package that installed them, which is not a cache we can look in
  if (custom && custom !== '0') out.push(expand(custom, env));
  out.push(
    process.platform === 'darwin'
      ? join(home(env), 'Library', 'Caches', 'ms-playwright')
      : isWin
        ? join(env.LOCALAPPDATA || join(home(env), 'AppData', 'Local'), 'ms-playwright')
        : join(env.XDG_CACHE_HOME || join(home(env), '.cache'), 'ms-playwright'),
  );
  out.push(...machine.playwrightRoots);
  return [...new Set(out)];
}

/** The executable inside one Playwright browser folder, in the layouts its releases have used. */
function playwrightExecutable(root: string, name: string, shell: boolean): string[] {
  return shell
    ? [
        join(root, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        join(root, name, 'chrome-linux64', 'headless_shell'),
        join(root, name, 'chrome-linux', 'headless_shell'),
        join(root, name, 'chrome-mac', 'headless_shell'),
        join(root, name, 'chrome-win64', 'headless_shell.exe'),
        join(root, name, 'chrome-win', 'headless_shell.exe'),
      ]
    : [
        join(root, name, 'chrome-linux64', 'chrome'),
        join(root, name, 'chrome-linux', 'chrome'),
        join(root, name, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        join(root, name, 'chrome-win64', 'chrome.exe'),
        join(root, name, 'chrome-win', 'chrome.exe'),
      ];
}

/**
 * Playwright's browsers, newest revision first; at one revision its headless shell comes first:
 * that is the build Playwright itself runs headless, and the full browser's headless mode has
 * proved the less reliable of the two.
 */
function playwrightCandidates(roots: string[]): string[] {
  const found: { path: string; revision: number; shell: boolean }[] = [];
  for (const root of roots) {
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      const m = /^chromium(-headless-shell|_headless_shell)?-(\d+)$/.exec(name);
      if (!m) continue;
      for (const path of playwrightExecutable(root, name, Boolean(m[1]))) {
        if (!isRunnable(path)) continue;
        found.push({ path, revision: Number(m[2]), shell: Boolean(m[1]) });
        break;
      }
    }
  }
  found.sort((a, b) => b.revision - a.revision || Number(b.shell) - Number(a.shell));
  return found.map((f) => f.path);
}

/** The install folders each system uses, before the PATH is consulted. */
function systemCandidates(env: ChromeEnv): string[] {
  const pf = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean) as string[];
  return process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        join(home(env), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      ]
    : isWin
      ? pf.flatMap((d) => [join(d, 'Google/Chrome/Application/chrome.exe'), join(d, 'Microsoft/Edge/Application/msedge.exe'), join(d, 'Chromium/Application/chrome.exe')])
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/google-chrome-stable',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
          '/usr/bin/microsoft-edge-stable',
          '/snap/bin/chromium',
          '/opt/google/chrome/chrome',
          '/usr/lib/chromium/chromium',
        ];
}

/** The names a person may have on the PATH, in the order they are tried. */
const PATH_NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'microsoft-edge', 'microsoft-edge-stable', 'msedge', 'chrome-headless-shell'];

const short = (p: string): string => {
  const h = homedir();
  return p.startsWith(h + '/') ? '~' + p.slice(h.length) : p;
};

/**
 * Where Chrome is, without starting it. `env`, `tools` and `machine` are arguments so a test can
 * hand in a made-up machine; the running server uses `probeChromeCached`, which notices a changed setting.
 */
export function probeChrome(env: ChromeEnv = process.env, tools: ToolsConfig = toolsConfig(), machine: ChromeMachine = THIS_MACHINE): ChromeProbe {
  const searched: string[] = [];
  // Explicit settings stop the search: someone who names a browser means that one, even if its path moved.
  const explicit: { from: string; value: string | undefined; source: ChromeSource }[] = [
    { from: 'TD_CHROME or --chrome', value: env.TD_CHROME, source: 'td-chrome' },
    { from: 'DC_CHROME', value: env.DC_CHROME, source: 'dc-chrome' },
    { from: 'tools.chrome', value: tools.chrome, source: 'config' },
  ];
  for (const { from, value, source } of explicit) {
    const v = (value ?? '').trim();
    if (!v) {
      searched.push(`${from} (not set)`);
      continue;
    }
    const path = explicitPath(v, env);
    searched.push(`${from}=${short(v)}${path ? ' ✓' : ' (not runnable)'}`);
    if (path) return { path, source, searched };
    return { path: null, source: null, searched, explicit: { from, value: v } };
  }
  // Conventions other tools leave in the environment: a hint, not a promise, so a stale one falls through.
  for (const [name, source] of [
    ['CHROME_PATH', 'chrome-path'],
    ['PUPPETEER_EXECUTABLE_PATH', 'puppeteer'],
  ] as const) {
    const v = env[name]?.trim();
    if (!v) {
      searched.push(`$${name} (not set)`);
      continue;
    }
    const path = explicitPath(v, env);
    searched.push(`$${name}=${short(v)}${path ? ' ✓' : ' (not runnable)'}`);
    if (path) return { path, source, searched };
  }
  // Playwright's cache: on a server or in CI this is often the only Chrome there is, and the headless shell is enough.
  const roots = playwrightRoots(env, machine);
  for (const root of roots) searched.push(`${short(root)}/chromium*-*/…`);
  for (const path of playwrightCandidates(roots)) {
    searched.push(`${short(path)} ✓`);
    return { path, source: 'playwright', searched };
  }
  for (const c of machine.installs(env)) {
    searched.push(short(c));
    if (isRunnable(c)) return { path: c, source: 'system', searched };
  }
  searched.push(`PATH: ${PATH_NAMES.join(', ')}`);
  for (const name of PATH_NAMES) {
    const path = findOnPath(name, env);
    if (path) {
      searched.push(`${name} → ${short(path)} ✓`);
      return { path, source: 'path', searched };
    }
  }
  return { path: null, source: null, searched };
}

/** The places in `probe` as one line, for the machine's own report. */
export const describeSearch = (probe: ChromeProbe): string => probe.searched.join(', ');

/** The places in `probe` as an indented list, for an error someone has to read. */
export const describeSearchLines = (probe: ChromeProbe): string => probe.searched.join('\n  ');

let cache: { key: string; at: number; probe: ChromeProbe } | null = null;
const PROBE_TTL = 5_000;

/**
 * The same probe, kept for a few seconds (a render asks more than once) and redone when a setting
 * changed. The short life also lets a browser installed while the server runs be found.
 */
export function probeChromeCached(): ChromeProbe {
  const tools = toolsConfig();
  const key = JSON.stringify([process.platform, process.env.TD_CHROME, process.env.DC_CHROME, process.env.CHROME_PATH, process.env.PUPPETEER_EXECUTABLE_PATH, process.env.PLAYWRIGHT_BROWSERS_PATH, process.env.PATH, process.env.HOME, tools.chrome, tools.chromeArgs]);
  if (cache && cache.key === key && Date.now() - cache.at < PROBE_TTL) return cache.probe;
  const probe = probeChrome(process.env, tools);
  if (probe.path !== (cache?.probe.path ?? null)) log('info', 'chrome.found', { chrome: probe.path, source: probe.source });
  cache = { key, at: Date.now(), probe };
  return cache.probe;
}

/** The browser to run, or null. */
export function findChrome(): string | null {
  return probeChromeCached().path;
}

/** What a browser says it is (`--version`), for the machine's report; null when it will not say. */
export function versionOf(chrome: string): Promise<string | null> {
  return new Promise((ok) => {
    try {
      execFile(chrome, ['--version'], { timeout: 3_000, windowsHide: true }, (err, stdout) => {
        const line = String(stdout ?? '').trim().split('\n')[0];
        ok(!err && line ? line : null);
      });
    } catch {
      ok(null);
    }
  });
}
