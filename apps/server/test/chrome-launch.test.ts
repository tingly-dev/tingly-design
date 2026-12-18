import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chromeArgs, launchBrowser, versionOf } from '../src/chrome';

/** The flags Chrome is handed (a fake Chrome records its argv), no downgrade after `No usable sandbox`, and its version. */
const ROOT = mkdtempSync(join(tmpdir(), 'dc-chrome-launch-'));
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

describe('starting Chrome', () => {
  it('puts our own flags first, the person’s next, our profile last, and --no-sandbox once', () => {
    const args = chromeArgs('/tmp/p/profile', ['--window-size=800,600', '--user-data-dir=/elsewhere', '--user-data-dir', '/two-token', '--no-sandbox']);
    expect(args).toContain('--headless=new');
    expect(args).toContain('--remote-debugging-pipe');
    expect(args.filter((a) => a === '--no-sandbox')).toHaveLength(1);
    expect(args).not.toContain('--user-data-dir=/elsewhere');
    expect(args).not.toContain('/two-token');
    expect(args).toContain('--window-size=800,600');
    expect(args.slice(-2)).toEqual(['--user-data-dir=/tmp/p/profile', 'about:blank']);

    const rooted = chromeArgs('/tmp/p/profile', [], true);
    expect(rooted[0]).toBe('--no-sandbox');
    expect(rooted.filter((a) => a === '--no-sandbox')).toHaveLength(1);
  });

  it.skipIf(!posix).each([0, 4096])('retains sandbox failures before %i bytes of crash output without relaxing isolation', async (size) => {
    const log = join(ROOT, `sandbox-${size}.log`);
    const script = fake(`#!/bin/sh
printf '%s\\n' "$@" >> '${log}'
printf 'FATAL: No usable sand' >&2
printf 'box!\\n${'x'.repeat(size)}' >&2
exit 1
`);
    const job = mkdtempSync(join(ROOT, 'job-'));
    const before = process.env.DC_CHROME_SANDBOX;
    process.env.DC_CHROME_SANDBOX = '1';
    try {
      const run = launchBrowser({ chrome: script, tmp: job });
      try {
        await expect(run.page()).rejects.toThrow(/No usable sandbox.*--chrome/s);
      } finally {
        await run.close();
      }
      expect(existsSync(job)).toBe(false);
      expect(existsSync(run.temp)).toBe(false);
      const args = readFileSync(log, 'utf8');
      expect(args.match(/--remote-debugging-pipe/g)).toHaveLength(1);
      expect(args).not.toContain('--no-sandbox');
    } finally {
      if (before === undefined) delete process.env.DC_CHROME_SANDBOX;
      else process.env.DC_CHROME_SANDBOX = before;
    }
  });

  it.skipIf(!posix).each([
    ['1', false],
    ['0', true],
  ])('the Canvas PNG chain drops extra flags and keeps the operator’s sandbox choice (DC_CHROME_SANDBOX=%s)', async (value, off) => {
    const log = join(ROOT, `png-chain-${value}.log`);
    const script = fake(`#!/bin/sh\nprintf '%s\\n' "$@" >> '${log}'\nexit 1\n`);
    const job = mkdtempSync(join(ROOT, 'job-'));
    const before = process.env.DC_CHROME_SANDBOX;
    process.env.DC_CHROME_SANDBOX = value;
    try {
      const run = launchBrowser({ chrome: script, tmp: job, pngChain: true, args: ['--window-size=800,600'] });
      await expect(run.page()).rejects.toThrow();
      await run.close();
      const args = readFileSync(log, 'utf8');
      expect(args.includes('--no-sandbox')).toBe(off);
      expect(args).not.toContain('--window-size=800,600');
    } finally {
      if (before === undefined) delete process.env.DC_CHROME_SANDBOX;
      else process.env.DC_CHROME_SANDBOX = before;
    }
  });

  it('says what version a browser is', async () => {
    const script = fake('#!/bin/sh\necho "Fake Chrome 9.9"\n');
    expect(await versionOf(script)).toBe('Fake Chrome 9.9');
    expect(await versionOf(join(ROOT, 'not-there'))).toBeNull();
  });
});
