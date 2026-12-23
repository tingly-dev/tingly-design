import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { isNestedProjectFolder, isProjectFilePath, type FileState } from '@dc/core';
import { HttpError, assetRel, entryRel, kindOf, safeRel, showPath, walk } from './paths';
import { isGone, linkedDir, notifyProjectWritten, ownWrites, projectDir } from './state';
import { versionOf } from './write';
import { FILE_TAB, fileDocAsset, fileDocAt, fileDocOf, mappedFile } from './fileDocs';

/**
 * A project's files: the tracked files of a folder or a project read as text, its binary assets and
 * files-pane entries read and written by path, the folder's files listed, and one removed. `store.ts`
 * re-exports these, so callers are unchanged.
 */

export async function readProject(name: string): Promise<Record<string, FileState>> {
  const dir = projectDir(name);
  if (!(await kindOf(dir))) {
    // a link whose folder was deleted or moved away says so, instead of "no project named …"
    if (linkedDir(name) === dir) {
      const err = await stat(dir).then(() => null, (e: NodeJS.ErrnoException) => e);
      if (err) throw new HttpError(404, isGone(err) ? 'folderLost' : 'folderUnreadable', { name, path: showPath(dir) });
    }
    throw new HttpError(404, 'noProject', { name });
  }
  return readFolder(dir);
}

/** Run `fn` over `items` with at most `limit` in flight, keeping the results in the items' order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i], i);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** A project folder's tracked files, wherever it is (the CLI reads a folder it was given without linking it). */
export async function readFolder(dir: string): Promise<Record<string, FileState>> {
  const files: string[] = [];
  await walk(dir, dir, files);
  // a big project has hundreds of files: read them side by side rather than one round trip after another
  const contents = await mapLimit(files, 32, (f) => readFile(join(dir, f), 'utf8'));
  const out: Record<string, FileState> = {};
  for (const [i, f] of files.entries()) out[f] = { content: contents[i], version: versionOf(contents[i]) };
  // a Markdown file opened on its own: its one tab is the file itself
  const fileDoc = fileDocAt(dir);
  if (fileDoc) {
    const content = await readFile(fileDoc.file, 'utf8').catch(() => null);
    if (content !== null) out[FILE_TAB] = { content, version: versionOf(content) };
  }
  return out;
}

export async function writeAsset(name: string, rel: string, bytes: Uint8Array): Promise<void> {
  const path = join(projectDir(name), assetRel(rel));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

export async function readAsset(name: string, rel: string): Promise<Buffer | null> {
  // a picture written relative to a file opened on its own comes from that file's folder, nowhere else
  const fileDoc = fileDocOf(name);
  if (fileDoc && rel.startsWith('tabs/')) return readFile(fileDocAsset(fileDoc, rel.slice('tabs/'.length)));
  try {
    return await readFile(join(projectDir(name), assetRel(rel)));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
}

/** Read one file of the folder for the files pane's preview (read-only; writes go through /file and /assets). */
export async function readEntry(name: string, rel: string): Promise<Buffer | null> {
  try {
    return await readFile(join(projectDir(name), entryRel(rel)));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
}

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
      if (!isProjectFilePath([e.name], 'view')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        // a project of its own is listed in its own panel, not its parent's
        const inner = await readdir(p).catch(() => [] as string[]);
        if (!isNestedProjectFolder(e.name, inner)) await visit(p);
      } else {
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
  if (mappedFile(name, rel)) throw new HttpError(403, 'fileDocNotHere');
  ownWrites.set(`${name}/${rel}`, 'deleted');
  await rm(join(projectDir(name), safeRel(rel)), { force: true });
  notifyProjectWritten(name);
}
