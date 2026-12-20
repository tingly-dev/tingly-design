/**
 * A page of one kind converted into a page of another (.design/cross-kind-pages.md).
 *
 * A page is one unit: a slide (`slides/<id>.html`), a motion scene
 * (`scenes/<id>.html`) or a canvas artboard (`<Name>.dc.html`). All three are
 * a fixed-size page written in the same closed HTML/CSS subset with inline
 * values, so a conversion is the page's markup plus the target's metadata:
 *
 *   Slides page   → motion scene   timing added (the deck→motion translation)
 *   Motion scene  → slide          timing removed, the transition word kept
 *   Slides/Motion → canvas board   page root becomes the artboard root; notes become a sticky note
 *   Canvas board  → Slides/Motion  template baked to its default values; page root becomes the section
 *
 * Everything here is pure: it reads a page source and returns the page to
 * write, the faces an index should gain, the files it references and a list
 * of what was lost. The server (a new project) and the editor (a paste) do
 * the writing. Nothing here touches the source project.
 */
import { adaptSize } from './sizeAdapt';
import {
  attr,
  decodeEntities,
  elementLabel,
  parseDc,
  VOID_ELEMENTS,
  type DcDoc,
  type DcElement,
  type DcNode,
} from './parse';
import { SLIDE_TAGS } from './slides';
import { sceneFile, sceneIdOf } from './motion';
import { faceMarkup, googleFace, slideFile, slideIdOf, type DeckFace } from './deck';
import { convertSlide as convertSlideToScene, type ConvertNote } from './deckToMotion';
import { applyTagEdits, editTag } from './tagEdit';

import type { PageKind } from './kinds';
export type { PageKind };

/** One page read from a project, with the size and faces its index gives it. */
export interface PageUnit {
  kind: PageKind;
  /** the stable page id: slide id, scene id, artboard file name */
  id: string;
  source: string;
  /** the page's own pixel size (the deck size, the primary format size, the board's w/h) */
  size: [number, number];
  title?: string;
  /** the deck's or motion piece's typefaces */
  faces?: Record<string, DeckFace>;
  /** files a project index already knows this page needs (a linked copy, an imported artboard folder) */
  extraAssets?: string[];
}

export type PageLossCode =
  | 'renamed'
  | 'hiddenRemoved'
  | 'transitionMagic'
  | 'transitionUnknown'
  | 'buildsAsEntrances'
  | 'timingDropped'
  | 'formatOverridesDropped'
  | 'embedsNotOnCanvas'
  | 'embedSeekAdded'
  | 'templateLogic'
  | 'tagMapped'
  | 'helmetStyleDropped'
  | 'scriptDropped'
  | 'eventsDropped'
  | 'notesToSticky'
  | 'resized'
  | 'externalUrl'
  | 'missingAsset'
  | 'extraRootsDropped';

export interface PageLoss {
  code: PageLossCode;
  detail?: string;
  count?: number;
}

export interface ConvertedPage {
  kind: PageKind;
  id: string;
  source: string;
  size: [number, number];
  title: string;
  /** the index faces the target should gain (page → canvas also writes them into the artboard's head) */
  faces?: Record<string, DeckFace>;
  /** speaker notes, for a canvas target's sticky note */
  note?: string;
  /** files to copy by the same relative path */
  assets: string[];
  losses: PageLoss[];
}

export interface ConvertPageOptions {
  to: PageKind;
  /** the target's fixed size (a deck's, a motion format's); omitted: the page's own size */
  size?: [number, number];
  /** the target id/file; omitted: derived from the source id */
  id?: string;
  title?: string;
}

// ---------------------------------------------------------------- ids

/** A slide id safe for `slides/<id>.html`. */
export function slideIdFor(stem: string): string {
  const clean = stem.replace(/\.dc\.html$/i, '').replace(/[^A-Za-z0-9_-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'slide';
  return /^[A-Za-z0-9_]/.test(clean) ? clean : 's' + clean;
}

/** A motion scene id: lowercase alnum and `-`. */
export function sceneIdFor(stem: string): string {
  const clean =
    stem
      .replace(/\.dc\.html$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'scene';
  return /^[a-z0-9]/.test(clean) ? clean : 's' + clean;
}

/** An artboard file name: `<Name>.dc.html`. */
export function boardFileFor(stem: string): string {
  const clean = stem.replace(/\.dc\.html$/i, '').replace(/[^A-Za-z0-9_-]/g, '') || 'Page';
  return `${/^[A-Za-z0-9_]/.test(clean) ? clean : 'B' + clean}.dc.html`;
}

/** A page id not in `taken`, for the target kind. */
export function uniquePageId(kind: PageKind, stem: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  const base = kind === 'slides' ? slideIdFor(stem) : kind === 'motion' ? sceneIdFor(stem) : boardFileFor(stem);
  if (!set.has(base)) return base;
  const bare = base.replace(/\.dc\.html$/i, '');
  for (let i = 2; ; i++) {
    const id = kind === 'design' ? `${bare}-${i}.dc.html` : `${bare}-${i}`;
    if (!set.has(id)) return id;
  }
}

/** Where each page kind keeps a page: its file from its id, and its id from a file (null when not a page). */
const PAGE_FILES: Record<PageKind, { path: (id: string) => string; id: (file: string) => string | null }> = {
  design: { path: (id) => id, id: (file) => file },
  slides: { path: slideFile, id: slideIdOf },
  motion: { path: sceneFile, id: sceneIdOf },
};

/** The page file a kind writes. */
export function pagePath(kind: PageKind, id: string): string {
  return PAGE_FILES[kind].path(id);
}

/** The page id a page kind's file names, or null when the file is not one of its pages. */
export function pageIdOf(kind: PageKind, file: string): string | null {
  return PAGE_FILES[kind].id(file);
}

// ---------------------------------------------------------------- reading a page

function isEl(n: DcNode): n is DcElement {
  return n.kind === 'el';
}

function sectionOf(doc: DcDoc): DcElement | undefined {
  const top = doc.children.filter(isEl);
  return top.find((e) => e.tag === 'section') ?? top.find((e) => e.tag !== 'helmet' && e.tag !== 'script' && e.tag !== 'style');
}

function asideOf(section: DcElement): DcElement | undefined {
  return section.children.find((n): n is DcElement => isEl(n) && n.tag === 'aside');
}

function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p\s*>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function notesOfDoc(doc: DcDoc, section: DcElement): string | undefined {
  const aside = asideOf(section);
  if (!aside?.inner) return undefined;
  const text = stripTags(doc.source.slice(aside.inner.start, aside.inner.end)).trim();
  return text || undefined;
}

export function notesOf(source: string): string | undefined {
  const doc = parseDc(source);
  const section = sectionOf(doc);
  return section ? notesOfDoc(doc, section) : undefined;
}

/** The page's title: its first heading's text, else its title element, else the id. */
export function pageTitle(source: string, id: string): string {
  const doc = parseDc(source);
  const heading = doc.elements.find((e) => e.parent && ['h1', 'h2'].includes(e.tag) && attr(e, 'data-text') === undefined);
  const fromHeading = heading ? elementLabel(heading) : '';
  if (fromHeading) return fromHeading;
  if (doc.title) return doc.title;
  const section = sectionOf(doc);
  return section ? attr(section, 'aria-label') || id : id;
}

// ---------------------------------------------------------------- start-tag editing



/** Attributes that belong to the editor, to motion timing or to another kind, and never travel. */
const FOREIGN_ATTRS: Record<'page' | 'board', string[]> = {
  page: [
    'data-duration', 'data-transition', 'data-in', 'data-out', 'data-keys', 'data-only', 'data-seek',
    'data-fx', 'data-build-in', 'data-dc-tid', 'data-dc-import', 'data-hide', 'data-lock', 'hidden',
  ],
  board: ['data-duration', 'data-transition', 'data-in', 'data-out', 'data-keys', 'data-only', 'data-seek', 'data-fx', 'data-build-in', 'data-dc-tid', 'data-hide', 'data-lock', 'hidden'],
};

const FORMAT_ATTR = /^data-[a-z][a-z0-9]{0,15}$/;
const KNOWN_DATA = new Set(['data-duration', 'data-transition', 'data-keys', 'data-only', 'data-seek']);

/** Remove an element's foreign attributes; `formatSweep` also drops data-<format> overrides. */
function cleanAttrs(tag: string, kind: 'page' | 'board', formatSweep: boolean, events: { count: number }): string {
  let out = tag;
  for (const name of FOREIGN_ATTRS[kind]) out = editTag(out, { [name]: null });
  if (formatSweep)
    out = out.replace(/\sdata-[a-z][a-z0-9]{0,15}(?=[\s=/>])(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g, (m) => {
      const name = /^\s*([^\s=/>]+)/.exec(m)?.[1] ?? '';
      return KNOWN_DATA.has(name) || name === 'data-text' || name === 'data-crop' || name === 'data-props' || name === 'data-poster' ? m : '';
    });
  out = out.replace(/\son[a-z]+(?=[\s=/>])(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, () => {
    events.count++;
    return '';
  });
  return out;
}

/** A style text with width/height forced to a size. */
function withSize(style: string, size: [number, number]): string {
  let out = style;
  const set = (prop: string, value: string) => {
    const re = new RegExp(`(^|;)\\s*${prop}\\s*:[^;]*`, 'i');
    if (re.test(out)) out = out.replace(re, `$1${prop}:${value}`);
    else out = `${out.replace(/;\s*$/, '')};${prop}:${value}`;
  };
  set('width', `${size[0]}px`);
  set('height', `${size[1]}px`);
  return out.replace(/^;+/, '');
}

function styleOf(el: DcElement): string {
  return attr(el, 'style') ?? '';
}

// ---------------------------------------------------------------- template baking

interface BakeCtx {
  doc: DcDoc;
  /** the tag a renamed tag was mapped from, counted once */
  mapped: Map<string, number>;
  holes: number;
  logic: Map<string, number>;
  events: { count: number };
  /** strip motion timing / editor attributes (page targets) */
  stripTiming: boolean;
  /** every row of an `<sc-for>` (a reading of the artboard's text), not only the first (a page to keep editing) */
  allRows?: boolean;
}

const PAGE_TAGS = new Set(SLIDE_TAGS);

const TAG_MAP: Record<string, string> = {
  h4: 'h3', h5: 'p', h6: 'p', strong: 'b', em: 'i', figure: 'div', figcaption: 'p', header: 'div',
  footer: 'div', main: 'div', article: 'div', nav: 'div', section: 'div', button: 'div', small: 'span',
  code: 'p', pre: 'p', blockquote: 'div', input: 'div', textarea: 'div', select: 'div', video: 'div',
  audio: 'div', canvas: 'div', iframe: 'div', object: 'div', embed: 'div', form: 'div', picture: 'div',
};

function lookup(scope: Record<string, unknown>, expr: string): unknown {
  const e = expr.trim();
  if (e === 'true') return true;
  if (e === 'false') return false;
  if (e === 'null') return null;
  if (e === 'undefined' || e === '') return undefined;
  if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
  if (/^(['"]).*\1$/.test(e)) return e.slice(1, -1);
  let v: unknown = scope;
  for (const part of e.split('.')) {
    if (v === null || v === undefined) return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

const HOLE = /\{\{\s*([^}]*?)\s*\}\}/g;

function holeValue(v: unknown): string | null {
  if (v === undefined) return null;
  if (v === null) return '';
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;
}

function defaultsOf(doc: DcDoc): Record<string, unknown> {
  const scope: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(doc.props)) {
    if (name.startsWith('$')) continue;
    if (spec && typeof spec === 'object' && 'default' in spec) scope[name] = (spec as { default?: unknown }).default;
  }
  return scope;
}

/** Replace every remaining `{{hole}}` in a string with its default; unknown ones count and become empty. */
function fillHoles(text: string, scope: Record<string, unknown>, ctx: { holes: number }): string {
  if (!text.includes('{{')) return text;
  return text.replace(HOLE, (_m, expr: string) => {
    const v = holeValue(lookup(scope, expr));
    if (v === null) ctx.holes++;
    return v ?? '';
  });
}

function bakeAttr(value: string, scope: Record<string, unknown>, ctx: BakeCtx): string {
  const exact = /^\s*\{\{\s*([^}]*?)\s*\}\}\s*$/.exec(value);
  if (exact) {
    const v = holeValue(lookup(scope, exact[1]));
    if (v === null) {
      ctx.holes++;
      return value;
    }
    return v;
  }
  return fillHoles(value, scope, ctx);
}

/** An attribute read as a value, for `<sc-for list>` and `<sc-if value>` (arrays and booleans included). */
function resolveAttr(value: string, scope: Record<string, unknown>, ctx: BakeCtx): unknown {
  const exact = /^\s*\{\{\s*([^}]*?)\s*\}\}\s*$/.exec(value);
  if (exact) {
    const v = lookup(scope, exact[1]);
    if (v === undefined) ctx.holes++;
    return v;
  }
  return fillHoles(value, scope, ctx);
}

function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

const SKIP_BAKE_ATTRS = new Set(['data-dc-tid', 'hint-placeholder-count', 'hint-placeholder-val', 'hint-size', 'class']);

function bakeElement(el: DcElement, scope: Record<string, unknown>, ctx: BakeCtx): string {
  if (el.tag === 'helmet' || el.tag === 'script' || el.tag === 'style') {
    ctx.logic.set(el.tag, (ctx.logic.get(el.tag) ?? 0) + 1);
    return '';
  }
  if (el.tag === 'dc-import') {
    ctx.logic.set('dc-import', (ctx.logic.get('dc-import') ?? 0) + 1);
    return '';
  }
  if (el.tag === 'sc-for') {
    const listAttr = el.attrs.find((a) => a.name === 'list');
    const list = listAttr ? resolveAttr(listAttr.value, scope, ctx) : [];
    const as = el.attrs.find((a) => a.name === 'as')?.value ?? 'item';
    ctx.logic.set('sc-for', (ctx.logic.get('sc-for') ?? 0) + 1);
    const rows = Array.isArray(list) ? (ctx.allRows ? list : list.slice(0, 1)) : [];
    return rows.map((item, i) => el.children.map((c) => bakeNode(c, { ...scope, [as]: item, $index: i }, ctx)).join('')).join('');
  }
  if (el.tag === 'sc-if') {
    const v = el.attrs.find((a) => a.name === 'value');
    const show = v ? resolveAttr(v.value, scope, ctx) : false;
    ctx.logic.set('sc-if', (ctx.logic.get('sc-if') ?? 0) + 1);
    return show || v === undefined ? el.children.map((c) => bakeNode(c, scope, ctx)).join('') : '';
  }
  let tag = el.tag;
  if (ctx.stripTiming) {
    tag = PAGE_TAGS.has(tag) ? tag : (TAG_MAP[tag] ?? 'div');
    if (tag !== el.tag) ctx.mapped.set(el.tag, (ctx.mapped.get(el.tag) ?? 0) + 1);
  }
  let attrs = '';
  for (const a of el.attrs) {
    if (SKIP_BAKE_ATTRS.has(a.name) || /^hint-/.test(a.name)) continue;
    if (ctx.stripTiming && (FOREIGN_ATTRS.page.includes(a.name) || /^on/i.test(a.name))) {
      if (/^on/i.test(a.name)) ctx.events.count++;
      continue;
    }
    attrs += ` ${a.name}="${escapeAttr(bakeAttr(a.value, scope, ctx))}"`;
  }
  const inner = el.children.map((c) => bakeNode(c, scope, ctx)).join('');
  if (VOID_ELEMENTS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

function bakeNode(n: DcNode, scope: Record<string, unknown>, ctx: BakeCtx): string {
  if (n.kind === 'text') return escapeText(fillHoles(n.text, scope, ctx));
  if (n.kind === 'comment') return '';
  return bakeElement(n, scope, ctx);
}

/** The artboard's template as static markup, with `{{holes}}` filled from the props' defaults. */
function bakeTemplate(doc: DcDoc, root: DcElement, stripTiming: boolean): { html: string; ctx: BakeCtx } {
  const scope = defaultsOf(doc);
  const ctx: BakeCtx = { doc, mapped: new Map(), holes: 0, logic: new Map(), events: { count: 0 }, stripTiming };
  return { html: root.children.map((c) => bakeNode(c, scope, ctx)).join(''), ctx };
}

/**
 * An artboard's content as static markup for reading its text (core's `canvasMarkdown.ts`): the
 * template filled from its props' defaults (and every row of a list), its scripts, helmet and logic
 * left out, tags kept. Empty when the source has no artboard root.
 */
export function bakedBoardHtml(source: string): string {
  const doc = parseDc(source);
  const root = doc.children.filter(isEl).find((e) => e.tag !== 'helmet' && e.tag !== 'script' && e.tag !== 'style');
  if (!root) return '';
  const scope = defaultsOf(doc);
  const ctx: BakeCtx = { doc, mapped: new Map(), holes: 0, logic: new Map(), events: { count: 0 }, stripTiming: false, allRows: true };
  return root.children.map((c) => bakeNode(c, scope, ctx)).join('');
}

// ---------------------------------------------------------------- faces, assets

/** Google Fonts links and local @font-face rules an artboard's head/helmet carries. */
function artboardFaces(source: string, assets: Set<string>, external: string[]): Record<string, DeckFace> {
  const faces: Record<string, DeckFace> = {};
  for (const m of source.matchAll(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (!/^https:\/\/fonts\.googleapis\.com\/css2\?/.test(href)) continue;
    const fam = /[?&]family=([^:&]+)/.exec(href)?.[1]?.replace(/\+/g, ' ');
    if (!fam) continue;
    const [key, face] = googleFace(fam);
    faces[key] = face;
  }
  for (const m of source.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const body = m[1];
    const family = /font-family\s*:\s*["']?([^;"'}]+)/i.exec(body)?.[1]?.trim();
    const src = /src\s*:\s*url\(\s*["']?([^"')]+)["']?\s*\)/i.exec(body)?.[1]?.trim();
    if (!family || !src) continue;
    faces[family.toLowerCase().replace(/\s+/g, '-')] = { family, src: src.replace(/^\.?\//, '') };
    addRef(src, assets, external);
  }
  return faces;
}

/** The `<head>` markup that makes a board wear a deck's or scene's typefaces. */
function faceHead(faces: Record<string, DeckFace> | undefined): string {
  return faceMarkup({ faces: faces ?? {} } as never);
}

function localRef(v: string | undefined): string | null {
  if (!v) return null;
  const s = v.trim();
  if (!s || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(s)) return null;
  const rel = s.replace(/^\.?\//, '');
  return rel.includes('..') ? null : rel;
}

function addRef(v: string | undefined, assets: Set<string>, external: string[]): void {
  const s = v?.trim();
  if (!s) return;
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(s)) {
    if (!s.startsWith('data:') && !external.includes(s)) external.push(s);
    return;
  }
  const rel = localRef(s);
  if (rel && /^(assets|uploads|fonts|ds)\//.test(rel)) assets.add(rel);
}

/** Every local file a page (or its faces) references, and the absolute URLs it also points at. */
function collectAssets(source: string, faces: Record<string, DeckFace> | undefined, extra: string[] | undefined): { assets: string[]; external: string[] } {
  const assets = new Set<string>();
  const external: string[] = [];
  const doc = parseDc(source);
  for (const el of doc.elements) {
    if (el.tag === 'img' || el.tag === 'x-embed' || el.tag === 'source') addRef(attr(el, 'src'), assets, external);
    if (el.tag === 'video' || el.tag === 'audio') addRef(attr(el, 'poster'), assets, external);
    addRef(attr(el, 'data-poster'), assets, external);
    addRef(attr(el, 'poster'), assets, external);
    if (el.tag === 'link') addRef(attr(el, 'href'), assets, external);
  }
  for (const m of source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) addRef(m[1], assets, external);
  for (const face of Object.values(faces ?? {})) addRef(face.src, assets, external);
  for (const p of extra ?? []) addRef(p, assets, external);
  return { assets: [...assets].sort(), external };
}

// ---------------------------------------------------------------- conversions

function finish(
  unit: PageUnit,
  kind: PageKind,
  id: string,
  source: string,
  size: [number, number],
  opts: ConvertPageOptions,
  extra: { faces?: Record<string, DeckFace>; note?: string },
): ConvertedPage {
  const { assets, external } = collectAssets(unit.source, extra.faces ?? unit.faces, unit.extraAssets);
  const losses: PageLoss[] = external.map((detail) => ({ code: 'externalUrl', detail }));
  return {
    kind,
    id,
    source,
    size,
    title: opts.title ?? unit.title ?? pageTitle(source, id),
    faces: extra.faces ?? unit.faces,
    note: extra.note,
    assets,
    losses,
  };
}

function sameKind(unit: PageUnit, opts: ConvertPageOptions, size: [number, number]): ConvertedPage {
  let source = unit.source;
  if (size[0] !== unit.size[0] || size[1] !== unit.size[1]) source = adaptSize(source, unit.size, size, { root: false });
  if (unit.kind === 'slides' || unit.kind === 'motion') {
    const id = opts.id ?? (unit.kind === 'slides' ? slideIdFor(unit.id) : sceneIdFor(unit.id));
    if (id !== unit.id) source = source.replace(/(<section\b[^>]*?\bid\s*=\s*)(["'])[^"']*\2/i, `$1"${id}"`);
    return finish(unit, unit.kind, id, source, size, opts, { faces: unit.faces });
  }
  return finish(unit, 'design', opts.id ?? boardFileFor(unit.id), source, size, opts, { faces: unit.faces });
}

function mapConvertNotes(notes: ConvertNote[], losses: PageLoss[]): void {
  for (const n of notes) {
    switch (n.code) {
      case 'magic':
        losses.push({ code: 'transitionMagic', detail: n.slide });
        break;
      case 'unknownTransition':
        losses.push({ code: 'transitionUnknown', detail: n.detail });
        break;
      case 'renamed':
        losses.push({ code: 'renamed', detail: n.detail });
        break;
      case 'embeddedSeek':
        losses.push({ code: 'embedSeekAdded', detail: n.detail });
        break;
      case 'externalImage':
        losses.push({ code: 'externalUrl', detail: n.detail });
        break;
      case 'missingAsset':
        losses.push({ code: 'missingAsset', detail: n.detail });
        break;
    }
  }
}

/** Slides page → motion scene, reusing the deck→motion translation for timing. */
function slideToScene(unit: PageUnit, opts: ConvertPageOptions, size: [number, number], losses: PageLoss[]): ConvertedPage {
  const source = unit.source.replace(/(<section\b[^>]*?)\shidden(?=[\s>])/i, '$1');
  if (source !== unit.source) losses.push({ code: 'hiddenRemoved' });
  const id = opts.id ?? sceneIdFor(unit.id);
  const notes: ConvertNote[] = [];
  const assets = new Set<string>();
  const r = convertSlideToScene({ id: unit.id, source }, id, { sceneMs: 3000, buildStepMs: 1000 }, notes, assets);
  let out = 'skipped' in r ? source : r.source;
  if ('skipped' in r) losses.push({ code: 'missingAsset', detail: unit.id });
  else if (r.builds.length) losses.push({ code: 'buildsAsEntrances', count: r.builds.length });
  mapConvertNotes(notes, losses);
  if (size[0] !== unit.size[0] || size[1] !== unit.size[1]) {
    out = adaptSize(out, unit.size, size, { root: false });
    losses.push({ code: 'resized', detail: `${unit.size.join('×')} → ${size.join('×')}` });
  }
  const page = finish(unit, 'motion', id, out, size, opts, { faces: unit.faces });
  page.assets = [...new Set([...page.assets, ...assets])].sort();
  return page;
}

/** Motion scene → slide: timing and format overrides come off, the transition word stays. */
function sceneToSlide(unit: PageUnit, opts: ConvertPageOptions, size: [number, number], losses: PageLoss[]): ConvertedPage {
  const doc = parseDc(unit.source);
  const section = sectionOf(doc);
  let source = unit.source;
  if (section) {
    const events = { count: 0 };
    const rawTransition = attr(section, 'data-transition')?.trim();
    let transition: string | null = null;
    if (rawTransition) {
      const word = rawTransition.split(/\s+/)[0];
      if (['fade', 'push', 'magic'].includes(word)) transition = word;
      else losses.push({ code: 'transitionUnknown', detail: rawTransition });
    }
    const edits = doc.elements
      .filter((e) => FOREIGN_ATTRS.page.some((a) => attr(e, a) !== undefined) || e.attrs.some((a) => /^on/i.test(a.name)))
      .map((e) => {
        let tag = cleanAttrs(unit.source.slice(e.startTag.start, e.startTag.end), 'page', true, events);
        if (e === section && transition) tag = editTag(tag, { 'data-transition': transition });
        return { start: e.startTag.start, end: e.startTag.end, text: tag };
      });
    source = applyTagEdits(unit.source, edits);
    if (events.count) losses.push({ code: 'eventsDropped', count: events.count });
    const timings = doc.elements.reduce(
      (n, e) => n + ['data-in', 'data-out', 'data-keys'].filter((a) => attr(e, a) !== undefined).length,
      section && attr(section, 'data-duration') !== undefined ? 1 : 0,
    );
    if (timings) losses.push({ code: 'timingDropped', count: timings });
    const overrides = doc.elements.reduce(
      (n, e) => n + e.attrs.filter((a) => FORMAT_ATTR.test(a.name) && !KNOWN_DATA.has(a.name) && a.name !== 'data-text' && a.name !== 'data-crop' && a.name !== 'data-props' && a.name !== 'data-poster').length,
      0,
    );
    if (overrides) losses.push({ code: 'formatOverridesDropped', count: overrides });
  }
  if (size[0] !== unit.size[0] || size[1] !== unit.size[1]) {
    source = adaptSize(source, unit.size, size, { root: false });
    losses.push({ code: 'resized', detail: `${unit.size.join('×')} → ${size.join('×')}` });
  }
  const id = opts.id ?? slideIdFor(unit.id);
  if (id !== unit.id) source = source.replace(/(<section\b[^>]*?\bid\s*=\s*)(["'])[^"']*\2/i, `$1"${id}"`);
  return finish(unit, 'slides', id, source, size, opts, { faces: unit.faces });
}

/** A slide or scene → a canvas artboard document. */
function pageToBoard(unit: PageUnit, opts: ConvertPageOptions, size: [number, number], losses: PageLoss[]): ConvertedPage {
  const doc = parseDc(unit.source);
  const section = sectionOf(doc);
  if (!section) throw new Error(`${unit.id} is not a page`);
  const note = notesOfDoc(doc, section);
  if (note) losses.push({ code: 'notesToSticky' });
  const events = { count: 0 };
  const edits = doc.elements
    .filter((e) => e !== section && (FOREIGN_ATTRS.board.some((a) => attr(e, a) !== undefined) || e.attrs.some((a) => /^on/i.test(a.name))))
    .map((e) => ({ start: e.startTag.start, end: e.startTag.end, text: cleanAttrs(unit.source.slice(e.startTag.start, e.startTag.end), 'board', true, events) }));
  let source = applyTagEdits(unit.source, edits);
  if (events.count) losses.push({ code: 'eventsDropped', count: events.count });
  const timed = doc.elements.reduce(
    (n, e) => n + ['data-duration', 'data-in', 'data-out', 'data-keys', 'data-only', 'data-seek', 'data-build-in'].filter((a) => attr(e, a) !== undefined).length,
    0,
  );
  if (timed) losses.push({ code: 'timingDropped', count: timed });
  if (doc.elements.some((e) => e.tag === 'x-embed')) losses.push({ code: 'embedsNotOnCanvas' });

  // re-read after the nested edits: the root's offsets are unchanged, its end may have shifted
  const doc2 = parseDc(source);
  const root = sectionOf(doc2)!;
  let inner = root.inner ? source.slice(root.inner.start, root.inner.end) : '';
  const aside = asideOf(root);
  if (aside && root.inner) {
    const a = aside.range.start - root.inner.start;
    const b = aside.range.end - root.inner.start;
    inner = inner.slice(0, a) + inner.slice(b);
  }
  const style = withSize(styleOf(root), unit.size);
  let rootTag = cleanAttrs(source.slice(root.startTag.start, root.startTag.end), 'board', false, events);
  rootTag = rootTag.replace(/^<[A-Za-z0-9-]+/i, '<div');
  rootTag = editTag(rootTag, { style, id: null });
  const body = `${rootTag}${inner}</div>`;

  const docHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeText(pageTitle(unit.source, unit.id))}</title>
<script src="./support.js"></script>
${faceHead(unit.faces)}
</head>
<body>
<x-dc>
${body}
</x-dc>
</body>
</html>
`;
  let board = docHtml;
  if (size[0] !== unit.size[0] || size[1] !== unit.size[1]) {
    board = adaptSize(board, unit.size, size, { root: true });
    losses.push({ code: 'resized', detail: `${unit.size.join('×')} → ${size.join('×')}` });
  }
  return finish(unit, 'design', opts.id ?? boardFileFor(unit.id), board, size, opts, { faces: unit.faces, note });
}

/** A canvas artboard → a slide or scene. */
function boardToPage(unit: PageUnit, opts: ConvertPageOptions, size: [number, number], losses: PageLoss[]): ConvertedPage {
  const doc = parseDc(unit.source);
  const tops = doc.children.filter(isEl);
  const root = tops.find((e) => e.tag !== 'helmet' && e.tag !== 'script' && e.tag !== 'style');
  if (!root) throw new Error(`${unit.id} has no artboard root`);
  const extras = tops.filter((e) => e !== root && !['helmet', 'script', 'style'].includes(e.tag));
  if (extras.length) losses.push({ code: 'extraRootsDropped', count: extras.length });
  for (const e of tops) {
    if (e === root) continue;
    if (e.tag === 'helmet' || e.tag === 'style') losses.push({ code: 'helmetStyleDropped', detail: e.tag });
    else if (e.tag === 'script') losses.push({ code: 'scriptDropped', detail: 'script' });
    else losses.push({ code: 'templateLogic', detail: e.tag });
  }
  if (doc.script) losses.push({ code: 'scriptDropped', detail: 'script' });
  const { html, ctx } = bakeTemplate(doc, root, true);
  const assets = new Set<string>();
  const external: string[] = [];
  const faces = artboardFaces(unit.source, assets, external);
  for (const [key, n] of ctx.mapped) losses.push({ code: 'tagMapped', detail: key, count: n });
  for (const [key, n] of ctx.logic) {
    const code = key === 'helmet' || key === 'style' ? 'helmetStyleDropped' : key === 'script' ? 'scriptDropped' : 'templateLogic';
    losses.push({ code, detail: key, count: n });
  }
  if (ctx.holes) losses.push({ code: 'templateLogic', detail: 'holes', count: ctx.holes });
  if (ctx.events.count) losses.push({ code: 'eventsDropped', count: ctx.events.count });

  const target = opts.to;
  const id = opts.id ?? (target === 'slides' ? slideIdFor(unit.id) : sceneIdFor(unit.id));
  const defaults = defaultsOf(doc);
  const holeCtx = { holes: 0 };
  const foreign = new Set([...FOREIGN_ATTRS.page, 'id', 'class', 'style']);
  let extra = '';
  for (const a of root.attrs) {
    if (foreign.has(a.name) || /^on/i.test(a.name) || /^hint-/.test(a.name)) continue;
    extra += ` ${a.name}="${escapeAttr(fillHoles(a.value, defaults, holeCtx))}"`;
  }
  const style = styleOf(root)
    .replace(/(^|;)\s*(width|height)\s*:[^;]*/gi, '')
    .replace(/^;+/, '');
  const timing = target === 'motion' ? ' data-duration="3s"' : '';
  const sectionStart = `<section id="${id}"${timing}${style ? ` style="${escapeAttr(fillHoles(style, defaults, holeCtx))}"` : ''}${extra}>`;
  const aside = notesOf(unit.source) ? `\n<aside>${escapeText(notesOf(unit.source)!)}</aside>` : '';
  let source = `${sectionStart}\n${html}${aside}\n</section>\n`;
  if (size[0] !== unit.size[0] || size[1] !== unit.size[1]) {
    source = adaptSize(source, unit.size, size, { root: false });
    losses.push({ code: 'resized', detail: `${unit.size.join('×')} → ${size.join('×')}` });
  }
  if (holeCtx.holes) losses.push({ code: 'templateLogic', detail: 'holes', count: holeCtx.holes });
  const page = finish(unit, target, id, source, size, opts, { faces: { ...faces, ...(unit.faces ?? {}) } });
  page.assets = [...new Set([...page.assets, ...assets])].sort();
  for (const u of external) if (!page.losses.some((l) => l.code === 'externalUrl' && l.detail === u)) page.losses.push({ code: 'externalUrl', detail: u });
  return page;
}

/**
 * Convert one page. `opts.size` is the target's fixed size; leave it out to
 * keep the page's own size. Same-kind conversion is a copy under a new id.
 */
export function convertPage(unit: PageUnit, opts: ConvertPageOptions): ConvertedPage {
  const to = opts.to;
  const size = opts.size ?? unit.size;
  if (to === unit.kind) return sameKind(unit, opts, size);
  const losses: PageLoss[] = [];
  let page: ConvertedPage;
  if (unit.kind === 'slides' && to === 'motion') page = slideToScene(unit, opts, size, losses);
  else if (unit.kind === 'motion' && to === 'slides') page = sceneToSlide(unit, opts, size, losses);
  else if (unit.kind === 'design' && (to === 'slides' || to === 'motion')) page = boardToPage(unit, opts, size, losses);
  else if ((unit.kind === 'slides' || unit.kind === 'motion') && to === 'design') page = pageToBoard(unit, opts, size, losses);
  else throw new Error(`cannot convert a ${unit.kind} page to ${to}`);
  page.losses = [...losses.filter((l) => !page.losses.some((p) => p.code === l.code && p.detail === l.detail)), ...page.losses];
  if (page.id !== unit.id) page.losses.push({ code: 'renamed', detail: page.id });
  return page;
}
