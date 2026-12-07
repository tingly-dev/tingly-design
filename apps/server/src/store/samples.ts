import { randomUUID } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { cleanGroup, projectCard, type ProjectCard } from '@dc/core';
import { PROJECTS_DIR, SAMPLES_DIR } from '../layout';
import { logInfo, logWarn } from '../log';
import { isProjectName, kindOf, showPath, walk } from './paths';
import { aliasesOfDir, folderGroupOf, isLinked, linkedEntries, refreshMembers, resolveKey } from './state';

/**
 * The bundled samples and their launcher groups: seeding a new install, renaming samples an older
 * install still has, and the project list the launcher draws. Reads project state through
 * `state.ts` and the path rules through `paths.ts`; `store.ts` re-exports it, so callers are unchanged.
 */

/**
 * A projects folder that does not exist yet starts with the samples, so a
 * host's first visit opens on working sample projects instead of an empty
 * launcher. An existing folder, even an empty one, is left alone: someone
 * who deleted every project does not get the samples back. DC_SAMPLES=0
 * turns this off.
 */
export async function seedSamples(): Promise<boolean> {
  if (process.env.DC_SAMPLES === '0' || SAMPLES_DIR === PROJECTS_DIR) return false;
  if (await stat(PROJECTS_DIR).catch(() => null)) return false;
  if (!(await stat(SAMPLES_DIR).catch(() => null))) return false;
  // whatever a person's machine keeps beside a project (journal, run reports, Claude Code's
  // conversation, the transcript: every dotfile) belongs to whoever used the samples before
  await cp(SAMPLES_DIR, PROJECTS_DIR, { recursive: true, filter: (src) => !/[/\\]\.[^/\\]+$/.test(src) });
  // the samples arrive filed together, so a new install's launcher shows them as one group and the person's
  // own projects land beside it, not mixed in; the grouping is this machine's, like any other
  const samples = (await readdir(SAMPLES_DIR, { withFileTypes: true })).filter((e) => e.isDirectory() && isProjectName(e.name));
  await writeFile(join(PROJECTS_DIR, GROUPS_FILE), JSON.stringify(Object.fromEntries(samples.map((e) => [e.name, SAMPLES_GROUP])), null, 2) + '\n', 'utf8');
  return true;
}

/**
 * Samples that were renamed, old folder name to new. A projects folder seeded before the rename keeps the
 * person's copy (with their edits and history) under the new name, and its launcher group follows. Only a
 * folder that still looks like the old sample moves (same kind, and it shares files with the new sample, so a
 * person's own project that happens to use one of these names stays as it is), a folder already holding the
 * new name is left alone, and so is a linked project. The server does it once at start, not every command.
 */
const RENAMED_SAMPLES: Record<string, string> = {
  'box-console': 'tingly-box-console-canvas',
  'box-usage': 'tingly-box-usage-dashboard',
  'design-guide': 'tingly-design-guide-doc',
  'design-motion': 'tingly-design-motion',
  'harness-motion': 'tingly-design-harness-motion',
  'motion-effects': 'tingly-design-shader-effects-motion',
  'tingly-design-ui': 'tingly-design-ui-canvas',
  'tingly-ds': 'tingly-design-system',
  'tingly-intro': 'tingly-design-intro-slides',
};

async function isOldSample(from: string, sample: string): Promise<boolean> {
  const kind = await kindOf(sample);
  if (!kind || kind !== (await kindOf(from))) return false;
  const [mine, theirs] = [[], []] as [string[], string[]];
  await walk(from, from, mine);
  await walk(sample, sample, theirs);
  // the project's own index file is named the same in every project of a kind, so it proves nothing
  return mine.some((f) => theirs.includes(f) && !/^[^/]+\.json$/.test(f));
}

export async function renameSamples(): Promise<void> {
  if (process.env.DC_SAMPLES === '0' || SAMPLES_DIR === PROJECTS_DIR) return;
  const moved: [string, string][] = [];
  for (const [old, next] of Object.entries(RENAMED_SAMPLES)) {
    const from = join(PROJECTS_DIR, old);
    const to = join(PROJECTS_DIR, next);
    if (isLinked(old) || !(await stat(from).catch(() => null))?.isDirectory() || (await stat(to).catch(() => null))) continue;
    if (!(await isOldSample(from, join(SAMPLES_DIR, next)))) continue;
    try {
      await rename(from, to);
      moved.push([old, next]);
      logInfo('samples.renamed', { from: old, to: next });
    } catch (err) {
      logWarn('samples.rename_failed', { from: old, to: next, error: String(err) });
    }
  }
  if (!moved.length) return;
  groupsWrite = groupsWrite.then(async () => {
    const all = await readGroupsRaw();
    let changed = false;
    for (const [old, next] of moved) {
      if (!(old in all)) continue;
      if (!(next in all)) all[next] = all[old];
      delete all[old];
      changed = true;
    }
    if (!changed) return;
    const tmp = join(PROJECTS_DIR, `${GROUPS_FILE}.tmp-${randomUUID().slice(0, 8)}`);
    await writeFile(tmp, JSON.stringify(all, null, 2) + '\n', 'utf8');
    await rename(tmp, join(PROJECTS_DIR, GROUPS_FILE));
  }).catch((err) => logWarn('samples.groups_failed', { error: String(err) }));
  await groupsWrite;
}

async function readGroupsRaw(): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(join(PROJECTS_DIR, GROUPS_FILE), 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const GROUPS_FILE = '.groups.json';
/** The launcher group the bundled samples are filed under on a fresh install. */
export const SAMPLES_GROUP = 'tingly-design';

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
  const found: { name: string; dir: string; path?: string }[] = [];
  for (const e of await readdir(PROJECTS_DIR, { withFileTypes: true })) {
    if (e.isDirectory() && isProjectName(e.name) && !isLinked(e.name)) found.push({ name: e.name, dir: join(PROJECTS_DIR, e.name) });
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
      out.push({ ...(await projectCard(e.name, kind, files, read, newest ? new Date(newest).toISOString() : null)), ...groupOf(e.name), ...(e.path ? { path: e.path, ...(aliasesOfDir(e.dir).length ? { aliases: aliasesOfDir(e.dir) } : {}) } : {}) });
    } catch {
      // unreadable index
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
