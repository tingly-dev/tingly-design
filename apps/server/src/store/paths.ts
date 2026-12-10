import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ErrorKey } from '@dc/i18n';
import {
  AUDIO_TYPES,
  CANVAS_FILE,
  DASH_DATA_TYPES,
  DASH_INDEX,
  DECK_FILE,
  FOLDER_NAME_RE,
  DOC_INDEX,
  DS_INDEX,
  IMAGE_TYPES,
  MOTION_FILE,
  isBoardFile,
  isDashBundlePath,
  isDashFile,
  isDataPath,
  isDocFile,
  isDsTextFile,
  isKeptPath,
  isLayoutFile,
  isMotionFile,
  isPptxImportPath,
  isSlideFile,
  isUploadPath,
  isAudioPath,
  type ProjectKind,
} from '@dc/core';

/**
 * Refusals and paths: what a project file may be, what an asset or a files-pane entry is served as, what
 * kind a folder holds, and what belongs to the project rather than to a sub-project. Pure functions and
 * one error class; no project state, so `store.ts` and feature modules can both import this file.
 */

/**
 * A refused request. `key` names the message in @dc/i18n's `errors` area; the server's error
 * handler words it in the language of the request, so the person reads it in the editor's language.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    public key: ErrorKey,
    public params: Record<string, string | number> = {},
  ) {
    super(key);
  }
}

/** A project's folder name: letters, digits, `-` and `_`, starting with a letter or digit. */
export function isProjectName(name: string): boolean {
  return FOLDER_NAME_RE.test(name);
}

/** A path as a person typed it (`~/work/site`, an absolute path) made absolute, or null when it is neither. */
export function folderPath(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  if (v === '~' || v.startsWith('~/') || v.startsWith('~\\')) return resolve(homedir(), v.slice(2));
  return isAbsolute(v) ? resolve(v) : null;
}

/** The path to show for a folder: `~/…` under the home folder. */
export function showPath(abs: string): string {
  const rel = relative(homedir(), abs);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? `~/${rel.split(sep).join('/')}` : abs;
}

/** A path inside a project that the editor is allowed to read and write. */
export function safeRel(rel: string): string {
  const r = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (r === CANVAS_FILE || isBoardFile(r) || r === DECK_FILE || isSlideFile(r) || isLayoutFile(r)) return r;
  if (isDashFile(r) || isDocFile(r) || isMotionFile(r)) return r;
  // a dashboard frozen into a slide's folder: the one text file of a linked page that is not an artboard
  if (isDashBundlePath(r)) return r;
  // a design system's text files, and a copy of one installed into a canvas, deck or doc (its tokens, and the description a built-in look carries)
  if (isDsTextFile(r) || /^ds\/[a-z0-9][a-z0-9_-]{0,63}\/(tokens\.json|README\.md)$/.test(r)) return r;
  throw new HttpError(400, 'notProjectFile', { path: rel });
}

/** Images and fonts a project keeps beside its files (binary, never edited as text). */
export const ASSET_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
  ttc: 'font/collection',
};

/** The media type a project's binary file is served with. */
export function assetType(rel: string): string {
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
  if (rel.startsWith('audio/')) return AUDIO_TYPES[ext] ?? 'application/octet-stream';
  if (rel.startsWith('uploads/')) return uploadType(ext);
  return (rel.startsWith('data/') ? DASH_DATA_TYPES[ext] : ASSET_TYPES[ext]) ?? 'application/octet-stream';
}

/** A file kept in uploads/ is served as an image, a font, a PDF, an SVG, or else plain text (never as a page or a script). */
function uploadType(ext: string): string {
  if (IMAGE_TYPES[ext]) return IMAGE_TYPES[ext];
  if (ext !== 'svg' && ASSET_TYPES[ext]) return ASSET_TYPES[ext];
  if (ext === 'ico') return 'image/x-icon';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  if (ext === 'svg') return 'image/svg+xml';
  return 'text/plain; charset=utf-8';
}

export function assetRel(rel: string): string {
  const r = rel.replace(/\\/g, '/');
  // a motion piece's sound: `audio/<name>.<ext>`, one folder beside the scenes
  if (isAudioPath(r)) return r;
  // a dashboard's data files: csv, tsv, json, SQLite
  if (isDataPath(r)) return r;
  // what people brought in: files attached to requests, folders they imported
  if (isUploadPath(r) || isKeptPath(r) || isPptxImportPath(r)) return r;
  const m = /^(assets(?:\/[A-Za-z0-9_][A-Za-z0-9_ -]{0,60})?|fonts|ds\/[a-z0-9][a-z0-9_-]{0,63}\/(?:assets(?:\/[A-Za-z0-9_][A-Za-z0-9_ -]{0,60})?|fonts))\/([A-Za-z0-9_-][A-Za-z0-9_. -]{0,120})\.([a-z0-9]+)$/i.exec(r);
  if (!m || r.includes('..') || !ASSET_TYPES[m[3].toLowerCase()]) throw new HttpError(400, 'notAssetPath', { path: rel });
  return r;
}

/** The file that makes a folder a project, and the kind it makes it. */
const INDEX_KINDS = [[DECK_FILE, 'slides'], [DASH_INDEX, 'dashboard'], [DOC_INDEX, 'docs'], [MOTION_FILE, 'motion'], [CANVAS_FILE, 'design'], [DS_INDEX, 'design-system']] as const;

export async function kindOf(dir: string): Promise<ProjectKind | null> {
  for (const [file, kind] of INDEX_KINDS) {
    try {
      await stat(join(dir, file));
      return kind;
    } catch {
      // try the next
    }
  }
  return null;
}

/** `kindOf` for the places that cannot wait: a request's folder lookup and the files of a reference. */
export function kindOfSync(dir: string): ProjectKind | null {
  for (const [file, kind] of INDEX_KINDS) if (existsSync(join(dir, file))) return kind;
  return null;
}

/**
 * A project folder directly inside another project's folder is that project's sub-project
 * (.design/sub-projects.md): it is a project of its own, so the folder that holds it leaves it out of
 * its files, its file watching and its commits. These are the folders a project keeps its own things
 * in, and dot folders, which are never a sub-project's.
 */
const SUB_RESERVED = new Set(['uploads', 'ds', 'data', 'assets', 'fonts', 'slides', 'scenes', 'tabs', 'datasets', 'files', 'renders', 'node_modules']);

/** A folder name a sub-project cannot have: hidden, or one of a project's own folders. */
export function isSubSkipped(folder: string): boolean {
  return folder.startsWith('.') || SUB_RESERVED.has(folder);
}

/** Whether the folder `dir`, named `name` inside a project, is a project of its own. */
function isNestedProject(dir: string, name: string): boolean {
  return !isSubSkipped(name) && kindOfSync(dir) !== null;
}

/** Whether `rel` (a path inside the project folder `dir`) is inside a project nested in it, so it is not this project's file. */
export function inNestedProject(dir: string, rel: string): boolean {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) if (isNestedProject(join(dir, ...parts.slice(0, i)), parts[i - 1])) return true;
  return false;
}

export function isTracked(rel: string): boolean {
  try {
    safeRel(rel);
    return true;
  } catch {
    return false;
  }
}

export async function walk(dir: string, base: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    // a project of its own inside this one is not this project's file
    if (e.isDirectory()) {
      if (isNestedProject(p, e.name)) continue;
      await walk(p, base, out);
    } else {
      const rel = relative(base, p).split(sep).join('/');
      if (isTracked(rel)) out.push(rel);
    }
  }
}



/**
 * A path the files pane may read (never write): any file of the folder that is
 * not internal — no dot segment, no node_modules, nothing outside. The same
 * line `listProjectEntries` lists on, so what is shown is what can be opened.
 */
export function entryRel(rel: string): string {
  const parts = rel.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length && (rel.includes('..') || parts.some((p) => p.startsWith('.') || p === 'node_modules'))) throw new HttpError(400, 'notProjectFile', { path: rel });
  return parts.join('/');
}

/** The media type a listed file is served with: a picture or font as itself, a PDF as itself, the rest plain text (never as a page or a script). */
export function entryType(rel: string): string {
  const ext = rel.slice(rel.lastIndexOf('.') + 1).toLowerCase();
  return ASSET_TYPES[ext] ?? uploadType(ext);
}
