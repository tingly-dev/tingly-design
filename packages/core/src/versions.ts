/**
 * Project-level version history (.design/version-history.md): what a snapshot's metadata says, how a
 * snapshot differs from the project as it is now, and which automatic versions the retention rule drops.
 * The files themselves live in the server's `.history/` content-addressed store; this module is pure and
 * runs in both the server and the editor, so the two agree on what the list means.
 */

export type VersionTrigger = 'auto' | 'manual' | 'before' | 'restore';

/** One file in a snapshot: its content hash and size. Unchanged files repeat their hash in each manifest. */
interface VersionFileHash {
  h: string;
  s: number;
}

export type VersionFiles = Record<string, VersionFileHash>;

/** A version as the timeline lists it, without the file map. */
export interface VersionMeta {
  id: string;
  /** when it was taken (ISO) */
  at: string;
  trigger: VersionTrigger;
  /** a manual version's note or a pre-restore marker */
  note?: string;
  /** how many files the snapshot holds */
  files: number;
  /** the project's bytes at that version */
  bytes: number;
  /** bytes of objects this snapshot added (what it cost on disk; zero when nothing new was stored) */
  added?: number;
  /** pages the kind's index describes: boards, slides, scenes, tabs, datasets, components */
  pages?: number;
}

type VersionFileStatus = 'same' | 'changed' | 'added' | 'removed';

/** One file's part in a restore. `before`/`after` are byte sizes; `added` means the version has a file the project has not. */
export interface VersionFileDiff {
  path: string;
  status: VersionFileStatus;
  before?: number;
  after?: number;
}

/** What restoring `target` over the project as it is (`current`) would do, sorted by path. */
export function versionDiff(target: VersionFiles, current: VersionFiles): VersionFileDiff[] {
  const paths = [...new Set([...Object.keys(target), ...Object.keys(current)])].sort();
  return paths.map((path) => {
    const a = target[path];
    const b = current[path];
    if (a && b) return a.h === b.h ? { path, status: 'same', before: b.s, after: a.s } : { path, status: 'changed', before: b.s, after: a.s };
    if (a) return { path, status: 'added', after: a.s };
    return { path, status: 'removed', before: b!.s };
  });
}

/** Whether two snapshots hold exactly the same files (same paths, same hashes). */
export function sameFiles(a: VersionFiles, b: VersionFiles): boolean {
  const pa = Object.keys(a);
  if (pa.length !== Object.keys(b).length) return false;
  return pa.every((path) => b[path]?.h === a[path].h);
}

/**
 * The automatic versions the retention rule drops: automatic snapshots beyond the newest `keep`, or
 * older than `days` (0 turns the age limit off). Manual versions, the pre-restore snapshot and the
 * version a restore creates are never listed, and the newest automatic version always stays.
 */
export function pruneVersions(versions: VersionMeta[], now: number, keep: number, days: number): string[] {
  const autos = versions.filter((v) => v.trigger === 'auto').sort((a, b) => b.at.localeCompare(a.at));
  if (!autos.length) return [];
  const cutoff = days > 0 ? now - days * 86_400_000 : -Infinity;
  const doomed = new Set<string>();
  autos.forEach((v, i) => {
    if (i >= Math.max(1, keep) || Date.parse(v.at) < cutoff) doomed.add(v.id);
  });
  doomed.delete(autos[0].id);
  return [...doomed];
}
