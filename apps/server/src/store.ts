import { keepReplaced } from './history';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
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
  type ProjectKind,
  type FileState,
  type FolderGroup,
  templateFiles,
  templateOf,
} from '@dc/core';
import { PROJECTS_DIR } from './layout';
import { hasLookDescription, translator, type Language, type TFunction } from '@dc/i18n';
import { ASSET_TYPES, HttpError, assetRel, assetType, entryRel, entryType, inNestedProject, isProjectName, isSubSkipped, isTracked, kindOf, safeRel, showPath, walk } from './store/paths';
import { browseFolder, closeFolderGroup, folderGroups, inspectFolder, isGone, isLinked, linkFolder, linkedDir, linkedProjects, notifyProjectWritten, onLinksChange, onProjectWrite, ownWrites, projectDir, projectNameTaken, resolveKey, subsIn, unlinkProject, visitFolder } from './store/state';

export { PROJECTS_DIR, ROOT as REPO_ROOT } from './layout';
export type { FileState, FolderGroup, Reference } from '@dc/core';
export * from './store/paths';
export * from './store/refs';
export * from './store/samples';
export * from './store/state';

export function versionOf(content: string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 12);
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
