import { link, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { INDEX_FILE, PROJECT_KINDS } from '@dc/core';

let root: string;
let app: typeof import('../src/app').app;
const auth = { authorization: 'Bearer local-test' };
const copy = (p: string, body?: string, headers = {}) => app.request(`/api/projects/${p}/duplicate`, {
  method: 'POST', body, headers: { ...auth, ...headers },
});
async function put(path: string, text = 'bytes') {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'duplicate-'));
  vi.stubEnv('DC_PROJECTS', root);
  vi.stubEnv('DC_API_TOKEN', 'local-test');
  ({ app } = await import('../src/app'));
  await put(join(root, 'original/doc.json'), '{}');
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it.each(PROJECT_KINDS)('opens an independent %s with its own text and assets', async kind => {
  const source = join(root, kind);
  const file = { design: 'boards/main.dc.html', slides: 'layouts/main.html', docs: 'tabs/main.md', motion: 'scenes/main.html', dashboard: 'files/index.html', 'design-system': 'components/Button/preview.html' }[kind];
  const created = await app.request('/api/projects', { method: 'POST', headers: auth, body: JSON.stringify({ name: kind, kind, title: 'Title' }) });
  expect(created.status).toBe(200);
  const index = INDEX_FILE[kind];
  const original = await readFile(join(source, index), 'utf8');
  const resources = ['uploads/x.png', 'uploads/author.png', 'assets/icon.svg', 'fonts/f.woff2'];
  if (kind === 'dashboard') resources.push('data/table.csv');
  if (kind === 'design') resources.push('ds/look/tokens.json', 'ds/look/README.md', 'ds/look/assets/x.png', 'ds/look/fonts/f.ttf');
  for (const rel of [file, ...resources]) await put(join(source, rel));
  const res = await copy(kind);
  expect(res.status).toBe(200);
  const name = `${kind}-copy`;
  expect(await res.json()).toEqual({ name });
  if (kind === 'design-system') {
    for (const rel of ['tokens.json', 'tokens.css']) {
      expect(await readFile(join(root, name, rel))).toEqual(await readFile(join(source, rel)));
    }
  }
  const opened = await app.request(`/api/projects/${name}/files`, { headers: auth });
  const { files } = await opened.json();
  expect(JSON.parse(files[index].content)).toEqual({ ...JSON.parse(original), title: 'Title (copy)' });
  expect(files[file].content).toBe('bytes');
  for (const rel of [file, ...resources]) {
    expect(await readFile(join(root, name, rel), 'utf8')).toBe('bytes');
    await writeFile(join(root, name, rel), 'edited');
    expect(await readFile(join(source, rel), 'utf8')).toBe('bytes');
  }
  expect(await readFile(join(source, index), 'utf8')).toBe(original);
});

it('reserves suffix space and publishes concurrent copies without replacing an existing directory', async () => {
  const p = 'a'.repeat(64);
  await put(join(root, p, 'canvas.json'), '{}');
  const names = ['-copy', '-copy-2', '-copy-3'].map(s => p.slice(0, 64 - s.length) + s);
  await mkdir(join(root, names[0]));
  const results = await Promise.all([copy(p), copy(p, '{}')]);
  expect((await Promise.all(results.map(async r => (await r.json()).name))).sort()).toEqual(names.slice(1).sort());
  expect(await readdir(join(root, names[0]))).toEqual([]);
  const named = () => copy('original', '{"name":"chosen"}', { 'accept-language': 'zh-CN' });
  const pair = await Promise.all([named(), named()]);
  expect(pair.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await pair.find(r => r.status === 409)!.json()).toMatchObject({ code: 'projectExists' });
  expect(JSON.parse(await readFile(join(root, 'chosen/doc.json'), 'utf8')).title).toBe('original（副本）');
});

it('excludes other kinds, nested projects, credentials, local state and links', async () => {
  const dir = join(root, 'filtered');
  await put(join(dir, 'canvas.json'), '{}');
  const skip = ['.git/config', '.history/versions/v', '.journal.jsonl', '.runs.json', '.claude-session.json', '.transcript.jsonl', '.references.json', '.image.json', 'tabs/main.md', 'data/x.csv', 'uploads/credentials.json', 'uploads/tokens.json', 'uploads/API_KEY.txt', 'uploads/my-Secrets/x.png', 'uploads/key.auth.json', 'uploads/node_modules/x.json', 'uploads/renders/x.png', 'uploads/sub/doc.json', 'uploads/sub/x.png', 'sub/deck.json', 'sub/a.dc.html'];
  for (const rel of skip) await put(join(dir, rel));
  await symlink(join(root, 'original'), join(dir, 'uploads/link'));
  await symlink(join(root, 'original/doc.json'), join(dir, 'uploads/leak.json'));
  await link(join(dir, '.image.json'), join(dir, 'uploads/hard.json'));
  expect((await copy('filtered')).status).toBe(200);
  // renders/ is local output only at the project root: a picture kept in uploads/renders/ is the person's, so it is copied
  expect((await readdir(join(root, 'filtered-copy'))).sort()).toEqual(['canvas.json', 'uploads']);
  expect(await readdir(join(root, 'filtered-copy/uploads'))).toEqual(['renders']);
});

it('rejects unauthorized, malformed, unmanaged and invalid sources without leaving a copy', async () => {
  await symlink(join(root, 'original'), join(root, 'redirect'));
  await put(join(root, 'broken/doc.json'), '[]');
  await mkdir(join(root, 'linked-index'));
  await symlink(join(root, 'original/doc.json'), join(root, 'linked-index/doc.json'));
  const before = await readdir(root);
  for (const [response, status, code] of [
    [await copy('original', '{}', { authorization: '' }), 401, 'unauthorized'],
    [await copy('original', '{'), 400, 'badRequest'],
    [await copy('original', '{"path":"other"}'), 400, 'badRequest'],
    [await copy('original', '{"name":"../outside"}'), 400, 'badProjectName'],
    [await copy('original', '{"name":"redirect"}'), 409, 'projectExists'],
    [await copy('linked-index'), 404, 'noProject'],
    [await copy('missing'), 404, 'noProject'], [await copy('broken'), 400, 'badIndex'],
  ] as const) {
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
  }
  expect(await readdir(root)).toEqual(before);
});

it('advertises duplication without opting Node into a partial capability set', async () => {
  const health = await (await app.request('/api/health', { headers: auth })).json();
  expect(health.duplicateProject).toBe(true);
  expect(health).not.toHaveProperty('backendCapabilities');
});

it.each(['symlink', 'hardlink', 'credential'])('rolls back only its own stage for a restricted %s body', async mode => {
  const dir = join(root, mode);
  await put(join(dir, 'doc.json'), '{}');
  await put(join(dir, 'tabs/a.md'), 'safe');
  await put(join(root, '.duplicate-other/marker'), 'other');
  const path = join(dir, 'tabs/b.md');
  if (mode === 'symlink') await symlink(join(dir, 'tabs/a.md'), path);
  if (mode === 'hardlink') await link(join(dir, 'tabs/a.md'), path);
  if (mode === 'credential') await put(join(dir, 'tabs/secret.md'));
  const before = await readdir(root);
  const res = await copy(mode);
  expect(res.status).toBe(500);
  expect(await res.json()).toMatchObject({ code: 'writeFailed' });
  expect(await readdir(root)).toEqual(before);
  expect(await readFile(join(root, '.duplicate-other/marker'), 'utf8')).toBe('other');
  expect(await readFile(join(dir, 'tabs/a.md'), 'utf8')).toBe('safe');
});

it('refuses a linked folder as source or destination, even with auth', async () => {
  const outside = await mkdtemp(join(tmpdir(), 'external-'));
  try {
    await put(join(outside, 'doc.json'), '{}');
    const registered = await app.request('/api/links', { method: 'POST', headers: auth, body: JSON.stringify({ path: outside }) });
    const { name } = await registered.json();
    expect(registered.status).toBe(200);
    const rejected = await copy(name);
    expect(rejected.status).toBe(404);
    expect(await rejected.json()).toMatchObject({ code: 'noProject' });
    expect((await copy('original', JSON.stringify({ name }))).status).toBe(409);
    expect(await readdir(outside)).toEqual(['doc.json']);
    expect(await readFile(join(outside, 'doc.json'), 'utf8')).toBe('{}');
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

it('serializes publication with ordinary creation for the same target', async () => {
  const body = JSON.stringify({ name: 'contest' });
  const results = await Promise.all([
    copy('original', body),
    app.request('/api/projects', { method: 'POST', headers: auth, body }),
  ]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const indexes = (await readdir(join(root, 'contest'))).filter(file => file === 'doc.json' || file === 'canvas.json');
  expect(indexes).toEqual([results[0].ok ? 'doc.json' : 'canvas.json']);
});
