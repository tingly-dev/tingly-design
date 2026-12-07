import { keepReplaced } from './history';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  CANVAS_FILE,
  MOTION_FILE,
  isMotionFile,
  newMotion,
  sceneFile,
  DASH_DATA_TYPES,
  IMAGE_TYPES,
  isKeptPath,
  isPptxImportPath,
  isUploadPath,
  DOC_INDEX,
  isDocFile,
  newDocTab,
  parseDoc,
  stringifyDoc,
  tabFile,
  DASH_INDEX,
  DASH_PAGE,
  DASH_STARTER_PAGE,
  isDashBundlePath,
  isDashFile,
  isDataPath,
  newDash,
  parseDash,
  stringifyDash,
  DECK_FILE,
  DS_INDEX,
  DS_README,
  DS_TOKENS,
  DS_TOKENS_CSS,
  compileTokensCss,
  consumingGuide,
  withConsumingGuide,
  isDsTextFile,
  namespaceOf,
  newDsIndex,
  parseDsIndex,
  resolveTokens,
  starterTokens,
  lookOf,
  lookKit,
  lookTokens,
  LOOK_KIT_WORDS,
  type LookKitWord,
  stringifyDsIndex,
  isBoardFile,
  isSlideFile,
  isLayoutFile,
  newBoardSource,
  newSlideSource,
  parseCanvas,
  parseDeck,
  slideFile,
  stringifyCanvas,
  stringifyDeck,
  cleanGroup,
  projectCard,
  type ProjectCard,
  type ProjectKind,
  type FileState,
  type FolderGroup,
  type Reference,
  templateFiles,
  templateOf,
} from '@dc/core';
import { PROJECTS_DIR, SAMPLES_DIR } from './layout';
import { logInfo, logWarn } from './log';
import { hasLookDescription, translator, type Language, type TFunction } from '@dc/i18n';
import { ASSET_TYPES, HttpError, assetRel, assetType, entryRel, entryType, folderPath, inNestedProject, isProjectName, isSubSkipped, isTracked, kindOf, kindOfSync, safeRel, showPath, walk } from './store/paths';
import { aliasesOfDir, browseFolder, closeFolderGroup, folderGroupOf, folderGroups, inspectFolder, isGone, isLinked, linkFolder, linkedDir, linkedEntries, linkedProjects, nameOfFolder, notifyProjectWritten, onLinksChange, onProjectWrite, ownWrites, projectDir, projectNameTaken, projectsIn, refreshMembers, resolveKey, subsIn, unlinkProject, visitFolder, withLock } from './store/state';

export { PROJECTS_DIR, ROOT as REPO_ROOT } from './layout';
export type { FileState, FolderGroup, Reference } from '@dc/core';
export * from './store/paths';
export * from './store/state';

export function versionOf(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------- references

/**
 * The other work a project may consult: projects and opened folders, by absolute path, in the
 * project's own `.references.json` (local to this machine like `.image.json`, so it neither goes
 * into a zip nor a commit). A request to Claude Code is given these folders to read, never to
 * change (.design/folder-groups.md).
 */
const REFS_FILE = '.references.json';

export function readRefs(project: string): Reference[] {
  let paths: unknown[] = [];
  try {
    paths = (JSON.parse(readFileSync(join(projectDir(project), REFS_FILE), 'utf8')) as { paths?: unknown[] }).paths ?? [];
  } catch {
    // none yet
  }
  const own = projectDir(project);
  const out: Reference[] = [];
  for (const v of paths) {
    if (typeof v !== 'string' || !isAbsolute(v)) continue;
    const abs = resolve(v);
    if (abs === own || out.some((r) => r.abs === abs)) continue;
    out.push(describeRef(abs));
  }
  return out;
}

function describeRef(abs: string): Reference {
  const path = showPath(abs);
  if (!existsSync(abs)) return { path, abs, state: 'missing' };
  const kind = kindOfSync(abs);
  if (kind) return { path, abs, state: 'project', kind, ...(nameOfFolder(abs) ? { name: nameOfFolder(abs) } : {}) };
  const inside = projectsIn(abs);
  return inside.length ? { path, abs, state: 'group', members: inside.map((m) => ({ name: m.folder, kind: m.kind })) } : { path, abs, state: 'missing' };
}

/** Replaces a project's references. Each path must be a project or a folder of projects, and not the project itself. */
export async function writeRefs(project: string, input: unknown[]): Promise<Reference[]> {
  const own = projectDir(project);
  if (!(await kindOf(own))) throw new HttpError(404, 'noProject', { name: project });
  const abss: string[] = [];
  for (const v of input) {
    const abs = typeof v === 'string' ? folderPath(v) : null;
    if (!abs) throw new HttpError(400, 'badFolderPath', { path: String(v) });
    if (abs === own) throw new HttpError(400, 'refSelf');
    const r = describeRef(abs);
    if (r.state === 'missing') throw new HttpError(404, 'noProjectInFolder', { path: r.path });
    if (!abss.includes(abs)) abss.push(abs);
  }
  await withLock(project, () => writeFile(join(own, REFS_FILE), JSON.stringify({ paths: abss }, null, 2) + '\n', 'utf8'));
  return readRefs(project);
}

/**
 * A projects folder that does not exist yet starts with the samples, so a
 * host's first visit opens on working sample projects instead of an empty
 * launcher. An existing folder, even an empty one, is left alone: someone
 * who deleted every project does not get the samples back. DC_SAMPLES=0
 * turns this off.
 */
export async function seedSamples(): Promise<boolean> {
  if (process.env.DC_SAMPLES === '0' || SAMPLES_DIR === PROJECTS_DIR) return false;
  if (await stat(PROJECTS_DIR).catch(() => null)) return false;
  if (!(await stat(SAMPLES_DIR).catch(() => null))) return false;
  // whatever a person's machine keeps beside a project (journal, run reports, Claude Code's
  // conversation, the transcript: every dotfile) belongs to whoever used the samples before
  await cp(SAMPLES_DIR, PROJECTS_DIR, { recursive: true, filter: (src) => !/[/\\]\.[^/\\]+$/.test(src) });
  // the samples arrive filed together, so a new install's launcher shows them as one group and the person's
  // own projects land beside it, not mixed in; the grouping is this machine's, like any other
  const samples = (await readdir(SAMPLES_DIR, { withFileTypes: true })).filter((e) => e.isDirectory() && isProjectName(e.name));
  await writeFile(join(PROJECTS_DIR, GROUPS_FILE), JSON.stringify(Object.fromEntries(samples.map((e) => [e.name, SAMPLES_GROUP])), null, 2) + '\n', 'utf8');
  return true;
}

/**
 * Samples that were renamed, old folder name to new. A projects folder seeded before the rename keeps the
 * person's copy (with their edits and history) under the new name, and its launcher group follows. Only a
 * folder that still looks like the old sample moves (same kind, and it shares files with the new sample, so a
 * person's own project that happens to use one of these names stays as it is), a folder already holding the
 * new name is left alone, and so is a linked project. The server does it once at start, not every command.
 */
const RENAMED_SAMPLES: Record<string, string> = {
  'box-console': 'tingly-box-console-canvas',
  'box-usage': 'tingly-box-usage-dashboard',
  'design-guide': 'tingly-design-guide-doc',
  'design-motion': 'tingly-design-motion',
  'harness-motion': 'tingly-design-harness-motion',
  'motion-effects': 'tingly-design-shader-effects-motion',
  'tingly-design-ui': 'tingly-design-ui-canvas',
  'tingly-ds': 'tingly-design-system',
  'tingly-intro': 'tingly-design-intro-slides',
};

async function isOldSample(from: string, sample: string): Promise<boolean> {
  const kind = await kindOf(sample);
  if (!kind || kind !== (await kindOf(from))) return false;
  const [mine, theirs] = [[], []] as [string[], string[]];
  await walk(from, from, mine);
  await walk(sample, sample, theirs);
  // the project's own index file is named the same in every project of a kind, so it proves nothing
  return mine.some((f) => theirs.includes(f) && !/^[^/]+\.json$/.test(f));
}

export async function renameSamples(): Promise<void> {
  if (process.env.DC_SAMPLES === '0' || SAMPLES_DIR === PROJECTS_DIR) return;
  const moved: [string, string][] = [];
  for (const [old, next] of Object.entries(RENAMED_SAMPLES)) {
    const from = join(PROJECTS_DIR, old);
    const to = join(PROJECTS_DIR, next);
    if (isLinked(old) || !(await stat(from).catch(() => null))?.isDirectory() || (await stat(to).catch(() => null))) continue;
    if (!(await isOldSample(from, join(SAMPLES_DIR, next)))) continue;
    try {
      await rename(from, to);
      moved.push([old, next]);
      logInfo('samples.renamed', { from: old, to: next });
    } catch (err) {
      logWarn('samples.rename_failed', { from: old, to: next, error: String(err) });
    }
  }
  if (!moved.length) return;
  groupsWrite = groupsWrite.then(async () => {
    const all = await readGroupsRaw();
    let changed = false;
    for (const [old, next] of moved) {
      if (!(old in all)) continue;
      if (!(next in all)) all[next] = all[old];
      delete all[old];
      changed = true;
    }
    if (!changed) return;
    const tmp = join(PROJECTS_DIR, `${GROUPS_FILE}.tmp-${randomUUID().slice(0, 8)}`);
    await writeFile(tmp, JSON.stringify(all, null, 2) + '\n', 'utf8');
    await rename(tmp, join(PROJECTS_DIR, GROUPS_FILE));
  }).catch((err) => logWarn('samples.groups_failed', { error: String(err) }));
  await groupsWrite;
}

async function readGroupsRaw(): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await readFile(join(PROJECTS_DIR, GROUPS_FILE), 'utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const GROUPS_FILE = '.groups.json';
/** The launcher group the bundled samples are filed under on a fresh install. */
export const SAMPLES_GROUP = 'tingly-design';

/** Which launcher group each project is filed under; kept beside the projects, not inside one. */
export async function readGroups(): Promise<Record<string, string>> {
  try {
    const raw = JSON.parse(await readFile(join(PROJECTS_DIR, GROUPS_FILE), 'utf8')) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) if (isProjectName(k) && cleanGroup(v)) out[resolveKey(k)] = cleanGroup(v);
    return out;
  } catch {
    return {};
  }
}

let groupsWrite: Promise<unknown> = Promise.resolve();
/** Files a project under a group, or out of every group when `group` is empty. */
export function setGroup(name: string, group: string): Promise<void> {
  const next = groupsWrite.then(async () => {
    const all = await readGroups();
    const key = resolveKey(name);
    if (group) all[key] = group;
    else delete all[key];
    await mkdir(PROJECTS_DIR, { recursive: true });
    const tmp = join(PROJECTS_DIR, `${GROUPS_FILE}.tmp-${randomUUID().slice(0, 8)}`);
    await writeFile(tmp, JSON.stringify(all, null, 2) + '\n', 'utf8');
    await rename(tmp, join(PROJECTS_DIR, GROUPS_FILE));
  });
  groupsWrite = next.catch(() => {});
  return next;
}

export async function listProjects(): Promise<ProjectCard[]> {
  await mkdir(PROJECTS_DIR, { recursive: true });
  refreshMembers();
  const groups = await readGroups();
  // the launcher group a person gave a project wins; without one a project in an opened folder is grouped by the folder
  const groupOf = (name: string): Pick<ProjectCard, 'group' | 'folderGroup'> => {
    const f = folderGroupOf(name);
    if (groups[name]) return { group: groups[name], ...(f ? { folderGroup: { ...f, derived: false } } : {}) };
    return f ? { group: basename(f.path), folderGroup: { ...f, derived: true } } : {};
  };
  const out: ProjectCard[] = [];
  const found: { name: string; dir: string; path?: string }[] = [];
  for (const e of await readdir(PROJECTS_DIR, { withFileTypes: true })) {
    if (e.isDirectory() && isProjectName(e.name) && !isLinked(e.name)) found.push({ name: e.name, dir: join(PROJECTS_DIR, e.name) });
  }
  for (const [name, dir] of linkedEntries()) found.push({ name, dir, path: showPath(dir) });
  for (const e of found) {
    const dir = e.dir;
    const kind = await kindOf(dir);
    if (!kind) continue;
    try {
      const files: string[] = [];
      await walk(dir, dir, files);
      let newest = 0;
      for (const f of files) {
        try {
          newest = Math.max(newest, (await stat(join(dir, f))).mtimeMs);
        } catch {
          // gone meanwhile
        }
      }
      const read = (rel: string) => readFile(join(dir, rel), 'utf8').catch(() => undefined);
      out.push({ ...(await projectCard(e.name, kind, files, read, newest ? new Date(newest).toISOString() : null)), ...groupOf(e.name), ...(e.path ? { path: e.path, ...(aliasesOfDir(e.dir).length ? { aliases: aliasesOfDir(e.dir) } : {}) } : {}) });
    } catch {
      // unreadable index
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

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

export async function writeAsset(name: string, rel: string, bytes: Uint8Array): Promise<void> {
  const path = join(projectDir(name), assetRel(rel));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

export async function readAsset(name: string, rel: string): Promise<Buffer | null> {
  try {
    return await readFile(join(projectDir(name), assetRel(rel)));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
}

/** Read one file of the folder for the files pane's preview (read-only; writes go through /file and /assets). */
export async function readEntry(name: string, rel: string): Promise<Buffer | null> {
  try {
    return await readFile(join(projectDir(name), entryRel(rel)));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
}

type Written = { content: string; version: string };

/** A look's own description (its words, in the person's language), when it has one; the html-ppt looks have none and carry its credit line instead. */
export function lookDescription(look: NonNullable<ReturnType<typeof lookOf>>, title: string, t: TFunction): string | undefined {
  return hasLookDescription(look.id) ? t(`starter.lookDescription.${look.id}`, { title }) : undefined;
}

/** The README a design system started from a look begins with. */
export function lookReadme(look: NonNullable<ReturnType<typeof lookOf>>, title: string, t: TFunction): string {
  return lookDescription(look, title, t) ?? t('starter.dsLookReadme', { title, look: t(`ds.look.${look.id}`, { defaultValue: look.id }), id: look.id });
}

/**
 * tokens.css is generated from tokens.json (never written by hand): rebuilt
 * whenever tokens.json changes, from the editor, Claude Code or a terminal.
 * Returns each generated file's new content when it changed.
 */
export async function regenTokensCss(name: string): Promise<{ css: Written | null; readme: Written | null } | null> {
  const tokens = await readOne(name, DS_TOKENS);
  if (!tokens) return null;
  const index = await readOne(name, DS_INDEX);
  const t = resolveTokens(tokens.content);
  const css = compileTokensCss(t, { title: index ? parseDsIndex(index.content).title : t.name });
  const cur = await readOne(name, DS_TOKENS_CSS);
  const wroteCss = cur?.content === css ? null : { content: css, version: await writeAtomic(name, DS_TOKENS_CSS, css) };
  // the README's "Consuming this system" appendix follows the tokens the same way (a system without a README gets none)
  const wroteReadme = await regenGuide(name, t);
  return { css: wroteCss, readme: wroteReadme };
}

/** The README's appendix for `t`; the file is read again just before it is written so a brand-book edit made meanwhile is kept. */
async function regenGuide(name: string, t: ReturnType<typeof resolveTokens>): Promise<Written | null> {
  const guide = consumingGuide(t);
  for (let tries = 0; tries < 3; tries++) {
    const cur = await readOne(name, DS_README);
    if (!cur) return null;
    const next = withConsumingGuide(cur.content, guide);
    if (next === cur.content) return null;
    if ((await readOne(name, DS_README))?.version !== cur.version) continue;
    return { content: next, version: await writeAtomic(name, DS_README, next) };
  }
  return null;
}

/** Binary files of a project (images, fonts), for the asset views. */
export async function listAssets(name: string): Promise<{ path: string; size: number }[]> {
  const dir = projectDir(name);
  const out: { path: string; size: number }[] = [];
  const visit = async (d: string) => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    const pending: Promise<{ path: string; size: number } | null>[] = [];
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await visit(p);
      else {
        const rel = relative(dir, p).split(sep).join('/');
        try {
          assetRel(rel);
          pending.push(stat(p).then((st) => ({ path: rel, size: st.size }), () => null));
        } catch {
          // a text file or something else
        }
      }
    }
    for (const item of await Promise.all(pending)) if (item) out.push(item);
  };
  for (const top of ['assets', 'fonts', 'ds', 'data']) await visit(join(dir, top));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function removeAsset(name: string, rel: string): Promise<void> {
  await rm(join(projectDir(name), assetRel(rel)), { force: true });
}

/**
 * Every file of a project's folder, for the files pane: what a person brought in or a tool wrote,
 * beside the editor's own files. The same line as the archive and git: dot files (the journal, the
 * transcript, renders/, …) and node_modules are never listed. Paths only — content is served by /raw/.
 */
export async function listProjectEntries(name: string): Promise<{ path: string; size: number; mtime: number }[]> {
  const dir = projectDir(name);
  const out: { path: string; size: number; mtime: number }[] = [];
  const visit = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await visit(p);
      else {
        try {
          const st = await stat(p);
          out.push({ path: relative(dir, p).split(sep).join('/'), size: st.size, mtime: st.mtimeMs });
        } catch {
          // vanished between readdir and stat
        }
      }
    }
  };
  await visit(dir);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function removeFile(name: string, rel: string): Promise<void> {
  ownWrites.set(`${name}/${rel}`, 'deleted');
  await rm(join(projectDir(name), safeRel(rel)), { force: true });
  notifyProjectWritten(name);
}

interface Starter {
  name: string;
  title: string;
  lang: Language;
  t: TFunction;
  opts: { size?: [number, number]; look?: string; template?: string };
  /** A design system's chosen look, checked before anything is written. */
  look?: ReturnType<typeof lookOf>;
}

/** The files a template writes, through the same `writeAtomic` as every other file. */
async function writeTemplateFiles(s: Starter, id: string): Promise<void> {
  const files = templateFiles(id, { title: s.title, lang: s.lang, t: s.t });
  if (!files) throw new HttpError(400, 'badTemplate', { template: id });
  for (const [rel, text] of Object.entries(files)) await writeAtomic(s.name, rel, text);
}

/** The first files of a new project, per kind: one entry per kind, so a kind added later fails to compile until it can be created. */
const STARTER: Record<ProjectKind, (c: Starter) => Promise<void>> = {
  async 'design-system'({ name, title, t, look }) {
    const ns = namespaceOf(title) === 'DS' ? namespaceOf(name) : namespaceOf(title);
    await writeAtomic(name, DS_TOKENS, look ? lookTokens(look, title) : starterTokens(title));
    await writeAtomic(name, DS_README, look ? lookReadme(look, title, t) : t('starter.dsReadme', { title }));
    if (look) {
      const words = Object.fromEntries(LOOK_KIT_WORDS.map((k) => [k, t(`starter.lookKit.${k}`, { lib: ns })])) as Record<LookKitWord, string>;
      await Promise.all(Object.entries(lookKit(look, ns, title, words)).map(([path, text]) => writeAtomic(name, path, text)));
    }
    await regenTokensCss(name);
    await writeAtomic(name, DS_INDEX, stringifyDsIndex(newDsIndex(title, ns)));
  },
  async docs({ name, title, lang, t, opts }) {
    if (opts.template) return writeTemplateFiles({ name, title, lang, t, opts }, opts.template);
    await writeAtomic(name, tabFile('main'), newDocTab(title));
    await writeAtomic(name, DOC_INDEX, stringifyDoc(parseDoc(JSON.stringify({ title, tabs: [{ id: 'main', title: t('starter.docTab') }] }))));
  },
  async motion({ name, title, opts }) {
    const { motion, scenes } = newMotion(title, '', opts);
    for (const [id, source] of Object.entries(scenes)) await writeAtomic(name, sceneFile(id), source);
    await writeAtomic(name, MOTION_FILE, JSON.stringify(motion, null, 2) + '\n');
  },
  async dashboard({ name, title, t }) {
    await writeAtomic(name, DASH_PAGE, DASH_STARTER_PAGE.replace('TITLE', title.replace(/[<&>]/g, '')).replace('HINT', t('starter.dashEmpty')));
    await writeAtomic(name, DASH_INDEX, stringifyDash(newDash(title)));
  },
  async slides({ name, title, lang, t, opts }) {
    if (opts.template) return writeTemplateFiles({ name, title, lang, t, opts }, opts.template);
    const deck = parseDeck(JSON.stringify({
      v: 4,
      ...(opts.size ? { size: opts.size } : {}),
      createdOnFiles: { v: 1, at: new Date().toISOString() },
      lists: 'css',
      title,
      cover: 'cover',
      order: ['cover'],
      sections: {},
      faces: {},
      designSystems: [],
    }));
    await writeAtomic(name, slideFile('cover'), newSlideSource('cover', {
      title,
      body: '',
      size: opts.size,
      titleSize: 112,
    }));
    await writeAtomic(name, DECK_FILE, stringifyDeck(deck));
  },
  async design({ name, title, lang, t, opts }) {
    if (opts.template) return writeTemplateFiles({ name, title, lang, t, opts }, opts.template);
    const [boardW, boardH] = opts.size ?? [1200, 760];
    const canvas = parseCanvas(JSON.stringify({
      v: 3,
      title,
      createdOnFiles: { v: 1, at: new Date().toISOString() },
      boards: { 'Main.dc.html': { x: 0, y: 0, w: boardW, h: boardH, title } },
      order: ['Main.dc.html'],
    }));
    await writeAtomic(name, CANVAS_FILE, stringifyCanvas(canvas));
    await writeAtomic(name, 'Main.dc.html', newBoardSource({ title, w: boardW, h: boardH, lang, hint: t('starter.canvasHint') }));
  },
};

/** A new project, its starter copy in `lang`: the language of whoever created it. */
export async function createProject(name: string, title: string, kind: ProjectKind = 'design', lang: Language = 'en', opts: { size?: [number, number]; look?: string; template?: string } = {}): Promise<void> {
  const t: TFunction = translator(lang);
  const dir = projectDir(name);
  if (await kindOf(dir)) throw new HttpError(409, 'projectExists', { name });
  // a look is checked before anything is written, so a bad one leaves no folder behind
  const look = opts.look ? lookOf(opts.look) : undefined;
  if (opts.look && !look) throw new HttpError(400, 'badLook', { look: opts.look });
  // a template, too: it must exist and belong to this kind, checked before mkdir
  if (opts.template) {
    const template = templateOf(opts.template);
    if (!template) throw new HttpError(400, 'badTemplate', { template: opts.template });
    if (template.kind !== kind) throw new HttpError(400, 'templateKind', { template: opts.template });
  }
  const existed = existsSync(dir);
  const before: string[] = [];
  if (existed) await walk(dir, dir, before);
  await mkdir(dir, { recursive: true });
  try {
    await STARTER[kind]({ name, title, lang, t, opts, look });
  } catch (e) {
    // a failure leaves no half-made project: a folder made here goes whole; one that was
    // already there keeps only what it had (the files this create wrote are removed)
    try {
      if (!existed) await rm(dir, { recursive: true, force: true });
      else {
        const now: string[] = [];
        await walk(dir, dir, now);
        for (const rel of now) if (!before.includes(rel)) await rm(join(dir, rel), { force: true });
      }
    } catch {
      // the original error is the one worth reporting
    }
    throw e;
  }
}

/**
 * A new project in the folder `leaf` inside `parent`'s folder, written with `kind`'s starter (the same as
 * the New dialog's) and linked like a project made at that path by hand. What Claude Code reaches through
 * `scripts/new-project.mjs`; like the dialog's Location it needs links, so a host with `DC_LINKS=0` refuses it.
 */
export async function createProjectIn(parent: string, leaf: string, title: string, kind: ProjectKind, lang: Language, opts: { size?: [number, number]; look?: string; template?: string } = {}): Promise<{ name: string; dir: string }> {
  const parentDir = projectDir(resolveKey(parent));
  if (!(await kindOf(parentDir))) throw new HttpError(404, 'noProject', { name: parent });
  if (!isProjectName(leaf)) throw new HttpError(400, 'badProjectName');
  const dir = join(parentDir, leaf);
  const name = await linkFolder(dir, true);
  try {
    await createProject(name, title, kind, lang, opts);
  } catch (e) {
    await unlinkProject(name).catch(() => {});
    throw e;
  }
  return { name, dir };
}
