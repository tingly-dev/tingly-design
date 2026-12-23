import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { INDEX_FILE, isNestedProjectFolder, isProjectFilePath, outlineProject, pruneVersions, sameFiles, versionDiff, type VersionDetail, type VersionFileDiff, type VersionFiles, type VersionMeta, type VersionTrigger } from '@dc/core';
import { CONFIG } from './config';
import { publish, record } from './hub';
import { logInfo } from './log';
import { FILE_TAB, mappedFile } from './store/fileDocs';
import { entryRel, isTracked, kindOfSync, projectDir, removeFile, withLock, writeAtomic } from './store';

/**
 * Project-level versions (.design/version-history.md): every snapshot is a manifest of the project's
 * files by content hash, and each file's bytes are kept once in a content-addressed object store, both
 * under `.history/` (local: no zip, no commit, same rules as the doc-tab snapshots). Automatic snapshots
 * follow a save burst, throttled; manual and pre-restore snapshots are forced; a restore writes a version
 * forward and keeps the state it replaced so it can itself be restored.
 */

/** The manifest's on-disk shape. A format this code does not know is refused rather than written wrong. */
interface Manifest {
  format: 1;
  id: string;
  at: string;
  trigger: VersionTrigger;
  note?: string;
  files: VersionFiles;
  pages?: number;
  /** bytes of new objects this snapshot stored */
  added?: number;
}

const FORMAT = 1;
/** `2026-12-04T12-34-56-789Z`, the doc-tab snapshots' readable shape, plus a short suffix for same-millisecond writes. */
const VERSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[a-z0-9]{4})?$/;

const everyMs = () => CONFIG.versions.everyMs ?? 5 * 60_000;
const debounceMs = () => CONFIG.versions.debounceMs ?? 1500;
const keepN = () => Math.floor(CONFIG.versions.keep ?? 30);
const keepDays = () => CONFIG.versions.days ?? 30;

const rootOf = (project: string) => join(projectDir(project), '.history');
const versionsDir = (project: string) => join(rootOf(project), 'versions');
const objectsDir = (project: string) => join(rootOf(project), 'objects');
const manifestPath = (project: string, id: string) => join(versionsDir(project), `${id}.json`);

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function writeRaw(path: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + `.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  await writeFile(tmp, bytes);
  await rename(tmp, path);
}

const exists = (path: string) => stat(path).then(() => true, () => false);

/**
 * Every file of the project a version holds: what a person brought in and what a tool wrote, but not
 * dot files (the journal, `.history` itself, renders), `node_modules`, `renders/` or a nested sub-project
 * (that project keeps its own history). The same line the archive and the files pane draw.
 */
export async function scanPaths(project: string): Promise<string[]> {
  const dir = projectDir(project);
  const out: string[] = [];
  const visit = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const rel = relative(dir, join(d, e.name)).split(sep);
      if (!isProjectFilePath(rel, 'share')) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) {
        // a project of its own inside this one is not this project's file
        if (isNestedProjectFolder(e.name, await readdir(p).catch(() => []))) continue;
        await visit(p);
      } else {
        out.push(relative(dir, p).split(sep).join('/'));
      }
    }
  };
  await visit(dir);
  // a Markdown file opened on its own: its one tab is the file itself (store/fileDocs.ts)
  if (mappedFile(project, FILE_TAB)) out.push(FILE_TAB);
  return out.sort();
}

async function hashProject(project: string): Promise<VersionFiles> {
  const dir = projectDir(project);
  const files: VersionFiles = {};
  for (const rel of await scanPaths(project)) {
    const buf = await readFile(mappedFile(project, rel) ?? join(dir, rel)).catch(() => null);
    if (buf) files[rel] = { h: hashOf(buf), s: buf.length };
  }
  return files;
}

function metaOf(m: Manifest): VersionMeta {
  const vals = Object.values(m.files);
  return {
    id: m.id,
    at: m.at,
    trigger: m.trigger,
    note: m.note,
    files: vals.length,
    bytes: vals.reduce((n, f) => n + f.s, 0),
    added: m.added,
    pages: m.pages,
  };
}

async function readManifests(project: string): Promise<Manifest[]> {
  let names: string[];
  try {
    names = (await readdir(versionsDir(project))).filter((n) => n.endsWith('.json')).sort().reverse();
  } catch {
    return [];
  }
  const out: Manifest[] = [];
  for (const name of names) {
    try {
      const m = JSON.parse(await readFile(join(versionsDir(project), name), 'utf8')) as Manifest;
      if (m && typeof m.id === 'string' && m.files && typeof m.files === 'object') out.push(m);
    } catch {
      // a torn manifest is not a version; the next one still is
    }
  }
  return out;
}

async function readManifest(project: string, id: string): Promise<Manifest | null> {
  if (!VERSION_ID.test(id)) return null;
  try {
    const m = JSON.parse(await readFile(manifestPath(project, id), 'utf8')) as Manifest;
    return m && typeof m.id === 'string' && m.files && typeof m.files === 'object' ? m : null;
  } catch {
    return null;
  }
}

/** Take one snapshot. Identical to the newest version (or taken inside the automatic throttle) means none. */
async function snapshot(project: string, trigger: VersionTrigger, note: string | undefined, force: boolean): Promise<VersionMeta | null> {
  const dir = projectDir(project);
  const kind = kindOfSync(dir);
  if (!kind) return null;
  const manifests = await readManifests(project);
  const latest = manifests[0];
  if (trigger === 'auto' && !force && latest && Date.now() - Date.parse(latest.at) < everyMs()) return null;

  const files: VersionFiles = {};
  const texts: Record<string, string> = {};
  let added = 0;
  await mkdir(objectsDir(project), { recursive: true });
  for (const rel of await scanPaths(project)) {
    const buf = await readFile(mappedFile(project, rel) ?? join(dir, rel)).catch(() => null);
    if (!buf) continue;
    const h = hashOf(buf);
    files[rel] = { h, s: buf.length };
    if (isTracked(rel)) texts[rel] = buf.toString('utf8');
    const object = join(objectsDir(project), h);
    if (!(await exists(object))) {
      await writeRaw(object, buf);
      added += buf.length;
    }
  }
  // an automatic snapshot of what the last one already holds says nothing; a manual one still carries its note
  if (latest && sameFiles(latest.files, files) && trigger !== 'manual') return null;

  let pages: number | undefined;
  try {
    pages = outlineProject(kind, texts).items.length;
  } catch {
    // a project whose index cannot be read still gets a version; it just cannot say how many pages
  }
  const at = new Date().toISOString();
  const id = at.replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 4);
  const manifest: Manifest = { format: FORMAT, id, at, trigger, note: note?.trim().slice(0, 200) || undefined, files, pages, added };
  await writeRaw(manifestPath(project, id), Buffer.from(JSON.stringify(manifest)));
  await prune(project);
  return metaOf(manifest);
}

/** Drop the automatic versions the retention rule names, then the objects no kept version uses. */
async function prune(project: string): Promise<void> {
  const manifests = await readManifests(project);
  const doomed = pruneVersions(manifests.map(metaOf), Date.now(), keepN(), keepDays());
  if (!doomed.length) return;
  for (const id of doomed) await rm(manifestPath(project, id), { force: true });
  const kept = await readManifests(project);
  const used = new Set<string>();
  for (const m of kept) for (const f of Object.values(m.files)) used.add(f.h);
  let names: string[];
  try {
    names = await readdir(objectsDir(project));
  } catch {
    return;
  }
  for (const name of names) if (!used.has(name)) await rm(join(objectsDir(project), name), { force: true });
}

/** One version operation per project at a time: a restore never runs beside the automatic snapshot it woke. */
const chains = new Map<string, Promise<unknown>>();
function inChain<T>(project: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(project) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  chains.set(
    project,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

// --------------------------------------------------------------- automatic snapshots

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** After a write or delete settles: snapshot once the burst is quiet (the throttle decisions happen then). */
export function noteProjectWrite(project: string): void {
  const prev = timers.get(project);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    timers.delete(project);
    void inChain(project, () => withLock(project, () => snapshot(project, 'auto', undefined, false))).catch(() => undefined);
  }, debounceMs());
  timer.unref?.();
  timers.set(project, timer);
}

// --------------------------------------------------------------- reading

interface VersionUsage {
  versions: VersionMeta[];
  usage: { bytes: number; objects: number };
  limits: { keep: number; days: number; everyMs: number };
}

/** The versions newest first, the disk the kept objects use, and the retention thresholds in force. */
export async function listVersions(project: string): Promise<VersionUsage> {
  const manifests = await readManifests(project);
  const seen = new Set<string>();
  let bytes = 0;
  for (const m of manifests) {
    for (const f of Object.values(m.files)) {
      if (seen.has(f.h)) continue;
      seen.add(f.h);
      bytes += f.s;
    }
  }
  return { versions: manifests.map(metaOf), usage: { bytes, objects: seen.size }, limits: { keep: keepN(), days: keepDays(), everyMs: everyMs() } };
}

/** One version and what restoring it over the project as it is now would change. */
export async function versionDetail(project: string, id: string): Promise<VersionDetail | null> {
  const m = await readManifest(project, id);
  if (!m) return null;
  if (m.format !== FORMAT) throw new VersionFormatError('format');
  const changes = versionDiff(m.files, await hashProject(project));
  const totals = { changed: 0, added: 0, removed: 0, same: 0 };
  for (const f of changes) totals[f.status]++;
  return { version: metaOf(m), changes, totals };
}

export class VersionFormatError extends Error {}

// --------------------------------------------------------------- writing

/** A manual version ("Save a version"), or the forced snapshot an important operation takes before it. */
export function createVersion(project: string, note?: string, trigger: 'manual' | 'before' = 'manual'): Promise<VersionMeta | null> {
  return inChain(project, () => withLock(project, () => snapshot(project, trigger, note, true)));
}

interface RestoreResult {
  restored: string;
  /** the version the state before this restore was kept as (null when nothing differed) */
  backup: string | null;
  /** the version this restore created (the project after restoring) */
  version: string | null;
  /** text files written back, with what they said before and now (the toast's Undo uses `backup`, not these) */
  files: { path: string; before: string | null; after: string | null }[];
  /** pictures, fonts and data written back or removed */
  binary: number;
  same: boolean;
}

/**
 * Write a version forward over the project, as one change: the current state becomes a `before` version
 * first, files added since the version are removed, the restored state becomes a `restore` version, and
 * the change log says so. The editor hears the same file events a hand edit makes. Refused while Claude
 * Code is running (the caller checks before taking the lock).
 */
export function restoreVersion(project: string, id: string, summary: string): Promise<RestoreResult> {
  return inChain(project, () => withLock(project, () => restoreLocked(project, id, summary)));
}

async function restoreLocked(project: string, id: string, summary: string): Promise<RestoreResult> {
  const manifest = await readManifest(project, id);
  if (!manifest) throw new VersionFormatError('missing');
  if (manifest.format !== FORMAT) throw new VersionFormatError('format');
  const dir = projectDir(project);
  const current = await hashProject(project);
  if (sameFiles(manifest.files, current)) return { restored: id, backup: null, version: null, files: [], binary: 0, same: true };

  // the state this restore replaces is itself a version, so the restore can be restored in turn
  await snapshot(project, 'before', `Before restoring ${id}`, true);
  const backup = (await readManifests(project)).find((m) => sameFiles(m.files, current))?.id ?? null;

  const files: RestoreResult['files'] = [];
  let binary = 0;
  const writes = Object.entries(manifest.files).filter(([rel, ent]) => current[rel]?.h !== ent.h);
  // check every object the restore needs before writing the first file, so a damaged store cannot half-restore
  for (const [, ent] of writes) if (!(await exists(join(objectsDir(project), ent.h)))) throw new VersionFormatError('missing');
  for (const [rel, ent] of writes) {
    const buf = await readFile(join(objectsDir(project), ent.h));
    if (isTracked(rel)) {
      const after = buf.toString('utf8');
      const before = await readFile(mappedFile(project, rel) ?? join(dir, rel), 'utf8').catch(() => null);
      const version = await writeAtomic(project, rel, after);
      publish(project, { type: 'file', path: rel, content: after, version, actor: 'human' });
      files.push({ path: rel, before, after });
    } else {
      await writeRaw(join(dir, entryRel(rel)), buf);
      publish(project, { type: 'assets', path: rel });
      binary++;
    }
  }
  const index = kindOfSync(dir);
  for (const rel of Object.keys(current)) {
    if (rel in manifest.files) continue;
    // the index file is the project's identity: without it the project cannot be opened to undo this restore (same as Go)
    if (index && rel === INDEX_FILE[index]) continue;
    if (isTracked(rel)) {
      const before = await readFile(mappedFile(project, rel) ?? join(dir, rel), 'utf8').catch(() => null);
      await removeFile(project, rel);
      publish(project, { type: 'delete', path: rel, actor: 'human' });
      files.push({ path: rel, before, after: null });
    } else {
      await rm(join(dir, entryRel(rel)), { force: true });
      publish(project, { type: 'assets', path: rel });
      binary++;
    }
  }
  publish(project, { type: 'entries' });

  // the restored state is a version too, so the timeline keeps a point for it
  const made = await snapshot(project, 'restore', undefined, true);
  if (files.length || binary) {
    await record(project, { actor: 'human', file: id, summary });
    logInfo('version.restore', { project, id, writes: files.filter((f) => f.after !== null).length, removes: files.filter((f) => f.after === null).length, binary });
  }
  return { restored: id, backup, version: made?.id ?? null, files, binary, same: false };
}

export { VERSION_ID };
