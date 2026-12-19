import { mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A symbolic link directly in the projects folder that points at a project folder is a project of its own,
 * named by the link (.design/project-folders.md §6). The link is all the server ever moves or removes:
 * the folder it points at is the person's and stays where it is.
 */

let root: string;
let projects: string;
let outside: string;
let app: typeof import('../src/app').app;
const auth = { authorization: 'Bearer local-test' };
const req = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });

async function docProject(dir: string, title: string) {
  await mkdir(join(dir, 'tabs'), { recursive: true });
  await writeFile(join(dir, 'doc.json'), JSON.stringify({ title, tabs: [{ id: 'a', title: 'A' }] }));
  await writeFile(join(dir, 'tabs', 'a.md'), '# Hello\n');
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-symlinks-'));
  projects = join(root, 'projects');
  outside = join(root, 'elsewhere');
  await mkdir(projects, { recursive: true });
  vi.stubEnv('DC_PROJECTS', projects);
  vi.stubEnv('DC_CONFIG', join(root, 'config.json'));
  vi.stubEnv('DC_API_TOKEN', 'local-test');
  await writeFile(join(root, 'config.json'), JSON.stringify({ version: 1, log: { level: 'silent' } }));
  await docProject(join(outside, 'site'), 'Site');
  await symlink(join(outside, 'site'), join(projects, 'site'));
  // a relative link resolves from the projects folder
  await docProject(join(outside, 'rel'), 'Relative');
  await symlink(join('..', 'elsewhere', 'rel'), join(projects, 'rel'));
  // links that are not projects: gone, a file, a loop, a folder with no project
  await symlink(join(outside, 'missing'), join(projects, 'broken'));
  await writeFile(join(outside, 'note.txt'), 'x');
  await symlink(join(outside, 'note.txt'), join(projects, 'file'));
  await symlink(join(projects, 'loop'), join(projects, 'loop'));
  await mkdir(join(outside, 'plain'));
  await symlink(join(outside, 'plain'), join(projects, 'plain'));
  // resolved once only: a link to another link (two hops) is not a project
  await symlink(join(outside, 'site'), join(outside, 'hop'));
  await symlink(join(outside, 'hop'), join(projects, 'chain'));
  // nor is a project folder reached by a link that is itself a link in the projects folder
  await symlink(join(projects, 'site'), join(projects, 'again'));
  ({ app } = await import('../src/app'));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('a symbolic link in the projects folder', () => {
  it('is listed under the link name with its real path, and broken, file and looping links are skipped', async () => {
    const res = await req('/api/projects');
    expect(res.status).toBe(200);
    const cards = (await res.json()) as { name: string; title: string; symlink?: string; path?: string }[];
    const names = cards.map((c) => c.name).sort();
    expect(names).toEqual(['rel', 'site']);
    const site = cards.find((c) => c.name === 'site')!;
    expect(site.title).toBe('Site');
    expect(site.symlink).toContain('elsewhere');
    // not a `path`: the launcher treats it as a project of the projects folder (trash, duplicate)
    expect(site.path).toBeUndefined();
  });

  it('opens and saves into the target folder', async () => {
    const files = (await (await req('/api/projects/site/files')).json()).files as Record<string, { content: string; version: string }>;
    expect(files['tabs/a.md'].content).toBe('# Hello\n');
    const put = await req('/api/projects/site/file?path=tabs/a.md', {
      method: 'PUT',
      body: JSON.stringify({ content: '# Changed\n', baseVersion: files['tabs/a.md'].version }),
    });
    expect(put.status).toBe(200);
    expect(await readFile(join(outside, 'site', 'tabs', 'a.md'), 'utf8')).toBe('# Changed\n');
    // still a link, the write did not replace it with a folder
    expect(lstatSync(join(projects, 'site')).isSymbolicLink()).toBe(true);
  });

  it('works for a relative link', async () => {
    const files = (await (await req('/api/projects/rel/files')).json()).files as Record<string, unknown>;
    expect(Object.keys(files)).toContain('doc.json');
  });

  it('answers a broken, file, looping or two-hop link as no project, without an error', async () => {
    for (const name of ['broken', 'file', 'loop', 'plain', 'chain', 'again']) {
      const res = await req(`/api/projects/${name}/files`);
      expect(res.status, name).toBe(404);
    }
    // nothing is written through a link that is not followed, and its name stays taken
    const put = await req('/api/projects/chain/file?path=tabs/x.md', { method: 'PUT', body: JSON.stringify({ content: 'x', baseVersion: null }) });
    expect(put.status).toBe(404);
    await expect(stat(join(outside, 'site', 'tabs', 'x.md'))).rejects.toThrow();
    const made = await req('/api/projects', { method: 'POST', body: JSON.stringify({ name: 'broken', kind: 'docs', title: 'x' }) });
    expect(made.status).toBe(409);
    expect(lstatSync(join(projects, 'broken')).isSymbolicLink()).toBe(true);
  });

  it('roots the project at the real target', async () => {
    const { projectDir } = await import('../src/store');
    expect(projectDir('site')).toBe(await realpath(join(outside, 'site')));
    expect(projectDir('rel')).toBe(await realpath(join(outside, 'rel')));
  });

  it('keeps refusing a link inside the project that leaves it', async () => {
    await writeFile(join(outside, 'secret.md'), 'secret');
    await symlink(join(outside, 'secret.md'), join(outside, 'site', 'tabs', 'leak.md'));
    try {
      const copy = await req('/api/projects/site/duplicate', { method: 'POST', body: '{"name":"leaky"}' });
      expect(copy.status).toBe(500);
      expect(await readdir(projects)).not.toContain('leaky');
    } finally {
      await rm(join(outside, 'site', 'tabs', 'leak.md'));
    }
  });

  it('duplicates the content into the projects folder', async () => {
    const res = await req('/api/projects/site/duplicate', { method: 'POST', body: '{"name":"site-own"}' });
    expect(res.status).toBe(200);
    const st = lstatSync(join(projects, 'site-own'));
    expect(st.isDirectory() && !st.isSymbolicLink()).toBe(true);
    expect(await readFile(join(projects, 'site-own', 'tabs', 'a.md'), 'utf8')).toBe('# Changed\n');
  });

  it('moves only the link to the trash, restores it, and delete forever leaves the target', async () => {
    const trashed = await req('/api/projects/rel', { method: 'DELETE' });
    expect(trashed.status).toBe(200);
    const { id } = (await trashed.json()) as { id: string };
    await expect(stat(join(projects, 'rel'))).rejects.toThrow();
    expect((await stat(join(outside, 'rel', 'doc.json'))).isFile()).toBe(true);
    // the trashed link still resolves from inside .trash
    const list = (await (await req('/api/trash')).json()) as { id: string; name: string }[];
    expect(list.map((t) => t.id)).toContain(id);
    const restored = await req(`/api/trash/${id}/restore`, { method: 'POST' });
    expect(await restored.json()).toEqual({ name: 'rel' });
    expect(lstatSync(join(projects, 'rel')).isSymbolicLink()).toBe(true);
    expect((await (await req('/api/projects/rel/files')).json()).files).toHaveProperty('doc.json');

    const again = (await (await req('/api/projects/rel', { method: 'DELETE' })).json()) as { id: string };
    expect((await req(`/api/trash/${again.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(await readdir(join(projects, '.trash'))).not.toContain(again.id);
    expect(await readFile(join(outside, 'rel', 'tabs', 'a.md'), 'utf8')).toBe('# Hello\n');
    expect(await readlink(join(projects, 'site'))).toBe(join(outside, 'site'));
  });

  it('empties the whole trash without touching a trashed link\'s target', async () => {
    await docProject(join(outside, 'gone'), 'Gone');
    await symlink(join(outside, 'gone'), join(projects, 'gone'));
    expect((await req('/api/projects/gone', { method: 'DELETE' })).status).toBe(200);
    expect((await req('/api/trash', { method: 'DELETE' })).status).toBe(200);
    expect(await readFile(join(outside, 'gone', 'tabs', 'a.md'), 'utf8')).toBe('# Hello\n');
  });
});
