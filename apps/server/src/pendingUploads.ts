import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { projectDir } from './store';
import { publish } from './hub';

/**
 * Attachments a request bar uploaded and no request has sent yet. The bar uploads a file the
 * moment it is picked, pasted or dropped (as Tingly Box's composer does), so a file taken off the
 * request, or left in a box nobody sent, would stay in uploads/ for good. The server remembers
 * the uploads it created: the bar discards one it took off (`DELETE /uploads`), a request that
 * carries one keeps it, and one still unsent after a day is removed. Only a file this upload
 * wrote is remembered, never one that was there already (attachments are named by content, so
 * the same file sent before is the same path). See .design/composer.md §5.
 */
export const PENDING_UPLOAD_TTL = 24 * 60 * 60 * 1000;

const pending = new Map<string, Map<string, number>>();

/** An attachment upload created this file. */
export function notePendingUpload(project: string, rel: string, now = Date.now()): void {
  let paths = pending.get(project);
  if (!paths) pending.set(project, (paths = new Map()));
  paths.set(rel, now);
  void sweepPendingUploads(now);
}

/** A request carries these: they are the project's now. */
export function markUploadsSent(project: string, attachments: { path?: string }[] | undefined): void {
  const paths = pending.get(project);
  if (!paths) return;
  for (const a of attachments ?? []) if (a.path) paths.delete(a.path);
}

async function remove(project: string, rel: string): Promise<void> {
  try {
    await rm(join(projectDir(project), rel), { force: true });
    publish(project, { type: 'assets', path: rel });
  } catch {
    // the project is gone or renamed: nothing to clean
  }
}

/** Removes an upload that was never sent; false when it is not one (sent, or there before). */
export async function discardPendingUpload(project: string, rel: string): Promise<boolean> {
  const paths = pending.get(project);
  if (!paths?.delete(rel)) return false;
  await remove(project, rel);
  return true;
}

/** Removes the uploads left unsent for longer than PENDING_UPLOAD_TTL. */
export async function sweepPendingUploads(now = Date.now()): Promise<void> {
  for (const [project, paths] of pending) {
    for (const [rel, at] of paths) {
      if (now - at < PENDING_UPLOAD_TTL) continue;
      paths.delete(rel);
      await remove(project, rel);
    }
  }
}
