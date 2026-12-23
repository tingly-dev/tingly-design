import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** A restore leaves the project's index file alone even when the version has none (same as go/versions.go). */

let projects: string;
let app: typeof import('../src/app').app;
const auth = { authorization: 'Bearer local-test' };
const req = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });

beforeAll(async () => {
  const root = await mkdtemp(join(tmpdir(), 'dc-vrestore-'));
  projects = join(root, 'projects');
  await mkdir(join(projects, 'd', 'tabs'), { recursive: true });
  vi.stubEnv('DC_PROJECTS', projects);
  vi.stubEnv('DC_CONFIG', join(root, 'config.json'));
  vi.stubEnv('DC_API_TOKEN', 'local-test');
  await writeFile(join(root, 'config.json'), JSON.stringify({ version: 1, log: { level: 'silent' } }));
  await writeFile(join(projects, 'd', 'doc.json'), JSON.stringify({ title: 'D', tabs: [{ id: 'a', title: 'A' }] }));
  await writeFile(join(projects, 'd', 'tabs', 'a.md'), '# Hello\n');
  ({ app } = await import('../src/app'));
});
afterAll(() => vi.unstubAllEnvs());

describe('restore and the index file', () => {
  it('does not delete doc.json when the version has none', async () => {
    const made = await (await req('/api/projects/d/versions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
    const id = made.version.id as string;
    const mf = join(projects, 'd', '.history', 'versions', `${id}.json`);
    const m = JSON.parse(await readFile(mf, 'utf8'));
    delete m.files['doc.json'];
    await writeFile(mf, JSON.stringify(m));
    const res = await req(`/api/projects/d/versions/${id}/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(200);
    await expect(stat(join(projects, 'd', 'doc.json'))).resolves.toBeTruthy();
  });
});
