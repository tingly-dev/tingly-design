import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { Reference } from '@dc/core';
import { HttpError, folderPath, isProjectName, kindOf, kindOfSync, showPath } from './paths';
import { nameOfFolder, projectDir, projectsIn, withLock } from './state';

/**
 * The other work a project may consult: projects and opened folders, by absolute path, in the
 * project's own `.references.json` (local to this machine like `.image.json`, so it neither goes
 * into a zip nor a commit). A request to Claude Code is given these folders to read, never to
 * change (.design/folder-groups.md). Reads project state through `state.ts`; `store.ts` re-exports
 * these functions, so callers are unchanged.
 */
const REFS_FILE = '.references.json';

export function readRefs(project: string): Reference[] {
  let paths: unknown[] = [];
  try {
    paths = (JSON.parse(readFileSync(join(projectDir(project), REFS_FILE), 'utf8')) as { paths?: unknown[] }).paths ?? [];
  } catch {
    // none yet
  }
  const own = projectDir(project);
  const out: Reference[] = [];
  for (const v of paths) {
    if (typeof v !== 'string' || !isAbsolute(v)) continue;
    const abs = resolve(v);
    if (abs === own || out.some((r) => r.abs === abs)) continue;
    out.push(describeRef(abs));
  }
  return out;
}

function describeRef(abs: string): Reference {
  const path = showPath(abs);
  if (!existsSync(abs)) return { path, abs, state: 'missing' };
  const kind = kindOfSync(abs);
  if (kind) return { path, abs, state: 'project', kind, ...(nameOfFolder(abs) ? { name: nameOfFolder(abs) } : {}) };
  const inside = projectsIn(abs);
  return inside.length ? { path, abs, state: 'group', members: inside.map((m) => ({ name: m.folder, kind: m.kind })) } : { path, abs, state: 'missing' };
}

/**
 * Replaces a project's references. Each entry is a folder (absolute or `~/…`) or the name of a listed project
 * (what a backend that keeps its folders to itself takes, `docs/integration/backend-contract.md`), and must be
 * a project or a folder of projects, not the project itself.
 */
export async function writeRefs(project: string, input: unknown[]): Promise<Reference[]> {
  const own = projectDir(project);
  if (!(await kindOf(own))) throw new HttpError(404, 'noProject', { name: project });
  const abss: string[] = [];
  for (const v of input) {
    const abs = typeof v === 'string' ? (folderPath(v) ?? (isProjectName(v.trim()) ? projectDir(v.trim()) : null)) : null;
    if (!abs) throw new HttpError(400, 'badFolderPath', { path: String(v) });
    if (abs === own) throw new HttpError(400, 'refSelf');
    const r = describeRef(abs);
    if (r.state === 'missing') throw new HttpError(404, 'noProjectInFolder', { path: r.path });
    if (!abss.includes(abs)) abss.push(abs);
  }
  await withLock(project, () => writeFile(join(own, REFS_FILE), JSON.stringify({ paths: abss }, null, 2) + '\n', 'utf8'));
  return readRefs(project);
}
