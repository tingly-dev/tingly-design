import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findOnPath, probeChrome as probeOn, type ChromeEnv, type ChromeMachine } from '../src/chromeFind';
import type { ToolsConfig } from '../src/config';
import { readToolsConfig } from '../src/config';

/**
 * The order Chrome is looked for in, without a browser: every explicit setting, the environment
 * conventions, Playwright's cache (both layouts) and the PATH, plus the list a failure reports.
 */
const ROOT = mkdtempSync(join(tmpdir(), 'dc-chrome-find-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

let n = 0;
/** An executable stand-in for a browser. */
function fake(script = '#!/bin/sh\nexit 0\n'): string {
  const dir = mkdtempSync(join(ROOT, 'bin-'));
  const p = join(dir, `chrome-${++n}`);
  writeFileSync(p, script);
  chmodSync(p, 0o755);
  return p;
}

/**
 * A machine with no fixed browser folders: what this machine really has installed (a container's
 * `/opt/pw-browsers`, `/usr/bin/chromium`) must not decide what these tests find.
 */
const BARE: ChromeMachine = { playwrightRoots: [], installs: () => [] };
const probeChrome = (e: ChromeEnv, tools: ToolsConfig) => probeOn(e, tools, BARE);

const env = (o: Record<string, string | undefined> = {}) => ({ HOME: ROOT, PATH: '', ...o });
const noTools = { chromeArgs: [], chromeSandbox: true };
const posix = process.platform !== 'win32';

describe('finding Chrome', () => {
  it('tries an explicit setting first: TD_CHROME, then DC_CHROME, then tools.chrome', () => {
    const td = fake();
    const dc = fake();
    const cfg = fake();
    const tools = { chrome: cfg, chromeArgs: [], chromeSandbox: true };
    expect(probeChrome(env({ TD_CHROME: td, DC_CHROME: dc }), tools)).toMatchObject({ path: td, source: 'td-chrome' });
    expect(probeChrome(env({ DC_CHROME: dc }), tools)).toMatchObject({ path: dc, source: 'dc-chrome' });
    expect(probeChrome(env(), tools)).toMatchObject({ path: cfg, source: 'config' });
  });

  it('stops at an explicit setting that is not runnable, rather than finding another browser', () => {
    const elsewhere = fake();
    const probe = probeChrome(env({ TD_CHROME: join(ROOT, 'missing'), CHROME_PATH: elsewhere }), noTools);
    expect(probe.path).toBeNull();
    expect(probe.explicit).toEqual({ from: 'TD_CHROME or --chrome', value: join(ROOT, 'missing') });
    expect(probe.searched.join(' ')).toContain('not runnable');
  });

  it('accepts a command name and looks it up on the PATH', () => {
    const dir = mkdtempSync(join(ROOT, 'path-'));
    const p = join(dir, 'my-chrome');
    writeFileSync(p, '#!/bin/sh\nexit 0\n');
    chmodSync(p, 0o755);
    expect(probeChrome(env({ TD_CHROME: 'my-chrome', PATH: dir }), noTools)).toMatchObject({ path: p, source: 'td-chrome' });
    expect(findOnPath('my-chrome', env({ PATH: dir }))).toBe(p);
    expect(findOnPath('absent-chrome', env({ PATH: dir }))).toBeNull();
  });

  it('then CHROME_PATH, then PUPPETEER_EXECUTABLE_PATH', () => {
    const chromePath = fake();
    const puppeteer = fake();
    expect(probeChrome(env({ CHROME_PATH: chromePath, PUPPETEER_EXECUTABLE_PATH: puppeteer }), noTools)).toMatchObject({ path: chromePath, source: 'chrome-path' });
    expect(probeChrome(env({ PUPPETEER_EXECUTABLE_PATH: puppeteer }), noTools)).toMatchObject({ path: puppeteer, source: 'puppeteer' });
  });

  it.skipIf(!posix)('finds Playwright’s cache, newest revision, its headless shell before the full browser at one revision', () => {
    const root = mkdtempSync(join(ROOT, 'playwright-'));
    const full = join(root, 'chromium-1243', 'chrome-linux64', 'chrome');
    const shell = join(root, 'chromium_headless_shell-1243', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    const oldShell = join(root, 'chromium_headless_shell-1228', 'chrome-linux', 'headless_shell');
    for (const p of [full, shell, oldShell]) {
      mkdirSync(join(p, '..'), { recursive: true });
      writeFileSync(p, '#!/bin/sh\nexit 0\n');
      chmodSync(p, 0o755);
    }
    const at = () => probeChrome(env({ PLAYWRIGHT_BROWSERS_PATH: root }), noTools);
    expect(at()).toMatchObject({ path: shell, source: 'playwright' });
    rmSync(join(root, 'chromium_headless_shell-1243'), { recursive: true });
    expect(at()).toMatchObject({ path: full, source: 'playwright' });
    rmSync(join(root, 'chromium-1243'), { recursive: true });
    expect(at()).toMatchObject({ path: oldShell, source: 'playwright' });
  });

  it.skipIf(!posix)('looks in the machine’s own Playwright folder and install folders after the caches the environment names', () => {
    const shared = mkdtempSync(join(ROOT, 'shared-'));
    const shell = join(shared, 'chromium_headless_shell-1300', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    mkdirSync(join(shell, '..'), { recursive: true });
    writeFileSync(shell, '#!/bin/sh\nexit 0\n');
    chmodSync(shell, 0o755);
    const installed = fake();
    const machine: ChromeMachine = { playwrightRoots: [shared], installs: () => [installed] };
    const probe = probeOn(env({ PLAYWRIGHT_BROWSERS_PATH: join(ROOT, 'no-cache') }), noTools, machine);
    expect(probe).toMatchObject({ path: shell, source: 'playwright' });
    // the report writes `~` for the person's own home, and TMPDIR may lie inside it
    expect(probe.searched.join('\n')).toContain(`${basename(shared)}/chromium*-*/…`);
    rmSync(join(shared, 'chromium_headless_shell-1300'), { recursive: true });
    expect(probeOn(env(), noTools, machine)).toMatchObject({ path: installed, source: 'system' });
  });

  it('lists what it looked in when there is nothing', () => {
    const probe = probeChrome(env({ PLAYWRIGHT_BROWSERS_PATH: join(ROOT, 'no-cache') }), noTools);
    const looked = probe.searched.join('\n');
    expect(looked).toContain('TD_CHROME');
    expect(looked).toContain('DC_CHROME');
    expect(looked).toContain('tools.chrome');
    expect(looked).toContain('CHROME_PATH');
    expect(looked).toContain('ms-playwright');
  });
});

describe('the configuration file', () => {
  const write = (body: string) => {
    const p = join(mkdtempSync(join(ROOT, 'cfg-')), 'ai.json');
    writeFileSync(p, body);
    return p;
  };

  it('reads tools.chrome and tools.chromeArgs, and leaves out what is malformed', () => {
    expect(readToolsConfig(write(JSON.stringify({ tools: { chrome: '  /opt/chrome  ', chromeArgs: ['--no-sandbox', ' ', 3, '--window-size=1,1'] } })))).toEqual({ chrome: '/opt/chrome', chromeArgs: ['--no-sandbox', '--window-size=1,1'], chromeSandbox: true });
    expect(readToolsConfig(write('{"tools":{"chromeSandbox":false}}'))).toEqual({ chromeArgs: [], chromeSandbox: false });
    expect(readToolsConfig(write('{"claudeMode":"local"}'))).toEqual({ chromeArgs: [], chromeSandbox: true });
    expect(readToolsConfig(write('not json'))).toEqual({ chromeArgs: [], chromeSandbox: true });
    expect(readToolsConfig(join(ROOT, 'missing.json'))).toEqual({ chromeArgs: [], chromeSandbox: true });
  });
});
