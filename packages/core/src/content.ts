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
import { CONTENT_FILE, isContentKey, parseContent, resolveContentKey, stringifyContent, type ContentEntry } from './contentStore';
import { tweakEditor } from './boardEmbed';

export type ContentRowType = 'prop' | 'embed' | 'key';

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
  how: 'hole' | 'list' | 'script' | 'embed' | 'text' | 'attr';
}

/** A value's state in one language version (reserved: filled once language versions exist). */
export interface ContentLocaleCell {
  value?: unknown;
  state: 'missing' | 'outdated' | 'draft' | 'ok';
}

export interface ContentRow {
  /** `prop:<file>#<name>`, `embed:<file>#<n>/<name>` (the n-th artboard embed of that file), or `key:<key>` in an adopted work's content.json */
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
    // a value adopted into content.json is that key's row
    if (typeof spec.key === 'string') continue;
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
      // adopted values (the artboard's or this embed's) are their keys' rows
      if (typeof spec.key === 'string' || keyOf(e.set[name])) continue;
      const overridden = name in e.set;
      rows.push({ ...base(name), spec, value: overridden ? e.set[name] : spec.default, ...(overridden ? { overridden } : {}), problems: [] });
    }
    // an artboard not loaded yet is not judged: what it declares is unknown
    if (board !== undefined)
      for (const [name, value] of Object.entries(e.set)) if (!declared.has(name) && !name.startsWith('$')) rows.push({ ...base(name), value, overridden: true, problems: ['embed-unknown'] });
  }
  return rows;
}

/** `{"key": "a.b"}`: a value that lives in content.json. */
function keyOf(v: unknown): string | null {
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { key?: unknown }).key === 'string' ? (v as { key: string }).key : null;
}

/** Where an adopted work's pages name keys, and how each key is edited, in page order. */
function keyUses(kind: ProjectKind, files: Record<string, string | undefined>, missing: ContentOptions['missing']) {
  const uses = new Map<string, { refs: ContentRef[]; page: string; title?: string; spec?: PropSpec; missing?: boolean }>();
  const use = (key: string, page: { page: string; title?: string }, ref: ContentRef, spec?: PropSpec) => {
    const u = uses.get(key) ?? { refs: [], page: page.page, title: page.title };
    u.refs.push(ref);
    if (spec && !u.spec) u.spec = spec;
    uses.set(key, u);
  };
  for (const p of pagesOf(kind, files)) {
    const src = files[p.file];
    if (src === undefined) continue;
    const doc = parseDc(src);
    for (const el of doc.elements)
      for (const a of el.attrs) {
        if (a.name === 'data-t') use(a.value, p, { file: p.file, tid: el.tid, how: 'text' });
        else if (a.name.startsWith('data-t-')) use(a.value, p, { file: p.file, tid: el.tid, how: 'attr' });
      }
    if (kind === 'design') {
      const holes = holesOf(doc);
      const reads = scriptReads(doc.script?.code ?? '');
      const reported = new Set(missing?.[p.file] ?? []);
      for (const [name, spec] of boardTweaks(doc.props)) {
        if (typeof spec.key !== 'string') continue;
        const refs: ContentRef[] = [...holes.filter((h) => h.name === name).map((h) => ({ file: p.file, tid: h.tid, how: h.how })), ...(reads.has(name) ? [{ file: p.file, how: 'script' as const }] : [])];
        const u = uses.get(spec.key) ?? { refs: [], page: p.page, title: p.title };
        u.refs.push(...refs);
        u.spec ??= { ...spec, editor: tweakEditor(spec) };
        if (reported.has(name) && refs.some((r) => r.how !== 'script')) u.missing = true;
        uses.set(spec.key, u);
      }
    }
    for (const e of embedsOf(doc)) {
      const board = files[e.src];
      const tweaks = board === undefined ? [] : boardTweaks(parseDc(board).props);
      for (const [name, v] of Object.entries(e.set)) {
        const k = keyOf(v);
        if (!k) continue;
        const spec = tweaks.find(([n]) => n === name)?.[1];
        use(k, p, { file: p.file, tid: e.el.tid, how: 'embed' }, spec ? { ...spec, editor: tweakEditor(spec) } : undefined);
      }
    }
  }
  return uses;
}

/** One row per key of content.json and per key a page names that it lacks. */
function keyRows(kind: ProjectKind, files: Record<string, string | undefined>, o: ContentOptions): ContentRow[] {
  const doc = parseContent(files[CONTENT_FILE]);
  const uses = keyUses(kind, files, o.missing);
  const rows: ContentRow[] = [];
  const row = (key: string): ContentRow => {
    const u = uses.get(key);
    const has = key in doc.keys;
    const value = resolveContentKey(doc, key);
    const problems: ContentProblem[] = !has || u?.missing ? ['missing'] : !u?.refs.length ? ['unused'] : [];
    const spec: PropSpec = u?.spec ?? (has && !('value' in doc.keys[key]) ? { editor: 'text' } : typeof value === 'string' || !has ? { editor: 'text' } : { default: value, editor: tweakEditor({ default: value }) });
    return { id: `key:${key}`, type: 'key', name: key, file: CONTENT_FILE, page: u?.page ?? '', ...(u?.title ? { title: u.title } : {}), spec, value, refs: u?.refs ?? [], problems };
  };
  for (const key of uses.keys()) rows.push(row(key));
  for (const key of Object.keys(doc.keys).sort()) if (!uses.has(key)) rows.push(row(key));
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
  // only an adopted work has keys; a single-language work's table is the one above
  if (files[CONTENT_FILE] !== undefined) rows.push(...keyRows(kind, files, o));
  return { rows, problems: rows.filter((r) => r.problems.length).length };
}

export function contentRow(table: ContentTable, id: string): ContentRow | undefined {
  return table.rows.find((r) => r.id === id);
}

export type ContentSetError = 'noRow' | 'badValue' | 'locked' | 'noProps' | 'noContent' | 'noKey' | 'keyTaken' | 'badKey';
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
  if (row.type === 'key') {
    if (value === null || !contentValueFits(row.spec, value)) return { ok: false, code: 'badValue', params: { id } };
    const doc = parseContent(files[CONTENT_FILE]);
    const e: ContentEntry = { ...(doc.keys[row.name] ?? {}) };
    // a language-free value stays one; text is the source language's
    if ('value' in e || (!(row.name in doc.keys) && typeof value !== 'string') || row.spec?.editor !== 'text') e.value = value;
    else e[doc.source] = value;
    doc.keys[row.name] = e;
    return { ok: true, file: CONTENT_FILE, source: stringifyContent(doc), summary: `${row.name} → ${JSON.stringify(value)}` };
  }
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
  if (row.type === 'key') {
    const doc = parseContent(files[CONTENT_FILE]);
    if (!(row.name in doc.keys)) return { ok: false, code: 'noRow', params: { id } };
    delete doc.keys[row.name];
    return { ok: true, file: CONTENT_FILE, source: stringifyContent(doc), summary: `remove ${row.name}` };
  }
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

// ------------------------------------------------------------ adopt and rename (.design/content-i18n.md §13)

export type ContentWriteResult = { ok: true; files: Record<string, string>; summary: string } | { ok: false; code: ContentSetError; params?: Record<string, string> };

/** Inline formatting a key's text may keep (`Pay <b>monthly</b>`); anything else makes the element a container. */
const INLINE = new Set(['b', 'strong', 'i', 'em', 'u', 'a', 'span', 'br', 'code', 'small', 'sub', 'sup', 'mark', 's']);
const SKIP = new Set(['script', 'style', 'helmet', 'title', 'x-embed', 'dc-import', 'aside', 'svg', 'textarea', 'select', 'option']);
const ROLE: Record<string, string> = { h1: 'title', h2: 'heading', h3: 'subheading', h4: 'subheading', h5: 'subheading', h6: 'subheading', li: 'item', a: 'link', button: 'button', label: 'label', blockquote: 'quote', img: 'image', figcaption: 'caption', th: 'cell', td: 'cell' };
const TEXT_ATTRS = ['alt', 'title', 'placeholder', 'aria-label'];

const slug = (s: string) => s.toLowerCase().replace(/\.dc\.html$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'page';

/** The language words are written in, by script: what an adopted work calls its source when none is given. */
function guessLanguage(texts: string[]): string {
  const all = texts.join(' ');
  if (/[\u3040-\u30ff]/.test(all)) return 'ja';
  if (/[\uac00-\ud7af]/.test(all)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(all)) return 'zh';
  return 'en';
}

/** Can this element's whole content become one key's text: words, maybe with inline formatting, no holes? */
function adoptable(el: DcElement): boolean {
  if (SKIP.has(el.tag) || el.tag.startsWith('sc-') || el.ns !== 'html') return false;
  if (el.attrs.some((a) => a.name === 'data-t')) return false;
  for (let p = el.parent; p; p = p.parent) if (p.tag.startsWith('sc-') || SKIP.has(p.tag) || p.attrs.some((a) => a.name === 'data-t')) return false;
  let text = false;
  const walk = (n: DcElement): boolean => {
    for (const c of n.children) {
      if (c.kind === 'text') {
        if (c.text.includes('{{')) return false;
        if (c.text.trim()) text = true;
      } else if (c.kind === 'el') {
        if (!INLINE.has(c.tag) || c.attrs.some((a) => a.value.includes('{{'))) return false;
        if (!walk(c)) return false;
      }
    }
    return true;
  };
  return walk(el) && text;
}

/**
 * Move a work's copy and values into content.json, on demand (adding a first language, or asked for
 * by name): every literal text block gets a `data-t` key and leaves the page, every attribute a person
 * reads (`alt`, `title`, `placeholder`, `aria-label`) a `data-t-<attr>`, every declared artboard value
 * and every value an embed sets a `"key"`. Holes, lists and scripts stay as they are; an imported
 * artboard's copy is the canvas's and is left alone. Run again, it takes only what is still literal.
 * Returns only the files it changed (content.json among them), for one undo step.
 */
export function adoptContent(kind: ProjectKind, files: Record<string, string | undefined>, o: { source?: string } = {}): ContentWriteResult {
  const pages = pagesOf(kind, files);
  if (!pages.length) return { ok: false, code: 'noContent' };
  const had = files[CONTENT_FILE] !== undefined;
  const doc = parseContent(files[CONTENT_FILE]);
  const taken = new Set(Object.keys(doc.keys));
  const fresh = (base: string) => {
    let k = base;
    for (let n = 2; taken.has(k); n++) k = `${base}-${n}`;
    taken.add(k);
    return k;
  };
  const texts: string[] = [];
  const pending: { key: string; text?: string; value?: unknown }[] = [];
  const out: Record<string, string> = {};
  for (const p of pages) {
    const src = files[p.file];
    if (src === undefined) continue;
    const doc0 = parseDc(src);
    const prefix = slug(kind === 'design' ? p.file.split('/').pop()! : p.page);
    const edits: { start: number; end: number; text: string }[] = [];
    const whole = new Set<DcElement>();
    const insideWhole = (el: DcElement) => {
      for (let q = el.parent; q; q = q.parent) if (whole.has(q)) return true;
      return false;
    };
    for (const el of doc0.elements) {
      // what sits inside a block that became one key goes with that key's text
      if (insideWhole(el)) continue;
      const set: Record<string, string | null> = {};
      const role = (attr(el, 'id') && slug(attr(el, 'id')!)) || ROLE[el.tag] || 'text';
      for (const name of TEXT_ATTRS) {
        const v = attr(el, name);
        if (v === undefined || !v.trim() || v.includes('{{') || attr(el, `data-t-${name}`) !== undefined) continue;
        if (el.parent && [...(function* () { for (let q: DcElement | null = el.parent; q; q = q.parent) yield q; })()].some((q) => q.tag.startsWith('sc-'))) continue;
        const key = fresh(`${prefix}.${role}.${name}`);
        pending.push({ key, text: decodeEntities(v) });
        texts.push(v);
        set[name] = null;
        set[`data-t-${name}`] = key;
      }
      const takes = !!el.inner && adoptable(el);
      if (takes) {
        whole.add(el);
        const inner = src.slice(el.inner!.start, el.inner!.end).trim();
        const key = fresh(`${prefix}.${role}`);
        pending.push({ key, text: inner });
        texts.push(inner);
        set['data-t'] = key;
      }
      if (Object.keys(set).length) {
        const tag = src.slice(el.startTag.start, el.startTag.end);
        edits.push({ start: el.startTag.start, end: el.startTag.end, text: editTag(tag, set) });
      }
      if (takes) edits.push({ start: el.inner!.start, end: el.inner!.end, text: '' });
    }
    let next = src;
    for (const e of [...edits].sort((a, b) => b.start - a.start)) next = next.slice(0, e.start) + e.text + next.slice(e.end);

    // values: an artboard's own declarations, then what each embed sets
    if (kind === 'design') {
      const d = parseDc(next);
      if (d.propsValue) {
        const { range, quote } = d.propsValue;
        const props = JSON.parse(decodeEntities(next.slice(range.start, range.end))) as Record<string, PropSpec>;
        let changed = false;
        for (const [name, spec] of boardTweaks(props)) {
          if (typeof spec.key === 'string' || !('default' in spec)) continue;
          const key = fresh(`${prefix}.${slug(name)}`);
          const v = spec.default;
          const textual = typeof v === 'string' && (!spec.editor || spec.editor === 'text');
          pending.push(textual ? { key, text: v as string } : { key, value: v });
          if (textual) texts.push(v as string);
          const { default: _d, ...rest } = props[name];
          void _d;
          props[name] = { ...rest, ...(!rest.editor && !textual ? { editor: tweakEditor(spec) } : {}), key };
          changed = true;
        }
        if (changed) next = next.slice(0, range.start) + encodeProps(props, quote) + next.slice(range.end);
      }
    }
    const d2 = parseDc(next);
    const tagEdits: { start: number; end: number; text: string }[] = [];
    const seenBoards = new Map<string, number>();
    for (const e of embedsOf(d2)) {
      const entries = Object.entries(e.set).filter(([n, v]) => !n.startsWith('$') && !keyOf(v));
      if (!entries.length) continue;
      const boardSlug = slug(e.src.split('/').pop()!);
      const n = (seenBoards.get(boardSlug) ?? 0) + 1;
      seenBoards.set(boardSlug, n);
      const base = `${prefix}.${boardSlug}${n > 1 ? `-${n}` : ''}`;
      const set = { ...e.set };
      for (const [name, v] of entries) {
        const key = fresh(`${base}.${slug(name)}`);
        pending.push(typeof v === 'string' && !/^#|^rgb|^hsl/i.test(v) ? { key, text: v } : { key, value: v });
        set[name] = { key };
      }
      tagEdits.push({ start: e.el.startTag.start, end: e.el.startTag.end, text: editTag(next.slice(e.el.startTag.start, e.el.startTag.end), { 'data-props': JSON.stringify(set) }) });
    }
    for (const e of tagEdits.sort((a, b) => b.start - a.start)) next = next.slice(0, e.start) + e.text + next.slice(e.end);
    if (next !== src) out[p.file] = next;
  }
  if (!pending.length) return { ok: true, files: {}, summary: 'nothing to adopt' };
  if (!had) {
    doc.source = o.source ?? guessLanguage(texts);
    doc.locales = [doc.source];
  }
  for (const p of pending) doc.keys[p.key] = p.text !== undefined ? { [doc.source]: p.text } : { value: p.value };
  out[CONTENT_FILE] = stringifyContent(doc);
  return { ok: true, files: out, summary: `adopt ${pending.length} keys` };
}

/** Rename a key in content.json and in every page that names it (`data-t`, `data-t-<attr>`, `"key"` in data-props). */
export function renameContentKey(kind: ProjectKind, files: Record<string, string | undefined>, from: string, to: string): ContentWriteResult {
  const doc = parseContent(files[CONTENT_FILE]);
  if (files[CONTENT_FILE] === undefined || !(from in doc.keys)) return { ok: false, code: 'noKey', params: { id: from } };
  if (!isContentKey(to)) return { ok: false, code: 'badKey', params: { id: to } };
  if (to in doc.keys) return { ok: false, code: 'keyTaken', params: { id: to } };
  const out: Record<string, string> = {};
  doc.keys[to] = doc.keys[from];
  delete doc.keys[from];
  for (const st of Object.values(doc.state ?? {}))
    if (from in st) {
      st[to] = st[from];
      delete st[from];
    }
  out[CONTENT_FILE] = stringifyContent(doc);
  const swap = (v: unknown): unknown => (keyOf(v) === from ? { ...(v as object), key: to } : v);
  for (const p of pagesOf(kind, files)) {
    const src = files[p.file];
    if (src === undefined || !src.includes(from)) continue;
    const d = parseDc(src);
    const edits: { start: number; end: number; text: string }[] = [];
    for (const el of d.elements) {
      const set: Record<string, string> = {};
      for (const a of el.attrs) if ((a.name === 'data-t' || a.name.startsWith('data-t-')) && a.value === from) set[a.name] = to;
      if (el.tag === 'x-embed') {
        const props = embedProps(attr(el, 'data-props'));
        if (Object.values(props).some((v) => keyOf(v) === from)) set['data-props'] = JSON.stringify(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, swap(v)])));
      }
      if (Object.keys(set).length) edits.push({ start: el.startTag.start, end: el.startTag.end, text: editTag(src.slice(el.startTag.start, el.startTag.end), set) });
    }
    let next = src;
    for (const e of edits.sort((a, b) => b.start - a.start)) next = next.slice(0, e.start) + e.text + next.slice(e.end);
    const dp = parseDc(next).propsValue;
    if (dp) {
      const props = JSON.parse(decodeEntities(next.slice(dp.range.start, dp.range.end))) as Record<string, PropSpec>;
      let changed = false;
      for (const spec of Object.values(props)) if (spec && typeof spec === 'object' && spec.key === from) ((spec.key = to), (changed = true));
      if (changed) next = next.slice(0, dp.range.start) + encodeProps(props, dp.quote) + next.slice(dp.range.end);
    }
    if (next !== src) out[p.file] = next;
  }
  return { ok: true, files: out, summary: `rename ${from} → ${to}` };
}

