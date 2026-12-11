import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Links kept in `.links.json` (.design/project-folders.md). A link whose folder was deleted or
 * moved away is stale: the path is free again, and a new project may take the link's place.
 * A folder that still exists — readable or not — keeps its link.
 *
 * The store reads `DC_PROJECTS` and `DC_CONFIG` once, when they are imported, so both are set before the import.
 */

type Store = typeof import('../src/store');

let root: string;
let store: Store;
const at = (...p: string[]) => join(root, ...p);

/** The refusal a call makes, for checking its status and message key. */
async function refusal(fn: () => Promise<unknown>): Promise<{ status: number; key: string; params: Record<string, unknown> }> {
  try {
    await fn();
  } catch (e) {
    return e as { status: number; key: string; params: Record<string, unknown> };
  }
  throw new Error('expected the call to be refused');
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dc-links-'));
  process.env.DC_PROJECTS = join(root, 'projects');
  process.env.DC_CONFIG = join(root, 'config.json');
  await mkdir(process.env.DC_PROJECTS, { recursive: true });
  await writeFile(process.env.DC_CONFIG, JSON.stringify({ version: 1, log: { level: 'silent' } }));
  store = await import('../src/store');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  delete process.env.DC_PROJECTS;
  delete process.env.DC_CONFIG;
});

describe('a linked folder that is gone', () => {
  it('is reported as free with the stale link named', async () => {
    const abs = at('work', 'site');
    const name = await store.linkFolder(abs, true);
    await rm(abs, { recursive: true, force: true });
    expect(await store.inspectFolder(abs)).toMatchObject({ state: 'free', staleLink: name });
  });

  it('lets a new project take its place under the same name', async () => {
    const abs = at('work', 'site');
    const name = await store.linkFolder(abs, true);
    await rm(abs, { recursive: true, force: true });
    expect(await store.linkFolder(abs, true)).toBe(name);
    await store.createProject(name, 'Site again', 'design');
    expect((await stat(join(abs, 'canvas.json'))).isFile()).toBe(true);
  });

  it('says the folder is lost when the link is opened, not that the project is missing', async () => {
    const abs = at('work', 'gone site');
    const name = await store.linkFolder(abs, true);
    await rm(abs, { recursive: true, force: true });
    const e = await refusal(() => store.readProject(name));
    expect(e).toMatchObject({ status: 404, key: 'folderLost' });
    expect(e.params.path).toContain('gone site');
  });

  it('works for a path with spaces and several levels', async () => {
    const abs = at('work', 'my site', 'design');
    const name = await store.linkFolder(abs, true);
    await store.createProject(name, 'My site', 'design');
    await rm(abs, { recursive: true, force: true });
    const again = await store.linkFolder(abs, true);
    expect(again).toBe(name);
    await store.createProject(again, 'My site again', 'design');
    expect((await stat(join(abs, 'canvas.json'))).isFile()).toBe(true);
  });
});

describe('a linked folder that is still there', () => {
  it('is opened by its name and refuses a second project', async () => {
    const abs = at('work', 'kept');
    const name = await store.linkFolder(abs, true);
    await store.createProject(name, 'Kept', 'design');
    expect(await store.inspectFolder(abs)).toMatchObject({ state: 'project' });
    expect(await store.linkFolder(abs, false)).toBe(name);
    const e = await refusal(() => store.linkFolder(abs, true));
    expect(e).toMatchObject({ status: 409, key: 'folderHasProject' });
  });

  it('is not replaced even when it is empty', async () => {
    const abs = at('work', 'empty');
    await store.linkFolder(abs, true);
    await mkdir(abs, { recursive: true });
    const e = await refusal(() => store.linkFolder(abs, true));
    expect(e).toMatchObject({ status: 409, key: 'folderHasProject' });
  });

  it('does not turn a missing folder inside the projects folder into a stale link', async () => {
    // only a real `.links.json` entry can be stale; a name in the projects folder is not one
    const abs = join(process.env.DC_PROJECTS!, 'not-a-link');
    const e = await refusal(() => store.linkFolder(abs, true));
    expect(e).toMatchObject({ status: 409, key: 'folderHasProject' });
    expect(store.linkedProjects().has('not-a-link')).toBe(false);
  });

  it('keeps its link when it cannot be read (a disk that is not mounted yet)', async () => {
    if (process.getuid?.() === 0) return; // root reads through the permission bits
    const parent = at('work', 'locked');
    const abs = join(parent, 'site');
    await mkdir(abs, { recursive: true });
    const name = await store.linkFolder(abs, true);
    await chmod(parent, 0o000);
    try {
      expect(await store.inspectFolder(abs)).toMatchObject({ state: 'free', unreadable: true });
      const create = await refusal(() => store.linkFolder(abs, true));
      expect(create).toMatchObject({ status: 409, key: 'folderUnreadable' });
      const open = await refusal(() => store.readProject(name));
      expect(open).toMatchObject({ status: 404, key: 'folderUnreadable' });
      // the link was not dropped: the folder is not gone
      expect(store.linkedProjects().get(name)).toBe(abs);
    } finally {
      await chmod(parent, 0o755);
    }
  });
});
