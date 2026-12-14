import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { launchBrowser } from '../src/chrome';
import { makeTempDir } from '../src/chromeTemp';

/** Chrome's own short temp folder: a deep TMPDIR is not inherited, TD_TMPDIR is checked, and the folder is removed. */
const ROOT = mkdtempSync(join(tmpdir(), 'dc-chrome-temp-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

let n = 0;
function fake(script = '#!/bin/sh\nexit 0\n'): string {
  const dir = mkdtempSync(join(ROOT, 'bin-'));
  const p = join(dir, `chrome-${++n}`);
  writeFileSync(p, script);
  chmodSync(p, 0o755);
  return p;
}

const posix = process.platform !== 'win32';

describe('the temporary folder', () => {
  it.skipIf(!posix)('does not inherit a long TMPDIR: it prefers the system’s short root', () => {
    const dir = makeTempDir('test', { TD_TMPDIR: undefined, TMPDIR: '/tmp/' + 'deep/'.repeat(30) });
    try {
      expect(dir.startsWith('/tmp/')).toBe(true);
      expect(join(dir, 'tmp', '.org.chromium.Chromium.XXXXXX').length).toBeLessThanOrEqual(100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a TD_TMPDIR that would make Chrome’s socket path too long, before creating it', () => {
    const long = '/tmp/' + 'x'.repeat(90);
    expect(() => makeTempDir('test', { TD_TMPDIR: long })).toThrow(/too long/);
    expect(existsSync(long)).toBe(false);
  });

  it.skipIf(!posix)('honours a short TD_TMPDIR and gives every call its own folder', () => {
    const root = mkdtempSync('/tmp/td-tmp-root-');
    const a = makeTempDir('test', { TD_TMPDIR: root });
    const b = makeTempDir('test', { TD_TMPDIR: root });
    try {
      expect(a.startsWith(root)).toBe(true);
      expect(a).not.toBe(b);
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(!posix)('gives the process a short TMPDIR, not the caller’s long one, and cleans up', async () => {
    const log = join(ROOT, 'argv.log');
    const script = fake(`#!/bin/sh\n{\n  echo CALL\n  printf '%s\\n' "$@"\n  echo TMPDIR\n  printf '%s\\n' "$TMPDIR"\n} >> "$ARGV_LOG"\nexit 1\n`);
    const long = '/tmp/' + 'very-deep/'.repeat(20);
    const before = { TMPDIR: process.env.TMPDIR, ARGV_LOG: process.env.ARGV_LOG };
    process.env.TMPDIR = long;
    process.env.ARGV_LOG = log;
    // the job folder the caller hands in lives under that deep TMPDIR, so it cannot hold Chrome's socket
    mkdirSync(long, { recursive: true });
    const job = mkdtempSync(join(long, 'td-job-'));
    let temp = '';
    try {
      const run = launchBrowser({ chrome: script, tmp: job, args: ['--window-size=800,600'] });
      temp = run.temp;
      await expect(run.page()).rejects.toThrow();
      await run.close();
    } finally {
      if (before.TMPDIR === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before.TMPDIR;
      if (before.ARGV_LOG === undefined) delete process.env.ARGV_LOG;
      else process.env.ARGV_LOG = before.ARGV_LOG;
    }
    const said = existsSync(log) ? readFileSync(log, 'utf8').split('\n') : [];
    expect(said).toContain('--window-size=800,600');
    expect(said).toContain(`--user-data-dir=${temp}/profile`);
    // the caller's TMPDIR is long, so Chrome's files went to a short folder of their own
    expect(temp).not.toBe(job);
    const seen = said[said.indexOf('TMPDIR') + 1];
    expect(seen).toBe(`${temp}/tmp`);
    expect(seen.length).toBeLessThan(100);
    expect(seen).not.toContain('very-deep');
    expect(existsSync(job)).toBe(false);
    expect(existsSync(temp)).toBe(false);
    rmSync(long, { recursive: true, force: true });
  });
});
