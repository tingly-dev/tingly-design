import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chromeArgs, launchBrowser, versionOf } from '../src/chrome';

/** The flags Chrome is handed (a fake Chrome records its argv), the one retry after `No usable sandbox`, and its version. */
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

  it.skipIf(!posix || process.getuid?.() === 0)('retries once with --no-sandbox after “No usable sandbox”, and says so', async () => {
    const log = join(ROOT, 'sandbox.log');
    const script = fake(`#!/bin/sh\n{\n  echo CALL\n  printf '%s\\n' "$@"\n} >> "$ARGV_LOG"\necho 'FATAL:zygote_host_impl_linux.cc:128] No usable sandbox! If you are running on Ubuntu 23.10+ …' >&2\nexit 1\n`);
    const job = mkdtempSync(join(tmpdir(), 'td-job-'));
    const before = { ARGV_LOG: process.env.ARGV_LOG, DC_CHROME_SANDBOX: process.env.DC_CHROME_SANDBOX };
    process.env.ARGV_LOG = log;
    process.env.DC_CHROME_SANDBOX = '1';
    try {
      const run = launchBrowser({ chrome: script, tmp: job });
      await expect(run.page()).rejects.toThrow(/No usable sandbox/);
      await run.close();
    } finally {
      if (before.ARGV_LOG === undefined) delete process.env.ARGV_LOG;
      else process.env.ARGV_LOG = before.ARGV_LOG;
      if (before.DC_CHROME_SANDBOX === undefined) delete process.env.DC_CHROME_SANDBOX;
      else process.env.DC_CHROME_SANDBOX = before.DC_CHROME_SANDBOX;
    }
    const calls = readFileSync(log, 'utf8').split('CALL').filter((c) => c.trim());
    expect(calls).toHaveLength(2);
    expect(calls[0]).not.toContain('--no-sandbox');
    expect(calls[1]).toContain('--no-sandbox');
  });

  it('says what version a browser is', async () => {
    const script = fake('#!/bin/sh\necho "Fake Chrome 9.9"\n');
    expect(await versionOf(script)).toBe('Fake Chrome 9.9');
    expect(await versionOf(join(ROOT, 'not-there'))).toBeNull();
  });
});
