/**
 * The content table (`.design/content-i18n.md` §12): every value a work exposes, in one list, with
 * where it is used and what is wrong with it. This phase has two kinds of row: a canvas artboard's
 * template values (`data-props`, shown through `{{holes}}`) and the values an `<x-embed>` of an
 * imported artboard sets in a slide or a motion scene. Language versions will add text and picture
 * rows and a column per language (`locales`); the shape leaves room for them.
 *
 * Pure: the editor's Content tab, the command line's `content list|set|check` and the MCP tools all
 * read it, so they agree on ids, values and problems.
 */
import { CANVAS_FILE, parseCanvas } from './canvas';
import { boardTweaks, embedProps, isBoardEmbedPath } from './boardEmbed';
import { deckOrder, parseDeck, slideFile } from './deck';
import { parseMotion, sceneFile } from './motion';
import { setPropDefault } from './ops';
import { attr, decodeEntities, parseDc, type DcDoc, type DcElement, type PropSpec } from './parse';
import { editTag } from './tagEdit';
import type { ProjectKind } from './kinds';

export type ContentRowType = 'prop' | 'embed';

/**
 * - `missing`: a hole draws a name nothing gives it (it shows blank)
 * - `unused`: a declared value no hole, list, script line or embed reads
 * - `embed-unknown`: an embed sets a name its artboard does not declare
 */
export type ContentProblem = 'missing' | 'unused' | 'embed-unknown';

/** One place a value is used: the element it is drawn in (none for a script line, which reads it for the whole artboard). */
export interface ContentRef {
  file: string;
  tid?: number;
  how: 'hole' | 'list' | 'script' | 'embed';
}

/** A value's state in one language version (reserved: filled once language versions exist). */
export interface ContentLocaleCell {
  value?: unknown;
  state: 'missing' | 'outdated' | 'draft' | 'ok';
}

export interface ContentRow {
  /** `prop:<file>#<name>` or `embed:<file>#<n>/<name>` (the n-th artboard embed of that file) */
  id: string;
  type: ContentRowType;
  name: string;
  /** the file the value is written in: the artboard, or the slide / scene holding the embed */
  file: string;
  /** the page it belongs to: an artboard file, a slide id or a scene id */
  page: string;
  /** an artboard's name on the canvas; slides and scenes are named by the editor */
  title?: string;
  /** how it is edited; none for a name nothing declares */
  spec?: PropSpec;
  /** what it is now: the default, or what the embed sets over the artboard's default */
  value: unknown;
  /** an embed row: set by this embed rather than left at the artboard's default */
  overridden?: boolean;
  /** an embed row: the embed element and the artboard it shows */
  embed?: { tid: number; src: string; index: number };
  /** a value the artboard's lock keeps from being changed */
  locked?: boolean;
  refs: ContentRef[];
  problems: ContentProblem[];
  locales?: Record<string, ContentLocaleCell>;
}

export interface ContentTable {
  rows: ContentRow[];
  /** how many rows have a problem */
  problems: number;
}

export interface ContentOptions {
  /** the hole names each artboard file drew empty, as its runtime reported them */
  missing?: Record<string, string[]>;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
const HOLE = /\{\{\s*([^}]*?)\s*\}\}/g;

/** The name a hole reads first (`plan.name` → `plan`), or null for a literal. */
function holeRoot(expr: string): string | null {
  const e = expr.trim();
  if (!e || /^(true|false|null|undefined)$/.test(e) || /^-?\d/.test(e) || /^['"]/.test(e)) return null;
  const root = e.split('.')[0].trim();
  return IDENT.test(root) && root !== '$index' ? root : null;
}

/** The names an element's ancestors bind with `<sc-for as>`. */
function loopNames(el: DcElement | null): Set<string> {
  const out = new Set<string>();
  for (let p = el; p; p = p.parent) if (p.tag === 'sc-for') out.add(attr(p, 'as') ?? 'item');
  return out;
}

/** Every hole of an artboard's markup: the name it reads, the element it is drawn in, and whether it is a list. */
function holesOf(doc: DcDoc): { name: string; tid: number; how: 'hole' | 'list' }[] {
  const out: { name: string; tid: number; how: 'hole' | 'list' }[] = [];
  for (const el of doc.elements) {
    // an element's own `as` does not bind its attributes (an <sc-for>'s list is read outside the loop)
    const bound = loopNames(el.parent);
    const own = el.tag === 'sc-for' ? bound : loopNames(el);
    const add = (text: string, how: 'hole' | 'list', names: Set<string>) => {
      for (const m of text.matchAll(HOLE)) {
        const name = holeRoot(m[1]);
        if (name && !names.has(name)) out.push({ name, tid: el.tid, how });
      }
    };
    for (const a of el.attrs) add(a.value, el.tag === 'sc-for' && a.name === 'list' ? 'list' : 'hole', el.tag === 'sc-for' ? bound : own);
    for (const c of el.children) if (c.kind === 'text') add(c.text, 'hole', own);
  }
  return out;
}

/** The props a script reads by name: `props.x`, `props['x']`, `{ x } = this.props`. */
function scriptReads(code: string): Set<string> {
  const out = new Set<string>();
  for (const m of code.matchAll(/\bprops\s*\.\s*([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  for (const m of code.matchAll(/\bprops\s*\[\s*['"]([^'"]+)['"]\s*\]/g)) out.add(m[1]);
  for (const m of code.matchAll(/\{([^{}]*)\}\s*=\s*this\.props\b/g))
    for (const part of m[1].split(',')) {
      const name = part.split(/[:=]/)[0].trim();
      if (IDENT.test(name)) out.add(name);
    }
  return out;
}

/**
 * Could the script give a hole this name? It could when it spreads anything but `this.props`
 * (`...this.state`, `...data`) or names it anywhere: only a name it never writes and no spread could
 * bring is certainly missing without drawing.
 */
function scriptMayGive(code: string, name: string): boolean {
  const spreads = [...code.matchAll(/\.\.\.\s*([\w$.]+)/g)].some((m) => m[1] !== 'this.props');
  return spreads || new RegExp(`(^|[^\\w$])${name.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(code);
}

function boardRows(file: string, title: string, source: string, locked: boolean, missing: string[] | undefined, embedded: Set<string>): ContentRow[] {
  const doc = parseDc(source);
  const declared = boardTweaks(doc.props);
  const code = doc.script?.code ?? '';
  const holes = holesOf(doc);
  const reads = scriptReads(code);
  const reported = new Set(missing ?? []);
  const rows: ContentRow[] = [];
  const refsOf = (name: string): ContentRef[] => [
    ...holes.filter((h) => h.name === name).map((h) => ({ file, tid: h.tid, how: h.how })),
    ...(reads.has(name) ? [{ file, how: 'script' as const }] : []),
  ];
  const base = (name: string) => ({ id: `prop:${file}#${name}`, type: 'prop' as const, name, file, page: file, title, ...(locked ? { locked } : {}) });
  for (const [name, spec] of declared) {
    const refs = refsOf(name);
    const problems: ContentProblem[] = [];
    if (reported.has(name) && refs.some((r) => r.how !== 'script')) problems.push('missing');
    else if (!refs.length && !embedded.has(name)) problems.push('unused');
    rows.push({ ...base(name), spec, value: spec.default, refs, problems });
  }
  const known = new Set(declared.map(([k]) => k));
  const seen = new Set<string>();
  for (const h of holes) {
    if (known.has(h.name) || seen.has(h.name) || h.name.startsWith('$')) continue;
    seen.add(h.name);
    if (!reported.has(h.name) && scriptMayGive(code, h.name)) continue;
    rows.push({ ...base(h.name), value: undefined, refs: refsOf(h.name), problems: ['missing'] });
  }
  return rows;
}

/** The artboard embeds of a slide or scene, in order, with what each sets. */
function embedsOf(doc: DcDoc): { el: DcElement; src: string; set: Record<string, unknown>; index: number }[] {
  return doc.elements
    .filter((el) => el.tag === 'x-embed' && isBoardEmbedPath(attr(el, 'src') ?? ''))
    .map((el, index) => ({ el, src: attr(el, 'src')!, set: embedProps(attr(el, 'data-props')), index }));
}

function embedRows(file: string, page: string, source: string, files: Record<string, string | undefined>): ContentRow[] {
  const rows: ContentRow[] = [];
  for (const e of embedsOf(parseDc(source))) {
    const board = files[e.src];
    const tweaks = board === undefined ? [] : boardTweaks(parseDc(board).props);
    const base = (name: string) => ({
      id: `embed:${file}#${e.index}/${name}`,
      type: 'embed' as const,
      name,
      file,
      page,
      embed: { tid: e.el.tid, src: e.src, index: e.index },
      refs: [{ file, tid: e.el.tid, how: 'embed' as const }],
    });
    const declared = new Set<string>();
    for (const [name, spec] of tweaks) {
      declared.add(name);
      const overridden = name in e.set;
      rows.push({ ...base(name), spec, value: overridden ? e.set[name] : spec.default, ...(overridden ? { overridden } : {}), problems: [] });
    }
    // an artboard not loaded yet is not judged: what it declares is unknown
    if (board !== undefined)
      for (const [name, value] of Object.entries(e.set)) if (!declared.has(name) && !name.startsWith('$')) rows.push({ ...base(name), value, overridden: true, problems: ['embed-unknown'] });
  }
  return rows;
}

/** The pages of a work that may hold values, in the work's order: [file, page id, title?]. */
function pagesOf(kind: ProjectKind, files: Record<string, string | undefined>): { file: string; page: string; title?: string; locked?: boolean }[] {
  if (kind === 'design') {
    if (files[CANVAS_FILE] === undefined) return [];
    const c = parseCanvas(files[CANVAS_FILE]);
    return c.order.filter((f) => c.boards[f]).map((f) => ({ file: f, page: f, title: c.boards[f].title || f.replace(/\.dc\.html$/, ''), locked: !!c.boards[f].locked }));
  }
  if (kind === 'slides') return deckOrder(parseDeck(files['deck.json']), Object.keys(files)).map((id) => ({ file: slideFile(id), page: id }));
  if (kind === 'motion') return parseMotion(files['motion.json']).order.map((id) => ({ file: sceneFile(id), page: id }));
  return [];
}

/** The content table of a work: its rows in page order, each with its uses and problems. */
export function contentTable(kind: ProjectKind, files: Record<string, string | undefined>, o: ContentOptions = {}): ContentTable {
  const rows: ContentRow[] = [];
  const pages = pagesOf(kind, files);
  // a canvas value set by an embed in this same canvas is used
  const embedded = new Set<string>();
  if (kind === 'design')
    for (const p of pages) {
      const src = files[p.file];
      if (src !== undefined) for (const e of embedsOf(parseDc(src))) for (const k of Object.keys(e.set)) embedded.add(k);
    }
  for (const p of pages) {
    const src = files[p.file];
    if (src === undefined) continue;
    if (kind === 'design') rows.push(...boardRows(p.file, p.title ?? p.file, src, !!p.locked, o.missing?.[p.file], embedded));
    else rows.push(...embedRows(p.file, p.page, src, files));
  }
  return { rows, problems: rows.filter((r) => r.problems.length).length };
}

export function contentRow(table: ContentTable, id: string): ContentRow | undefined {
  return table.rows.find((r) => r.id === id);
}

export type ContentSetError = 'noRow' | 'badValue' | 'locked' | 'noProps';
export type ContentSetResult = { ok: true; file: string; source: string; summary: string } | { ok: false; code: ContentSetError; params?: Record<string, string> };

/** Is `value` something this editor can hold? `null` is allowed only where it resets an embed. */
export function contentValueFits(spec: PropSpec | undefined, value: unknown): boolean {
  if (!spec) return value !== undefined;
  const ed = spec.editor;
  if (ed === 'boolean') return typeof value === 'boolean';
  if (ed === 'int') return typeof value === 'number' && Number.isInteger(value);
  if (ed === 'float' || ed === 'range') return typeof value === 'number' && Number.isFinite(value);
  if (ed === 'color') return typeof value === 'string' && value.trim() !== '';
  if (ed === 'enum') return (spec.options ?? []).some((o) => JSON.stringify(o) === JSON.stringify(value));
  // text, or a list kept as its default's shape
  if (Array.isArray(spec.default)) return Array.isArray(value);
  return typeof value === 'string';
}

/**
 * One value written where it lives: a template value's `default` in its artboard's `data-props`
 * (a missing one is declared with it), an embed's value in its `data-props` (`null` resets it to the
 * artboard's default, or drops a name the artboard does not declare). All or nothing.
 */
export function setContentValue(kind: ProjectKind, files: Record<string, string | undefined>, id: string, value: unknown, o: ContentOptions = {}): ContentSetResult {
  const row = contentRow(contentTable(kind, files, o), id);
  if (!row) return { ok: false, code: 'noRow', params: { id } };
  if (row.locked) return { ok: false, code: 'locked', params: { id } };
  const source = files[row.file]!;
  if (row.type === 'prop') {
    if (value === null || !contentValueFits(row.spec, value)) return { ok: false, code: 'badValue', params: { id } };
    if (!row.spec) {
      const doc = parseDc(source);
      if (!doc.propsValue) return { ok: false, code: 'noProps', params: { id } };
      const { range, quote } = doc.propsValue;
      const props = JSON.parse(decodeEntities(source.slice(range.start, range.end))) as Record<string, PropSpec>;
      props[row.name] = { default: value };
      return { ok: true, file: row.file, source: source.slice(0, range.start) + encodeProps(props, quote) + source.slice(range.end), summary: `declare ${row.name} = ${JSON.stringify(value)}` };
    }
    const r = setPropDefault(source, row.name, value);
    return { ok: true, file: row.file, source: r.source, summary: r.summary };
  }
  if (value !== null && !contentValueFits(row.spec, value)) return { ok: false, code: 'badValue', params: { id } };
  const doc = parseDc(source);
  const el = doc.elements[row.embed!.tid];
  const set = embedProps(attr(el, 'data-props'));
  if (value === null || (row.spec && JSON.stringify(value) === JSON.stringify(row.spec.default))) delete set[row.name];
  else set[row.name] = value;
  const tag = source.slice(el.startTag.start, el.startTag.end);
  const next = editTag(tag, { 'data-props': Object.keys(set).length ? JSON.stringify(set) : null });
  return {
    ok: true,
    file: row.file,
    source: source.slice(0, el.startTag.start) + next + source.slice(el.startTag.end),
    summary: value === null ? `embed ${row.name} reset` : `embed ${row.name} → ${JSON.stringify(value)}`,
  };
}

/**
 * A value taken out where it lives: an unused template value's declaration from its artboard's
 * `data-props`, or a name an embed sets from that embed's `data-props`. All or nothing.
 */
export function dropContentValue(kind: ProjectKind, files: Record<string, string | undefined>, id: string, o: ContentOptions = {}): ContentSetResult {
  const row = contentRow(contentTable(kind, files, o), id);
  if (!row) return { ok: false, code: 'noRow', params: { id } };
  if (row.locked) return { ok: false, code: 'locked', params: { id } };
  if (row.type === 'embed') return setContentValue(kind, files, id, null, o);
  const source = files[row.file]!;
  const doc = parseDc(source);
  if (!row.spec || !doc.propsValue) return { ok: false, code: 'noRow', params: { id } };
  const { range, quote } = doc.propsValue;
  const props = JSON.parse(decodeEntities(source.slice(range.start, range.end))) as Record<string, PropSpec>;
  delete props[row.name];
  return { ok: true, file: row.file, source: source.slice(0, range.start) + encodeProps(props, quote) + source.slice(range.end), summary: `remove ${row.name}` };
}

function encodeProps(props: Record<string, PropSpec>, quote: string): string {
  const text = JSON.stringify(props).replace(/&/g, '&amp;');
  return quote === "'" ? text.replace(/'/g, '&#39;') : text.replace(/"/g, '&quot;');
}
