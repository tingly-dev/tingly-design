import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { cleanGroup, projectCard, type ProjectCard } from '@dc/core';
import { PROJECTS_DIR } from '../layout';
import { isProjectName, kindOf, showPath, walk } from './paths';
import { aliasesOfDir, folderGroupOf, isLinked, linkedEntries, refreshMembers, resolveKey, symlinkTarget } from './state';

/**
 * The launcher's project list and the groups projects are filed under. The server never creates a
 * project here: a first start leaves an empty folder alone, and examples arrive only if a host or a
 * person copies them in. Reads project state through `state.ts` and the path rules through `paths.ts`;
 * `store.ts` re-exports it, so callers are unchanged.
 */

const GROUPS_FILE = '.groups.json';

/** Which launcher group each project is filed under; kept beside the projects, not inside one. */
export async function readGroups(): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(await readFile(join(PROJECTS_DIR, GROUPS_FILE), 'utf8')) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) if (isProjectName(k) && cleanGroup(v)) out[resolveKey(k)] = cleanGroup(v);
    return out;
  } catch {
    return {};
  }
}

let groupsWrite: Promise<unknown> = Promise.resolve();
/** Files a project under a group, or out of every group when `group` is empty. */
export function setGroup(name: string, group: string): Promise<void> {
  const next = groupsWrite.then(async () => {
    const all = await readGroups();
    const key = resolveKey(name);
    if (group) all[key] = group;
    else delete all[key];
    await mkdir(PROJECTS_DIR, { recursive: true });
    const tmp = join(PROJECTS_DIR, `${GROUPS_FILE}.tmp-${randomUUID().slice(0, 8)}`);
    await writeFile(tmp, JSON.stringify(all, null, 2) + '\n', 'utf8');
    await rename(tmp, join(PROJECTS_DIR, GROUPS_FILE));
  });
  groupsWrite = next.catch(() => {});
  return next;
}

export async function listProjects(): Promise<ProjectCard[]> {
  await mkdir(PROJECTS_DIR, { recursive: true });
  refreshMembers();
  const groups = await readGroups();
  // the launcher group a person gave a project wins; without one a project in an opened folder is grouped by the folder
  const groupOf = (name: string): Pick<ProjectCard, 'group' | 'folderGroup'> => {
    const f = folderGroupOf(name);
    if (groups[name]) return { group: groups[name], ...(f ? { folderGroup: { ...f, derived: false } } : {}) };
    return f ? { group: basename(f.path), folderGroup: { ...f, derived: true } } : {};
  };
  const out: ProjectCard[] = [];
  const found: { name: string; dir: string; path?: string; symlink?: string }[] = [];
  for (const e of await readdir(PROJECTS_DIR, { withFileTypes: true })) {
    if (!isProjectName(e.name) || isLinked(e.name)) continue;
    if (e.isDirectory()) found.push({ name: e.name, dir: join(PROJECTS_DIR, e.name) });
    // a symbolic link to a folder is a project rooted at its target; a broken one is skipped
    const target = e.isSymbolicLink() ? symlinkTarget(e.name) : null;
    if (target) found.push({ name: e.name, dir: target, symlink: showPath(target) });
  }
  for (const [name, dir] of linkedEntries()) found.push({ name, dir, path: showPath(dir) });
  for (const e of found) {
    const dir = e.dir;
    const kind = await kindOf(dir);
    if (!kind) continue;
    try {
      const files: string[] = [];
      await walk(dir, dir, files);
      let newest = 0;
      for (const f of files) {
        try {
          newest = Math.max(newest, (await stat(join(dir, f))).mtimeMs);
        } catch {
          // gone meanwhile
        }
      }
      const read = (rel: string) => readFile(join(dir, rel), 'utf8').catch(() => undefined);
      out.push({ ...(await projectCard(e.name, kind, files, read, newest ? new Date(newest).toISOString() : null)), ...groupOf(e.name), ...(e.symlink ? { symlink: e.symlink } : {}), ...(e.path ? { path: e.path, ...(aliasesOfDir(e.dir).length ? { aliases: aliasesOfDir(e.dir) } : {}) } : {}) });
    } catch {
      // unreadable index
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
