import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { assetTypeOf, isFileDocProject, isMarkdownPath, relativeAssetPath } from '@dc/core/markdownFile';
import { PROJECTS_DIR } from '../layout';
import { HttpError } from './paths';

/**
 * A Markdown file opened where it lives, as a doc (`.design/standalone-markdown.md`). The doc's own
 * state — `doc.json`, comments, history, the conversation — is a folder of the server's own,
 * `<projects>/.files/<id>/`, never beside the file; its one tab, `tabs/file.md`, is the file itself:
 * read from it and written back to it in place (`mappedFile`). The project is named `md-<id>`, the id
 * random and kept in the folder's `.file.json`, so the same file finds the same doc again and the
 * browser never names a path. A dot folder: the launcher, archives and git never see it.
 */

export const FILE_TAB = 'tabs/file.md';
const STATE = () => join(PROJECTS_DIR, '.files');
const MAX_BYTES = 5 * 1024 * 1024;

export interface FileDoc {
  /** `md-<id>` */
  project: string;
  /** the doc's own folder */
  dir: string;
  /** the Markdown file's real path, links resolved when it was opened */
  file: string;
  /** whether Claude Code may read and edit the file: asked on first use, `null` until then */
  agent: 'allowed' | 'denied' | null;
}

interface Saved {
  path: string;
  agent?: 'allowed' | 'denied' | null;
}

const byProject = new Map<string, FileDoc>();
const listeners = new Set<(doc: FileDoc) => void>();

const code = (e: unknown) => (e as NodeJS.ErrnoException).code;

function load(id: string): FileDoc | null {
  const dir = join(STATE(), id);
  try {
    const s = JSON.parse(readFileSync(join(dir, '.file.json'), 'utf8')) as Saved;
    if (typeof s.path !== 'string' || !isAbsolute(s.path)) return null;
    return { project: `md-${id}`, dir, file: s.path, agent: s.agent === 'allowed' || s.agent === 'denied' ? s.agent : null };
  } catch {
    return null;
  }
}

/** The doc a project name stands for, when it is one of these; null for every other name. */
export function fileDocOf(project: string): FileDoc | null {
  if (!isFileDocProject(project)) return null;
  const known = byProject.get(project);
  if (known) return known;
  const doc = load(project.slice('md-'.length));
  if (doc) byProject.set(project, doc);
  return doc;
}

/** The doc whose folder `dir` is, if any. */
export function fileDocAt(dir: string): FileDoc | null {
  if (dirname(dir) !== STATE()) return null;
  return fileDocOf(`md-${basename(dir)}`);
}

/** Every file doc kept here, for the watcher at start-up. */
export function allFileDocs(): FileDoc[] {
  let ids: string[] = [];
  try {
    ids = readdirSync(STATE());
  } catch {
    return [];
  }
  return ids.map((id) => fileDocOf(`md-${id}`)).filter((d): d is FileDoc => !!d);
}

/** Told of each doc as it is opened, so the watcher follows its file. */
export function onFileDocOpen(fn: (doc: FileDoc) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Forget what this process has read (a test of a server started again). */
export function forgetOpened(): void {
  byProject.clear();
}

/** Keep `path` (absolute, as the command line resolved it) open as a doc; the same file always finds the same doc. */
export function openFileDoc(path: string): FileDoc {
  if (!isAbsolute(path)) throw new HttpError(400, 'markdownPathNotAbsolute');
  let file: string;
  try {
    file = realpathSync(path);
  } catch (e) {
    if (code(e) === 'ENOENT') throw new HttpError(404, 'markdownFileMissing', { name: basename(path) });
    throw e;
  }
  const s = statSync(file);
  if (!s.isFile() || !isMarkdownPath(path) || !isMarkdownPath(file)) throw new HttpError(400, 'markdownNotMarkdown', { name: basename(path) });
  if (s.size > MAX_BYTES) throw new HttpError(413, 'markdownTooLarge', { size: '5 MB' });
  let doc = allFileDocs().find((d) => d.file === file);
  if (!doc) {
    const id = randomBytes(18).toString('base64url');
    const dir = join(STATE(), id);
    mkdirSync(join(dir, 'tabs'), { recursive: true, mode: 0o700 });
    const name = basename(file);
    writeFileSync(join(dir, '.file.json'), JSON.stringify({ path: file, agent: null } satisfies Saved, null, 2) + '\n', { mode: 0o600 });
    writeFileSync(join(dir, 'doc.json'), JSON.stringify({ title: name, file: name, tabs: [{ id: 'file', title: name }] }, null, 2) + '\n');
    doc = { project: `md-${id}`, dir, file, agent: null };
    byProject.set(doc.project, doc);
  }
  for (const fn of listeners) fn(doc);
  return doc;
}

/** Record the person's answer about Claude Code on this file. */
export function setFileAgent(doc: FileDoc, allow: boolean): FileDoc {
  const next: FileDoc = { ...doc, agent: allow ? 'allowed' : 'denied' };
  writeFileSync(join(doc.dir, '.file.json'), JSON.stringify({ path: doc.file, agent: next.agent } satisfies Saved, null, 2) + '\n', { mode: 0o600 });
  byProject.set(doc.project, next);
  return next;
}

/** Where a project file really is: the Markdown file for a file doc's tab, null for everything else. */
export function mappedFile(project: string, rel: string): string | null {
  if (rel !== FILE_TAB) return null;
  return fileDocOf(project)?.file ?? null;
}

/** The files of a file doc a request may write: its index, comments and the tab; a design system it wears is installed by its own route. */
export function fileDocWritable(rel: string): boolean {
  return rel === 'doc.json' || rel === 'comments.json' || rel === FILE_TAB;
}

/**
 * A picture written relative to the file, by that path: only inside the file's own folder (links
 * resolved, so one pointing out is refused) and only pictures. The path is checked after decoding.
 */
export function fileDocAsset(doc: FileDoc, rel: string): string {
  const path = relativeAssetPath(rel);
  if (!path || !assetTypeOf(path)) throw new HttpError(404, 'markdownAssetRefused');
  const dir = dirname(doc.file);
  let real: string;
  try {
    real = realpathSync(join(dir, path));
  } catch {
    throw new HttpError(404, 'markdownAssetRefused');
  }
  const inside = relative(dir, real);
  if (!inside || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside) || !assetTypeOf(real) || !statSync(real).isFile()) {
    throw new HttpError(404, 'markdownAssetRefused');
  }
  return real;
}
