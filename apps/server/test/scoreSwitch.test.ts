import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Soundtrack scores are in trial and off unless switched on (`.design/music-score.md` §12): every
 * server-side door shuts when it is off and opens when it is on. The switch is `CONFIG.experimental.score`.
 */

let root: string;
let app: typeof import('../src/app').app;
let CONFIG: typeof import('../src/config').CONFIG;
const auth = { authorization: 'Bearer local-test' };
const req = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });
const json = { 'content-type': 'application/json' };
const SCORE = JSON.stringify({ v: 1, bpm: 120, key: 'A minor', sections: [{ name: 'a', bars: 1 }], parts: [{ id: 'pad', inst: 'pad.warm', chords: 'i' }] });

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-score-switch-'));
  await mkdir(join(root, 'projects'), { recursive: true });
  vi.stubEnv('DC_PROJECTS', join(root, 'projects'));
  vi.stubEnv('DC_CONFIG', join(root, 'config.json'));
  vi.stubEnv('DC_API_TOKEN', 'local-test');
  vi.stubEnv('DC_EXPERIMENTAL', '');
  await writeFile(join(root, 'config.json'), JSON.stringify({ version: 1, log: { level: 'silent' } }));
  ({ app } = await import('../src/app'));
  ({ CONFIG } = await import('../src/config'));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('the soundtrack switch', () => {
  it('is off by default: health says so and the sound bank is not served', async () => {
    expect(CONFIG.experimental.score).toBe(false);
    const health = (await (await req('/api/health')).json()) as { experimental?: { score?: boolean } };
    expect(health.experimental).toEqual({ score: false });
    expect((health as { addons?: unknown }).addons).toBeUndefined();
    expect((await req('/api/score-bank')).status).toBe(404);
  });

  it('on: health says so, the bank is served, a score is a project file, and a command renders it', async () => {
    CONFIG.experimental.score = true;
    try {
      const health = (await (await req('/api/health')).json()) as { experimental?: { score?: boolean } };
      expect(health.experimental).toEqual({ score: true });
      expect((health as { addons?: unknown }).addons).toEqual({ scoreBank: 'ready' });
      const bank = await req('/api/score-bank');
      expect(bank.status).toBe(200);
      expect((await bank.arrayBuffer()).byteLength).toBeGreaterThan(1_000_000);
      const piano = await req('/api/score-bank?pack=piano');
      expect(piano.status).toBe(200);
      expect((await piano.arrayBuffer()).byteLength).toBeGreaterThan(500_000);
      expect((await req('/api/score-bank?pack=nope')).status).toBe(404);

      // a motion piece takes the score file like any of its text files
      const made = await req('/api/projects', { method: 'POST', headers: json, body: JSON.stringify({ name: 'zz-score', kind: 'motion' }) });
      expect(made.status).toBeLessThan(300);
      const put = await req('/api/projects/zz-score/file?path=' + encodeURIComponent('scores/theme.score.json'), { method: 'PUT', headers: json, body: JSON.stringify({ content: SCORE, baseVersion: null }) });
      expect(put.status).toBe(200);
      const files = ((await (await req('/api/projects/zz-score/files')).json()) as { files: Record<string, unknown> }).files;
      expect(Object.keys(files)).toContain('scores/theme.score.json');

      const { scoreCommand } = await import('../src/commands');
      const project = { name: 'zz-score', kind: 'motion' as const, dir: join(root, 'projects', 'zz-score') };
      const beats = await scoreCommand({ lang: 'en' } as never, project as never, 'beats', 'scores/theme.score.json');
      expect(beats).toMatchObject({ beats: { bpm: 120, downbeats: [0] } });
      const out = join(root, 'theme.wav');
      const done = await scoreCommand({ lang: 'en' } as never, project as never, 'render', 'scores/theme.score.json', out);
      expect(done).toMatchObject({ file: out, seconds: 2 });
    } finally {
      CONFIG.experimental.score = false;
    }
    // and off again: the command refuses and says how to turn it on
    const { scoreCommand } = await import('../src/commands');
    await expect(scoreCommand({ lang: 'en' } as never, { name: 'zz-score', kind: 'motion', dir: join(root, 'projects', 'zz-score') } as never, 'beats', 'scores/theme.score.json')).rejects.toThrow(/experimental\.score/);
  }, 60_000);

  it('on without a sound bank: health says missing, the bank route says what to install, a render refuses', async () => {
    const { forgetScoreBank } = await import('../src/scoreBank');
    const empty = join(root, 'no-bank');
    await mkdir(empty, { recursive: true });
    CONFIG.experimental.score = true;
    CONFIG.tools.scoreBank = empty;
    forgetScoreBank();
    try {
      const health = (await (await req('/api/health')).json()) as { addons?: unknown };
      expect(health.addons).toEqual({ scoreBank: 'missing' });
      const bank = await req('/api/score-bank');
      expect(bank.status).toBe(404);
      expect(((await bank.json()) as { error: string }).error).toMatch(/--with-score-bank/);
      expect((await req('/api/score-bank?pack=piano')).status).toBe(404);
      const { scoreCommand } = await import('../src/commands');
      const project = { name: 'zz-score', kind: 'motion' as const, dir: join(root, 'projects', 'zz-score') };
      // another score than the one rendered above, whose WAV is already kept in the project's cache
      await writeFile(join(project.dir, 'scores', 'other.score.json'), SCORE.replace('"bpm":120', '"bpm":90'));
      await expect(scoreCommand({ lang: 'en' } as never, project as never, 'render', 'scores/other.score.json', join(root, 'x.wav'))).rejects.toThrow(/--with-score-bank/);
    } finally {
      CONFIG.experimental.score = false;
      CONFIG.tools.scoreBank = undefined;
      forgetScoreBank();
    }
  });
});
