import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { claudeRunEnv, claudeUserSetup } from '../src/delegate';

const home = mkdtempSync(join(tmpdir(), 'dc-user-'));
mkdirSync(join(home, '.claude'));
writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://mine', HTTPS_PROXY: 'http://proxy' }, apiKeyHelper: 'helper' }));
writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'My rules.\n');
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("a run's environment from the person's Claude Code setup", () => {
  const server = { HOME: home, ANTHROPIC_API_KEY: 'from-server', DC_PNG_WORKER_KEY: 'x' };

  it('left to their sign-in, takes their connection, after dropping the server\'s', () => {
    const user = claudeUserSetup(server, false, false);
    expect(claudeRunEnv(server, user, { env: {}, unset: ['ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY'] })).toEqual({ HOME: home, ANTHROPIC_BASE_URL: 'http://mine', HTTPS_PROXY: 'http://proxy' });
    expect(user.settings).toEqual({ apiKeyHelper: 'helper' });
    expect(user.memory).toBe('');
  });

  it('with a chosen connection, keeps only what is not one', () => {
    const user = claudeUserSetup(server, true, true);
    expect(claudeRunEnv({ HOME: home }, user, { env: { ANTHROPIC_BASE_URL: 'http://chosen' }, unset: [] })).toEqual({ HOME: home, HTTPS_PROXY: 'http://proxy', ANTHROPIC_BASE_URL: 'http://chosen' });
    expect(user.settings).toBeNull();
    expect(user.memory).toBe('My rules.');
  });

  it('follows CLAUDE_CONFIG_DIR', () => {
    expect(claudeUserSetup({ HOME: '/nowhere', CLAUDE_CONFIG_DIR: join(home, '.claude') }, false, false).env.HTTPS_PROXY).toBe('http://proxy');
  });
});
