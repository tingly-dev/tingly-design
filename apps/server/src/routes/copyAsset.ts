import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readEntry } from '../store';

/** Copy one file from the source project into the new one, at the same relative path; a missing source is a report note. */
export async function copyAsset(from: string, dir: string, rel: string, notes: { code: string; detail?: string }[]): Promise<void> {
  const bytes = await readEntry(from, rel);
  if (!bytes) {
    notes.push({ code: 'missingAsset', detail: rel });
    return;
  }
  const dest = join(dir, rel);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}
