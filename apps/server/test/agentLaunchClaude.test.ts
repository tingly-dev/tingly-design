/**
 * How a delegated run's connection meets the person's own Claude Code settings, against the real
 * `claude` (.design/agent-scope.md): their `settings.json` loads, its `env` beats the process environment,
 * and the `--settings` file of `connectionSettings` beats it, so a gateway chosen in the AI settings
 * dialog holds. Three local HTTP listeners stand in for the addresses; no model is called. Opt-in, as it
 * needs a `claude` on PATH: DC_CLAUDE_PROBE=1 pnpm --filter @dc/server exec vitest run test/agentLaunchClaude.test.ts
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectionSettings } from '@dc/core';
import { claudeRunEnv } from '../src/delegate';

const ON = process.env.DC_CLAUDE_PROBE === '1';

describe.skipIf(!ON)("a run's connection against the person's settings, in the real Claude Code", () => {
  let root = '';
  const servers: Server[] = [];
  const urls: Record<'user' | 'process' | 'chosen', string> = { user: '', process: '', chosen: '' };
  let hits: string[] = [];

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dc-launch-'));
    for (const name of ['user', 'process', 'chosen'] as const) {
      const s = createServer((req, res) => {
        hits.push(name);
        res.writeHead(500).end();
      });
      await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
      urls[name] = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
      servers.push(s);
    }
    mkdirSync(join(root, 'cfg'));
    writeFileSync(join(root, 'cfg', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: urls.user } }));
  });
  afterAll(() => {
    for (const s of servers) s.close();
    rmSync(root, { recursive: true, force: true });
  });

  const run = (extra: string[]): Promise<string[]> => {
    hits = [];
    const env = claudeRunEnv({ ...process.env, CLAUDE_CONFIG_DIR: join(root, 'cfg'), ANTHROPIC_BASE_URL: urls.process, ANTHROPIC_API_KEY: 'probe' }, { env: {}, unset: [] });
    return new Promise((ok) => {
      const c = spawn('claude', ['-p', 'probe', '--max-turns', '1', ...extra], { cwd: root, env, stdio: 'ignore' });
      const t = setTimeout(() => c.kill(), 40_000);
      c.on('exit', () => (clearTimeout(t), ok([...new Set(hits)])));
    });
  };

  it("loads the person's settings, whose env beats the process environment", async () => {
    expect(await run([])).toEqual(['user']);
  }, 60_000);

  it('lets a chosen connection win through --settings', async () => {
    const file = join(root, 'connection.json');
    writeFileSync(file, JSON.stringify(connectionSettings({ env: { ANTHROPIC_BASE_URL: urls.chosen, ANTHROPIC_API_KEY: 'probe' }, own: true })));
    expect(await run(['--settings', file])).toEqual(['chosen']);
  }, 60_000);
});
