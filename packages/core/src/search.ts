/**
 * Project-wide search, as data: a project's files become a flat list of
 * searchable entries (one per page, text element, token, file), and a query
 * turns into grouped hits with the snippet and the ranges to highlight. Pure
 * and DOM-free, so the editor can build it from the files it already holds and
 * `pnpm test` can check the extraction and matching without a browser.
 *
 * A project is one kind, so this reads only what that kind holds: doc tabs
 * (their titles and Markdown), a deck's slides, a canvas's artboards and notes,
 * a motion piece's scenes, a design system's tokens and components, a
 * dashboard's title and datasets, and every file name. See .design/search.md.
 */
import { CANVAS_FILE, parseCanvas } from './canvas';
import { DASH_INDEX, DASH_PAGE, datasetIdOf, parseDash, parseDataset } from './dash';
import { DECK_FILE, deckOrder, parseDeck, slideFile } from './deck';
import type { ProjectKind } from './kinds';
import { DS_INDEX, DS_TOKENS, componentNames, parseDsIndex, resolveTokens } from './designSystem';
import { DOC_INDEX, parseDoc, tabFile, tabOrder } from './docs';
import { MOTION_FILE, parseMotion, sceneFile } from './motion';
import { parseDc } from './parse';

/** The groups a result belongs to, in the order the dialog shows them. */
export type SearchGroup = 'docs' | 'slides' | 'canvas' | 'motion' | 'design-system' | 'dashboard' | 'files';

export const SEARCH_GROUPS: readonly SearchGroup[] = ['docs', 'slides', 'canvas', 'motion', 'design-system', 'dashboard', 'files'];

export interface SearchEntry {
  group: SearchGroup;
  /** unique within a group, for React keys and recent records */
  key: string;
  /** the label a person scans first: a tab title, slide title, artboard, token or file name */
  title: string;
  /** where it lives under the title: "Slide 4", "Artboard · Page 2", a folder */
  sub?: string;
  /** the body searched, beyond the title */
  text: string;
  /** the file it lives in, when it has one */
  file?: string;
  /** the jump target: tab id, slide id, scene id, design-system view, entry path, board file */
  page?: string;
  /** the element in the artboard / slide / scene, when the hit is inside one */
  tid?: number;
  /** the canvas note, when the hit is a sticky note */
  note?: string;
  /** 1-based line where `text` starts in `file` (docs) */
  line?: number;
}

export interface SearchHit {
  group: SearchGroup;
  entry: SearchEntry;
  /** the matching fragment, with the words around the match */
  snippet: string;
  /** ranges of the matched words inside `snippet` */
  ranges: [number, number][];
  /** ranges of the matched words inside the title */
  titleRanges: [number, number][];
  /** 1-based line of the matched fragment in its file (docs) */
  matchLine?: number;
  score: number;
}

/** A file on disk the files pane lists (the server's `entries`), to search names and folders. */
export interface SearchFile {
  path: string;
}

const BY_GROUP: Record<SearchGroup, number> = Object.fromEntries(SEARCH_GROUPS.map((g, i) => [g, i])) as Record<SearchGroup, number>;

function jsonOf(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Tags whose text is code, metadata or a page title, never something a person reads in the work. */
const SKIP_TAGS = new Set(['style', 'script', 'head', 'title', 'meta', 'link', 'helmet']);

/** One readable run of text in a `.dc.html` / slide / scene source, with the element that holds it. */
export interface SourceText {
  text: string;
  tid: number;
  /** 1-based line of the run in the file */
  line: number;
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The visible text of a slide, artboard or scene: each text node with the `tid` of the element that holds it. */
export function sourceTexts(src: string | undefined): SourceText[] {
  if (!src) return [];
  const doc = parseDc(src);
  const out: SourceText[] = [];
  const lineAt = (at: number) => src.slice(0, at).split('\n').length;
  const walk = (nodes: typeof doc.children, inSkipped: boolean) => {
    for (const n of nodes) {
      if (n.kind === 'text') {
        if (inSkipped) continue;
        const text = tidy(n.text);
        if (text) out.push({ text, tid: n.parent?.tid ?? 0, line: lineAt(n.range.start) });
      } else if (n.kind === 'el') {
        walk(n.children, inSkipped || SKIP_TAGS.has(n.tag.toLowerCase()));
      }
    }
  };
  walk(doc.children, false);
  return out;
}

/** The first heading's text, the name a person gives a slide or scene. */
export function sourceTitle(src: string | undefined, fallback: string): string {
  if (!src) return fallback;
  const doc = parseDc(src);
  for (const el of doc.elements) {
    if (/^h[1-3]$/i.test(el.tag)) {
      const text = tidy(el.children.map((c) => ('text' in c ? c.text : '')).join(''));
      if (text) return text;
    }
  }
  return tidy(doc.title) || fallback;
}

/** The title a canvas artboard is drawn with, from the board's own `<title>` or its file name. */
function boardTitle(files: Record<string, string>, file: string, fallback: number): string {
  const doc = parseDc(files[file] ?? '');
  return tidy(doc.title) || stem(file) || String(fallback);
}

const stem = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');

/**
 * Turn a project's files into the entries search runs over. `files` is what the
 * editor already holds (path → text); `disk` adds the files it does not track
 * (a tool's file, uploads), for names only, so names are found everywhere.
 */
export function buildSearchIndex(kind: ProjectKind | null, files: Record<string, string>, disk: SearchFile[] = []): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const seenFiles = new Set<string>();
  const addFile = (path: string) => {
    if (seenFiles.has(path) || /(^|\/)\.[^/]+/.test(path) || path.includes('node_modules/')) return;
    seenFiles.add(path);
    const cut = path.lastIndexOf('/');
    entries.push({
      group: 'files',
      key: `files:${path}`,
      title: path.slice(cut + 1),
      sub: cut >= 0 ? path.slice(0, cut) + '/' : undefined,
      text: path,
      file: path,
      page: path,
    });
  };

  switch (kind) {
    case 'docs': {
      const d = parseDoc(files[DOC_INDEX]);
      const tabs = tabOrder(d);
      tabs.forEach((tab, i) => {
        const file = tabFile(tab.id);
        const text = files[file] ?? '';
        entries.push({
          group: 'docs',
          key: `docs:${tab.id}`,
          title: tab.title || tab.id,
          sub: d.tabs.length > 1 ? `${i + 1}/${d.tabs.length}` : undefined,
          text,
          file,
          page: tab.id,
          line: 1,
        });
      });
      break;
    }
    case 'slides': {
      const deck = parseDeck(files[DECK_FILE]);
      const ids = deckOrder(deck, Object.keys(files));
      ids.forEach((id, i) => {
        const file = slideFile(id);
        const src = files[file];
        const title = sourceTitle(src, id);
        entries.push({ group: 'slides', key: `slides:${id}`, title, sub: `Slide ${i + 1}`, text: '', file, page: id });
        for (const [j, t] of sourceTexts(src).entries()) {
          entries.push({ group: 'slides', key: `slides:${id}:${t.tid}:${j}`, title, sub: `Slide ${i + 1}`, text: t.text, file, page: id, tid: t.tid, line: t.line });
        }
      });
      break;
    }
    case 'design': {
      const c = parseCanvas(files[CANVAS_FILE]);
      const pageName = (id: string | undefined) => c.pages.find((p) => p.id === id)?.name;
      const order = [...c.order.filter((f) => c.boards[f]), ...Object.keys(c.boards).filter((f) => !c.order.includes(f))];
      order.forEach((file, i) => {
        const b = c.boards[file];
        const title = b.title || boardTitle(files, file, i + 1);
        const sub = [pageName(b.page), `Artboard ${i + 1}`].filter(Boolean).join(' · ');
        entries.push({ group: 'canvas', key: `canvas:board:${file}`, title, sub, text: '', file, page: file });
        for (const [j, t] of sourceTexts(files[file]).entries()) {
          entries.push({ group: 'canvas', key: `canvas:board:${file}:${t.tid}:${j}`, title, sub, text: t.text, file, page: file, tid: t.tid, line: t.line });
        }
      });
      for (const [id, n] of Object.entries(c.notes)) {
        const text = tidy(n.text ?? '');
        if (!text) continue;
        const sub = [pageName(n.page), n.kind && n.kind !== 'title1' ? n.kind : undefined].filter(Boolean).join(' · ') || undefined;
        entries.push({ group: 'canvas', key: `canvas:note:${id}`, title: text.split(/\n/)[0].slice(0, 80), sub, text, page: n.page, note: id });
      }
      break;
    }
    case 'motion': {
      const m = parseMotion(files[MOTION_FILE]);
      m.order.forEach((id, i) => {
        const file = sceneFile(id);
        const src = files[file];
        const title = sourceTitle(src, id);
        entries.push({ group: 'motion', key: `motion:${id}`, title, sub: `Scene ${i + 1}`, text: '', file, page: id });
        for (const [j, t] of sourceTexts(src).entries()) {
          entries.push({ group: 'motion', key: `motion:${id}:${t.tid}:${j}`, title, sub: `Scene ${i + 1}`, text: t.text, file, page: id, tid: t.tid, line: t.line });
        }
      });
      break;
    }
    case 'design-system': {
      const idx = parseDsIndex(files[DS_INDEX]);
      const tokens = resolveTokens(jsonOf(files[DS_TOKENS]) ?? {});
      entries.push({ group: 'design-system', key: 'ds:overview', title: idx.title, sub: 'Overview', text: '', page: 'overview' });
      for (const c of tokens.colors) {
        entries.push({ group: 'design-system', key: `ds:color:${c.name}`, title: c.name, sub: 'Colour', text: [c.name, c.usage, ...Object.values(c.values ?? {})].filter(Boolean).join(' '), page: 'colors' });
      }
      for (const [id, stack] of Object.entries(tokens.families)) {
        entries.push({ group: 'design-system', key: `ds:font:${id}`, title: id, sub: 'Font', text: `${id} ${stack}`, page: 'type' });
      }
      for (const name of componentNames(Object.keys(files))) {
        entries.push({ group: 'design-system', key: `ds:component:${name}`, title: name, sub: 'Component', text: name, page: 'components' });
      }
      break;
    }
    case 'dashboard': {
      const d = parseDash(files[DASH_INDEX]);
      entries.push({ group: 'dashboard', key: 'dashboard:page', title: d.title, sub: 'Page', text: '', file: DASH_PAGE, page: '' });
      for (const path of Object.keys(files)) {
        const id = datasetIdOf(path);
        if (!id) continue;
        const { dataset } = parseDataset(files[path]);
        entries.push({ group: 'dashboard', key: `dashboard:dataset:${id}`, title: dataset?.title || id, sub: 'Dataset', text: [dataset?.title, id, dataset?.source?.kind].filter(Boolean).join(' '), file: path, page: id });
      }
      break;
    }
    default:
      break;
  }

  for (const path of Object.keys(files)) addFile(path);
  for (const f of disk) addFile(f.path);
  return entries;
}

/** Every place the query (or any of its words) shows in `value`, lowercased. */
export function findRanges(value: string, terms: string[], lower = value.toLowerCase()): [number, number][] {
  const out: [number, number][] = [];
  for (const term of terms) {
    if (!term) continue;
    let at = lower.indexOf(term);
    while (at >= 0) {
      out.push([at, at + term.length]);
      at = lower.indexOf(term, at + term.length);
    }
  }
  return mergeRanges(out);
}

function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** The words around the first match, cut at word edges, with the ranges moved into the fragment. */
export function snippetAround(text: string, terms: string[], radius = 44): { snippet: string; ranges: [number, number][] } {
  const lower = text.toLowerCase();
  let first = -1;
  let len = 0;
  for (const term of terms) {
    const at = term ? lower.indexOf(term) : -1;
    if (at >= 0 && (first < 0 || at < first)) {
      first = at;
      len = term.length;
    }
  }
  if (first < 0) return { snippet: '', ranges: [] };
  let start = Math.max(0, first - radius);
  let end = Math.min(text.length, first + len + radius);
  // do not cut a word in half when there is a space nearby
  if (start > 0) {
    const space = text.lastIndexOf(' ', first);
    if (space > start) start = space + 1;
  }
  if (end < text.length) {
    const space = text.indexOf(' ', end);
    if (space >= 0 && space - end < radius) end = space;
  }
  const body = text.slice(start, end).replace(/\s+/g, ' ');
  const ranges = findRanges(body, terms);
  return { snippet: body, ranges };
}

/**
 * Search the index. Every word must appear somewhere (title or body); a title
 * hit counts for more than a body hit, a whole phrase more than scattered
 * words. Results come back grouped, with a small cap per group so one large
 * category does not hide the others.
 */
export function searchIndex(index: SearchEntry[], query: string, opts: { limit?: number; perGroup?: number } = {}): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const limit = opts.limit ?? 60;
  const perGroup = opts.perGroup ?? 10;
  const hits: SearchHit[] = [];
  for (const entry of index) {
    const title = entry.title ?? '';
    const body = entry.text ?? '';
    // a keystroke re-scans the same entries: lowercasing is kept per entry, not done again for every key
    const { tl, bl } = lowered(entry, title, body);
    if (!terms.every((t) => tl.includes(t) || bl.includes(t))) continue;
    let score = 0;
    for (const t of terms) {
      if (tl.includes(t)) score += 8;
      if (bl.includes(t)) score += 3;
    }
    if (tl.includes(q)) score += 24;
    if (bl.includes(q)) score += 12;
    if (tl === q) score += 30;
    const { snippet, ranges } = snippetAround(body, terms);
    const titleRanges = findRanges(title, terms, tl);
    let matchLine = entry.line;
    if (entry.file && entry.line && snippet) {
      const at = bl.indexOf(terms.find((t) => bl.includes(t)) ?? q);
      if (at >= 0) matchLine = entry.line + body.slice(0, at).split('\n').length - 1;
    }
    hits.push({ group: entry.group, entry, snippet, ranges, titleRanges, matchLine, score });
  }
  // `localeCompare` on hundreds of hits on every keystroke is slower than the result needs to be
  const byTitle = (a: SearchHit, b: SearchHit) => (a.entry.title < b.entry.title ? -1 : a.entry.title > b.entry.title ? 1 : 0);
  hits.sort((a, b) => b.score - a.score || BY_GROUP[a.group] - BY_GROUP[b.group] || byTitle(a, b));
  const per = new Map<SearchGroup, number>();
  const out: SearchHit[] = [];
  for (const hit of hits) {
    const n = per.get(hit.group) ?? 0;
    if (n >= perGroup) continue;
    per.set(hit.group, n + 1);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}

/** Lowercased title and body, remembered per index entry (the index is rebuilt only when the files change). */
const lowerCache = new WeakMap<SearchEntry, { tl: string; bl: string }>();
function lowered(entry: SearchEntry, title: string, body: string): { tl: string; bl: string } {
  let l = lowerCache.get(entry);
  if (!l) {
    l = { tl: title.toLowerCase(), bl: body.toLowerCase() };
    lowerCache.set(entry, l);
  }
  return l;
}

/** The hits as groups, in the dialog's order, leaving out the empty ones. */
export function groupHits(hits: SearchHit[]): { group: SearchGroup; hits: SearchHit[] }[] {
  return SEARCH_GROUPS.map((group) => ({ group, hits: hits.filter((h) => h.group === group) })).filter((g) => g.hits.length);
}
