import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureConfigFile, loadConfig, normalizeConfig, writeConfig } from '../src/config';

/**
 * The config file (`DC_CONFIG`, .design/config-env.md): a first start writes a default,
 * a flat ai.json is migrated once, and only the launch-contract environment variables
 * win over the file.
 */

const roots: string[] = [];
const temp = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dc-config-'));
  roots.push(dir);
  return dir;
};
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});
const env = { ...process.env };
afterEach(() => {
  for (const k of ['PORT', 'DC_HOST', 'DC_BASE_PATH', 'DC_EXIT_WITH_STDIN', 'DC_CONFIG', 'DC_PROJECTS', 'DC_THEME', 'DC_LANG', 'DC_LINKS', 'DC_LOG_LEVEL', 'DC_LOG_FORMAT', 'DC_CHROME', 'DC_FFMPEG', 'DC_VERSIONS_KEEP']) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
});

describe('a first start', () => {
  it('writes a small default config file and keeps the projects folder empty', async () => {
    const dir = await temp();
    const file = join(dir, '.tingly-design', 'config.json');
    const out = ensureConfigFile(file, join(dir, 'ai.json'));
    expect(out.written).toBe(true);
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1, ai: {} });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('rewrites a flat ai.json as the ai section once', async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    await writeFile(file, JSON.stringify({ claudeMode: 'box', claudeBoxKey: 'k', claudeBoxModel: 'cc' }));
    expect(loadConfig(file, join(dir, 'ai.json')).config.ai).toMatchObject({ claudeMode: 'box', claudeBoxKey: 'k', claudeBoxModel: 'cc' });
    expect(ensureConfigFile(file, join(dir, 'ai.json')).written).toBe(true);
    const written = JSON.parse(await readFile(file, 'utf8'));
    expect(written.version).toBe(1);
    expect(written.ai).toMatchObject({ claudeMode: 'box', claudeBoxKey: 'k' });
    // the second load is the new shape, not a migration
    expect(ensureConfigFile(file, join(dir, 'ai.json')).written).toBe(false);
  });

  it('migrates a sibling ai.json when the config file does not exist yet', async () => {
    const dir = await temp();
    const legacy = join(dir, 'ai.json');
    const file = join(dir, 'config.json');
    await writeFile(legacy, JSON.stringify({ baseUrl: 'http://localhost:12580/tingly/anthropic', apiKey: 'k', claudeRoute: 'shared' }));
    expect(loadConfig(file, legacy).config.ai.claudeBoxKey).toBe('k');
    expect(ensureConfigFile(file, legacy).written).toBe(true);
    expect(JSON.parse(await readFile(file, 'utf8')).ai.claudeBoxKey).toBe('k');
  });

  it('does not write the launch environment into a migrated legacy file', async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    await writeFile(file, JSON.stringify({ claudeMode: 'box', claudeBoxKey: 'k' }));
    process.env.DC_HOST = '0.0.0.0';
    process.env.PORT = '4100';
    expect(ensureConfigFile(file, join(dir, 'ai.json')).written).toBe(true);
    const written = JSON.parse(await readFile(file, 'utf8'));
    expect(written.server).toMatchObject({ host: '127.0.0.1', basePath: '', exitWithStdin: false });
    expect(written.server.port).toBeUndefined();
    expect(written.ai).toMatchObject({ claudeMode: 'box', claudeBoxKey: 'k' });
  });
});

describe('without a config file', () => {
  it('uses the launch environment as the defaults', async () => {
    const dir = await temp();
    process.env.PORT = '0';
    process.env.DC_HOST = '0.0.0.0';
    process.env.DC_BASE_PATH = '/design';
    process.env.DC_EXIT_WITH_STDIN = '1';
    const { config, warnings } = loadConfig(join(dir, 'missing.json'), join(dir, 'ai.json'));
    expect(config.server).toMatchObject({ port: 0, host: '0.0.0.0', basePath: '/design', exitWithStdin: true });
    expect(warnings).toEqual([]);
  });

  it('falls back to the built-in defaults when the environment sets nothing', async () => {
    const dir = await temp();
    for (const k of ['PORT', 'DC_HOST', 'DC_BASE_PATH', 'DC_EXIT_WITH_STDIN']) delete process.env[k];
    const { config } = loadConfig(join(dir, 'missing.json'), join(dir, 'ai.json'));
    expect(config.server).toMatchObject({ host: '127.0.0.1', basePath: '', exitWithStdin: false });
    expect(config.server.port).toBeUndefined();
  });

  it('applies the launch environment to an unreadable file too', async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    await writeFile(file, '{ not json');
    process.env.PORT = '4100';
    const { config, warnings } = loadConfig(file, join(dir, 'ai.json'));
    expect(config.server.port).toBe(4100);
    expect(warnings[0]).toContain('config.unreadable');
  });
});

describe('the file', () => {
  it('reads every section and keeps the dialog-only default model', () => {
    const { config } = normalizeConfig({
      version: 1,
      editor: { theme: 'dark', lang: 'zh-CN' },
      server: { links: false, frameAncestors: "'self' https://box.example", basePath: '/design', port: 9000, host: '0.0.0.0', exitWithStdin: true },
      log: { level: 'debug', format: 'json' },
      tools: { chrome: '/usr/bin/chromium', chromeSandbox: false, ffmpeg: '/usr/bin/ffmpeg' },
      versions: { everyMs: 1, debounceMs: 2, keep: 3, days: 4 },
      ai: { claudeMode: 'custom', claudeBaseUrl: 'https://gw.example', claudeKey: 'k', delegateModel: 'h' },
    });
    expect(config.editor).toEqual({ theme: 'dark', lang: 'zh-CN' });
    expect(config.server).toMatchObject({ links: false, frameAncestors: "'self' https://box.example", basePath: '/design', port: 9000, host: '0.0.0.0', exitWithStdin: true });
    expect(config.log).toEqual({ level: 'debug', format: 'json' });
    expect(config.tools).toEqual({ chrome: '/usr/bin/chromium', chromeSandbox: false, ffmpeg: '/usr/bin/ffmpeg' });
    expect(config.versions).toEqual({ everyMs: 1, debounceMs: 2, keep: 3, days: 4 });
    expect(config.ai).toMatchObject({ claudeMode: 'custom', claudeBaseUrl: 'https://gw.example', claudeKey: 'k', delegateModel: 'h' });
  });

  it('lets only the launch environment win over the file', () => {
    process.env.PORT = '0';
    process.env.DC_HOST = '0.0.0.0';
    process.env.DC_BASE_PATH = '/design';
    process.env.DC_EXIT_WITH_STDIN = '1';
    const { config } = normalizeConfig({ version: 1, server: { port: 9000, host: '10.0.0.1', basePath: '/other', exitWithStdin: false } });
    expect(config.server).toMatchObject({ port: 0, host: '0.0.0.0', basePath: '/design', exitWithStdin: true });
  });

  it('no longer reads the moved environment variables', () => {
    process.env.DC_THEME = 'dark';
    process.env.DC_LANG = 'zh';
    process.env.DC_LINKS = '0';
    process.env.DC_LOG_LEVEL = 'debug';
    process.env.DC_LOG_FORMAT = 'json';
    process.env.DC_CHROME = '/no/chrome';
    process.env.DC_FFMPEG = '/no/ffmpeg';
    process.env.DC_VERSIONS_KEEP = '1';
    const { config } = normalizeConfig({ version: 1, editor: { lang: 'en' }, server: { links: true }, log: {}, tools: {}, versions: {}, ai: {} });
    expect(config.editor.lang).toBe('en');
    expect(config.server.links).toBe(true);
    expect(config.log).toEqual({ level: undefined, format: undefined });
    expect(config.tools).toEqual({ chrome: undefined, chromeSandbox: true, ffmpeg: undefined });
    expect(config.versions).toEqual({ everyMs: undefined, debounceMs: undefined, keep: undefined, days: undefined });
  });

  it('writes atomically with the other sections intact', async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    await writeConfig(file, normalizeConfig({ version: 1, editor: { lang: 'zh' }, ai: {} }).config);
    const first = JSON.parse(await readFile(file, 'utf8'));
    expect(first.editor.lang).toBe('zh');
    await writeConfig(file, { ...first, ai: { claudeCommand: 'claude' } });
    const second = JSON.parse(await readFile(file, 'utf8'));
    expect(second.editor.lang).toBe('zh');
    expect(second.ai.claudeCommand).toBe('claude');
  });
});

describe('saving AI settings', () => {
  // the module reads DC_CONFIG once at import, so each case loads a fresh copy
  const fresh = async (dir: string) => {
    process.env.DC_CONFIG = join(dir, 'config.json');
    process.env.DC_PROJECTS = join(dir, 'projects');
    vi.resetModules();
    return import('../src/config');
  };

  it("keeps the file's own server values instead of the launch environment", async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    await writeFile(file, JSON.stringify({ version: 1, server: { host: '127.0.0.1', port: 9000 }, ai: {} }));
    process.env.DC_HOST = '0.0.0.0';
    process.env.PORT = '4100';
    process.env.DC_BASE_PATH = '/design';
    process.env.DC_EXIT_WITH_STDIN = '1';
    const mod = await fresh(dir);
    expect(mod.CONFIG.server).toMatchObject({ host: '0.0.0.0', port: 4100, basePath: '/design', exitWithStdin: true });
    mod.saveAiSection({ claudeMode: 'box' });
    const written = JSON.parse(await readFile(file, 'utf8'));
    expect(written.server).toEqual({ host: '127.0.0.1', port: 9000 });
    expect(written).toMatchObject({ version: 1, ai: { claudeMode: 'box' } });
    // the restart without the environment listens where the file says
    for (const k of ['PORT', 'DC_HOST', 'DC_BASE_PATH', 'DC_EXIT_WITH_STDIN']) delete process.env[k];
    expect(loadConfig(file, join(dir, 'ai.json')).config.server).toMatchObject({ host: '127.0.0.1', port: 9000, basePath: '', exitWithStdin: false });
  });

  it('does not add a server section the file never had', async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    await writeFile(file, JSON.stringify({ version: 1, ai: {} }));
    process.env.DC_HOST = '0.0.0.0';
    const mod = await fresh(dir);
    mod.saveAiSection({ claudeCommand: 'claude' });
    const written = JSON.parse(await readFile(file, 'utf8'));
    expect(written).not.toHaveProperty('server');
    expect(written.ai.claudeCommand).toBe('claude');
  });

  it('writes the built-in defaults, not the environment, when no file was read', async () => {
    const dir = await temp();
    const file = join(dir, 'config.json');
    process.env.DC_HOST = '0.0.0.0';
    process.env.PORT = '4100';
    process.env.DC_BASE_PATH = '/design';
    const mod = await fresh(dir);
    expect(mod.CONFIG.server.host).toBe('0.0.0.0');
    mod.saveAiSection({ claudeCommand: 'claude' });
    const written = JSON.parse(await readFile(file, 'utf8'));
    expect(written.server).toMatchObject({ host: '127.0.0.1', basePath: '', exitWithStdin: false });
    expect(written.server.port).toBeUndefined();
    expect(written.ai.claudeCommand).toBe('claude');
  });
});

describe('trial features', () => {
  it('are off unless the file or DC_EXPERIMENTAL names them', () => {
    const saved = process.env.DC_EXPERIMENTAL;
    try {
      delete process.env.DC_EXPERIMENTAL;
      expect(normalizeConfig({ version: 1 }).config.experimental).toEqual({ score: false });
      expect(normalizeConfig({ version: 1, experimental: { score: true } }).config.experimental).toEqual({ score: true });
      expect(normalizeConfig({ version: 1, experimental: { score: 'yes' } }).config.experimental).toEqual({ score: false });
      process.env.DC_EXPERIMENTAL = 'other, Score';
      expect(normalizeConfig({ version: 1 }).config.experimental).toEqual({ score: true });
    } finally {
      if (saved === undefined) delete process.env.DC_EXPERIMENTAL;
      else process.env.DC_EXPERIMENTAL = saved;
    }
  });
});
