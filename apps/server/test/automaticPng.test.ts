import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { expect, it, vi } from 'vitest';
import type { PngTask } from '@dc/core';

// Real Node API, CLI and HTTP MCP. The failed Chrome and the PNG-producing window are test doubles.
it.skipIf(process.platform === 'win32')('automatically falls back once and commits only a matching worker PNG', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dc-auto-png-'));
  const project = join(root, 'projects', 'example');
  const caller = randomUUID(), worker = randomUUID();
  const chrome = join(root, 'chrome');
  await mkdir(project, { recursive: true });
  await writeFile(chrome, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$ARGV_LOG"\nprintf 'No usable sandbox!\\n' >&2\nexit 1\n`, { mode: 0o700 });
  const file = 'Main.dc.html';
  await writeFile(join(project, file), '<x-dc><div style="width:4px;height:3px">a</div></x-dc>');
  await writeFile(join(project, 'canvas.json'), JSON.stringify({ title: 'Sample', boards: { [file]: { w: 4, h: 3 } } }));
  const env = { DC_PROJECTS: join(root, 'projects'), DC_CONFIG: join(root, 'config.json'), DC_PNG_PROJECT: 'example', DC_PNG_WORKER_KEY: worker,
    DC_PNG_CALLER_KEY: caller, TD_CHROME: chrome, ARGV_LOG: join(root, 'argv'), DC_BASE_PATH: '', DC_API_TOKEN: '', NODE_ENV: 'production' };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const { startServer } = await import('../src/serve');
  const server = await startServer({ port: 0, host: '127.0.0.1' });
  try {
    const base = `${server.url}api/projects/example/png-worker/v1/`;
    const post = (path: string, key: string, body?: Uint8Array, id = '') => fetch(base + path, { method: 'POST',
      headers: { 'x-dc-png-key': key, 'x-dc-png-id': id }, body: body && new Uint8Array(body), signal: AbortSignal.timeout(12_000) });
    const cli = (...args: string[]) => promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'export', 'example', '-n', '--as', 'png', '--json', ...args], {
      env: { ...process.env, DC_PNG_WORKER_KEY: undefined, DC_SERVER_URL: server.url }, timeout: 15_000,
    });
    expect((await post('next', caller)).status).toBe(403);
    expect((await post('next', '')).status).toBe(403);
    expect((await post('draw', worker)).status).toBe(403);
    const stale = await post('draw', caller, Buffer.from(JSON.stringify({ file, revision: 'stale', scale: 2 })));
    expect(await stale.json()).toEqual({ code: 'changed' });
    const reply = async (scale: number) => {
      const task = await (await post('next', worker)).json() as PngTask;
      expect(task).toMatchObject({ project: 'example', file, scale, width: 4 * scale, height: 3 * scale });
      const png = PNG.sync.write(new PNG({ width: task.width, height: task.height }));
      expect((await post('reply', worker, png, task.id)).status).toBe(204);
      expect((await post('reply', worker, png, task.id)).status).toBe(410);
    };
    const { automaticPng } = await import('../src/automaticPng');
    const input = { name: 'example', dir: project, kind: 'design' as const };
    const page = { pick: file, item: 'png' };
    const local = vi.fn(async () => [{ ...page, errors: [], warnings: [], files: [{ name: 'untrusted', type: 'image/png', data: PNG.sync.write(new PNG({ width: 4, height: 3 })) }] }]);
    const direct = await automaticPng({ lang: 'en' }, input, page, local);
    expect(direct[0].files[0].name).toBe('Sample-Main.png');
    const abort = new AbortController();
    await expect(automaticPng({ lang: 'en', signal: abort.signal }, input, page, async () => {
      abort.abort();
      return new Promise(() => {});
    })).rejects.toThrow('cancelled');
    await expect(automaticPng({ lang: 'en' }, input, page, async () => { throw new Error('denied by policy'); })).rejects.toThrow('denied by policy');
    const [, result] = await Promise.all([reply(2), cli('--board', 'Main', '--scale', '2')]);
    const dir = join(project, 'renders');
    expect(JSON.parse(result.stdout).files).toEqual([join(dir, 'Sample-Main@2x.png')]);
    expect(PNG.sync.read(await readFile(join(dir, 'Sample-Main@2x.png')))).toMatchObject({ width: 8, height: 6 });
    const mcp = () => fetch(server.url + 'mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-dc-png-key': caller },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name: 'export', arguments: { project: 'example', as: 'png' } } }) }).then(r => r.json());
    const [, rpc] = await Promise.all([reply(1), mcp()]);
    expect(JSON.parse(rpc.result.content[0].text).files).toEqual([join(dir, 'Sample-Main.png')]);
    await expect(cli('--scale', '2')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('unavailable') });
    await expect(cli('--scale', '3')).rejects.toMatchObject({ code: 2 });
    const args = await readFile(env.ARGV_LOG, 'utf8');
    expect(args).not.toContain('--no-sandbox');
    expect(args.match(/--remote-debugging-pipe/g)).toHaveLength(3);
    expect((await readdir(dir)).sort()).toEqual(['Sample-Main.png', 'Sample-Main@2x.png']);
  } finally {
    await server.close();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}, 45_000);
