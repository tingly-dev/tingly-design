import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CANVAS_FILE,
  DASH_INDEX,
  DASH_PAGE,
  DASH_STARTER_PAGE,
  DECK_CSS,
  DECK_CSS_STARTER,
  DECK_FILE,
  HTML_DECK_V,
  DOC_INDEX,
  DS_INDEX,
  DS_README,
  DS_TOKENS,
  LOOK_KIT_WORDS,
  MOTION_FILE,
  lookKit,
  lookOf,
  lookTokens,
  namespaceOf,
  newBoardSource,
  newDash,
  newDocTab,
  newDsIndex,
  newMotion,
  newDeckFormat,
  newSlideSource,
  parseCanvas,
  parseDash,
  parseDeck,
  parseDoc,
  sceneFile,
  slideFile,
  starterTokens,
  stringifyCanvas,
  stringifyDash,
  stringifyDeck,
  stringifyDoc,
  stringifyDsIndex,
  tabFile,
  templateFiles,
  templateOf,
  type LookKitWord,
  type ProjectKind,
  DEFAULT_BOARD_SIZE,
} from '@dc/core';
import { translator, type Language, type TFunction } from '@dc/i18n';
import { lookReadme, regenDs } from './dsAssets';
import { HttpError, isProjectName, kindOf, walk } from './paths';
import { isUnusableSymlink, linkFolder, projectDir, resolveKey, unlinkProject, withLock } from './state';
import { writeAtomic } from './write';

/**
 * A new project's first files, per kind, and the two ways one is made: in the projects folder, or in a
 * folder inside another project. A failure leaves no half-made project. `store.ts` re-exports these,
 * so callers are unchanged.
 */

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
    await writeAtomic(name, DS_INDEX, stringifyDsIndex(newDsIndex(title, ns)));
    await regenDs(name);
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
    // a new deck is an HTML deck: ordinary HTML and CSS sharing deck.css (`.design/slides-html-css.md`)
    const deck = parseDeck(JSON.stringify({
      v: HTML_DECK_V,
      ...(opts.size ? { size: opts.size } : {}),
      createdOnFiles: { v: 1, at: new Date().toISOString() },
      lists: 'css',
      format: newDeckFormat(),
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
    await writeAtomic(name, DECK_CSS, DECK_CSS_STARTER);
    await writeAtomic(name, DECK_FILE, stringifyDeck(deck));
  },
  async design({ name, title, lang, t, opts }) {
    if (opts.template) return writeTemplateFiles({ name, title, lang, t, opts }, opts.template);
    const [boardW, boardH] = opts.size ?? DEFAULT_BOARD_SIZE;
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
  return withLock(name, () => createLocked(name, title, kind, lang, opts));
}

async function createLocked(name: string, title: string, kind: ProjectKind, lang: Language, opts: Starter['opts']): Promise<void> {
  const t: TFunction = translator(lang);
  // a symbolic link of that name that is not a project still holds the name
  if (isUnusableSymlink(name)) throw new HttpError(409, 'projectExists', { name });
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
 * `scripts/new-project.mjs`; like the dialog's Location it needs links, so a host with `server.links: false` refuses it.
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
