import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FileState } from '@dc/core';
import { keepReplaced } from '../history';
import { safeRel } from './paths';
import { notifyProjectWritten, ownWrites, projectDir } from './state';

/**
 * A project file's content and version: how it is read, and how it is written atomically. `ownWrites`
 * and the write locks stay in `state.ts`; the per-file history stays in `history.ts` (which imports
 * state/paths, never `store.ts`). `store.ts` re-exports these, so callers are unchanged.
 */

export function versionOf(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
}

export async function readOne(name: string, rel: string): Promise<FileState | null> {
  try {
    const content = await readFile(join(projectDir(name), safeRel(rel)), 'utf8');
    return { content, version: versionOf(content) };
  } catch {
    return null;
  }
}

export async function writeAtomic(name: string, rel: string, content: string): Promise<string> {
  const path = join(projectDir(name), safeRel(rel));
  await keepReplaced(name, rel, path, content);
  await mkdir(dirname(path), { recursive: true });
  // unique per write: two writes of one file in the same millisecond must not share a temp file
  const tmp = path + `.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  await writeFile(tmp, content, 'utf8');
  const v = versionOf(content);
  ownWrites.set(`${name}/${rel}`, v);
  await rename(tmp, path);
  notifyProjectWritten(name);
  return v;
}
