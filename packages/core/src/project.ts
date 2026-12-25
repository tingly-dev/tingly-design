/**
 * A whole project read as data, for anything that is not the editor: what is in
 * it (`outlineProject`) and what is wrong with it (`checkProject`). Both take the
 * project's text files by path, so the CLI, the server and tests share them.
 * No wording here: a problem is a code with its parameters, plus the checker's
 * own message where a per-file checker already wrote one (see .design/cli.md).
 */
import { SIZE_RANGE, validSize } from './boardSizes';
import { CANVAS_FILE, isBoardFile, parseCanvas } from './canvas';
import { checkCanvas } from './canvasCheck';
import { DASH_INDEX, DASH_PAGE, dashLang, datasetIdOf, parseDash, parseDataset } from './dash';
import { DECK_FILE, deckOrder, deckSize, parseDeck, slideFile } from './deck';
import { isWechatSize, smallPlatformText } from './platformCheck';
import type { ProjectKind } from './kinds';
import { DS_INDEX, DS_TOKENS, componentNames, dsEditing, parseDsIndex, resolveTokens } from './designSystem';
import { themeRecordOf } from './theme';
import { DOC_INDEX, parseDoc, tabFile, tabOrder, wordCount } from './docs';
import { INDEX_FILE } from './launcher';
import { sceneGridOf } from './beatGrid';
import { MOTION_FILE, hardCuts, motionTimeline, parseMotion, sceneFile, sceneTiming, checkScene, speedOf } from './motion';
import { checkScrollScene } from './motionScrollCheck';
import { audioIssues } from './motionAudio';
import { isScorePath, parseScore, scoreIssues } from './score';
import { parseDc } from './parse';
import { checkSlide, type IssueLevel } from './slides';
import { checkDeckCss, deckFormat } from './slideFormat';
import { slidePlaceholders } from './deckCheck';
import { lintTimeSource, TIME_RULE_TEXT } from './timeLint';

/** The project's text files, path → content, as the server reads them. */
export type ProjectFiles = Record<string, string>;

/** One thing in a project, in the order a person sees it in the editor. */
export interface OutlineItem {
  /** board, slide, scene, tab, dataset, page, format, color, font, component */
  type: string;
  id: string;
  title?: string;
  file?: string;
  /** Pixels: a board's or a format's size. */
  size?: [number, number];
  /** Milliseconds from the start of the video (a scene, at the piece's speed). */
  start?: number;
  /** Milliseconds (a scene, at the piece's speed). */
  duration?: number;
  /** How a scene leaves: its transition and how long it overlaps the next one. */
  transition?: string;
  /** A doc tab's parent tab. */
  parent?: string;
  /** A doc tab's length. */
  words?: number;
  /** Where a dataset's rows come from: `file` or `query`. */
  source?: string;
}

export interface ProjectOutline {
  kind: ProjectKind;
  title: string;
  items: OutlineItem[];
  /** Motion only: the whole video, in milliseconds at the piece's speed. */
  duration?: number;
}

export type ProblemCode = 'badIndex' | 'missingFile' | 'unlisted' | 'badFile' | 'issue' | 'badDataset' | 'badTokens' | 'badCover' | 'canvas' | 'snapshot' | 'seek' | 'pageError' | 'notLoaded' | 'layout' | 'slides' | 'cuts' | 'badSize' | 'audio';

export interface ProjectProblem {
  level: Exclude<IssueLevel, 'note'>;
  file: string;
  code: ProblemCode;
  /** What the per-file checker said (`issue`, `badFile`, `badDataset`, `badTokens`), or the page (`pageError`, `notLoaded`), in its own words. */
  message?: string;
  /** The file a missing reference points at (`missingFile`), the index an unlisted file is missing from (`unlisted`), or the cover scene (`badCover`). */
  ref?: string;
  /** `canvas`: the `checkCanvas` rule id; `layout`: what the snapshot's layout probe found (`clipped`, `outside`, `contrast`, `blank`); `slides`: a deck-level rule (`deckCheck.ts`); and the values its wording needs. */
  rule?: string;
  params?: Record<string, string | number>;
}

function json(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

type Outline = Omit<ProjectOutline, 'kind'>;

/** What each kind lists in `list`: one entry per kind, so a kind added later fails to compile until it says what it holds. */
const OUTLINE: Record<ProjectKind, (index: string | undefined, files: ProjectFiles) => Outline> = {
  design(index) {
    const c = parseCanvas(index);
    const order = [...c.order.filter((f) => c.boards[f]), ...Object.keys(c.boards).filter((f) => !c.order.includes(f))];
    return { title: c.title, items: order.map((f) => ({ type: 'board', id: f.replace(/\.dc\.html$/, ''), file: f, title: c.boards[f].title, size: [c.boards[f].w, c.boards[f].h] })) };
  },
  slides(index, files) {
    const d = parseDeck(index);
    return { title: d.title, items: deckOrder(d, Object.keys(files)).map((id) => ({ type: 'slide', size: deckSize(d), id, file: slideFile(id), title: firstHeading(files[slideFile(id)]) })) };
  },
  motion(index, files) {
    const m = parseMotion(index);
    const speed = m.speed && m.speed > 0 ? m.speed : 1;
    const ids = m.order.filter((id) => files[sceneFile(id)] !== undefined);
    const t = motionTimeline(ids.map((id) => ({ id, ...sceneTiming(files[sceneFile(id)]) })));
    const at = (ms: number) => Math.round(ms / speed);
    return {
      title: m.title,
      duration: at(t.duration),
      items: [
        ...Object.entries(m.formats).map(([id, f]) => ({ type: 'format', id, size: f.size })),
        ...t.scenes.map((s) => ({
          type: 'scene',
          id: s.id,
          file: sceneFile(s.id),
          title: firstHeading(files[sceneFile(s.id)]),
          start: at(s.start),
          duration: at(s.duration),
          ...(s.transition.duration ? { transition: `${s.transition.kind} ${at(s.transition.duration)}ms` } : {}),
        })),
      ],
    };
  },
  docs(index, files) {
    const d = parseDoc(index);
    return { title: d.title, items: tabOrder(d).map((t) => ({ type: 'tab', id: t.id, title: t.title, file: tabFile(t.id), ...(t.parent ? { parent: t.parent } : {}), words: wordCount(files[tabFile(t.id)] ?? '') })) };
  },
  dashboard(index, files) {
    const d = parseDash(index);
    const items: OutlineItem[] = [{ type: 'page', id: 'index', file: DASH_PAGE }];
    for (const f of Object.keys(files).sort()) {
      const id = datasetIdOf(f);
      if (!id) continue;
      const { dataset } = parseDataset(files[f]);
      items.push({ type: 'dataset', id, file: f, title: dataset?.title, source: dataset?.source.kind });
    }
    return { title: d.title, items };
  },
  'design-system'(index, files) {
    const ds = parseDsIndex(index);
    const tokens = resolveTokens(json(files[DS_TOKENS]) ?? {});
    const items: OutlineItem[] = [
      ...tokens.colors.map((c) => ({ type: 'color', id: c.name })),
      ...Object.keys(tokens.families).map((id) => ({ type: 'font', id })),
      ...componentNames(Object.keys(files), files['components/bundle.js']).map((id) => ({
        type: 'component',
        id,
        file: files[`components/${id}/preview.html`] !== undefined ? `components/${id}/preview.html` : `components/${id}/README.md`,
      })),
    ];
    return { title: ds.title, items };
  },
};

export function outlineProject(kind: ProjectKind, files: ProjectFiles): ProjectOutline {
  return { kind, ...OUTLINE[kind](files[INDEX_FILE[kind]], files) };
}

/**
 * The settings a person set by hand that change what a good edit is, read as data (`.design/config-awareness.md`).
 * Plain values, no wording; every key is optional because each kind has its own.
 */
export interface ProjectSettings {
  /** Canvas, slides, docs: the design systems installed in the project, by namespace. */
  designSystems?: string[];
  /** Canvas, slides: the theme the project was last switched to (system namespace and theme id), when it was. Docs: the theme the doc wears. */
  theme?: { system: string; theme: string };
  /** Slides: the page size. */
  size?: [number, number];
  /** Canvas: each board's size. */
  boards?: { id: string; size: [number, number] }[];
  /** Motion: each format's size, the primary first. */
  formats?: { id: string; size: [number, number] }[];
  /** Motion: frames per second, and the playback rate over the authored timing. */
  fps?: number;
  speed?: number;
  /** Docs: the look of the whole doc. */
  look?: { headingFont: string; bodyFont: string; width: string; lang: string };
  /** Dashboard: the language the page is written in (dash.json `lang`), when it names one. */
  lang?: string;
  /** Dashboard: where each dataset's rows come from (a `data/` file or `connector/tool`), and whether it fails to read. */
  datasets?: { id: string; source?: string; broken?: boolean }[];
  /** Canvas, slides, docs, motion: the pages of other projects linked in (`.design/cross-kind-embedding.md`): copies, not to be edited by hand. */
  linked?: { path: string; from: string; page: string; kind: string; mode: string }[];
  /** Design system: its namespace, theme ids, the first colour names (and how many there are) and the typeface stack of each role. */
  namespace?: string;
  themes?: string[];
  colors?: string[];
  colorCount?: number;
  fonts?: Record<string, string>;
  /** Design system: set when the index says it is not edited here (`code`: synced from a codebase by `/design-sync`; `off`). */
  editing?: 'code' | 'off';
  /** a design system narrowed for a platform (`platformProfile.ts`): the profile's id */
  platform?: string;
}

const namespacesOf = (list: unknown): string[] => (Array.isArray(list) ? list : []).flatMap((r) => (isObject(r) && typeof r.namespace === 'string' ? [r.namespace] : []));

const themeSetting = (index: Record<string, unknown>): Pick<ProjectSettings, 'theme'> => {
  const r = themeRecordOf(index);
  return r ? { theme: { system: r.system, theme: r.theme } } : {};
};

/** The pages of other projects an index lists as linked (its `imports`), as plain values; an artboard imported before pages were linked is a live one. */
const linkedSetting = (index: string | undefined): Pick<ProjectSettings, 'linked'> => {
  const raw = (json(index) as { imports?: unknown } | undefined)?.imports;
  const list = (Array.isArray(raw) ? raw : []).filter((r): r is Record<string, unknown> => isObject(r) && typeof r.path === 'string' && typeof r.from === 'string');
  return list.length
    ? { linked: list.slice(0, 20).map((r) => ({ path: String(r.path), from: String(r.from), page: String(r.page ?? r.board ?? ''), kind: String(r.kind ?? 'design'), mode: String(r.mode ?? (r.board ? 'live' : 'image')) })) }
    : {};
};

/** A long list of names is cut here: the files hold the rest, and the same line goes into every request. */
const NAMES_MAX = 40;

/** What each kind has set, like `OUTLINE`: one entry per kind, so a kind added later fails to compile until it says what it keeps. */
const SETTINGS: Record<ProjectKind, (index: string | undefined, files: ProjectFiles) => ProjectSettings> = {
  design(index) {
    const c = parseCanvas(index);
    const order = [...c.order.filter((f) => c.boards[f]), ...Object.keys(c.boards).filter((f) => !c.order.includes(f))];
    return { designSystems: namespacesOf(c.designSystems), ...themeSetting(c), ...linkedSetting(index), boards: order.map((f) => ({ id: f.replace(/\.dc\.html$/, ''), size: [c.boards[f].w, c.boards[f].h] })) };
  },
  slides(index) {
    const d = parseDeck(index);
    return { size: deckSize(d), designSystems: namespacesOf(d.designSystems), ...themeSetting(d), ...linkedSetting(index) };
  },
  motion(index) {
    const m = parseMotion(index);
    return { formats: Object.entries(m.formats).map(([id, f]) => ({ id, size: f.size })), fps: m.fps, speed: m.speed && m.speed > 0 ? m.speed : 1, ...linkedSetting(index) };
  },
  docs(index) {
    const d = parseDoc(index);
    return { look: { ...d.settings }, designSystems: namespacesOf(d.designSystems), ...themeSetting(d), ...linkedSetting(index) };
  },
  dashboard(index, files) {
    const lang = dashLang(parseDash(index));
    return {
      ...(lang ? { lang } : {}),
      datasets: Object.keys(files)
        .filter((f) => datasetIdOf(f))
        .sort()
        .map((f) => {
          const { dataset, error } = parseDataset(files[f]);
          const src = dataset?.source as { kind?: string; url?: string; connector?: string; tool?: string } | undefined;
          const source = src?.kind === 'file' ? src.url : src?.kind === 'query' ? `${src.connector}/${src.tool}` : undefined;
          return { id: datasetIdOf(f)!, ...(source ? { source } : {}), ...(error ? { broken: true } : {}) };
        }),
    };
  },
  'design-system'(index, files) {
    const tokens = resolveTokens(json(files[DS_TOKENS]) ?? {});
    const ds = parseDsIndex(index);
    const editing = dsEditing(ds);
    return {
      namespace: ds.namespace,
      ...(editing ? { editing } : {}),
      ...(tokens.platform ? { platform: tokens.platform } : {}),
      themes: tokens.themes.map((t) => t.id),
      colors: tokens.colors.slice(0, NAMES_MAX).map((c) => c.name),
      colorCount: tokens.colors.length,
      fonts: tokens.families,
    };
  },
};

/** A project's settings; an index a person broke by hand reads as no settings, never as an error. */
export function settingsProject(kind: ProjectKind, files: ProjectFiles): ProjectSettings {
  try {
    return SETTINGS[kind](files[INDEX_FILE[kind]], files);
  } catch {
    return {};
  }
}

/** The first heading's text, as the slide or scene's name in a list. */
function firstHeading(src: string | undefined): string | undefined {
  const m = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(src ?? '');
  const text = m?.[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 80) : undefined;
}

/**
 * Everything the editor would complain about, without drawing anything: the index
 * file reads, every file it lists is there, each artboard, slide and scene passes its
 * own checker, datasets and tokens parse. Drawing problems (a picture that does not
 * load, an embed that throws) need a page and are not found here.
 */
interface CheckCtx {
  files: ProjectFiles;
  out: ProjectProblem[];
  missing: (file: string, ref: string) => void;
  issues: (file: string, list: { level: IssueLevel; message: string }[]) => void;
  /** Whether a project-relative file exists; checked only when the caller has the folder (the CLI does, unit tests may not). */
  present?: (rel: string) => boolean;
  /** soundtrack scores are on: a clip may name one and the score files are checked */
  scores?: boolean;
}

/**
 * A size the index file wrote that the size model (`SIZE_RANGE`) refuses: the page is then drawn at a
 * default (a deck, a motion format) or cannot leave the canvas at its size, so `check` says which and where.
 */
function badSize(out: ProjectProblem[], file: string, ref: string, size: unknown): void {
  if (size !== undefined && !validSize(size)) out.push({ level: 'warning', file, code: 'badSize', ref, params: { size: Array.isArray(size) ? size.join('x') : String(size), min: SIZE_RANGE.min, max: SIZE_RANGE.max } });
}

/** What each kind checks beyond its index file reading: one entry per kind, like `OUTLINE`. */
const CHECK: Record<ProjectKind, (c: CheckCtx) => void> = {
  design({ files, out, missing }) {
    const c = parseCanvas(files[CANVAS_FILE]);
    for (const f of Object.keys(c.boards)) {
      if (files[f] === undefined) missing(CANVAS_FILE, f);
      else for (const e of parseDc(files[f]).errors) out.push({ level: 'error', file: f, code: 'badFile', message: e });
    }
    for (const f of Object.keys(files)) if (isBoardFile(f) && !f.includes('/') && !c.boards[f]) out.push({ level: 'warning', file: f, code: 'unlisted', ref: CANVAS_FILE });
    for (const [f, b] of Object.entries(c.boards)) badSize(out, CANVAS_FILE, f, [b.w, b.h]);
    // the listing rules above already cover missing and unlisted boards
    const boards = Object.fromEntries(Object.entries(files).filter(([f]) => c.boards[f]));
    for (const i of checkCanvas({ canvas: files[CANVAS_FILE], boards })) {
      if (i.rule === 'board-file-missing' || i.rule === 'board-unlisted') continue;
      out.push({ level: i.level, file: i.file, code: 'canvas', rule: i.rule, params: { line: i.line, ...i.params } });
    }
  },
  slides({ files, out, missing, issues }) {
    const d = parseDeck(files[DECK_FILE]);
    for (const id of d.order) if (files[slideFile(id)] === undefined) missing(DECK_FILE, slideFile(id));
    const rawSize = (json(files[DECK_FILE]) as { size?: unknown } | undefined)?.size;
    if (rawSize !== '4:3') badSize(out, DECK_FILE, 'size', rawSize);
    // an HTML deck: its shared stylesheet must be there, and is checked like a slide
    const format = deckFormat(d);
    for (const css of format?.shared ?? []) {
      if (files[css] === undefined) missing(DECK_FILE, css);
      else for (const i of checkDeckCss(files[css])) if (i.level !== 'note') out.push({ level: i.level, file: css, code: 'issue', message: `line ${i.line}: ${i.message}` });
    }
    for (const id of deckOrder(d, Object.keys(files))) {
      issues(slideFile(id), checkSlide(parseDc(files[slideFile(id)]), id, { html: !!format }));
      const small = isWechatSize(...deckSize(d)) || (json(files[DECK_FILE]) as { platform?: unknown } | undefined)?.platform === 'wechat' ? smallPlatformText(files[slideFile(id)] ?? '', deckSize(d)[0]) : null;
      if (small) out.push({ level: 'warning', file: slideFile(id), code: 'slides', rule: 'platformText', params: { size: small.size, min: small.min, width: deckSize(d)[0] } });
      for (const f of slidePlaceholders(slideFile(id), files[slideFile(id)])) out.push({ level: 'warning', file: f.file, code: 'slides', rule: f.rule, params: { text: f.text } });
    }
  },
  motion({ files, out, missing, issues, present, scores }) {
    const m = parseMotion(files[MOTION_FILE]);
    const formats = (json(files[MOTION_FILE]) as { formats?: unknown } | undefined)?.formats;
    if (formats && typeof formats === 'object') for (const [name, f] of Object.entries(formats)) badSize(out, MOTION_FILE, `formats.${name}`, (f as { size?: unknown } | null)?.size ?? null);
    // the beat grid in each scene's own time, for `@beat:N` starts
    const gridLine = m.grid ? motionTimeline(m.order.filter((x) => files[sceneFile(x)] !== undefined).map((x) => ({ id: x, ...sceneTiming(files[sceneFile(x)]) }))) : null;
    for (const id of m.order) {
      const f = sceneFile(id);
      if (files[f] === undefined) missing(MOTION_FILE, f);
      else {
        {
          const doc = parseDc(files[f]);
          // a scrolled page also has its layout read: what covers what, what runs past the edge, empty stretches
          issues(f, [...checkScene(doc, id, undefined, gridLine ? sceneGridOf(m.grid, gridLine.scenes.find((w) => w.id === id)?.start ?? 0, speedOf(m.speed)) : undefined), ...checkScrollScene(doc, m.formats)]);
        }
        // a hand-written seekable embed is drawn at any moment by export: it may not run on a clock of its own
        for (const m of files[f].matchAll(/<x-embed\b[^>]*\bdata-seek\b[^>]*>[\s\S]*?<\/x-embed>/g)) {
          const before = files[f].slice(0, m.index).split('\n').length - 1;
          for (const i of lintTimeSource(m[0])) out.push({ level: 'error', file: f, code: 'issue', message: `line ${before + i.line}: ${TIME_RULE_TEXT[i.rule]}` });
        }
      }
    }
    if (m.cover && 'scene' in m.cover && files[sceneFile(m.cover.scene)] === undefined) out.push({ level: 'error', file: MOTION_FILE, code: 'badCover', ref: m.cover.scene });
    // sound: entries parseMotion cannot keep are still in the file, so they are read from the raw JSON
    const raw = json(files[MOTION_FILE]);
    const audio = isObject(raw) && Array.isArray(raw.audio) ? raw.audio : [];
    audio.forEach((a, index) => {
      if (!isObject(a) || typeof a.src !== 'string' || !a.src) out.push({ level: 'error', file: MOTION_FILE, code: 'audio', rule: 'audio-bad-item', params: { index } });
    });
    const line = motionTimeline(m.order.filter((id) => files[sceneFile(id)] !== undefined).map((id) => ({ id, ...sceneTiming(files[sceneFile(id)]) })));
    for (const a of audioIssues(m, { present, pieceDuration: line.duration / speedOf(m.speed), scores })) {
      out.push({ level: a.level, file: MOTION_FILE, code: 'audio', rule: a.code, params: { ...(a.params ?? {}), index: a.index } });
    }
    // continuity (`.design/motion-stack.md` §11.4): a piece of scenes that share nothing reads as slides
    // the scores themselves, while soundtrack scores are on (`.design/music-score.md`)
    if (scores) {
      for (const f of Object.keys(files).filter(isScorePath)) {
        const score = parseScore(files[f]);
        if (!score) out.push({ level: 'error', file: f, code: 'audio', rule: 'score-bad-json', params: { path: '' } });
        else for (const i of scoreIssues(score)) out.push({ level: i.level, file: f, code: 'audio', rule: i.code, params: { ...(i.params ?? {}), path: i.path } });
      }
    }
    const cuts = hardCuts(line.scenes);
    if (cuts) out.push({ level: 'warning', file: MOTION_FILE, code: 'cuts', params: { count: cuts.count } });
  },
  docs({ files, missing }) {
    const d = parseDoc(files[DOC_INDEX]);
    for (const t of d.tabs) if (files[tabFile(t.id)] === undefined) missing(DOC_INDEX, tabFile(t.id));
  },
  dashboard({ files, out, missing }) {
    if (files[DASH_PAGE] === undefined) missing(DASH_INDEX, DASH_PAGE);
    for (const f of Object.keys(files)) {
      if (!datasetIdOf(f)) continue;
      const { error } = parseDataset(files[f]);
      if (error) out.push({ level: 'error', file: f, code: 'badDataset', message: error });
    }
  },
  'design-system'({ files, out, missing }) {
    if (files[DS_TOKENS] === undefined) missing(DS_INDEX, DS_TOKENS);
    else {
      const raw = json(files[DS_TOKENS]);
      if (!isObject(raw)) out.push({ level: 'error', file: DS_TOKENS, code: 'badTokens' });
      else for (const i of resolveTokens(raw).issues) out.push({ level: 'warning', file: DS_TOKENS, code: 'badTokens', message: `${i.at}: ${i.message}` });
    }
  },
};

/**
 * Everything the editor would complain about, without drawing anything: the index
 * file reads, every file it lists is there, each artboard, slide and scene passes its
 * own checker, datasets and tokens parse. Drawing problems (a picture that does not
 * load, an embed that throws) need a page and are not found here.
 */
export function checkProject(kind: ProjectKind, files: ProjectFiles, opts: { present?: (rel: string) => boolean; scores?: boolean } = {}): ProjectProblem[] {
  const out: ProjectProblem[] = [];
  const indexFile = INDEX_FILE[kind];
  if (!isObject(json(files[indexFile]))) {
    out.push({ level: 'error', file: indexFile, code: 'badIndex' });
    return out;
  }
  const missing = (file: string, ref: string) => out.push({ level: 'error', file, code: 'missingFile', ref });
  const issues = (file: string, list: { level: IssueLevel; message: string }[]) => {
    for (const i of list) if (i.level !== 'note') out.push({ level: i.level, file, code: 'issue', message: i.message });
  };
  CHECK[kind]({ files, out, missing, issues, present: opts.present, scores: opts.scores === true });
  return out;
}

/**
 * Where `history --since` starts: after a change-log entry (its id, as `history --json`
 * gives it, so an agent can ask "what changed since I last looked"), or after a time
 * (an ISO date, or how long ago: `30m`, `2h`, `1d`). Null when it is neither.
 */
export function parseSince(since: string, now = Date.now()): { id: string } | { after: number } | null {
  const v = since.trim();
  const ago = /^(\d+)\s*(s|m|h|d)$/i.exec(v);
  if (ago) return { after: now - Number(ago[1]) * { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 }[ago[2].toLowerCase() as 's' | 'm' | 'h' | 'd'] };
  if (/^[0-9a-f]{8}$/i.test(v)) return { id: v.toLowerCase() };
  const at = /^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(v) : NaN;
  return Number.isNaN(at) ? null : { after: at };
}

/** The change-log entries after `since`, oldest first; null when `since` names an entry that is not there (it was trimmed, or belongs to another project). */
export function journalSince<E extends { id: string; at: string }>(entries: E[], since: { id: string } | { after: number } | null): E[] | null {
  if (!since) return entries;
  if ('id' in since) {
    const i = entries.findIndex((e) => e.id === since.id);
    return i < 0 ? null : entries.slice(i + 1);
  }
  return entries.filter((e) => Date.parse(e.at) > since.after);
}
