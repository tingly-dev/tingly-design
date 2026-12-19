import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { freeName, projectCard, type TrashedProject } from '@dc/core';
import { activeDelegates } from './delegate';
import { HttpError, PROJECTS_DIR, kindOf, linkedProjects, projectDir, readGroups, setGroup, symlinkTarget, walk } from './store';
import { logInfo } from './log';

/**
 * Deleting a project moves its folder, history and all, into `<projects>/.trash/<id>/` with the
 * launcher group it was filed under kept beside it (`<id>.json`); nothing is lost until "Delete
 * forever". A dot folder is not a project name, so the launcher, the watcher and the archive never see it.
 */
const TRASH = join(PROJECTS_DIR, '.trash');

interface Meta {
  name: string;
  deletedAt: string;
  group?: string;
}

const idOk = (id: string) => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id);

async function readMeta(id: string): Promise<Meta | null> {
  try {
    const m = JSON.parse(await readFile(join(TRASH, `${id}.json`), 'utf8')) as Meta;
    return typeof m.name === 'string' ? m : null;
  } catch {
    return null;
  }
}

export async function trashProject(name: string): Promise<{ id: string }> {
  const dir = projectDir(name);
  const target = symlinkTarget(name);
  if ((!target && dir !== join(PROJECTS_DIR, name)) || linkedProjects().has(name)) throw new HttpError(409, 'notInProjects', { name });
  if (!(await kindOf(dir))) throw new HttpError(404, 'noProject', { name });
  if (activeDelegates.has(name)) throw new HttpError(409, 'projectBusy');
  const id = `${name}-${Date.now().toString(36)}${randomUUID().slice(0, 4)}`;
  const group = (await readGroups())[name];
  await mkdir(TRASH, { recursive: true });
  await writeFile(join(TRASH, `${id}.json`), JSON.stringify({ name, deletedAt: new Date().toISOString(), ...(group ? { group } : {}) } satisfies Meta) + '\n', 'utf8');
  if (target) {
    // a symbolic link goes to the trash, never the folder it points at; kept absolute so a relative link still resolves from there
    await symlink(target, join(TRASH, id), 'dir');
    await unlink(join(PROJECTS_DIR, name));
  } else await rename(dir, join(TRASH, id));
  if (group) await setGroup(name, '');
  logInfo('project.trashed', { project: name, id });
  return { id };
}

export async function listTrash(): Promise<TrashedProject[]> {
  const out: TrashedProject[] = [];
  for (const e of await readdir(TRASH, { withFileTypes: true }).catch(() => [])) {
    if (!(e.isDirectory() || e.isSymbolicLink()) || !idOk(e.name)) continue;
    // a trashed symbolic link is read through to its folder; a broken one has no kind and is skipped
    const dir = e.isSymbolicLink() ? await realpath(join(TRASH, e.name)).catch(() => join(TRASH, e.name)) : join(TRASH, e.name);
    const [kind, meta] = [await kindOf(dir), await readMeta(e.name)];
    if (!kind || !meta) continue;
    try {
      const files: string[] = [];
      await walk(dir, dir, files);
      let newest = 0;
      for (const f of files) newest = Math.max(newest, (await stat(join(dir, f)).catch(() => null))?.mtimeMs ?? 0);
      const read = (rel: string) => readFile(join(dir, rel), 'utf8').catch(() => undefined);
      out.push({ ...(await projectCard(meta.name, kind, files, read, newest ? new Date(newest).toISOString() : null)), id: e.name, deletedAt: meta.deletedAt });
    } catch {
      // unreadable index: left in the trash, only "Delete forever" reaches it
    }
  }
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

/** Put a trashed project back under its own name, or the next free one when the name has been used since. */
export async function restoreTrash(id: string): Promise<{ name: string }> {
  const meta = idOk(id) ? await readMeta(id) : null;
  if (!meta || !(await lstat(join(TRASH, id)).catch(() => null))) throw new HttpError(404, 'noTrashed');
  const taken = new Set(await readdir(PROJECTS_DIR).catch(() => [] as string[]));
  for (const n of linkedProjects().keys()) taken.add(n);
  const name = freeName(meta.name, taken);
  await rename(join(TRASH, id), join(PROJECTS_DIR, name));
  await rm(join(TRASH, `${id}.json`), { force: true });
  if (meta.group && name === meta.name) await setGroup(name, meta.group);
  logInfo('project.restored', { project: name, id });
  return { name };
}

/** Delete forever; without an id, the whole trash. `rm` removes a trashed symbolic link itself and never follows it. */
export async function purgeTrash(id?: string): Promise<void> {
  if (id === undefined) return void (await rm(TRASH, { recursive: true, force: true }));
  if (!idOk(id)) throw new HttpError(404, 'noTrashed');
  await rm(join(TRASH, id), { recursive: true, force: true });
  await rm(join(TRASH, `${id}.json`), { force: true });
  logInfo('project.purged', { id });
}
