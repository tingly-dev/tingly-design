import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { FileState } from '@dc/core';
import { HttpError, kindOf, showPath, walk } from './paths';
import { isGone, linkedDir, projectDir } from './state';
import { versionOf } from './write';

/**
 * Reading a project: the tracked files of a folder, and a project's files by name. `store.ts`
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
  return out;
}
