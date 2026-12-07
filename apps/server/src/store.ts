import { readdir, rm, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { safeRel } from './store/paths';
import { notifyProjectWritten, ownWrites, projectDir } from './store/state';

export { PROJECTS_DIR, ROOT as REPO_ROOT } from './layout';
export type { FileState, FolderGroup, Reference } from '@dc/core';
export * from './store/create';
export * from './store/dsAssets';
export * from './store/files';
export * from './store/paths';
export * from './store/refs';
export * from './store/samples';
export * from './store/write';
export * from './store/state';

/**
 * Every file of a project's folder, for the files pane: what a person brought in or a tool wrote,
 * beside the editor's own files. The same line as the archive and git: dot files (the journal, the
 * transcript, renders/, …) and node_modules are never listed. Paths only — content is served by /raw/.
 */
export async function listProjectEntries(name: string): Promise<{ path: string; size: number; mtime: number }[]> {
  const dir = projectDir(name);
  const out: { path: string; size: number; mtime: number }[] = [];
  const visit = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await visit(p);
      else {
        try {
          const st = await stat(p);
          out.push({ path: relative(dir, p).split(sep).join('/'), size: st.size, mtime: st.mtimeMs });
        } catch {
          // vanished between readdir and stat
        }
      }
    }
  };
  await visit(dir);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function removeFile(name: string, rel: string): Promise<void> {
  ownWrites.set(`${name}/${rel}`, 'deleted');
  await rm(join(projectDir(name), safeRel(rel)), { force: true });
  notifyProjectWritten(name);
}
