import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  archiveKeeps, isNestedProjectFolder, INDEX_FILE, kindOfFiles, isBoardFile, isDashBundlePath, isDashFile, isDocFile, isDsTextFile,
  isLayoutFile, isMotionFile, isSlideFile, isDeckCss, type ProjectKind,
} from '@dc/core';
import type { TFunction } from '@dc/i18n';
import { assetRel, HttpError, isProjectName, linkedProjects, PROJECTS_DIR, isSymlinkEntry, projectDir, resolveKey, symlinkTarget, withLock } from './store';

const embeddedBoard = (rel: string) => rel.startsWith('uploads/') && isBoardFile(rel);
const text: Record<ProjectKind, (rel: string) => boolean> = {
  design: isBoardFile,
  slides: rel => isDeckCss(rel) || isSlideFile(rel) || isLayoutFile(rel) || isDashBundlePath(rel) || embeddedBoard(rel),
  motion: rel => isMotionFile(rel) || embeddedBoard(rel),
  docs: isDocFile,
  dashboard: isDashFile,
  'design-system': isDsTextFile,
};

// This is a filename guard, not an attempt to identify secrets in arbitrary project content.
const credential = /(^|[._ -])(credentials?|secrets?|tokens?|api[-_]?key|auth)([._ -]|$)/i;
const installed = /^ds\/[a-z0-9][a-z0-9_-]{0,63}\/(tokens\.json|README\.md)$/;
function restricted(kind: ProjectKind, rel: string): boolean {
  // a design system's tokens, and the tokens card its page writes, are design files, not credentials
  if (kind === 'design-system' && (rel === 'tokens.json' || rel === 'tokens.css' || rel === 'api/tokens.md')) return false;
  const parts = rel.split('/');
  if (installed.test(rel)) parts.pop();
  return parts.some(s => credential.test(s));
}

function asset(kind: ProjectKind, rel: string): boolean {
  if (rel.startsWith('data/') && kind !== 'dashboard') return false;
  try {
    return assetRel(rel) === rel;
  } catch {
    return false;
  }
}

function requestedName(body: string): string | undefined {
  const bad = new HttpError(400, 'badRequest', { detail: 'name' });
  let value: unknown;
  try { value = JSON.parse(body.trim() || '{}'); } catch { throw bad; }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => k !== 'name')) throw bad;
  if (!('name' in value)) return;
  if (typeof value.name !== 'string' || !isProjectName(value.name)) throw new HttpError(400, 'badProjectName');
  return value.name;
}

async function inspect(path: string) {
  try { return await lstat(path); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

// Only read the inspected inode. O_NOFOLLOW guards the leaf; also check the canonical path
// after opening, since a directory in the path could have changed during the walk.
async function regular(path: string) {
  const before = await inspect(path);
  if (!before?.isFile() || before.nlink !== 1) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await file.stat();
    if (actual.dev !== before.dev || actual.ino !== before.ino || actual.nlink !== 1 || await realpath(path) !== path) {
      throw new HttpError(500, 'writeFailed');
    }
    return file;
  } catch (e) {
    await file.close();
    throw e;
  }
}

async function copyFiles(src: string, stage: string, kind: ProjectKind, base = ''): Promise<void> {
  const dir = join(src, base);
  if (await realpath(dir) !== dir) throw new HttpError(500, 'writeFailed');
  const entries = await readdir(dir, { withFileTypes: true });
  // Unlike an archive, never include a sub-project, even inside an asset folder.
  if (base && isNestedProjectFolder(basename(base), entries.map(e => e.name))) return;
  for (const e of entries) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (!archiveKeeps(rel, { journal: false }) || e.name.includes('\\')) continue;
    if (rel === INDEX_FILE[kind]) continue;
    if (e.isDirectory()) {
      await copyFiles(src, stage, kind, rel);
      continue;
    }
    const body = text[kind](rel) || installed.test(rel);
    if (!body && !asset(kind, rel)) continue;
    const file = e.isFile() && !restricted(kind, rel) && await regular(join(src, rel));
    if (!file) {
      if (body) throw new HttpError(500, 'writeFailed');
      continue;
    }
    try {
      const out = join(stage, rel);
      await mkdir(dirname(out), { recursive: true });
      await pipeline(file.createReadStream(), createWriteStream(out, { flags: 'wx' }));
    } finally {
      await file.close();
    }
  }
}

async function publish(stage: string, source: string, requested?: string): Promise<string> {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '-copy' : `-copy-${n}`;
    const name = requested ?? source.slice(0, 64 - suffix.length) + suffix;
    const moved = await withLock(name, async () => {
      if (linkedProjects().has(name) || resolveKey(name) !== name || isSymlinkEntry(name)) return false;
      const target = projectDir(name);
      if (await inspect(target)) return false;
      try {
        await rename(stage, target);
        return true;
      } catch (e) {
        if (await inspect(target)) return false;
        throw e;
      }
    });
    if (moved) return name;
    if (requested) throw new HttpError(409, 'projectExists', { name });
  }
}

export async function duplicateProject(source: string, body: string, t: TFunction): Promise<string> {
  const requested = requestedName(body);
  const missing = new HttpError(404, 'noProject', { name: source });
  const dir = projectDir(source);
  if (linkedProjects().has(source) || resolveKey(source) !== source) throw missing;
  let stage: string | undefined;
  try {
    if (!(await inspect(dir))?.isDirectory()) throw missing;
    // a symbolic link in the projects folder copies its target's content (projectDir is already its real path)
    const src = symlinkTarget(source) ?? join(await realpath(PROJECTS_DIR), source);
    const kind = kindOfFiles(await readdir(src));
    if (!kind) throw missing;
    const index = INDEX_FILE[kind];
    const file = await regular(join(src, index));
    if (!file) throw missing;
    const raw = await file.readFile('utf8').finally(() => file.close());
    let data;
    try { data = JSON.parse(raw); } catch { throw new HttpError(400, 'badIndex', { file: index }); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'badIndex', { file: index });
    const title = typeof data.title === 'string' && data.title.trim() || source;
    data.title = t('app.duplicateProjectTitle', { title });
    stage = await mkdtemp(join(PROJECTS_DIR, '.duplicate-'));
    await copyFiles(src, stage, kind);
    await writeFile(join(stage, index), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
    const name = await publish(stage, source, requested);
    stage = undefined;
    return name;
  } catch (e) {
    if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {});
    throw e instanceof HttpError ? e : new HttpError(500, 'writeFailed');
  }
}
