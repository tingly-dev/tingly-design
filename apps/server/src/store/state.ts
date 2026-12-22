import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FolderGroup, ProjectKind } from '@dc/core';
import { CONFIG } from '../config';
import { PROJECTS_DIR } from '../layout';
import { repoOf } from '../git';
import { fileDocOf } from './fileDocs';
import { HttpError, folderPath, isProjectName, isSubSkipped, kindOf, kindOfSync, showPath } from './paths';

/**
 * The server's one copy of the state every project path depends on: linked project folders, opened
 * folder groups and their members, the per-project write locks, and the versions this server wrote.
 * Every function that reads or changes them lives here; `store.ts` re-exports it and feature modules
 * import it, so a Map or Set is never declared twice (a copy would split links, locks or write dedupe).
 */

/** Is this name already a project (a folder in the projects folder, a linked folder, or a group member)? */
export function projectNameTaken(name: string): boolean {
  if (!isProjectName(name)) return true;
  return links.has(name) || memberNames.has(name) || existsSync(join(PROJECTS_DIR, name)) || isSymlinkEntry(name);
}

// ---------------------------------------------------------------- symbolic links in the projects folder

/** Is there a symbolic link (working or not) of this name directly in the projects folder? */
export function isSymlinkEntry(name: string): boolean {
  try {
    return lstatSync(join(PROJECTS_DIR, name)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** A symbolic link in the projects folder that is not followed: it holds its name but is no project. */
export function isUnusableSymlink(name: string): boolean {
  return isSymlinkEntry(name) && !symlinkTarget(name);
}

/** The names of the symbolic links directly in the projects folder, working or not. */
export function symlinkEntries(): string[] {
  try {
    return readdirSync(PROJECTS_DIR, { withFileTypes: true }).filter((e) => e.isSymbolicLink() && isProjectName(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
}

/**
 * A symbolic link directly in the projects folder (`ln -s ~/work/site <projects>/site`) that points at a
 * folder is a project named by the link, rooted at the target's real path (.design/project-folders.md §6).
 * Only links at this one level are trusted: a link inside a project keeps the rules every project has.
 * The link is resolved once: a target that is itself a link (a chain of hops), a broken link, a link to a file or a loop gives null; the caller sees no project, never an error.
 */
export function symlinkTarget(name: string): string | null {
  if (!isProjectName(name) || !isSymlinkEntry(name)) return null;
  try {
    // resolved once, never recursively: the link's own target must be a real folder, not another link
    const target = resolve(PROJECTS_DIR, readlinkSync(join(PROJECTS_DIR, name)));
    return lstatSync(target).isDirectory() ? realpathSync(target) : null;
  } catch {
    return null;
  }
}

export function projectDir(name: string): string {
  if (!isProjectName(name)) throw new HttpError(400, 'badProjectName');
  // a Markdown file opened on its own: the doc's state is a folder of the server's own (fileDocs.ts)
  const fileDoc = fileDocOf(name);
  if (fileDoc) return fileDoc.dir;
  const known = links.get(name);
  if (known) return known;
  const target = symlinkTarget(name);
  if (target) return target;
  // a link that is not followed (broken, to a file, a loop, or a link to another link) is no project: nothing is read or written through it
  if (isSymlinkEntry(name)) throw new HttpError(404, 'noProject', { name });
  const inProjects = join(PROJECTS_DIR, name);
  // a project made in an opened folder a moment ago is not in the list yet
  if (folders.size && !existsSync(inProjects)) {
    refreshMembers();
    return links.get(name) ?? inProjects;
  }
  return inProjects;
}

// ---------------------------------------------------------------- projects kept elsewhere

/**
 * A project folder anywhere on disk, opened or created from the launcher, is
 * listed in `.links.json` beside the projects (`{ name: absolute path }`), so
 * it gets a flat name like every other project and the rest of the server,
 * the editor's `?p=` and Claude Code delegation need no second kind of
 * address. Removing a link never touches the folder. `server.links: false`
 * turns it off for a host that keeps every project in its own data folder.
 */
const LINKS_FILE = '.links.json';
export const LINKS_ON = CONFIG.server.links;

/**
 * A linked project's name is made from its folder, so the same folder always answers to the same
 * name: the folder's own name and a short stamp of its path, `site-3f9a1c`. Two folders called
 * `site` are two projects with two names, and what `?p=` says never depends on what was linked first.
 */
function idFor(abs: string): string {
  const slug = basename(abs).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|-+$/g, '').slice(0, 48).replace(/[-_]+$/, '') || 'project';
  return `${slug}-${createHash('sha1').update(abs).digest('hex').slice(0, 6)}`;
}

/** Linked folders by their name (`idFor`), and the other names the file still holds for them (earlier versions named them by hand or in order of arrival). */
const links = new Map<string, string>();
const aliases = new Map<string, string>();
if (LINKS_ON) {
  const stored = readLinks().map(([key, dir]): [string, string] => [key, resolve(dir)]);
  for (const [key, dir] of stored) {
    links.set(idFor(dir), dir);
    if (key !== idFor(dir)) aliases.set(key, dir);
  }
  // the file is rewritten once, when it still lacks a folder's name made from its path
  const keys = new Set(stored.map(([key]) => key));
  if ([...links.keys()].some((id) => !keys.has(id))) setTimeout(() => void saveLinks().catch(() => {}), 0);
}

/** The older names a linked project is still known by. */
function aliasesOf(dir: string): string[] {
  return [...aliases].filter(([, d]) => d === dir).map(([k]) => k);
}

/**
 * The name a key answers to now: itself, or the name made from the folder an older key was given
 * to (the names earlier versions wrote into `.links.json`, still found in bookmarks, host
 * messages and the sources a design system or an imported board remembers). A folder of that name
 * in the projects folder, or a link under it, comes first. Only the edges call this (the editor
 * opening an address, a source named in a request, the command line); everything else is keyed
 * by the name made from the path, so a project has one key in the hub, the journal and the runs.
 */
export function resolveKey(key: string): string {
  const old = aliases.get(key);
  if (!old || links.has(key) || !isProjectName(key) || existsSync(join(PROJECTS_DIR, key))) return key;
  return idFor(old);
}

function readLinks(): [string, string][] {
  try {
    const raw = JSON.parse(readFileSync(join(PROJECTS_DIR, LINKS_FILE), 'utf8')) as Record<string, unknown>;
    return Object.entries(raw).filter((e): e is [string, string] => isProjectName(e[0]) && typeof e[1] === 'string' && isAbsolute(e[1]));
  } catch {
    return [];
  }
}

/** Every linked project: name → absolute folder. */
export function linkedProjects(): ReadonlyMap<string, string> {
  return links;
}

/** A failed `stat`/`readdir`: the path is gone (deleted, or moved away with a parent), as opposed to present but unreadable. */
export function isGone(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * What is at a folder: a project of some kind, nothing (free to create in), or something else.
 * A path whose folder is gone is free; when a link still points at it, `staleLink` names that link
 * so the caller can say the folder is lost rather than silent about it. A folder that is there but
 * the server cannot read (`unreadable`) is not free: its link must stay, and nothing may be created over it.
 */
export async function inspectFolder(input: string): Promise<{ path: string; state: 'project' | 'group' | 'free' | 'busy' | 'file'; kind?: ProjectKind; name?: string; repo?: string; members?: { name: string; kind: ProjectKind }[]; group?: string; staleLink?: string; unreadable?: boolean }> {
  const abs = folderPath(input);
  if (!abs) throw new HttpError(400, 'badFolderPath', { path: input });
  const path = showPath(abs);
  const st = await stat(abs).catch((e: unknown) => e as NodeJS.ErrnoException);
  // the folder is already a repository of its own (one around it does not count: .design/project-git.md)
  const repo = await repoOf(abs);
  const inRepo = repo ? { repo: showPath(repo) } : {};
  if (st instanceof Error) {
    const gone = isGone(st);
    // only a path that is really gone is free again: an unreadable folder keeps its link
    const linked = gone ? linkedNameOf(abs) : undefined;
    return { path, state: 'free', ...(linked ? { staleLink: linked } : {}), ...(gone ? {} : { unreadable: true }), ...inRepo };
  }
  if (!st.isDirectory()) return { path, state: 'file' };
  const kind = await kindOf(abs);
  if (kind) return { path, state: 'project', kind, name: nameOfFolder(abs), ...inRepo };
  const inside = projectsIn(abs);
  if (inside.length) return { path, state: 'group', members: inside.slice(0, MEMBERS_SHOWN).map((m) => ({ name: m.folder, kind: m.kind })), ...(groupIdOf(abs) ? { group: groupIdOf(abs) } : {}), ...inRepo };
  const entries = (await readdir(abs).catch(() => [])).filter((e) => !e.startsWith('.'));
  return { path, state: entries.length ? 'busy' : 'free', ...inRepo };
}

/** The folders inside a folder, for the launcher's folder picker; a path that does not exist falls back to its nearest existing parent. */
export async function browseFolder(input: string): Promise<{ path: string; abs: string; parent: string | null; sep: string; dirs: { name: string; kind?: ProjectKind }[]; more: boolean }> {
  if (input.trim() && !folderPath(input)) throw new HttpError(400, 'badFolderPath', { path: input });
  let abs = folderPath(input) ?? homedir();
  while (!(await stat(abs).catch(() => null))?.isDirectory()) {
    const up = dirname(abs);
    if (up === abs) break;
    abs = up;
  }
  const LIMIT = 500;
  const found: string[] = [];
  for (const e of await readdir(abs, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.')) continue;
    // a link to a folder counts as a folder
    if (e.isDirectory() || (e.isSymbolicLink() && (await stat(join(abs, e.name)).catch(() => null))?.isDirectory())) found.push(e.name);
  }
  found.sort((a, b) => a.localeCompare(b));
  const dirs = await Promise.all(found.slice(0, LIMIT).map(async (name) => ({ name, kind: (await kindOf(join(abs, name))) ?? undefined })));
  const up = dirname(abs);
  return { path: showPath(abs), abs, parent: up === abs ? null : up, sep, dirs, more: found.length > LIMIT };
}

/** The name a folder is linked under, if it is (`nameOfFolder` also names a folder inside the projects folder). */
function linkedNameOf(abs: string): string | undefined {
  for (const [name, dir] of links) if (dir === abs) return name;
  return undefined;
}

/** The project name a folder already answers to: a folder in the projects folder, or one already linked. */
export function nameOfFolder(abs: string): string | undefined {
  const linked = linkedNameOf(abs);
  if (linked) return linked;
  if (dirname(abs) === PROJECTS_DIR && isProjectName(basename(abs))) return basename(abs);
  // a folder already linked into the projects folder by a symbolic link answers to the link's name
  return symlinkEntries().find((name) => symlinkTarget(name) === abs);
}

let linksWrite: Promise<unknown> = Promise.resolve();
function saveLinks(): Promise<void> {
  const next = linksWrite.then(async () => {
    await mkdir(PROJECTS_DIR, { recursive: true });
    const tmp = join(PROJECTS_DIR, `${LINKS_FILE}.tmp-${randomUUID().slice(0, 8)}`);
    await writeFile(tmp, JSON.stringify({ ...Object.fromEntries(aliases), ...Object.fromEntries([...links].filter(([name]) => !memberNames.has(name))) }, null, 2) + '\n', 'utf8');
    await rename(tmp, join(PROJECTS_DIR, LINKS_FILE));
  });
  linksWrite = next.catch(() => {});
  return next;
}

/** Listeners told when a folder is linked or unlinked (the file watcher). */
const linkListeners = new Set<(name: string, dir: string | null) => void>();
export function onLinksChange(fn: (name: string, dir: string | null) => void): void {
  linkListeners.add(fn);
}

/**
 * A name for a project folder in this process only, without adding it to the list on disk: the
 * command line exporting a folder given by its path opens it in the editor this way, and the
 * launcher never shows it.
 */
export async function visitFolder(abs: string): Promise<string> {
  const known = nameOfFolder(abs);
  if (known) return known;
  const name = idFor(abs);
  links.set(name, abs);
  return name;
}

/**
 * Opens a project folder that lives anywhere: its name when it already has
 * one, else a new link. `create` links a folder that is missing or empty, for
 * a new project to be written into.
 */
export async function linkFolder(input: string, create = false): Promise<string> {
  if (!LINKS_ON) throw new HttpError(403, 'linksOff');
  const abs = folderPath(input);
  if (!abs) throw new HttpError(400, 'badFolderPath', { path: input });
  const at = await inspectFolder(abs);
  // a folder that exists but cannot be read right now is not gone: never create over it, never drop its link
  if (at.unreadable) throw new HttpError(create ? 409 : 404, 'folderUnreadable', { path: at.path });
  if (create ? at.state !== 'free' : at.state !== 'project') {
    throw new HttpError(create ? 409 : 404, create ? (at.state === 'project' ? 'folderHasProject' : 'folderNotEmpty') : at.state === 'free' ? 'noFolder' : 'noProjectInFolder', { path: at.path });
  }
  const known = nameOfFolder(abs);
  if (known) {
    if (!create) return known;
    // `create` only reaches here when the path is free, which for a linked project means its folder was
    // deleted or moved away: the link is stale and the new project takes its place. A folder that still
    // exists (even empty) keeps its link and is refused as before.
    if (!at.staleLink) throw new HttpError(409, 'folderHasProject', { path: at.path });
    // forget the stale registration and the older names it answered to, never the folder
    links.delete(known);
    for (const [old, d] of aliases) if (d === abs) aliases.delete(old);
  }
  // a folder a project keeps its own files in would be read as part of that project, not as a project beside them
  if (create && kindOfSync(dirname(abs)) && isSubSkipped(basename(abs))) throw new HttpError(400, 'subReserved', { name: basename(abs) });
  const name = idFor(abs);
  links.set(name, abs);
  await saveLinks();
  for (const fn of linkListeners) fn(name, abs);
  return name;
}

/** Takes a linked project off the list. Its folder and files stay where they are. */
export async function unlinkProject(key: string): Promise<void> {
  const name = resolveKey(key);
  const dir = links.get(name);
  if (!dir) throw new HttpError(404, 'notLinked', { name: key });
  if (memberNames.has(name)) throw new HttpError(409, 'inFolderGroup', { name: key });
  links.delete(name);
  for (const [old, d] of aliases) if (d === dir) aliases.delete(old);
  await saveLinks();
  for (const fn of linkListeners) fn(name, null);
}

// ---------------------------------------------------------------- directory groups

/**
 * A folder that holds projects side by side can be opened as a group (`.folders.json` beside
 * `.links.json`, `{ id: absolute path }`): its project subfolders, one level down, are its members.
 * Members are found by looking, never stored, so a project made in the folder (by hand, by Claude
 * Code) appears without anyone registering it. They join `links` like any project kept elsewhere,
 * under the same path-made name, and are told apart by `memberNames` so the links file never
 * holds them. Closing a group forgets the folder, not a file in it (.design/folder-groups.md).
 */
const FOLDERS_FILE = '.folders.json';
const MEMBERS_SHOWN = 200;
const folders = new Map<string, string>();
/** Projects that are in `links` only because a registered folder holds them, and the folder (its id) that does. */
const memberNames = new Set<string>();
const memberOf = new Map<string, string>();
if (LINKS_ON) {
  try {
    const raw = JSON.parse(readFileSync(join(PROJECTS_DIR, FOLDERS_FILE), 'utf8')) as Record<string, unknown>;
    for (const v of Object.values(raw)) if (typeof v === 'string' && isAbsolute(v)) folders.set(idFor(resolve(v)), resolve(v));
  } catch {
    // none opened yet
  }
  refreshMembers();
}

/** The projects directly inside a folder: their folder name, path and kind. Hidden folders and folders that are not projects are not listed. */
export function projectsIn(abs: string): { folder: string; dir: string; kind: ProjectKind }[] {
  const out: { folder: string; dir: string; kind: ProjectKind }[] = [];
  let entries;
  try {
    entries = readdirSync(abs, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || !(e.isDirectory() || e.isSymbolicLink())) continue;
    const dir = join(abs, e.name);
    try {
      if (!statSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    const kind = kindOfSync(dir);
    if (kind) out.push({ folder: e.name, dir, kind });
  }
  return out.sort((a, b) => a.folder.localeCompare(b.folder));
}

/** The sub-projects directly inside a project folder: their folder name, path and kind. */
export function subsIn(dir: string): { folder: string; dir: string; kind: ProjectKind }[] {
  return projectsIn(dir).filter((m) => !isSubSkipped(m.folder));
}

function groupIdOf(abs: string): string | undefined {
  const id = idFor(abs);
  return folders.has(id) ? id : undefined;
}

/** Looks at every opened folder again: new projects join, projects that left go. Called when the list is made and when a name is not known. */
export function refreshMembers(): void {
  const seen = new Set<string>();
  const added: [string, string][] = [];
  for (const [id, abs] of folders) {
    for (const m of projectsIn(abs)) {
      const name = idFor(m.dir);
      // a project the person opened on its own, or that sits in the projects folder, stays what it was
      if ((links.has(name) && !memberNames.has(name)) || dirname(m.dir) === PROJECTS_DIR) continue;
      seen.add(name);
      memberOf.set(name, id);
      if (!links.has(name)) {
        links.set(name, m.dir);
        added.push([name, m.dir]);
      }
      memberNames.add(name);
    }
  }
  for (const name of [...memberNames]) {
    if (seen.has(name)) continue;
    memberNames.delete(name);
    memberOf.delete(name);
    links.delete(name);
  }
  for (const [name, dir] of added) for (const fn of linkListeners) fn(name, dir);
}

let foldersWrite: Promise<unknown> = Promise.resolve();
function saveFolders(): Promise<void> {
  const next = foldersWrite.then(async () => {
    await mkdir(PROJECTS_DIR, { recursive: true });
    const tmp = join(PROJECTS_DIR, `${FOLDERS_FILE}.tmp-${randomUUID().slice(0, 8)}`);
    await writeFile(tmp, JSON.stringify(Object.fromEntries(folders), null, 2) + '\n', 'utf8');
    await rename(tmp, join(PROJECTS_DIR, FOLDERS_FILE));
  });
  foldersWrite = next.catch(() => {});
  return next;
}

/** Every opened folder with the projects it holds now. */
export function folderGroups(): FolderGroup[] {
  refreshMembers();
  return [...folders].map(([id, abs]) => ({ id, path: showPath(abs), members: [...memberOf].filter(([, g]) => g === id).map(([name]) => name) }));
}

/** Opens a folder of projects as a group; the folder stays as it is. */
export async function openFolderGroup(input: string): Promise<FolderGroup> {
  if (!LINKS_ON) throw new HttpError(403, 'linksOff');
  const abs = folderPath(input);
  if (!abs) throw new HttpError(400, 'badFolderPath', { path: input });
  if (abs === PROJECTS_DIR) throw new HttpError(409, 'folderIsProjectsFolder', { path: showPath(abs) });
  const at = await inspectFolder(abs);
  if (at.state === 'project') throw new HttpError(409, 'folderIsProject', { path: at.path });
  if (at.state !== 'group') throw new HttpError(404, 'noProjectsInFolder', { path: at.path });
  const id = idFor(abs);
  if (!folders.has(id)) {
    folders.set(id, abs);
    await saveFolders();
  }
  refreshMembers();
  return folderGroups().find((g) => g.id === id)!;
}

/** Takes an opened folder off the list. Its projects and files stay where they are. */
export async function closeFolderGroup(id: string): Promise<void> {
  if (!folders.delete(id)) throw new HttpError(404, 'notFolderGroup', { name: id });
  await saveFolders();
  refreshMembers();
}

/** The opened folder a project is a member of: its id and path. */
export function folderGroupOf(name: string): { id: string; path: string } | undefined {
  const id = memberOf.get(name);
  const abs = id ? folders.get(id) : undefined;
  return id && abs ? { id, path: showPath(abs) } : undefined;
}

/** The linked folder a name answers to, if any. */
export function linkedDir(name: string): string | undefined {
  return links.get(name);
}

/** Whether a name is a linked project (or a project of an opened folder). */
export function isLinked(name: string): boolean {
  return links.has(name);
}

/** Every linked project, as entries, for the launcher's list. */
export function linkedEntries(): [string, string][] {
  return [...links];
}

/** The older names a linked folder is still known by. */
export function aliasesOfDir(dir: string): string[] {
  return aliasesOf(dir);
}

/** Tell the project-level version store that a file was written or removed. */
export function notifyProjectWritten(name: string): void {
  projectWritten?.(name);
}

/** Writes happen one at a time per project so the version check and the write are atomic. */
const locks = new Map<string, Promise<unknown>>();
export function withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(name) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(name, next.catch(() => {}));
  return next;
}

/** Versions this server wrote, so the file watcher can tell our writes from outside edits. */
export const ownWrites = new Map<string, string>();

/** Told after a project file is written or removed, so the project-level version store can snapshot it. */
let projectWritten: ((name: string) => void) | null = null;
export function onProjectWrite(fn: (name: string) => void): void {
  projectWritten = fn;
}
