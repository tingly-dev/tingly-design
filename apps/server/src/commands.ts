/**
 * What the command line and the MCP tools do, as data: each command takes plain arguments and
 * returns what it found or made, and throws a `CommandError` worded in the caller's language.
 * `cli.ts` turns the results into tables and exit codes, `mcp.ts` into tool results, so the two
 * never drift (.design/cli.md §4). Imported after the environment is settled (`DC_PROJECTS`).
 */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { DASH_PAGE, contentTable, type ContentRow, checkProject, outlineMotion, lookFrames, sampleMotion, parseTime, type MotionEditResult, hasClaudeDesign, journalSince, type ClaudeDesignNote, PROJECT_KINDS, KIND_WORD, isScorePath, parseScore, scoreBeatTable, scoreIssues, fitScoreGrid, type FitCut, type ProjectKind, type WizardGiven, type AgentStep, outlineProject, settingsProject, safeFileStem, slideHeadingDrift, type SlideHeading, parseBoardSize, BOARD_SIZES, BOARD_GROUPS, LOOKS, lookOf, parseCanvas, parseDoc, parseMotion, parseSince, tabOrder, timingOf, validSize, takesSize, SIZE_RANGE, type ProjectProblem, attr, deckOrder, parseDc, parseDeck, rootElement, slideFile, sceneFile, vectorCheck, vectorModel, motionLottie, motionDotLottie, motionSvg, type VectorIssue } from '@dc/core';
import { translator, type Language } from '@dc/i18n';
import { EDITOR_DIST, PROJECTS_DIR, ROOT, SANDBOX_DIST, CONFIG_FILE } from './layout';
import type { PageIssue, PageJob, PageLayout } from './pageExport';
import type { Ctx, Project } from './commandContext';
import { announceRead, fileOfPick } from './activity';
import { call, EditorError, findEditor, ownEditor } from './running';
import { experimentalOn } from './experimental';
import { renderScoreFile, ScoreBankMissing } from './scoreRender';
import { createProject, HttpError, isProjectName, isSymlinkEntry, isUnusableSymlink, kindOf, linkFolder, linkedProjects, resolveKey, LINKS_ON, listProjects, nameOfFolder, projectDir, readFolder, unlinkProject, visitFolder } from './store';

export type Kind = ProjectKind;
export type { Ctx, Project };
/** Keep the accepted docs alias next to doc in the MCP enum, never in the wizard. */
export const KINDS: Record<string, Kind> = {};
for (const kind of PROJECT_KINDS) {
  KINDS[KIND_WORD[kind]] = kind;
  if (kind === 'docs') KINDS.docs = kind;
}
/** Each kind's format reference under `.claude/skills/`. */
export const SKILLS: Record<Kind, string> = { design: 'dc-canvas', slides: 'slides', 'design-system': 'design-system', dashboard: 'dashboard', docs: 'docs', motion: 'motion' };

/** The views of a design system that have a picture (`issues` is a list, not a page). */
const DS_VIEWS = ['overview', 'colors', 'type', 'spacing', 'radius', 'shadow', 'components', 'assets', 'files'];

const readIn = (p: { dir: string }, f: string) => readFile(resolve(p.dir, f), 'utf8').catch(() => undefined);

interface KindCli {
  /** What `export --as` takes besides `zip`: the Import / Export menu's formats, by their names. */
  formats: string[];
  /** The option `--pick` fills: the one board, slide, tab or view to show first; dashboards and motion have none. */
  pick?: 'board' | 'slide' | 'tab' | 'view';
  /** `check --snapshots`: frames are their own size (text past the edge is lost), and the first one is a page of boards. */
  fixed: boolean;
  page: boolean;
  /** `check --snapshots`: the frames are the slides of one deck, held to its size floor and compared with each other (`deckCheck.ts`). */
  deck: boolean;
  /** The file a problem is blamed on when the frame names none. */
  blame?: string;
  /** The file behind a frame's title, where the editor titles a frame by something else: a board by its name, a slide by its id. */
  frameFiles(p: Project): Promise<Map<string, string>>;
  /** The menu items that make `as`, with the board, slide, tab or view each one needs showing first. `every` is `check --snapshots`: a picture of everything. */
  jobs(p: Project, as: string, o: Pick<ExportOptions, 'board' | 'slide' | 'tab' | 'view' | 'scale'>, one: (flag: string | undefined) => string | undefined, every: boolean): Promise<PageJob[]>;
}

const noFrameFiles = async () => new Map<string, string>();
const pngOnly = async (): Promise<PageJob[]> => [{ item: 'png' }];

/** What the command line and MCP do differently per kind: one entry per kind, so a kind added later fails to compile until it says. */
const KIND_CLI: Record<Kind, KindCli> = {
  design: {
    formats: ['pdf', 'png', 'md'],
    pick: 'board',
    fixed: true,
    page: true,
    deck: false,
    async frameFiles(p) {
      const out = new Map<string, string>();
      const c = parseCanvas(await readIn(p, 'canvas.json'));
      for (const [file, b] of Object.entries(c.boards)) out.set(b.title ?? file, file);
      return out;
    },
    async jobs(p, as, o, one, every) {
      // one PDF holds the artboards on the open page, so nothing is shown first
      if (as === 'pdf') return [{ item: 'pdf' }];
      // one Markdown file holds every artboard of the canvas
      if (as === 'md') return [{ item: 'md' }];
      const c = parseCanvas(await readIn(p, 'canvas.json'));
      const board = one(o.board);
      const boards = board ? [board] : c.order.filter((f) => c.boards[f] && !c.boards[f].hidden);
      return boards.map((pick) => ({ pick, item: o.scale === 2 && !every ? 'png2' : 'png' }));
    },
  },
  slides: {
    formats: ['pdf', 'pptx', 'png', 'html', 'md', 'notes'],
    pick: 'slide',
    fixed: true,
    page: false,
    deck: true,
    async frameFiles(p) {
      const out = new Map<string, string>();
      for (const f of await readdir(resolve(p.dir, 'slides')).catch(() => [])) if (f.endsWith('.html')) out.set(f.slice(0, -5), `slides/${f}`);
      return out;
    },
    async jobs(p, as, o, one, every) {
      const slide = one(o.slide);
      if (as === 'png') {
        // `check --snapshots` looks at every slide as the Export menu draws it. It shows each one on the
        // stage: the strip draws a thumbnail only when it scrolls near (`.design/performance.md`), so the
        // slides below the fold would have no frame to look at and their headings would escape the deck check
        if (every) {
          const files = await texts(p.dir);
          const hidden = (id: string) => {
            const src = files[slideFile(id)];
            const root = src ? rootElement(parseDc(src)) : undefined;
            return !!root && attr(root, 'hidden') !== undefined;
          };
          return deckOrder(parseDeck(files['deck.json']), Object.keys(files)).filter((id) => !hidden(id)).map((pick) => ({ pick, item: 'png' }));
        }
        return slide ? [{ pick: slide, item: 'png' }] : [{ item: 'pngs' }];
      }
      // pptx takes the whole visible deck, or the slides a `--slide` range names (no pick: nothing is shown first)
      if (as === 'pptx' && o.slide?.trim()) return [{ arg: o.slide.trim(), item: 'pptx' }];
      return [{ item: as }];
    },
  },
  docs: {
    formats: ['pdf', 'docx', 'html', 'md', 'wechat', 'png'],
    pick: 'tab',
    fixed: false,
    page: false,
    deck: false,
    frameFiles: noFrameFiles,
    async jobs(p, as, o, one) {
      const tab = one(o.tab);
      if (as === 'md') return tab ? [{ pick: tab, item: 'md' }] : [{ item: 'mdAll' }];
      if (as === 'wechat') return tab ? [{ pick: tab, item: 'wechat-tab' }] : [{ item: 'wechat' }];
      if (as === 'png') return (tab ? [tab] : tabOrder(parseDoc(await readIn(p, 'doc.json'))).map((x) => x.id)).map((pick) => ({ pick, item: 'png' }));
      return [{ item: as }];
    },
  },
  'design-system': {
    formats: ['png'],
    pick: 'view',
    fixed: false,
    page: false,
    deck: false,
    frameFiles: noFrameFiles,
    async jobs(_p, _as, o, one, every) {
      const view = one(o.view);
      return (view ? [view] : every ? DS_VIEWS : ['overview']).map((pick) => ({ pick, item: 'png' }));
    },
  },
  dashboard: {
    formats: ['pdf', 'png'],
    fixed: false,
    page: false,
    deck: false,
    blame: DASH_PAGE,
    frameFiles: noFrameFiles,
    // the one page as drawn: nothing is shown first
    jobs: async (_p, as) => [{ item: as === 'pdf' ? 'pdf' : 'png' }],
  },
  motion: { formats: ['mp4', 'gif', 'png', 'html', 'webm', 'lottie', 'dotlottie', 'svg', 'long'], fixed: false, page: false, deck: false, frameFiles: noFrameFiles, jobs: pngOnly },
};

/** What `export --as` takes for each kind besides `zip`: the Import / Export menu's formats, by their names. */
export const FORMATS = Object.fromEntries((Object.keys(KIND_CLI) as Kind[]).map((k) => [k, KIND_CLI[k].formats])) as Record<Kind, string[]>;

export class CommandError extends Error {
  /** `code` is the command line's exit code: 2 when the command was not understood, 1 when it failed. */
  constructor(
    message: string,
    public code = 2,
  ) {
    super(message);
  }
}

export function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? resolve(homedir(), p.slice(2)) : p;
}

export const looksLikePath = (arg: string) => /[/\\]/.test(arg) || arg.startsWith('.') || arg.startsWith('~');

/**
 * The project a command is about. A folder decides which project it is, so the argument is a path by
 * default (no argument: the folder you are in); `by: 'name'` reads it as a name instead, which several
 * projects may share, so a name that fits more than one is listed with every path rather than guessed.
 */
export async function resolveProject(ctx: Ctx, arg: string | undefined, command: string, by: 'path' | 'name' = 'path'): Promise<Project> {
  const t = translator(ctx.lang);
  const at = async (dir: string): Promise<Project | null> => {
    const kind = await kindOf(dir);
    return kind ? { name: nameOfFolder(dir) ?? basename(dir), dir, kind } : null;
  };
  if (!arg) {
    const here = by === 'path' ? await at(process.cwd()) : null;
    if (here) return here;
    throw new CommandError(t('cli.needProject', { command }));
  }
  if (by === 'path' || looksLikePath(arg)) {
    const dir = resolve(expandHome(arg));
    const found = await at(dir);
    if (found) return found;
    // the folder is the identity, so a name is never taken for one; say where the project of that name is
    const named = by === 'path' && !looksLikePath(arg) ? await projectsNamed(arg) : [];
    throw new CommandError(t('cli.noProjectAt', { path: dir }) + (named.length ? '\n' + t('cli.useName', { name: arg, paths: named.map((p) => p.dir).join('\n  ') }) : ''), 1);
  }
  const named = await projectsNamed(arg);
  if (named.length > 1) throw new CommandError(t('cli.nameAmbiguous', { name: arg, paths: named.map((p) => `  ${p.dir}`).join('\n') }), 1);
  if (!named.length) throw new CommandError(t('errors.noProject', { name: arg }), 1);
  return named[0]!;
}

/** The project called `name`: the one with that launcher name, else every one whose folder has that name. */
async function projectsNamed(name: string): Promise<Project[]> {
  const exact = isProjectName(name) && !isUnusableSymlink(resolveKey(name)) ? projectDir(resolveKey(name)) : undefined;
  const kind = exact && (await kindOf(exact));
  if (exact && kind) return [{ name: resolveKey(name), dir: exact, kind }];
  const out = new Map<string, Project>();
  const names = new Set([...linkedProjects().keys(), ...(await readdir(PROJECTS_DIR).catch(() => [] as string[]))]);
  for (const n of names) {
    if (!isProjectName(n) || isUnusableSymlink(n)) continue;
    const dir = projectDir(n);
    if (basename(dir) !== name) continue;
    const k = await kindOf(dir);
    if (k) out.set(dir, { name: n, dir, kind: k });
  }
  return [...out.values()];
}

async function texts(dir: string): Promise<Record<string, string>> {
  return Object.fromEntries(Object.entries(await readFolder(dir)).map(([f, s]) => [f, s.content]));
}

// ---------------------------------------------------------------- list

export async function projects() {
  return (await listProjects()).map((c) => ({ name: c.name, kind: c.kind as Kind, title: c.title, ...(c.path ? { path: c.path } : {}), updatedAt: c.updatedAt }));
}

export async function outline(p: Project) {
  const files = await texts(p.dir);
  return { name: p.name, dir: p.dir, ...outlineProject(p.kind, files), settings: settingsProject(p.kind, files) };
}

// ---------------------------------------------------------------- new

/** The named sizes of `BOARD_SIZES` for an agent, grouped, with the editor's own names and notes (one list, no copy). `group` narrows to one group id. */
export function sizesList(ctx: Ctx, group?: string) {
  const t = translator(ctx.lang);
  if (group && !(BOARD_GROUPS as readonly string[]).includes(group)) throw new CommandError(t('cli.badSizeGroup', { group, groups: BOARD_GROUPS.join(', ') }));
  return BOARD_GROUPS.filter((g) => !group || g === group).map((g) => ({
    group: g,
    title: t(`canvas.boardGroup.${g}`),
    sizes: BOARD_SIZES.filter((p) => p.group === g).map((p) => ({ id: p.id, name: t(`canvas.boardSize.${p.id}`), width: p.size[0], height: p.size[1], for: t(`canvas.boardFor.${p.id}`) })),
  }));
}

/** A size typed for a kind: a name from the New dialog's list (`wechat`) or a width and height, the same for every kind that has a size. */
function sizeFor(ctx: Ctx, text: string): [number, number] {
  const t = translator(ctx.lang);
  const size = parseBoardSize(text);
  if (size) return size;
  throw new CommandError(t('cli.badBoardSize', { ...SIZE_RANGE, size: text, sizes: BOARD_SIZES.map((p) => `${p.id} (${p.size[0]}x${p.size[1]})`).join(', ') }));
}

/**
 * Whether a bare name goes to the projects folder: asked for, or the server that will create it keeps
 * every project there (`server.links: false`; the running editor's setting when there is one), so a folder here could not be linked.
 */
export async function bareNamesGlobal(ctx: Ctx, global: boolean | undefined): Promise<boolean> {
  if (global) return true;
  const running = ctx.inServer ? null : await findEditor();
  return running ? running.links === false : !LINKS_ON;
}

export async function create(ctx: Ctx, o: { kind: string | undefined; target: string | undefined; title?: string; size?: string; look?: string; global?: boolean }): Promise<Project> {
  const t = translator(ctx.lang);
  if (!o.kind) throw new CommandError(t('cli.needKind'));
  const kind = KINDS[o.kind];
  if (!kind) throw new CommandError(t('cli.badKind', { kind: o.kind }));
  const target = o.target?.trim();
  if (!target) throw new CommandError(t('cli.needName', { kind: o.kind }));
  if (o.size && !takesSize(kind)) throw new CommandError(t('errors.sizeNotForKind', { kind: o.kind }));
  const size = o.size ? sizeFor(ctx, o.size) : undefined;
  // a bare name is a folder of that name here, as `git init`, `cargo new` and `npm create` do; `global` keeps it in the projects folder
  if (o.global && looksLikePath(target)) throw new CommandError(t('cli.globalPath', { target }));
  const global = looksLikePath(target) ? false : await bareNamesGlobal(ctx, o.global);
  if (global && isProjectName(target) && (isSymlinkEntry(target) || (await kindOf(projectDir(target))))) throw new CommandError(t('cli.nameTaken', { name: target }));
  const path = global ? undefined : resolve(expandHome(target));
  const title = o.title?.trim() || (path ? basename(path) : target);
  if (o.look && kind !== 'design-system') throw new CommandError(t('cli.lookOnlyDs'));
  if (o.look && !lookOf(o.look)) throw new CommandError(t('cli.badLook', { look: o.look, looks: LOOKS.map((l) => l.id).join(', ') }));
  const sized = { ...(size ? { size } : {}), ...(o.look ? { look: o.look } : {}) };
  // with an editor open on this folder, the editor creates it: a linked folder then lives in its list
  // of links too (it keeps them in memory and writes them back), and the launcher shows the card at once
  const running = ctx.inServer ? null : await findEditor();
  if (running) {
    const { name } = await call<{ name: string }>(running, 'api/projects', ctx.lang, { kind, title, ...sized, ...(path ? { path } : { name: target }) });
    // this process read the links before the editor added this one
    return { name, kind, dir: path ?? projectDir(name) };
  }
  const name = path ? await linkFolder(path, true) : target;
  await createProject(name, title, kind, ctx.lang, sized).catch(async (e) => {
    if (path) await unlinkProject(name).catch(() => {});
    throw e;
  });
  return { name, kind, dir: projectDir(name) };
}

/** What `new -i` was already told on the command line, checked, for the wizard to skip those questions. */
export async function wizardGiven(ctx: Ctx, o: { kind: string | undefined; target: string | undefined; title?: string; size?: string }): Promise<WizardGiven> {
  const t = translator(ctx.lang);
  const kind = o.kind ? KIND_WORD[KINDS[o.kind]] : undefined;
  if (o.kind && !kind) throw new CommandError(t('cli.badKind', { kind: o.kind }));
  // only a canvas, a deck and a motion piece have a size to ask for
  const size = o.size && takesSize(KINDS[kind ?? 'canvas']) ? sizeFor(ctx, o.size) : undefined;
  return { kind, target: o.target, title: o.title, ...(size ? { size } : {}) };
}

// ---------------------------------------------------------------- history

export interface JournalLine {
  id: string;
  at: string;
  actor: string;
  file: string;
  summary: string;
  prompt?: string;
  version?: string;
}

async function readJournal(dir: string): Promise<JournalLine[]> {
  const all: JournalLine[] = [];
  const text = await readFile(resolve(dir, '.journal.jsonl'), 'utf8').catch(() => '');
  for (const line of text.split('\n')) {
    try {
      if (line.trim()) all.push(JSON.parse(line));
    } catch {
      // a torn line, as the server skips it
    }
  }
  return all;
}

/** The change log, as the editor's History shows it. `since` is an entry id, a time or how long ago; `limit` the last n (20 by default, all with `since`). */
export async function history(ctx: Ctx, p: Project, o: { since?: string; limit?: number } = {}) {
  void announceRead(ctx, p, 'history');
  const t = translator(ctx.lang);
  const all = await readJournal(p.dir);
  const since = o.since === undefined ? null : parseSince(o.since);
  if (o.since !== undefined && !since) throw new CommandError(t('cli.badSince', { since: o.since }));
  const entries = journalSince(all, since);
  if (!entries) throw new CommandError(t('cli.noEntry', { id: o.since ?? '', name: p.name }), 1);
  const limit = o.limit ? Math.max(1, o.limit) : since ? Infinity : 20;
  const shown = entries.slice(-limit);
  return { name: p.name, since: !!since, entries: shown, more: entries.length - shown.length };
}

// ---------------------------------------------------------------- check

/** The problems the editor would show; with `snapshots`, also a picture of everything, each one that fails added as a problem. */
export async function check(ctx: Ctx, p: Project, o: { snapshots?: boolean; out?: string; pick?: Pick<ExportOptions, 'board' | 'slide' | 'tab' | 'view'>; format?: string[] } = {}) {
  void announceRead(ctx, p, o.snapshots ? 'look' : 'check', o.snapshots ? fileOfPick(p, o.pick && Object.values(o.pick).find((v) => typeof v === 'string')) : '');
  const problems = checkProject(p.kind, await texts(p.dir), { present: (rel) => existsSync(resolve(p.dir, rel)), scores: experimentalOn.score() });
  const pictures = o.snapshots ? await snapshots(ctx, p, problems, o.out, o.pick, o.format) : undefined;
  return { name: p.name, kind: p.kind, problems, errors: problems.filter((x) => x.level === 'error').length, ...(pictures ? { snapshots: pictures } : {}) };
}

/** Every `$time` artboard (matching `pick`) shown at a moment and reached by playing: a board that comes out differently is a `seek` warning against its file. */
async function boardSeeks(p: Project, problems: ProjectProblem[], pick: (file: string) => boolean, runtime: string, t: ReturnType<typeof translator>): Promise<void> {
  const { checkBoardSeeks, timeBoards } = await import('./boardSeek');
  const all = Object.fromEntries(Object.entries(await texts(p.dir)).filter(([f]) => f.endsWith('.dc.html')));
  const boards = timeBoards(all).filter(pick);
  if (!boards.length) return;
  try {
    for (const r of await checkBoardSeeks({ dir: p.dir, runtime, files: Object.fromEntries(boards.map((f) => [f, all[f]])) })) {
      if (!r.ok) problems.push({ level: 'warning', file: r.file, code: 'seek', params: { count: r.total - r.same, total: r.total, at: r.at } });
    }
  } catch (e) {
    const { RenderError } = await import('./render');
    if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
    problems.push({ level: 'error', file: p.name, code: 'snapshot', message: (e as Error).message });
  }
}

/**
 * The half of `check` that looks: every board, slide, tab, design-system view or motion cover drawn
 * as the Export menu draws it, and the pictures kept for whoever checks (an agent reads them back).
 * Motion covers come from the exact renderer. `pick` (one board, slide, tab or view) or `formats`
 * (motion) draws only that.
 */
async function snapshots(ctx: Ctx, p: Project, problems: ProjectProblem[], out?: string, pick: Pick<ExportOptions, 'board' | 'slide' | 'tab' | 'view'> = {}, formats?: string[]): Promise<{ dir: string; files: string[] }> {
  const t = translator(ctx.lang);
  const dir = out ? resolve(expandHome(out)) : resolve(p.dir, 'renders', 'check');
  // pictures of the last check would read as this one's; a folder named with --out is the person's, and stays
  if (!out) await rm(dir, { recursive: true, force: true });
  const fail = (file: string, message: string) => problems.push({ level: 'error', file, code: 'snapshot', message });
  if (p.kind === 'motion') {
    const { RenderError, checkSeek, renderMotion } = await import('./render');
    const motion = parseMotion(await readFile(resolve(p.dir, 'motion.json'), 'utf8'));
    const runtime = resolve(SANDBOX_DIST, 'motion.js');
    const files: string[] = [];
    for (const format of Object.keys(motion.formats).filter((f) => !formats?.length || formats.includes(f))) {
      try {
        files.push((await renderMotion({ dir: p.dir, runtime, format, container: 'png', out: dir })).file);
        // the exact render seeks frame by frame: a scene that is not the same picture at the same time renders wrong
        const seek = await checkSeek({ dir: p.dir, runtime, format });
        if (!seek.ok && seek.worst) problems.push({ level: 'warning', file: `motion.json#${format}`, code: 'seek', params: { count: seek.total - seek.same, total: seek.total, at: Math.round(seek.worst.at) } });
      } catch (e) {
        if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
        fail(`motion.json#${format}`, (e as Error).message);
      }
    }
    await boardSeeks(p, problems, (f) => f.startsWith('effects/'), runtime, t);
    return { dir, files };
  }
  // boards and slides are their own size, so text past the edge is lost; a dashboard or a view scrolls
  const { files, failed, issues = [], layout = [] } = await runPage(ctx, p, await pageJobs(p, 'png', pick, !Object.values(pick).some((v) => v?.trim())), dir, undefined, { fixed: KIND_CLI[p.kind].fixed, page: KIND_CLI[p.kind].page, slide: KIND_CLI[p.kind].deck });
  for (const f of failed) fail(f.what, f.error);
  if (p.kind === 'design') await boardSeeks(p, problems, () => true, resolve(SANDBOX_DIST, 'motion.js'), t);
  // a board that threw or a picture that never came still draws something; the picture alone would not say why
  const where = await frameFiles(p);
  const before = problems.length;
  for (const i of issues) {
    const file = (i.where && where.get(i.where)) ?? (KIND_CLI[p.kind].blame ?? i.where ?? p.name);
    if (i.kind === 'error') {
      problems.push({ level: 'error', file, code: 'pageError', message: i.text });
      continue;
    }
    // a project file is named by its path; one that is not there is a missing reference, like any other
    const raw = i.text.match(/\/api\/projects\/[^/]+\/raw\/([^?# ]+)/);
    const rel = raw ? decodeURIComponent(raw[1]) : undefined;
    if (rel && !existsSync(resolve(p.dir, rel))) problems.push({ level: 'error', file, code: 'missingFile', ref: rel });
    else problems.push({ level: 'warning', file, code: 'notLoaded', message: rel ? i.text.replace(/^\S+/, rel) : i.text });
  }
  // how the drawn work is laid out: warnings, since a cut or a quiet caption can be on purpose
  // faint text comes in families (every caption of a board), so it is one line per file: how many, the faintest, one example
  const faint = new Map<string, { count: number; ratio: number; text: string }>();
  // each slide's first heading, measured where it was drawn: compared across the deck below, not a warning itself
  const heads = new Map<string, SlideHeading>();
  for (const l of layout) {
    const file = (l.where && where.get(l.where)) ?? (KIND_CLI[p.kind].blame ?? l.where ?? p.name);
    if (l.rule === 'heading') {
      if (!heads.has(file)) heads.set(file, { file, tag: l.tag ?? '', size: l.size ?? 0, top: l.top ?? 0, left: l.left ?? 0, height: l.height ?? 0, text: l.text ?? '' });
      continue;
    }
    if (l.element !== undefined) {
      // what a dashboard drew wrong: the element, the dataset it shows, the text concerned, and how many more like it
      const more = l.more ?? 0;
      problems.push({ level: 'warning', file, code: 'layout', rule: more ? `${l.rule}More` : l.rule, params: { where: l.source ? `${l.element} (${l.source})` : l.element, text: l.text ?? '', other: l.other ?? '', more } });
      continue;
    }
    if (l.rule !== 'contrast') {
      problems.push({ level: 'warning', file, code: 'layout', rule: l.rule, params: layoutParams(l) });
      continue;
    }
    const f = faint.get(file) ?? { count: 0, ratio: Infinity, text: '' };
    f.count++;
    if ((l.ratio ?? 0) < f.ratio) Object.assign(f, { ratio: l.ratio ?? 0, text: l.text ?? '' });
    faint.set(file, f);
  }
  for (const [file, f] of faint) problems.push({ level: 'warning', file, code: 'layout', rule: f.count > 1 ? 'contrastMany' : 'contrast', params: f });
  for (const d of slideHeadingDrift([...heads.values()])) problems.push({ level: 'warning', file: d.file, code: 'slides', rule: d.rule, params: { text: d.text, dy: d.dy ?? 0, dx: d.dx ?? 0, others: d.others ?? 0 } });
  // a slide shows in its thumbnail too: the same problem from two frames is one
  const seen = new Set<string>();
  const found = problems.splice(before).filter((x) => {
    const key = [x.file, x.code, x.ref, x.message, x.rule, JSON.stringify(x.params ?? {})].join('\0');
    return !seen.has(key) && seen.add(key);
  });
  problems.push(...found);
  return { dir, files };
}

/** The values a layout warning's wording needs. */
function layoutParams(l: PageLayout): Record<string, string | number> {
  switch (l.rule) {
    case 'gap':
      return { size: l.size ?? 0, at: l.at ?? 0, percent: l.percent ?? 0 };
    case 'squeezed':
      return { text: l.text ?? '', lines: l.lines ?? 0 };
    case 'small':
      return { text: l.text ?? '', size: l.size ?? 0, floor: l.floor ?? 0 };
    case 'short':
      return { text: l.text ?? '', percent: l.percent ?? 0 };
    default:
      return { text: l.text ?? '' };
  }
}

/** The file behind a frame's title, where the editor titles a frame by something else: a board by its name, a slide by its id. */
function frameFiles(p: Project): Promise<Map<string, string>> {
  return KIND_CLI[p.kind].frameFiles(p);
}

// ---------------------------------------------------------------- export

export interface ExportOptions {
  as: string | undefined;
  out?: string;
  /** motion: write a portable post folder (video, timing.json, starter post.json) instead of a bare video */
  post?: string;
  /** export --as zip: leave the change log and the installed design systems out */
  filesOnly?: boolean;
  board?: string;
  slide?: string;
  tab?: string;
  view?: string;
  /** a canvas at PNG @2x; motion: frames drawn at this many device pixels per pixel (1–4), then brought down to the file's size */
  scale?: number;
  /** motion: the formats to render, and the export dialog's settings */
  format?: string[];
  speed?: number;
  fps?: number;
  quality?: 'low' | 'medium' | 'high';
  width?: number;
  height?: number;
  onProgress?: (format: string, done: number, total: number) => void;
  /** said once the editor's page is about to open (it takes a few seconds) */
  onOpening?: () => void;
}

export interface ExportResult {
  files: string[];
  /** what could not be made, in words */
  failed: { what: string; error: string }[];
  /** a motion export: the file each format became, and its cover */
  formats?: { format: string; file: string; cover?: string }[];
  /** `check --snapshots`: what went wrong in the work while the editor showed it */
  issues?: PageIssue[];
  /** pictures and files that were made but came out worse than asked (a web font that did not load), in words */
  warnings?: string[];
  /** a zip: what went in */
  zip?: { files: number; systems: string[] };
  /** `export --post`: the folder handed to the post step, and whether its post.json is a fresh starter */
  post?: { dir: string; files: string[]; starter: boolean };
  /** a Lottie / SVG export: what could not go as it plays in the video (`vectorCheck`; the command line words them) */
  vector?: VectorIssue[];
  /** a Claude Design package: what to know before publishing it (the command line words them) */
  notes?: ClaudeDesignNote[];
}

/** The one board, slide, tab or view a `pick` names, as the option of the kind it belongs to; dashboards and motion have none. */
export function pickFor(kind: Kind, pick: string | undefined): Pick<ExportOptions, 'board' | 'slide' | 'tab' | 'view'> {
  const field = KIND_CLI[kind].pick;
  return field && pick?.trim() ? { [field]: pick.trim() } : {};
}

/** What the Export menu saves, by its name: `zip` for any project, the kind's formats (`FORMATS`) otherwise. */
export async function exportProject(ctx: Ctx, p: Project, o: ExportOptions): Promise<ExportResult> {
  const t = translator(ctx.lang);
  if (!o.as) throw new CommandError(t('cli.needAs', { project: p.name }));
  const as = o.as.toLowerCase();
  if (as === 'zip') return exportZip(p, o);
  if (as === 'claude-design') return exportClaudeDesign(ctx, p, o);
  if (!FORMATS[p.kind].includes(as)) throw new CommandError(t('cli.exportAs', { as: o.as, kind: t(`cli.kind.${p.kind}`), formats: [...FORMATS[p.kind], 'zip', ...(hasClaudeDesign(p.kind) ? ['claude-design'] : [])].join(', ') }));
  if (p.kind === 'design' && as === 'png' && o.scale !== undefined && ![1, 2].includes(o.scale)) throw new CommandError(t('cli.pngScale'));
  if (p.kind === 'design' && as === 'pdf' && o.board) throw new CommandError(t('cli.pdfBoard'));
  if (p.kind === 'motion' && o.post) {
    if (as !== 'mp4') throw new CommandError(t('cli.postMp4'));
    return exportPostFolder(ctx, p, o);
  }
  if (p.kind === 'motion' && (as === 'lottie' || as === 'dotlottie' || as === 'svg')) return exportVector(ctx, p, as, o);
  if (p.kind === 'motion' && as === 'long') return exportLong(ctx, p, o);
  if (p.kind === 'motion') return as === 'html' ? exportPlayer(ctx, p, o) : exportMotion(ctx, p, as as 'mp4' | 'gif' | 'webm' | 'png', o);
  const dir = o.out ? resolve(expandHome(o.out)) : resolve(p.dir, 'renders');
  return runPage(ctx, p, await pageJobs(p, as, o), dir, o.onOpening);
}

/** A scrolled page as one tall picture (`--as long`, `.design/scroll-long-page.md`). */
async function exportLong(ctx: Ctx, p: Project, o: ExportOptions): Promise<ExportResult> {
  const t = translator(ctx.lang);
  const { RenderError, isScrollPiece, renderLongPicture } = await import('./render');
  if (!isScrollPiece(p.dir)) throw new CommandError(t('cli.notScrolled'));
  const motion = parseMotion(await readFile(resolve(p.dir, 'motion.json'), 'utf8'));
  const all = Object.keys(motion.formats);
  const formats = o.format?.length ? o.format : all;
  for (const f of formats) if (!all.includes(f)) throw new CommandError(t('cli.noFormat', { format: f, formats: all.join(', ') }));
  const files: string[] = [];
  for (const format of formats) {
    try {
      files.push((await renderLongPicture({ dir: p.dir, runtime: resolve(SANDBOX_DIST, 'motion.js'), format, out: o.out ? resolve(expandHome(o.out)) : undefined, scale: o.scale })).file);
    } catch (e) {
      if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
      throw new CommandError(t('errors.renderFailed', { detail: (e as Error).message }), 1);
    }
  }
  return { files, failed: [] };
}

async function exportMotion(ctx: Ctx, p: Project, as: 'mp4' | 'gif' | 'webm' | 'png', o: ExportOptions): Promise<ExportResult> {
  const t = translator(ctx.lang);
  const { RenderError, renderMotion } = await import('./render');
  const motion = parseMotion(await readFile(resolve(p.dir, 'motion.json'), 'utf8'));
  const all = Object.keys(motion.formats);
  const formats = o.format?.length ? o.format : all;
  for (const f of formats) if (!all.includes(f)) throw new CommandError(t('cli.noFormat', { format: f, formats: all.join(', ') }));
  const done: { format: string; file: string; cover?: string }[] = [];
  for (const format of formats) {
    try {
      const r = await renderMotion({
        dir: p.dir,
        runtime: resolve(SANDBOX_DIST, 'motion.js'),
        format,
        container: as,
        cover: as === 'mp4',
        out: o.out ? resolve(expandHome(o.out)) : undefined,
        speed: o.speed,
        fps: o.fps,
        width: o.width,
        height: o.height,
        scale: o.scale,
        quality: o.quality ?? 'high',
        onProgress: o.onProgress && ((n, total) => o.onProgress!(format, n, total)),
      });
      done.push({ format, file: r.file, ...(r.coverFile ? { cover: r.coverFile } : {}) });
    } catch (e) {
      if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
      throw new CommandError(t('errors.renderFailed', { detail: (e as Error).message }), 1);
    }
  }
  return { files: done.flatMap((d) => (d.cover ? [d.file, d.cover] : [d.file])), failed: [], formats: done };
}

/**
 * `export --as mp4 --post <folder>`: the picture as `video.mp4`, the scene timing as `timing.json`,
 * and a starter `post.json` — the portable folder the post step works in
 * (.design/motion-postproduction.md). One format only; the folder is one deliverable.
 */
async function exportPostFolder(ctx: Ctx, p: Project, o: ExportOptions): Promise<ExportResult> {
  const t = translator(ctx.lang);
  if (o.out) throw new CommandError(t('cli.postOut'));
  const { RenderError, renderMotion } = await import('./render');
  const dir = resolve(expandHome(o.post!));
  const motion = parseMotion(await readFile(resolve(p.dir, 'motion.json'), 'utf8'));
  const all = Object.keys(motion.formats);
  if (o.format && o.format.length > 1) throw new CommandError(t('cli.postOneFormat'));
  const format = o.format?.[0] ?? all[0];
  if (!format || !all.includes(format)) throw new CommandError(t('cli.noFormat', { format: format ?? '', formats: all.join(', ') }));
  await mkdir(dir, { recursive: true });
  try {
    const r = await renderMotion({
      dir: p.dir,
      runtime: resolve(SANDBOX_DIST, 'motion.js'),
      format,
      container: 'mp4',
      cover: false,
      out: dir,
      speed: o.speed,
      fps: o.fps,
      width: o.width,
      height: o.height,
      scale: o.scale,
      quality: o.quality ?? 'high',
      onProgress: o.onProgress && ((n, total) => o.onProgress!(format, n, total)),
    });
    const video = resolve(dir, 'video.mp4');
    await rm(video, { force: true });
    await rename(r.file, video);
    const timing = timingOf(await texts(p.dir), { source: p.name, format });
    const { writePostManifest } = await import('./post');
    const written = await writePostManifest(dir, timing, { stem: p.name });
    await mkdir(resolve(dir, 'audio'), { recursive: true });
    const files = [video, written.timing, written.post];
    return { files, failed: [], formats: [{ format, file: video }], post: { dir, files, starter: written.starter } };
  } catch (e) {
    if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
    if (e instanceof CommandError) throw e;
    throw new CommandError(t('errors.renderFailed', { detail: (e as Error).message }), 1);
  }
}

/**
 * The piece as Lottie JSON, a dotLottie or one animated SVG, per format: the page measured in
 * this machine's Chrome, the frames written by core's pure writers (.design/motion-vector-export.md).
 */
async function exportVector(ctx: Ctx, p: Project, as: 'lottie' | 'dotlottie' | 'svg', o: ExportOptions): Promise<ExportResult> {
  const t = translator(ctx.lang);
  const { RenderError, captureMotionVector } = await import('./render');
  const motion = parseMotion(await readFile(resolve(p.dir, 'motion.json'), 'utf8'));
  const all = Object.keys(motion.formats);
  const formats = o.format?.length ? o.format : all;
  for (const f of formats) if (!all.includes(f)) throw new CommandError(t('cli.noFormat', { format: f, formats: all.join(', ') }));
  const dir = o.out ? resolve(expandHome(o.out)) : resolve(p.dir, 'renders');
  await mkdir(dir, { recursive: true });
  const files = await texts(p.dir);
  const sources = Object.fromEntries(motion.order.map((id) => [id, files[sceneFile(id)]]));
  const done: { format: string; file: string }[] = [];
  const vector: VectorIssue[] = [];
  for (const format of formats) {
    for (const i of vectorCheck(motion, sources, format)) if (!vector.some((v) => JSON.stringify(v) === JSON.stringify(i))) vector.push(i);
    try {
      const { capture } = await captureMotionVector({ dir: p.dir, runtime: resolve(SANDBOX_DIST, 'motion.js'), format, scale: o.scale });
      const model = vectorModel(motion, capture);
      const opts = { title: motion.title, background: motion.background, loop: motion.loop };
      const stem = resolve(dir, `${basename(p.dir)}-${format}`);
      let file: string;
      if (as === 'svg') await writeFile((file = `${stem}.svg`), motionSvg(model, capture, opts));
      else {
        const lottie = motionLottie(model, capture, opts);
        if (as === 'lottie') await writeFile((file = `${stem}.json`), JSON.stringify(lottie));
        else await writeFile((file = `${stem}.lottie`), motionDotLottie(lottie));
      }
      done.push({ format, file });
    } catch (e) {
      if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
      throw new CommandError(t('errors.renderFailed', { detail: (e as Error).message }), 1);
    }
  }
  return { files: done.map((d) => d.file), failed: [], formats: done, ...(vector.length ? { vector } : {}) };
}

/** The piece as one HTML player anyone can open: every format, a scrubber, the speeds, its pictures and fonts inside. */
async function exportPlayer(ctx: Ctx, p: Project, o: ExportOptions): Promise<ExportResult> {
  const t = translator(ctx.lang);
  const { motionPlayer, isScrollPiece, scrollPlayer } = await import('./render');
  const dir = o.out ? resolve(expandHome(o.out)) : resolve(p.dir, 'renders');
  await mkdir(dir, { recursive: true });
  const file = resolve(dir, `${basename(p.dir)}.html`);
  if (isScrollPiece(p.dir)) {
    await writeFile(file, await scrollPlayer({ dir: p.dir, runtime: resolve(SANDBOX_DIST, 'motion.js'), labels: { chapters: t('cli.player.chapters'), progress: t('cli.player.progress'), noscript: t('cli.player.noscript') } }));
    return { files: [file], failed: [] };
  }
  await writeFile(file, motionPlayer({ dir: p.dir, runtime: resolve(SANDBOX_DIST, 'motion.js'), labels: { play: t('cli.player.play'), time: t('cli.player.time'), format: t('cli.player.format'), speed: t('cli.player.speed') } }));
  return { files: [file], failed: [] };
}

/** The project in Claude's own format, the same as the editor's Claude Design item (.design/claude-design-format.md). */
async function exportClaudeDesign(ctx: Ctx, p: Project, o: ExportOptions): Promise<ExportResult> {
  if (!hasClaudeDesign(p.kind)) throw new CommandError(translator(ctx.lang)('cli.noClaudeDesign', { kind: translator(ctx.lang)(`cli.kind.${p.kind}`) }), 1);
  const { packClaudeDesign } = await import('./archive');
  const { bytes, file, files, notes } = await packClaudeDesign(p.name, p.dir);
  const dir = o.out ? resolve(expandHome(o.out)) : process.cwd();
  await mkdir(dir, { recursive: true });
  const out = resolve(dir, file);
  await writeFile(out, bytes);
  return { files: [out], failed: [], zip: { files, systems: [] }, notes };
}

/** The whole project as one .zip, the same as the editor's Whole project / Project files only (.design/project-archive.md). */
async function exportZip(p: Project, o: ExportOptions): Promise<ExportResult> {
  const { packProject } = await import('./archive');
  const full = !o.filesOnly;
  const { bytes, file, files, systems } = await packProject(p.name, { journal: full, systems: full }, p.dir);
  const dir = o.out ? resolve(expandHome(o.out)) : process.cwd();
  await mkdir(dir, { recursive: true });
  const out = resolve(dir, full ? file : file.replace(/\.zip$/, '-files.zip'));
  await writeFile(out, bytes);
  return { files: [out], failed: [], zip: { files, systems } };
}

// ---------------------------------------------------------------- export through the editor's page

/** The menu items that make `as`, with the board, slide, tab or view each one needs showing first. `every` is `check --snapshots`: a picture of everything. */
async function pageJobs(p: Project, as: string, o: Pick<ExportOptions, 'board' | 'slide' | 'tab' | 'view' | 'scale'>, every = false): Promise<PageJob[]> {
  const one = (flag: string | undefined) => (every ? undefined : flag?.trim() || undefined);
  return KIND_CLI[p.kind].jobs(p, as, o, one, every);
}

/**
 * Runs `fn` against an editor serving this project: the one already running on the projects
 * folder, or one started on a free port and stopped again. A folder given by its path that the
 * launcher does not list gets a name for this run only (`visitFolder`). Inside the editor's own
 * server that is this editor, and a folder it does not list is refused: naming it there would
 * put it in the launcher. `page`: the editor's page is needed, not only its API.
 */
async function withEditor<T>(ctx: Ctx, p: Project, page: boolean, fn: (at: { api: string; page: string; name: string }) => Promise<T>): Promise<T> {
  const t = translator(ctx.lang);
  const known = nameOfFolder(p.dir);
  if (ctx.inServer) {
    const self = ownEditor();
    if (!known) throw new CommandError(t('cli.notListed', { path: p.dir }), 1);
    if (!self) throw new CommandError(t('cli.noEditorPage', { detail: 'no address' }), 1);
    return fn({ api: self.url, page: self.editor, name: known });
  }
  const running = known ? await findEditor() : null;
  if (running) return fn({ api: running.url, page: running.editor, name: known! });
  if (page && !existsSync(resolve(EDITOR_DIST, 'index.html'))) throw new CommandError(t('cli.noEditorBuild'), 1);
  const name = known ?? (await visitFolder(p.dir));
  if (!ctx.startEditor) throw new CommandError(t('cli.noEditorPage', { detail: 'no server' }), 1);
  const s = await ctx.startEditor();
  try {
    return await fn({ api: s.url, page: s.url, name });
  } finally {
    await s.close();
  }
}

/** The error for a machine with no Chrome: what was looked in, and the two ways to point at one. */
async function noChrome(t: ReturnType<typeof translator>): Promise<CommandError> {
  const { describeSearchLines, probeChromeCached } = await import('./chrome');
  return new CommandError(t('cli.noChrome', { searched: describeSearchLines(probeChromeCached()), config: CONFIG_FILE }), 1);
}

/** A renderer that is not there: Chrome's absence is the one with a fix of its own; otherwise ffmpeg is missing. */
async function noRenderer(t: ReturnType<typeof translator>): Promise<CommandError> {
  const { findChrome } = await import('./chrome');
  return findChrome() ? new CommandError(t('errors.noRenderer'), 1) : noChrome(t);
}

/** The files the menu's items made, written to `dir`; what failed, in words. */
async function runPage(ctx: Ctx, p: Project, jobs: PageJob[], dir: string, onOpening?: () => void, look?: { fixed: boolean; page?: boolean; slide?: boolean }): Promise<ExportResult & { layout?: PageLayout[] }> {
  const t = translator(ctx.lang);
  const { exportFromPage, PageExportError } = await import('./pageExport');
  onOpening?.();
  let results, issues: PageIssue[], layout;
  const canvasPng = !look && p.kind === 'design' && jobs.some(job => job.item === 'png' || job.item === 'png2');
  const png = canvasPng && jobs.length === 1;
  const local = (signal: AbortSignal | undefined = ctx.signal) => withEditor(ctx, p, true, at =>
    exportFromPage({ editor: at.page, project: at.name, lang: ctx.lang, jobs, layout: look, signal, pngChain: canvasPng }));
  try {
    if (png) {
      const { automaticPng } = await import('./automaticPng');
      results = await automaticPng(ctx, p, jobs[0], async signal => {
        const { findChrome } = await import('./chrome');
        if (!findChrome()) throw new PageExportError('no-chrome');
        return (await local(signal)).results;
      });
      issues = [];
    } else ({ results, issues, layout } = await local());
  } catch (e) {
    if (e instanceof PageExportError && e.code === 'no-chrome') throw await noChrome(t);
    if (e instanceof PageExportError && e.code === 'no-editor') throw new CommandError(t('cli.noEditorPage', { detail: e.message }), 1);
    throw e;
  }
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  const failed: { what: string; error: string }[] = [];
  const warnings = [...new Set(results.flatMap((r) => r.warnings))];
  // Names written by this run, so two items that would save the same file keep both (compared without case:
  // Windows and macOS would let one replace the other). A name already on disk is this project's own when it
  // is inside the project (`renders/`) or already carries this project's prefix; outside the project it is
  // only overwritten when the bytes are the same, so two projects exporting to one `--out` never erase each other.
  const taken = new Set<string>();
  const inProject = dir === p.dir || dir.startsWith(p.dir + sep);
  const prefix = safeFileStem(p.name, 'project');
  const withSuffix = (name: string, suffix: string) => name.replace(/(\.[^.]+)?$/, (ext) => `-${suffix}${ext}`);
  const sameBytes = async (at: string, data: Buffer) => {
    const old = await readFile(at).catch(() => undefined);
    return !!old && old.length === data.length && old.equals(data);
  };
  for (const r of results) {
    for (const f of r.files) {
      // the editor names the file after the work and the page or board (`.design/export-image.md` §2);
      // the command line only keeps a second file of the same run, or another project's file, from replacing it
      let name = basename(f.name);
      const free = async (candidate: string) => {
        if (taken.has(candidate.toLowerCase())) return false;
        const at = resolve(dir, candidate);
        if (inProject || !existsSync(at)) return true;
        // a name this project made in an explicit folder is its own, even when the picture changed
        if (candidate.toLowerCase().startsWith(`${prefix.toLowerCase()}-`)) return true;
        return sameBytes(at, f.data);
      };
      if (!(await free(name)) && taken.has(name.toLowerCase()) && r.pick) name = withSuffix(name, safeFileStem(r.pick, 'page'));
      // another project left this file in an explicit `--out`: this one goes under its own prefix rather than replace it
      if (!(await free(name)) && !inProject && existsSync(resolve(dir, name)) && !name.toLowerCase().startsWith(`${prefix.toLowerCase()}-`)) name = `${prefix}-${name}`;
      const base = name;
      for (let n = 2; !(await free(name)); n++) name = withSuffix(base, String(n));
      taken.add(name.toLowerCase());
      const out = resolve(dir, name);
      if (png) await (await import('./automaticPng')).commitPng(out, f.data, ctx.signal);
      else await writeFile(out, f.data);
      files.push(out);
    }
    for (const e of r.errors) {
      const [code, arg] = e.split(/:(.*)/s);
      const error = code === 'no-pick' ? t('cli.noPick', { what: arg }) : code === 'no-item' || code === 'disabled' ? t('cli.notOffered', { item: arg }) : e;
      failed.push({ what: r.pick ?? r.item, error });
    }
    if (!r.files.length && !r.errors.length) failed.push({ what: r.pick ?? r.item, error: t('cli.nothingSaved') });
  }
  return { files, failed, issues, ...(warnings.length ? { warnings } : {}), ...(look ? { layout } : {}) };
}

// ---------------------------------------------------------------- prompt

export interface PromptOptions {
  text: string | undefined;
  /** the board, slide, tab or scene the request is about (a file in the project) */
  file?: string;
  /** a Claude Code session to continue: the `session` an earlier prompt returned */
  resume?: string;
  /** start a new conversation; by default the project's last one is continued */
  fresh?: boolean;
  /** who is asking, for the project's conversation in the editor */
  source?: 'cli' | 'mcp';
  /** each step Claude Code takes (read, search, edit, run), as the editor's run feed shows it */
  onStep?: (step: AgentStep) => void;
  /** Claude Code's own words while it works */
  onText?: (text: string) => void;
  /** stops the run, as the editor's Stop button does */
  signal?: AbortSignal;
}

export interface PromptResult {
  name: string;
  outcome: 'done' | 'error' | 'stopped';
  /** Claude Code's last words */
  text: string;
  session?: string;
  /** the change history entries the run made */
  entries: JournalLine[];
}

interface RunEnd {
  outcome: PromptResult['outcome'];
  text: string;
  session?: string;
}

/**
 * Follows the editor's Claude Code runs on a project through its change stream, opened before
 * anything starts: a short run can end before the request that started it returns.
 */
async function delegateStream(ctx: Ctx, base: URL, o: Pick<PromptOptions, 'onStep' | 'onText'>) {
  const t = translator(ctx.lang);
  const listening = new AbortController();
  const events = await fetch(new URL('events', base), { signal: listening.signal });
  if (!events.ok || !events.body) throw new CommandError(t('cli.noEditorPage', { detail: `${events.status}` }), 1);
  type Ev = { id: string; state: string; text?: string; entry?: { role?: string; kind?: string; content: string; step?: AgentStep }; session?: string };
  const seen: Ev[] = [];
  let wake: () => void = () => {};
  let failed: Error | null = null;
  void (async () => {
    const reader = events.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('the editor closed its change stream');
      buf += value;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf
          .slice(0, i)
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('\n');
        buf = buf.slice(i + 2);
        try {
          const e = data ? JSON.parse(data) : null;
          if (e?.type === 'delegate') seen.push(e), wake();
        } catch {
          // not an event of ours
        }
      }
    }
  })().catch((e) => {
    if (listening.signal.aborted) return;
    failed = e;
    wake();
  });
  return {
    /** Waits for run `id` to end, passing on its steps and words. */
    follow(id: string): Promise<RunEnd> {
      let session: string | undefined;
      let at = 0;
      return new Promise<RunEnd>((done, fail) => {
        wake = () => {
          if (failed) return fail(failed);
          for (; at < seen.length; at++) {
            const e = seen[at];
            if (e.id !== id) continue;
            if (e.session) session = e.session;
            if (e.entry?.step) o.onStep?.(e.entry.step);
            else if (e.entry?.role === 'assistant' && !e.entry.kind) o.onText?.(e.entry.content);
            if (e.state === 'done' || e.state === 'error' || e.state === 'stopped') return done({ outcome: e.state, text: e.text ?? '', session });
          }
        };
        wake();
      });
    },
    close: () => listening.abort(),
  };
}

/**
 * The request bar, from a command: its Hand to Claude Code. The editor runs Claude Code
 * on the project (its writes credited to it in the change history, live in any open editor)
 * and this waits for the run to end. Returns what changed.
 */
export async function prompt(ctx: Ctx, p: Project, o: PromptOptions): Promise<PromptResult> {
  const t = translator(ctx.lang);
  const text = o.text?.trim();
  if (!text) throw new CommandError(t('cli.needPrompt', { project: p.name }));
  const before = (await readJournal(p.dir)).at(-1)?.id;
  const startedAt = Date.now() - 1000;
  const run = await withEditor(ctx, p, false, async ({ api, name }) => {
    const base = new URL(`api/projects/${encodeURIComponent(name)}/`, api);
    const headers = { 'content-type': 'application/json', 'x-dc-lang': ctx.lang };
    const stream = await delegateStream(ctx, base, o);
    let id = '';
    const stop = () => id && void fetch(new URL(`delegate/${id}`, base), { method: 'DELETE', headers }).catch(() => {});
    o.signal?.addEventListener('abort', stop);
    try {
      const r = await fetch(new URL('delegate', base), { method: 'POST', headers, body: JSON.stringify({ prompt: text, ...(o.file ? { file: o.file } : {}), ...(o.resume ? { resume: o.resume } : {}), ...(o.fresh ? { fresh: true } : {}), ...(o.source ? { source: o.source } : {}) }) });
      const v = (await r.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!r.ok || !v.id) throw new CommandError(v.error ?? `${r.status} ${r.statusText}`, 1);
      id = v.id;
      if (o.signal?.aborted) stop();
      return await stream.follow(id);
    } finally {
      o.signal?.removeEventListener('abort', stop);
      stream.close();
    }
  });
  // the editor credits a run's last writes for a moment after it ends (delegate.ts), then the history has them
  await new Promise((r) => setTimeout(r, 2000));
  const all = await readJournal(p.dir);
  const entries = (before ? journalSince(all, { id: before }) : all) ?? journalSince(all, { after: startedAt })!;
  return { name: p.name, ...run, entries: entries.filter((e) => e.actor === 'claude') };
}

async function waitFor<T>(get: () => T | undefined, ms: number): Promise<T | undefined> {
  const until = Date.now() + ms;
  for (let v = get(); ; v = get()) {
    if (v !== undefined || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
}

// ---------------------------------------------------------------- motion

/** A time as the attributes write it (`1.2s`, `400ms`), for the command line's tables. */
export { formatTime as formatTimeOf } from '@dc/core';

/** The most times one `motion sample` takes. */
export const MAX_SAMPLE_TIMES = 200;

function needMotion(ctx: Ctx, p: Project): void {
  const t = translator(ctx.lang);
  if (p.kind !== 'motion') throw new CommandError(t('cli.motionOnly', { name: p.name, kind: t(`cli.kind.${p.kind}`) }), 1);
}

async function motionFiles(ctx: Ctx, p: Project, format?: string): Promise<Record<string, string>> {
  const t = translator(ctx.lang);
  needMotion(ctx, p);
  const files = await texts(p.dir);
  const all = Object.keys(parseMotion(files['motion.json']).formats);
  if (format && !all.includes(format)) throw new CommandError(t('cli.noFormat', { format, formats: all.join(', ') }));
  return files;
}

/** `motion outline`: the piece as an agent reads it (`.design/motion-stack.md` §7): scenes, windows, elements with their timing and the indexes edits take. */
export async function motionOutline(ctx: Ctx, p: Project, o: { format?: string } = {}) {
  void announceRead(ctx, p, 'outline');
  return { name: p.name, ...outlineMotion(await motionFiles(ctx, p, o.format), o.format) };
}

/** `score render|beats`: a soundtrack score as a WAV or as its beat table (`.design/music-score.md`); refused while scores are off. */
export async function scoreCommand(ctx: Ctx, p: Project, what: 'render' | 'beats', file: string, out?: string) {
  const t = translator(ctx.lang);
  needMotion(ctx, p);
  if (!experimentalOn.score()) throw new CommandError(t('cli.scoreOff'), 1);
  const rel = file.replace(/\\/g, '/');
  if (!isScorePath(rel)) throw new CommandError(t('cli.scoreBadPath', { file }), 1);
  const text = (await texts(p.dir))[rel];
  const score = text === undefined ? null : parseScore(text);
  if (!score) throw new CommandError(t(text === undefined ? 'cli.scoreMissing' : 'cli.scoreNotJson', { file: rel }), 1);
  const errors = scoreIssues(score).filter((i) => i.level === 'error');
  if (errors.length) throw new CommandError(errors.map((i) => `${rel}: ${t(`cli.audioRules.${i.code}` as 'cli.audioRules.score-bad-bpm', { ...(i.params ?? {}), path: i.path })}`).join('\n'), 1);
  if (what === 'beats') return { beats: scoreBeatTable(score) };
  const r = await renderScoreFile(p.dir, rel).catch((e) => {
    if (e instanceof ScoreBankMissing) throw new CommandError(t('errors.scoreBankMissing'), 1);
    throw e;
  });
  const target = resolve(out ?? `${p.dir}/renders/${basename(rel).replace(/\.score\.json$/, '')}.wav`);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(p.dir, r.rel), target);
  return { file: target, seconds: r.seconds };
}

/**
 * `score fit`: which tempo, meter and clip start put a score's section boundaries on the piece's own turning
 * points (scene starts and named beats unless `at` lists them; `.design/music-score.md` §7).
 */
export async function scoreFit(ctx: Ctx, p: Project, o: { at?: unknown[]; bpm?: string; format?: string } = {}) {
  const t = translator(ctx.lang);
  needMotion(ctx, p);
  if (!experimentalOn.score()) throw new CommandError(t('cli.scoreOff'), 1);
  const outline = outlineMotion(await motionFiles(ctx, p, o.format), o.format);
  let cuts: FitCut[] = [];
  if (o.at?.length) cuts = o.at.map((v) => ({ at: sampleTime(ctx, v) }));
  else {
    for (const s of outline.scenes) {
      if (s.start > 0) cuts.push({ at: s.start, name: s.id });
      for (const b of s.beats ?? []) cuts.push({ at: b.at, name: b.name });
    }
    // two cuts within 100 ms are one turning point; the named beat wins over a scene start
    cuts.sort((a, b) => a.at - b.at);
    cuts = cuts.filter((c, i) => !(i > 0 && c.at - cuts[i - 1].at < 100));
  }
  let bpm: [number, number] | undefined;
  if (o.bpm) {
    const m = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(o.bpm.trim());
    if (!m || +m[1] > +m[2]) throw new CommandError(t('cli.scoreBadBpm', { value: o.bpm }));
    bpm = [+m[1], +m[2]];
  }
  return { name: p.name, duration: outline.duration, cuts, candidates: fitScoreGrid(cuts, { bpm, duration: outline.duration }) };
}

/** A time typed for `motion sample`: a number is milliseconds, a string takes the attributes' units. */
function sampleTime(ctx: Ctx, v: unknown): number {
  const ms = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : typeof v === 'string' ? parseTime(v.trim()) : null;
  if (ms == null || !Number.isFinite(ms) || ms < 0) throw new CommandError(translator(ctx.lang)('cli.badAt', { value: String(v) }));
  return ms;
}

/** `motion sample`: what is on screen at each time, from the pure sampler (no browser). */
export async function motionSample(ctx: Ctx, p: Project, o: { at: unknown[] | undefined; format?: string; only?: string[] }) {
  void announceRead(ctx, p, 'sample', fileOfPick(p, o.only?.[0]));
  const t = translator(ctx.lang);
  const files = await motionFiles(ctx, p, o.format);
  if (!o.at?.length) throw new CommandError(t('cli.needAt'));
  if (o.at.length > MAX_SAMPLE_TIMES) throw new CommandError(t('cli.tooManyAt', { max: MAX_SAMPLE_TIMES }));
  const times = o.at.map((v) => sampleTime(ctx, v));
  return { name: p.name, frames: sampleMotion(files, times, { format: o.format, only: o.only }) };
}

/**
 * `motion look`: a contact sheet of chosen frames of the piece, written to `renders/look/` for an agent to
 * read (`.design/motion-look.md`). `at` / `every` (ms, or `1.2s`) pick the moments; otherwise the beats, scenes or an
 * even spread. Needs the machine's Chrome and the built sandbox; without them it says so.
 */
export async function motionLook(ctx: Ctx, p: Project, o: { at?: unknown[]; every?: unknown; by?: string; max?: number; format?: string; out?: string }) {
  void announceRead(ctx, p, 'look');
  const t = translator(ctx.lang);
  const files = await motionFiles(ctx, p, o.format);
  const by = o.by === 'beats' || o.by === 'scenes' || o.by === 'even' ? o.by : undefined;
  if (o.by && !by) throw new CommandError(t('cli.badLookBy', { by: o.by }));
  const { frames, duration } = lookFrames(files, { at: o.at?.map((v) => sampleTime(ctx, v)), every: o.every === undefined ? undefined : sampleTime(ctx, o.every), by, max: o.max, format: o.format });
  if (!frames.length) throw new CommandError(t('cli.lookNothing'), 1);
  const { RenderError, lookMotion } = await import('./render');
  const format = o.format ?? Object.keys(parseMotion(files['motion.json']).formats)[0];
  try {
    const r = await lookMotion({ dir: p.dir, runtime: resolve(SANDBOX_DIST, 'motion.js'), format, frames });
    const file = resolve(expandHome(o.out ?? join(p.dir, 'renders', 'look', `${basename(p.dir)}-${format}.png`)));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, r.png);
    return { name: p.name, format, file, size: r.size, duration: Math.round(duration), frames: frames.map((f, i) => ({ n: i + 1, t: f.t, label: f.label })) };
  } catch (e) {
    if (e instanceof RenderError && e.code === 'no-renderer') throw await noRenderer(t);
    throw e;
  }
}

/**
 * `motion edit`: typed timing edits, all or nothing. Inside the editor's server, or through an editor
 * already running on this projects folder, they go through its write path (live, in the change log,
 * refused while Claude Code works on the project); with no editor running, this process writes them.
 */
export async function motionEdit(ctx: Ctx, p: Project, o: { ops: unknown; dry?: boolean }) {
  const t = translator(ctx.lang);
  needMotion(ctx, p);
  const { applyMotionEdit, motionEditMessage } = await import('./routes/motion');
  const known = nameOfFolder(p.dir);
  const local = async (name: string) => {
    try {
      return await applyMotionEdit(name, o.ops, { dry: o.dry });
    } catch (e) {
      if (e instanceof HttpError) throw new CommandError(t(`errors.${e.key}`, e.params), 1);
      throw e;
    }
  };
  let r: MotionEditResult;
  if (ctx.inServer) {
    if (!known) throw new CommandError(t('cli.notListed', { path: p.dir }), 1);
    r = await local(known);
  } else {
    const running = known ? await findEditor() : null;
    if (running) {
      try {
        r = await call<MotionEditResult>(running, `api/projects/${encodeURIComponent(known!)}/motion/edit`, ctx.lang, { ops: o.ops, dry: !!o.dry });
      } catch (e) {
        if (e instanceof EditorError) throw new CommandError(e.message, 1);
        throw e;
      }
    } else r = await local(known ?? (await visitFolder(p.dir)));
  }
  if (!r.ok) throw new CommandError(motionEditMessage(t, r.error), 1);
  return { name: p.name, dry: !!o.dry, files: Object.keys(r.files), changes: r.changes, issues: r.issues };
}

// ---------------------------------------------------------------- effects

/** `effects list|save|use` (`.design/motion-effects-catalog.md`): search the project's and the person's effects before writing a new one; save a project effect to "my effects"; copy one back. */
export async function effectsCommand(ctx: Ctx, p: Project, o: { sub: 'list' | 'save' | 'use'; query?: string; scope?: 'project' | 'mine' | 'all'; name?: string }) {
  const t = translator(ctx.lang);
  needMotion(ctx, p);
  const fx = await import('./effects');
  if (o.sub === 'list') void announceRead(ctx, p, 'effects');
  if (o.sub === 'list') return { effects: await fx.listEffects(p.dir, { query: o.query, scope: o.scope }), updates: await fx.effectUpdates(p.dir) };
  if (!o.name) throw new CommandError(t('cli.effectsNeedName'), 1);
  const r = o.sub === 'save' ? await fx.saveEffect(p.dir, o.name, p.name) : await fx.useEffect(p.dir, o.name);
  if (!r.ok) throw new CommandError(t(r.reason === 'missing' ? (o.sub === 'save' ? 'cli.effectsMissingHere' : 'cli.effectsMissingMine') : 'cli.effectsProblems', { name: o.name, detail: r.detail ?? '' }), 1);
  return { name: o.name, files: r.files, version: r.version };
}

// ---------------------------------------------------------------- content

/** A row as an agent reads it: the table's row without the editor-only parts, with its problems said. */
function contentRowOut(ctx: Ctx, r: ContentRow) {
  const t = translator(ctx.lang) as unknown as (key: string, params?: Record<string, string>) => string;
  return {
    id: r.id,
    type: r.type,
    name: r.name,
    page: r.page,
    ...(r.title ? { title: r.title } : {}),
    ...(r.spec?.editor ? { editor: r.spec.editor } : {}),
    ...(r.spec?.options ? { options: r.spec.options } : {}),
    value: r.value,
    ...(r.overridden ? { overridden: true } : {}),
    ...(r.embed ? { embed: r.embed.src } : {}),
    ...(r.locked ? { locked: true } : {}),
    uses: r.refs.map((x) => ({ file: x.file, how: x.how, ...(x.tid !== undefined ? { element: x.tid } : {}) })),
    problems: r.problems.map((p) => ({ code: p, message: t(`panel.content.problem.${p}`, { name: r.name }) })),
  };
}

/**
 * `content list`: the work's content table (`.design/content-i18n.md` §12): every template value of
 * a canvas and every value an artboard embed sets in slides and motion, with where each is used and
 * its problems. Read from the files; a missing value the runtime alone can see (a script that does not
 * pass a value on) shows in the editor.
 */
export async function contentList(ctx: Ctx, p: Project, o: { problems?: boolean } = {}) {
  void announceRead(ctx, p, 'content');
  const table = contentTable(p.kind, await texts(p.dir));
  const rows = o.problems ? table.rows.filter((r) => r.problems.length) : table.rows;
  return { name: p.name, kind: p.kind, problems: table.problems, rows: rows.map((r) => contentRowOut(ctx, r)) };
}

/**
 * `content set`: one value written where it lives, all or nothing. Through an editor running on this
 * projects folder (live, in the change log, refused while Claude Code works on the project), else
 * this process writes it; the same path as `motion edit`.
 */
export async function contentSet(ctx: Ctx, p: Project, o: { id: string; value?: unknown; remove?: boolean; dry?: boolean }) {
  const { applyContentSet } = await import('./routes/content');
  const req = { id: o.id, value: o.value, remove: !!o.remove, dry: !!o.dry };
  const r = await viaEditor<{ ok: true; file: string; summary: string }>(ctx, p, 'content/set', req, (name) => applyContentSet(name, req));
  return { name: p.name, id: o.id, dry: !!o.dry, file: r.file, summary: r.summary };
}

/**
 * `content adopt`: move the work's copy and values into content.json (`.design/content-i18n.md` §13),
 * only because it was asked for: a single-language work is never adopted on its own.
 */
export async function contentAdopt(ctx: Ctx, p: Project, o: { source?: string; dry?: boolean } = {}) {
  const { applyContentAdopt } = await import('./routes/content');
  const req = { source: o.source, dry: !!o.dry };
  const r = await viaEditor<{ ok: true; files: string[] | Record<string, string>; summary: string }>(ctx, p, 'content/adopt', req, (name) => applyContentAdopt(name, req));
  return { name: p.name, dry: !!o.dry, files: Array.isArray(r.files) ? r.files : Object.keys(r.files), summary: r.summary };
}

/** `content rename`: a key renamed in content.json and every page that names it. */
export async function contentRename(ctx: Ctx, p: Project, o: { from: string; to: string; dry?: boolean }) {
  const { applyContentRename } = await import('./routes/content');
  const req = { from: o.from, to: o.to, dry: !!o.dry };
  const r = await viaEditor<{ ok: true; files: string[] | Record<string, string>; summary: string }>(ctx, p, 'content/rename', req, (name) => applyContentRename(name, req));
  return { name: p.name, dry: !!o.dry, files: Array.isArray(r.files) ? r.files : Object.keys(r.files), summary: r.summary };
}

/**
 * A content write through an editor running on this projects folder (live, in the change log, refused
 * while Claude Code works on the project), else in this process; the same path as `motion edit`.
 */
async function viaEditor<T>(ctx: Ctx, p: Project, route: string, req: unknown, local: (name: string) => Promise<{ ok: boolean } & object>): Promise<T> {
  const t = translator(ctx.lang);
  const { contentSetMessage } = await import('./routes/content');
  const known = nameOfFolder(p.dir);
  const here = async (name: string) => {
    try {
      return await local(name);
    } catch (e) {
      if (e instanceof HttpError) throw new CommandError(t(`errors.${e.key}`, e.params), 1);
      throw e;
    }
  };
  let r: { ok: boolean } & object;
  if (ctx.inServer) {
    if (!known) throw new CommandError(t('cli.notListed', { path: p.dir }), 1);
    r = await here(known);
  } else {
    const running = known ? await findEditor() : null;
    if (running) {
      try {
        r = await call<{ ok: true }>(running, `api/projects/${encodeURIComponent(known!)}/${route}`, ctx.lang, req);
      } catch (e) {
        if (e instanceof EditorError) throw new CommandError(e.message, 1);
        throw e;
      }
    } else r = await here(known ?? (await visitFolder(p.dir)));
  }
  if (!r.ok) throw new CommandError(contentSetMessage(t, r as Parameters<typeof contentSetMessage>[1]), 1);
  return r as T;
}

// ---------------------------------------------------------------- skills

/** Each kind's format reference: the file, the name and the one line that says when to read it. */
export async function skills() {
  const out: { kind: Kind; word: string; name: string; description: string; dir: string; file: string; text: string }[] = [];
  for (const [kind, dir] of Object.entries(SKILLS) as [Kind, string][]) {
    const file = resolve(ROOT, '.claude', 'skills', dir, 'SKILL.md');
    const text = await readFile(file, 'utf8').catch(() => '');
    if (!text) continue;
    const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
    const field = (k: string) => new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(front)?.[1]?.trim() ?? '';
    out.push({ kind, word: KIND_WORD[kind], name: field('name') || dir, description: field('description'), dir, file, text });
  }
  return out;
}

/** A skill's reference pages (`reference/<page>.md`): each page's name and text. */
export async function skillPages(s: { file: string }): Promise<{ name: string; text: string }[]> {
  const dir = resolve(s.file, '..', 'reference');
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.md')).sort();
  return Promise.all(names.map(async (n) => ({ name: n.slice(0, -3), text: await readFile(resolve(dir, n), 'utf8') })));
}

/** A skill's reference pages into its copy: missing ones always, changed ones only when `overwrite`. */
async function copyReferences(from: string, to: string, overwrite: boolean): Promise<void> {
  const names = await readdir(from).catch(() => [] as string[]);
  for (const n of names.filter((x) => x.endsWith('.md'))) {
    const text = await readFile(resolve(from, n), 'utf8');
    const had = await readFile(resolve(to, n), 'utf8').catch(() => null);
    if (had === text || (had !== null && !overwrite)) continue;
    await mkdir(to, { recursive: true });
    await writeFile(resolve(to, n), text, 'utf8');
  }
}

/**
 * Copies the format references into a project's `.claude/skills/`, so Claude Code (or another agent
 * that reads skills) knows the files before it edits them. A skill already there with other text is
 * left alone unless `force`.
 */
export async function addSkills(o: { to?: string; force?: boolean } = {}) {
  const root = resolve(expandHome(o.to ?? '.'));
  const done: { name: string; file: string; state: 'added' | 'updated' | 'same' | 'kept' }[] = [];
  for (const s of await skills()) {
    const file = resolve(root, '.claude', 'skills', s.dir, 'SKILL.md');
    const had = await readFile(file, 'utf8').catch(() => null);
    const state = had === null ? 'added' : had === s.text ? 'same' : o.force ? 'updated' : 'kept';
    if (state === 'added' || state === 'updated') {
      await mkdir(resolve(file, '..'), { recursive: true });
      await writeFile(file, s.text, 'utf8');
    }
    // the pages a skill points to (reference/*.md) go with it; a copy kept as it was keeps its own
    if (state !== 'kept') await copyReferences(resolve(s.file, '..', 'reference'), resolve(file, '..', 'reference'), state === 'updated');
    done.push({ name: s.name, file, state });
  }
  return { root, skills: done };
}
