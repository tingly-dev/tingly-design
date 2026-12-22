import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A Markdown file opened where it lives, as a doc (`.design/standalone-markdown.md`): `tingly-design open
 * ./README.md` makes a doc whose one tab is that file. The doc's own state (doc.json, comments, history,
 * the conversation) lives in the projects folder's `.files/<id>/`, never beside the file; the tab reads
 * and writes the file itself, in place. Everything here runs on temporary folders.
 */

let root: string;
let projects: string;
let folder: string;
let app: typeof import('../src/app').app;
let files: typeof import('../src/markdownFiles');
const auth = { authorization: 'Bearer local-test' };
const req = (path: string, init: RequestInit = {}) => app.request(path, { ...init, headers: { ...auth, ...(init.headers ?? {}) } });
const json = { 'content-type': 'application/json' };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const TAB = 'tabs/file.md';

type Files = { files: Record<string, { content: string; version: string }> };
const filesOf = async (p: string) => ((await (await req(`/api/projects/${p}/files`)).json()) as Files).files;
const put = (p: string, path: string, content: string, baseVersion: string | null) =>
  req(`/api/projects/${p}/file?path=${encodeURIComponent(path)}`, { method: 'PUT', headers: json, body: JSON.stringify({ content, baseVersion }) });

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-mdfile-'));
  projects = join(root, 'projects');
  folder = join(root, 'notes');
  await mkdir(projects, { recursive: true });
  await mkdir(join(folder, 'img'), { recursive: true });
  await writeFile(join(folder, 'README.md'), '---\ntitle: Hi\n---\n# Hello\n\n![a](img/a.png)\n');
  await writeFile(join(folder, 'img', 'a.png'), PNG);
  await writeFile(join(folder, '.env'), 'SECRET=1');
  await writeFile(join(folder, 'notes.txt'), 'plain');
  await writeFile(join(root, 'outside.png'), PNG);
  await symlink(join(root, 'outside.png'), join(folder, 'img', 'escape.png'));
  await symlink(root, join(folder, 'up'));
  vi.stubEnv('DC_PROJECTS', projects);
  vi.stubEnv('DC_CONFIG', join(root, 'config.json'));
  vi.stubEnv('DC_API_TOKEN', 'local-test');
  await writeFile(join(root, 'config.json'), JSON.stringify({ version: 1, log: { level: 'silent' } }));
  ({ app } = await import('../src/app'));
  files = await import('../src/markdownFiles');
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('opening a Markdown file as a doc', () => {
  it('makes a doc whose one tab is the file, with nothing written beside it', async () => {
    const before = (await readdir(folder)).sort();
    const { project, name } = await files.openMarkdownFile(join(folder, 'README.md'));
    expect(name).toBe('README.md');
    expect(project).toMatch(/^md-[A-Za-z0-9_-]{24}$/);
    expect((await readdir(folder)).sort()).toEqual(before);
    const f = await filesOf(project);
    expect(f[TAB].content).toContain('# Hello');
    const doc = JSON.parse(f['doc.json'].content);
    expect(doc.title).toBe('README.md');
    expect(doc.file).toBe('README.md');
    expect(doc.tabs).toEqual([{ id: 'file', title: 'README.md' }]);
    // the doc's state is the server's own, in the projects folder; the browser never learns the path
    expect(JSON.stringify(f)).not.toContain(folder);
  });

  it('gives the same file the same doc, and nothing else in the projects folder', async () => {
    const a = await files.openMarkdownFile(join(folder, 'README.md'));
    const b = await files.openMarkdownFile(join(folder, 'img', '..', 'README.md'));
    expect(a.project).toBe(b.project);
    const listed = (await (await req('/api/projects')).json()) as { name: string }[];
    expect(listed.some((p) => p.name.startsWith('md-'))).toBe(false);
  });

  it('refuses what is not a Markdown file', async () => {
    await expect(files.openMarkdownFile(join(folder, 'notes.txt'))).rejects.toMatchObject({ status: 400 });
    await expect(files.openMarkdownFile(join(folder, 'missing.md'))).rejects.toMatchObject({ status: 404 });
    await mkdir(join(root, 'dir.md'));
    await expect(files.openMarkdownFile(join(root, 'dir.md'))).rejects.toMatchObject({ status: 400 });
    await expect(files.openMarkdownFile('relative/README.md')).rejects.toMatchObject({ status: 400 });
  });

  it('takes a path over HTTP only from the command line that proves it runs here', async () => {
    const body = JSON.stringify({ path: join(folder, 'README.md') });
    expect((await req('/api/md/open', { method: 'POST', headers: json, body })).status).toBe(403);
    expect((await req('/api/md/open', { method: 'POST', headers: { ...json, 'x-dc-open-token': 'guess' }, body })).status).toBe(403);
    const ok = await req('/api/md/open', { method: 'POST', headers: { ...json, 'x-dc-open-token': files.openToken() }, body });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { project: string }).project).toBe((await files.openMarkdownFile(join(folder, 'README.md'))).project);
  });

  it('knows no doc for a name it never gave out', async () => {
    for (const p of ['md-AAAAAAAAAAAAAAAAAAAAAAAA', 'md-nope']) expect((await req(`/api/projects/${p}/files`)).status, p).toBeGreaterThanOrEqual(400);
  });
});

describe('editing the file through the doc', () => {
  it('writes the tab in place: same file, same inode, nothing beside it', async () => {
    const path = join(folder, 'save.md');
    await writeFile(path, '# One\n');
    const ino = (await stat(path)).ino;
    const before = (await readdir(folder)).sort();
    const { project } = await files.openMarkdownFile(path);
    const v = (await filesOf(project))[TAB].version;
    expect((await put(project, TAB, '# Two\n', v)).status).toBe(200);
    expect(await readFile(path, 'utf8')).toBe('# Two\n');
    expect((await stat(path)).ino).toBe(ino);
    expect((await readdir(folder)).sort()).toEqual(before);
  });

  it('refuses to write over a change made outside, and says what the file holds now', async () => {
    const path = join(folder, 'conflict.md');
    await writeFile(path, 'mine\n');
    const { project } = await files.openMarkdownFile(path);
    const v = (await filesOf(project))[TAB].version;
    await writeFile(path, 'theirs\n');
    const r = await put(project, TAB, 'mine, edited\n', v);
    expect(r.status).toBe(409);
    expect(((await r.json()) as { current: { content: string } }).current.content).toBe('theirs\n');
    expect(await readFile(path, 'utf8')).toBe('theirs\n');
  });

  it('keeps comments in the doc’s own state, and finds them again for the same file', async () => {
    const path = join(folder, 'keep.md');
    await writeFile(path, '# Keep\n');
    const { project } = await files.openMarkdownFile(path);
    const comments = JSON.stringify({ threads: [{ id: 't1', tab: 'file', quote: 'Keep', prefix: '', suffix: '', comments: [] }] });
    expect((await put(project, 'comments.json', comments, null)).status).toBe(200);
    expect((await readdir(folder)).includes('comments.json')).toBe(false);
    // a server started again remembers the doc of this file
    files.forgetOpened();
    const again = await files.openMarkdownFile(path);
    expect(again.project).toBe(project);
    expect((await filesOf(project))['comments.json'].content).toBe(comments);
  });

  it('says a file it cannot write is read-only, and leaves it alone', async () => {
    if (process.getuid?.() === 0) return;
    const path = join(folder, 'locked.md');
    await writeFile(path, 'locked\n');
    await chmod(path, 0o444);
    const { project } = await files.openMarkdownFile(path);
    const v = (await filesOf(project))[TAB].version;
    const r = await put(project, TAB, 'changed\n', v);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(await readFile(path, 'utf8')).toBe('locked\n');
    await chmod(path, 0o644);
  });

  it('keeps a version of the file and restores it in place', async () => {
    const path = join(folder, 'versions.md');
    await writeFile(path, '# First\n');
    const { project } = await files.openMarkdownFile(path);
    const made = await req(`/api/projects/${project}/versions`, { method: 'POST', headers: json, body: JSON.stringify({ note: 'first' }) });
    expect(made.status).toBe(200);
    const id = ((await made.json()) as { version: { id: string } }).version.id;
    const v = (await filesOf(project))[TAB].version;
    expect((await put(project, TAB, '# Second\n', v)).status).toBe(200);
    expect((await req(`/api/projects/${project}/versions/${id}/restore`, { method: 'POST' })).status).toBe(200);
    expect(await readFile(path, 'utf8')).toBe('# First\n');
  });

  it('does not remove the file, and takes no other tab', async () => {
    const path = join(folder, 'stay.md');
    await writeFile(path, 'stay\n');
    const { project } = await files.openMarkdownFile(path);
    expect((await req(`/api/projects/${project}/file?path=${encodeURIComponent(TAB)}`, { method: 'DELETE' })).status).toBeGreaterThanOrEqual(400);
    expect(await readFile(path, 'utf8')).toBe('stay\n');
    expect((await put(project, 'tabs/other.md', 'x', null)).status).toBeGreaterThanOrEqual(400);
  });

  it('turns off what would reach past the file: uploads, git, project zips, new projects', async () => {
    const { project } = await files.openMarkdownFile(join(folder, 'README.md'));
    for (const [method, path] of [
      ['GET', 'git'],
      ['GET', 'archive'],
      ['POST', 'assets'],
      ['GET', 'entries'],
      ['POST', 'duplicate'],
      ['POST', 'new-project'],
      ['POST', 'link-page'],
    ] as const) {
      expect((await req(`/api/projects/${project}/${path}`, { method })).status, path).toBe(403);
    }
  });
});

describe('the pictures beside the file', () => {
  const raw = async (rel: string) => {
    const { project } = await files.openMarkdownFile(join(folder, 'README.md'));
    return app.request(`/api/projects/${project}/raw/tabs/${rel}`);
  };

  it('serves a picture written relative to the file', async () => {
    const r = await raw('img/a.png');
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).equals(PNG)).toBe(true);
  });

  it('serves nothing outside the folder, through a link or otherwise', async () => {
    for (const rel of ['%2e%2e/outside.png', '..%2Foutside.png', 'img/escape.png', 'up/outside.png', '%2Fetc%2Fpasswd']) {
      expect((await raw(rel)).status, rel).toBeGreaterThanOrEqual(400);
    }
  });

  it('serves only pictures, not the other files of the folder', async () => {
    for (const rel of ['.env', 'notes.txt', 'README.md']) expect((await raw(rel)).status, rel).toBeGreaterThanOrEqual(400);
  });
});

describe('Claude Code on a file', () => {
  it('asks first: no run until the person allows it, and a refusal is kept', async () => {
    const { project } = await files.openMarkdownFile(join(folder, 'README.md'));
    const state = async () => ((await (await req(`/api/projects/${project}/file-agent`)).json()) as { agent: string | null }).agent;
    expect(await state()).toBe(null);
    const run = () => req(`/api/projects/${project}/delegate`, { method: 'POST', headers: json, body: JSON.stringify({ prompt: 'shorter' }) });
    const refused = await run();
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { code: string }).code).toBe('fileAgentNeedsConsent');
    await req(`/api/projects/${project}/file-agent`, { method: 'POST', headers: json, body: JSON.stringify({ allow: false }) });
    expect(await state()).toBe('denied');
    expect((await run()).status).toBe(403);
    await req(`/api/projects/${project}/file-agent`, { method: 'POST', headers: json, body: JSON.stringify({ allow: true }) });
    expect(await state()).toBe('allowed');
  });

  it('gives an allowed run this one file and the doc’s own folder, never the file’s folder', async () => {
    const { project } = await files.openMarkdownFile(join(folder, 'README.md'));
    const doc = files.fileDocOf(project)!;
    const { agentBrief } = await import('@dc/core');
    const brief = agentBrief({ kind: 'docs', project, dir: doc.dir, absProject: doc.dir, skillFile: '/skills/docs/SKILL.md', ask: { prompt: 'x' }, replyLanguage: '', kindTools: true, newProject: false, images: false, cli: null, readDirs: ['/skills'], files: [doc.file] });
    expect(brief.permissionMode).toBe('default');
    expect(brief.allowedTools).toContain(`Read(/${doc.file})`);
    expect(brief.allowedTools).toContain(`Edit(/${doc.file})`);
    for (const bare of ['Read', 'Edit', 'Write', 'Glob', 'Grep']) expect(brief.allowedTools).not.toContain(bare);
    expect(brief.allowedTools.some((t) => t.includes(`${folder}/**`) || t === `Edit(/${folder})`)).toBe(false);
    expect([...brief.scope.read, ...brief.scope.write]).not.toContain(folder);
  });
});
