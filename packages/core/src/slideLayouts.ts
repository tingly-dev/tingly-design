/**
 * Deck layouts (`.design/slide-layouts.md`): a reusable page skeleton kept as
 * `layouts/<id>.html` (still one `<section>` in the slide subset) and named in
 * `deck.json`'s `layouts`. A slide says which one it was built from with
 * `data-layout`; the layout's placeholders carry `data-slot`, and the page
 * keeps its own content (and, through `data-ov`, its own look) when the
 * layout changes.
 *
 * Everything here is a pure string transform over slide source: the render,
 * present, export and check paths never have to compose two files.
 */

import { attr, parseDc, type DcElement } from './parse';
import { rootElement } from './ops';
import { isLayoutId } from './deck';

/** The six starting points a deck without its own layouts offers; they become files on first use. */
export const STARTER_LAYOUTS = ['cover', 'title-body', 'two-column', 'image-text', 'quote', 'data'] as const;
export type StarterLayout = (typeof STARTER_LAYOUTS)[number];

/** Whether a slot holds a heading, a body of text, a picture or anything. */
export type SlotKind = 'heading' | 'text' | 'image' | 'any';

export function slotKind(name: string): SlotKind {
  if (/^(title|subtitle|kicker|heading)/i.test(name)) return 'heading';
  if (/^(image|picture|photo|media|figure)/i.test(name)) return 'image';
  if (/^(body|content|text|quote|attribution|caption|footer|page|stat|note|lede)/i.test(name)) return 'text';
  return 'any';
}

export function isPageSlot(name: string): boolean {
  return /^page(\d+)?$/i.test(name);
}

/** A slot that holds blocks (paragraphs, lists) rather than one run of text. */
function isContainerTag(tag: string): boolean {
  return tag === 'div' || tag === 'section';
}

/** The layout a slide was built from, from its `<section data-layout>`. */
export function slideLayout(source: string | undefined): string | null {
  if (!source) return null;
  const root = rootElement(parseDc(source));
  const id = root ? attr(root, 'data-layout') : undefined;
  return id && isLayoutId(id) ? id : null;
}

// ---------------------------------------------------------------- html helpers

interface Edit {
  start: number;
  end: number;
  text: string;
}

const escAttr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const escText = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function editSource(source: string, edits: Edit[]): string {
  let out = source;
  for (const e of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** One start tag with `name` set (or removed with null), leaving the rest of the tag as written. */
function tagWith(tag: string, name: string, value: string | null): string {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)("[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  if (value === null) return tagRemoveAttr(tag, name);
  if (re.test(tag)) return tag.replace(re, (_m, pre: string) => `${pre}"${escAttr(value)}"`);
  const end = /\/?>$/.exec(tag);
  if (!end) return tag;
  return tag.slice(0, end.index) + ` ${name}="${escAttr(value)}"` + tag.slice(end.index);
}

/** Take an attribute out of a start tag, with or without a value (`hidden`). */
function tagRemoveAttr(tag: string, name: string): string {
  return tag.replace(new RegExp(`\\s${name}(\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+))?`, 'i'), '');
}

/** An attribute's value in a start-tag string, or undefined. */
function tagAttr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  if (!m) return undefined;
  return (m[2] ?? m[3] ?? m[4] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

function elementStartTag(docSource: string, el: DcElement): string {
  return docSource.slice(el.startTag.start, el.startTag.end);
}

function elementMarkup(docSource: string, el: DcElement): string {
  return docSource.slice(el.range.start, el.range.end);
}

function innerOf(docSource: string, el: DcElement): string {
  return el.inner ? docSource.slice(el.inner.start, el.inner.end) : '';
}

function textInside(docSource: string, el: DcElement): string {
  return innerOf(docSource, el).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function attrsWithout(markup: string, names: string[]): string {
  let out = markup;
  for (const n of names) out = out.replace(new RegExp(`\\s${n}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'i'), '');
  return out;
}

/** The source with every `name="…"` attribute taken out (overrides when a layout becomes the skeleton). */
function stripAttr(source: string, name: string): string {
  return source.replace(new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, 'gi'), '');
}

// ---------------------------------------------------------------- composition

export interface SlotFill {
  /** replacement inner HTML; undefined keeps the layout's own placeholder */
  inner?: string;
  /** a single-page style (kept when `ov` includes `style`) */
  style?: string;
  /** the override tokens the page carried (`style`, `all`) */
  ov?: string;
  img?: { src?: string; alt?: string };
}

export interface ComposeOptions {
  layoutSource: string;
  layoutId: string;
  slideId: string;
  /** the page's own `<section …>` start tag (kept for `data-transition`, `hidden`, id) */
  sectionTag?: string;
  /** the section style to write; the layout's when omitted */
  sectionStyle?: string;
  /** choosing a layout replaces the page's whole frame, so a section-level override goes */
  resetSectionOverrides?: boolean;
  fills: Map<string, SlotFill>;
  extras?: string[];
  notes?: string;
  page?: number;
}

/** Build a slide from the layout's skeleton, filled and with a page's extras. */
function composeSlide(o: ComposeOptions): string {
  const ld = parseDc(o.layoutSource);
  const lsec = rootElement(ld);
  if (!lsec || lsec.tag !== 'section') return o.layoutSource;
  const layoutStyle = attr(lsec, 'style') ?? '';
  const baseTag = o.sectionTag ?? elementStartTag(ld.source, lsec);
  let tag = tagWith(baseTag, 'id', o.slideId);
  tag = tagWith(tag, 'data-layout', o.layoutId);
  tag = tagWith(tag, 'style', o.sectionStyle ?? layoutStyle);
  if (o.resetSectionOverrides) tag = tagRemoveAttr(tag, 'data-ov');
  const edits: Edit[] = [{ start: lsec.startTag.start, end: lsec.startTag.end, text: tag }];

  for (const el of ld.elements) {
    const name = attr(el, 'data-slot');
    if (!name) continue;
    const fill = o.fills.get(name);
    const start = elementStartTag(ld.source, el);
    let nextTag = start;
    if (el.tag === 'img') {
      nextTag = tagWith(nextTag, 'src', fill?.img?.src ?? attr(el, 'src') ?? '');
      nextTag = tagWith(nextTag, 'alt', fill?.img?.alt ?? attr(el, 'alt') ?? '');
      if (fill?.style) nextTag = tagWith(nextTag, 'style', fill.style);
      if (fill?.ov) nextTag = tagWith(nextTag, 'data-ov', fill.ov);
      if (nextTag !== start) edits.push({ start: el.startTag.start, end: el.startTag.end, text: nextTag });
      continue;
    }
    if (fill?.style) nextTag = tagWith(nextTag, 'style', fill.style);
    if (fill?.ov) nextTag = tagWith(nextTag, 'data-ov', fill.ov);
    if (nextTag !== start) edits.push({ start: el.startTag.start, end: el.startTag.end, text: nextTag });
    let inner = fill?.inner;
    if (isPageSlot(name)) inner = o.page ? String(o.page) : '';
    if (inner !== undefined && el.inner) edits.push({ start: el.inner.start, end: el.inner.end, text: inner });
  }

  // layout decorations get a stable hand-hold, so a page's own elements can be told apart
  let d = 0;
  for (const c of lsec.children) {
    if (c.kind !== 'el' || c.tag === 'aside' || attr(c, 'data-slot')) continue;
    if (attr(c, 'data-lid')) {
      d++;
      continue;
    }
    const start = elementStartTag(ld.source, c);
    edits.push({ start: c.startTag.start, end: c.startTag.end, text: tagWith(start, 'data-lid', `d${d++}`) });
  }

  const tail = [...(o.extras ?? []).map((x) => '\n' + x.trim()), o.notes ?? ''].filter(Boolean).join('\n');
  if (tail) {
    const close = lsec.endTag?.start ?? ld.source.length;
    edits.push({ start: close, end: close, text: tail + '\n' });
  }
  return editSource(ld.source, edits);
}

/** Fill the layout's slots from a page's own slots (keeping each page's content and style override). */
export function reflowSlide(layoutSource: string, layoutId: string, slideSource: string, page?: number): string {
  const old = parseDc(slideSource);
  const oldSec = rootElement(old);
  if (!oldSec || oldSec.tag !== 'section') return slideSource;
  const ld = parseDc(layoutSource);
  const lsec = rootElement(ld);
  if (!lsec || lsec.tag !== 'section') return slideSource;
  const layoutSlots = new Set<string>();
  const layoutSlotTags = new Map<string, string>();
  for (const el of ld.elements) {
    const s = attr(el, 'data-slot');
    if (s) {
      layoutSlots.add(s);
      if (!layoutSlotTags.has(s)) layoutSlotTags.set(s, el.tag);
    }
  }

  const oldSlots = new Map<string, DcElement>();
  for (const el of old.elements) {
    const s = attr(el, 'data-slot');
    if (s && !oldSlots.has(s)) oldSlots.set(s, el);
  }
  const fills = new Map<string, SlotFill>();
  for (const [name, el] of oldSlots) {
    if (!layoutSlots.has(name)) continue;
    const ov = attr(el, 'data-ov');
    const fill: SlotFill = { ov };
    if (el.tag === 'img') fill.img = { src: attr(el, 'src'), alt: attr(el, 'alt') };
    else {
      const layoutTag = layoutSlotTags.get(name) ?? '';
      if (isContainerTag(layoutTag)) {
        // a block slot takes the page's block itself (a <p>, a list), not just its words
        fill.inner = isContainerTag(el.tag) ? innerOf(slideSource, el) : attrsWithout(elementMarkup(slideSource, el), ['data-slot', 'data-lid', 'data-ov']);
      } else {
        // a word slot cannot hold blocks; a container there gives up its formatting for its text
        fill.inner = isContainerTag(el.tag) ? escText(textInside(slideSource, el)) : innerOf(slideSource, el);
      }
    }
    if (ov?.split(/\s+/).includes('style')) fill.style = attr(el, 'style');
    fills.set(name, fill);
  }

  // the page's own elements and any slot the new layout dropped come along rather than vanishing
  const extras: string[] = [];
  for (const c of oldSec.children) {
    if (c.kind !== 'el' || c.tag === 'aside') continue;
    const slot = attr(c, 'data-slot');
    if (slot && layoutSlots.has(slot)) continue;
    if (!slot && attr(c, 'data-lid')) continue;
    extras.push(attrsWithout(elementMarkup(slideSource, c), ['data-lid', 'data-slot', 'data-ov']));
  }

  const aside = oldSec.children.find((c): c is DcElement => c.kind === 'el' && c.tag === 'aside');
  const styleOv = (attr(oldSec, 'data-ov') ?? '').split(/\s+/).includes('style');
  const oldTag = elementStartTag(slideSource, oldSec);
  return composeSlide({
    layoutSource,
    layoutId,
    slideId: attr(oldSec, 'id') ?? attr(lsec, 'id')?.replace(/^layout-/, '') ?? 'slide',
    sectionTag: oldTag,
    sectionStyle: styleOv ? (tagAttr(oldTag, 'style') ?? attr(oldSec, 'style') ?? '') : (attr(lsec, 'style') ?? ''),
    fills,
    extras,
    notes: aside ? elementMarkup(slideSource, aside) : '',
    page,
  });
}

// ---------------------------------------------------------------- applying a layout

type BlockKind = 'heading' | 'text' | 'image' | 'other';

interface Block {
  kind: BlockKind;
  tag: string;
  markup: string;
  text: string;
  inner: string;
  img?: { src?: string; alt?: string };
}

const HEADING = new Set(['h1', 'h2', 'h3']);
const TEXT = new Set(['p', 'ul', 'ol', 'table']);

function blocksOf(slideSource: string, sec: DcElement): Block[] {
  const out: Block[] = [];
  for (const c of sec.children) {
    if (c.kind !== 'el' || c.tag === 'aside') continue;
    if (!attr(c, 'data-slot') && attr(c, 'data-lid')) continue; // the old layout's decoration
    const kind: BlockKind = HEADING.has(c.tag) ? 'heading' : TEXT.has(c.tag) ? 'text' : c.tag === 'img' ? 'image' : 'other';
    out.push({
      kind,
      tag: c.tag,
      markup: elementMarkup(slideSource, c),
      text: textInside(slideSource, c),
      inner: innerOf(slideSource, c),
      ...(c.tag === 'img' ? { img: { src: attr(c, 'src'), alt: attr(c, 'alt') } } : {}),
    });
  }
  return out;
}

function compatible(kind: SlotKind, block: BlockKind): boolean {
  if (kind === 'image') return block === 'image';
  if (kind === 'heading') return block === 'heading';
  if (kind === 'text') return block === 'text' || block === 'heading';
  return true;
}

/** A slot only one run of text can live in (a <p>, a heading) cannot take a table or a list. */
function fits(kind: SlotKind, container: boolean, block: Block): boolean {
  if (!compatible(kind, block.kind)) return false;
  if (kind === 'text' && !container) return block.kind === 'text' && block.tag === 'p';
  return true;
}

function markupOf(block: Block): string {
  return attrsWithout(block.markup, ['data-lid', 'data-slot', 'data-ov']);
}

/** The block with the style of its own outer tag taken off, so the slot's look is what it inherits. */
function unstyledMarkup(block: Block): string {
  return markupOf(block).replace(/^<[^>]+>/, (tag) => tagRemoveAttr(tag, 'style'));
}

export interface SlotMapping {
  name: string;
  kind: SlotKind;
  /** what went into it, for the apply preview */
  preview: string;
}

export interface ApplyPlan {
  slots: SlotMapping[];
  /** blocks that had no slot and stay on the page as their own elements */
  kept: number;
}

export interface ApplyResult {
  source: string;
  plan: ApplyPlan;
}

/** What applying `layoutSource` to `slideSource` would do; no file is written. */
export function applyLayoutToSlide(layoutSource: string, layoutId: string, slideSource: string, slideId: string, page?: number): ApplyResult {
  const old = parseDc(slideSource);
  const oldSec = rootElement(old);
  const ld = parseDc(layoutSource);
  const lsec = rootElement(ld);
  if (!oldSec || oldSec.tag !== 'section' || !lsec || lsec.tag !== 'section') return { source: slideSource, plan: { slots: [], kept: 0 } };
  const blocks = blocksOf(slideSource, oldSec);
  const used = new Set<number>();
  const fills = new Map<string, SlotFill>();
  const slots: SlotMapping[] = [];
  for (const el of ld.elements) {
    const name = attr(el, 'data-slot');
    if (!name) continue;
    const kind = slotKind(name);
    // the page number is written from the deck's order, never taken from the page's content
    if (isPageSlot(name)) {
      slots.push({ name, kind, preview: '' });
      continue;
    }
    let pick = -1;
    for (let i = 0; i < blocks.length; i++) {
      if (used.has(i) || !fits(kind, isContainerTag(el.tag), blocks[i])) continue;
      pick = i;
      break;
    }
    const block = pick >= 0 ? blocks[pick] : undefined;
    if (block) used.add(pick);
    if (el.tag === 'img') {
      if (block?.kind === 'image') fills.set(name, { img: block.img });
    } else if (block) {
      // a block slot keeps the page's block (so a <p> stays a <p>); when both are containers,
      // the page's children go in, so the layout's own grid or column style is what arranges them
      const inner = isContainerTag(el.tag)
        ? isContainerTag(block.tag)
          ? block.inner
          : unstyledMarkup(block)
        : block.inner || escText(block.text);
      fills.set(name, { inner });
    }
    slots.push({ name, kind, preview: block ? block.text || block.kind : '' });
  }
  const extras = blocks.filter((_, i) => !used.has(i)).map(markupOf);
  const aside = oldSec.children.find((c): c is DcElement => c.kind === 'el' && c.tag === 'aside');
  const oldTag = elementStartTag(slideSource, oldSec);
  const source = composeSlide({
    layoutSource,
    layoutId,
    slideId,
    sectionTag: oldTag,
    sectionStyle: attr(lsec, 'style') ?? '',
    resetSectionOverrides: true,
    fills,
    extras,
    notes: aside ? elementMarkup(slideSource, aside) : '',
    page,
  });
  return { source, plan: { slots, kept: extras.length } };
}

/** A new slide built from a layout, with any starter copy the editor supplies for unfilled slots. */
export function slideFromLayout(layoutSource: string, layoutId: string, slideId: string, fill: Record<string, string> = {}, page?: number): string {
  const ld = parseDc(layoutSource);
  const lsec = rootElement(ld);
  if (!lsec || lsec.tag !== 'section') return layoutSource;
  const fills = new Map<string, SlotFill>();
  for (const el of ld.elements) {
    const name = attr(el, 'data-slot');
    if (!name) continue;
    const value = fill[name];
    if (value !== undefined && el.tag !== 'img') {
      const text = escText(value);
      fills.set(name, { inner: isContainerTag(el.tag) ? (text ? `<p>${text}</p>` : '') : text });
    }
  }
  return composeSlide({
    layoutSource,
    layoutId,
    slideId,
    sectionTag: elementStartTag(ld.source, lsec),
    sectionStyle: attr(lsec, 'style') ?? '',
    fills,
    page,
  });
}

// ---------------------------------------------------------------- saving a page as a layout

/** The page as a reusable skeleton: content slots emptied, decorations kept, notes dropped. */
export function layoutFromSlide(slideSource: string, layoutId: string): string {
  const doc = parseDc(slideSource);
  const sec = rootElement(doc);
  if (!sec || sec.tag !== 'section') return slideSource;
  let tag = elementStartTag(slideSource, sec);
  tag = tagWith(tag, 'id', layoutId);
  for (const name of ['data-layout', 'data-transition', 'hidden']) tag = tagWith(tag, name, null);
  const parts: string[] = [];
  let heading = 0;
  let text = 0;
  let image = 0;
  let deco = 0;
  for (const c of sec.children) {
    if (c.kind !== 'el' || c.tag === 'aside') continue;
    // an embed, or a div holding a page's own content, is content rather than a frame: a layout does not carry it
    if (c.tag === 'x-embed' || (c.tag === 'div' && textInside(slideSource, c))) continue;
    let slot = '';
    if (HEADING.has(c.tag)) slot = heading++ === 0 ? 'title' : heading === 2 ? 'subtitle' : '';
    else if (c.tag === 'img') slot = image++ === 0 ? 'image' : `image${image}`;
    else if (TEXT.has(c.tag) && textInside(slideSource, c)) slot = text++ === 0 ? 'body' : `body${text}`;
    let markup = elementMarkup(slideSource, c);
    let start = elementStartTag(slideSource, c);
    start = tagWith(start, 'data-slot', slot || null);
    start = tagWith(start, 'data-lid', slot ? null : `d${deco++}`);
    start = tagWith(start, 'data-ov', null);
    if (c.tag === 'img') {
      start = tagWith(start, 'src', '');
      start = tagWith(start, 'alt', '');
    }
    // a content slot is emptied (the layout is the frame, not this page's words); decorations stay whole
    markup = c.inner && slot
      ? start + slideSource.slice(c.startTag.end, c.inner.start) + slideSource.slice(c.inner.end, c.range.end)
      : start + slideSource.slice(c.startTag.end, c.range.end);
    parts.push(markup.trim());
  }
  const body = parts.join('\n');
  return `${tag}\n${body}${body ? '\n' : ''}</section>\n`;
}

// ---------------------------------------------------------------- starters

function starter(kind: StarterLayout): string {
  const base = `background:#ffffff;color:#111827;font-family:'Inter', Arial, sans-serif;padding:120px 128px 140px;display:flex;flex-direction:column`;
  const page = `<p data-slot="page" style="position:absolute;right:128px;bottom:56px;font-size:24px;line-height:1;color:#6b7280"></p>`;
  switch (kind) {
    case 'cover':
      return `<section id="${kind}" style="background:#0b1220;color:#f8fafc;font-family:'Inter', Arial, sans-serif;padding:160px 128px;display:flex;flex-direction:column;justify-content:center;gap:32px">
<p data-slot="kicker" style="font-size:28px;line-height:1.4;letter-spacing:4px;text-transform:uppercase;color:#93c5fd;width:1200px"></p>
<h1 data-slot="title" style="font-size:128px;font-weight:700;line-height:1.02;letter-spacing:-3px;width:1500px"></h1>
<p data-slot="subtitle" style="font-size:40px;line-height:1.4;color:#cbd5e1;width:1200px"></p>
${page}
</section>
`;
    case 'title-body':
      return `<section id="${kind}" style="${base};gap:36px">
<h2 data-slot="title" style="font-size:80px;font-weight:600;line-height:1.08;letter-spacing:-1px;width:1500px"></h2>
<div style="height:6px;width:160px;background:#2563eb;border-radius:3px"></div>
<div data-slot="body" style="display:flex;flex-direction:column;gap:22px;width:1500px;font-size:34px;line-height:1.5;color:#374151"></div>
${page}
</section>
`;
    case 'two-column':
      return `<section id="${kind}" style="${base};gap:40px">
<h2 data-slot="title" style="font-size:76px;font-weight:600;line-height:1.1;letter-spacing:-1px;width:1500px"></h2>
<div style="display:flex;gap:64px;width:100%;align-items:flex-start">
<div data-slot="body" style="display:flex;flex-direction:column;gap:18px;flex:1;font-size:30px;line-height:1.5;color:#374151"></div>
<div data-slot="body2" style="display:flex;flex-direction:column;gap:18px;flex:1;font-size:30px;line-height:1.5;color:#374151"></div>
</div>
${page}
</section>
`;
    case 'image-text':
      return `<section id="${kind}" style="${base};gap:36px">
<h2 data-slot="title" style="font-size:72px;font-weight:600;line-height:1.1;letter-spacing:-1px;width:1400px"></h2>
<div style="display:flex;gap:56px;width:100%;align-items:center">
<img data-slot="image" src="" alt="" style="width:820px;height:520px;object-fit:cover;border-radius:18px;background:#e5e7eb">
<div data-slot="body" style="display:flex;flex-direction:column;gap:18px;flex:1;font-size:30px;line-height:1.5;color:#374151"></div>
</div>
${page}
</section>
`;
    case 'quote':
      return `<section id="${kind}" style="background:#0b1220;color:#f8fafc;font-family:'Inter', Arial, sans-serif;padding:160px 128px;display:flex;flex-direction:column;justify-content:center;gap:36px">
<p data-slot="quote" style="font-size:88px;font-weight:500;line-height:1.16;letter-spacing:-1px;width:1500px"></p>
<p data-slot="attribution" style="font-size:32px;line-height:1.4;color:#94a3b8;width:1200px"></p>
${page}
</section>
`;
    case 'data':
      return `<section id="${kind}" style="${base};gap:44px">
<h2 data-slot="title" style="font-size:76px;font-weight:600;line-height:1.1;letter-spacing:-1px;width:1500px"></h2>
<div style="display:flex;gap:40px;width:100%">
<div data-slot="stat" style="flex:1;display:flex;flex-direction:column;gap:8px;padding:32px;background:#f3f4f6;border-radius:16px"></div>
<div data-slot="stat2" style="flex:1;display:flex;flex-direction:column;gap:8px;padding:32px;background:#f3f4f6;border-radius:16px"></div>
<div data-slot="stat3" style="flex:1;display:flex;flex-direction:column;gap:8px;padding:32px;background:#f3f4f6;border-radius:16px"></div>
</div>
<div data-slot="body" style="display:flex;flex-direction:column;gap:18px;width:1500px;font-size:30px;line-height:1.5;color:#374151"></div>
${page}
</section>
`;
  }
}

/** One of the six starting layouts, as the source of `layouts/<kind>.html`. */
export function starterLayoutSource(kind: StarterLayout): string {
  return starter(kind);
}

/** A page saved as a layout keeps its content but takes the skeleton's slot marks, so later layout changes reach it. */
export function markSlideForLayout(slideSource: string, layoutSource: string, layoutId: string): string {
  const sd = parseDc(slideSource);
  const sec = rootElement(sd);
  const ld = parseDc(layoutSource);
  const lsec = rootElement(ld);
  if (!sec || sec.tag !== 'section' || !lsec || lsec.tag !== 'section') return slideSource;
  const slideKids = sec.children.filter((c): c is DcElement => c.kind === 'el' && c.tag !== 'aside' && c.tag !== 'x-embed' && !(c.tag === 'div' && textInside(slideSource, c)));
  const layoutKids = lsec.children.filter((c): c is DcElement => c.kind === 'el' && c.tag !== 'aside' && c.tag !== 'x-embed' && !(c.tag === 'div' && textInside(layoutSource, c)));
  const edits: Edit[] = [];
  let start = elementStartTag(slideSource, sec);
  start = tagWith(start, 'data-layout', layoutId);
  edits.push({ start: sec.startTag.start, end: sec.startTag.end, text: start });
  for (let i = 0; i < slideKids.length && i < layoutKids.length; i++) {
    const slot = attr(layoutKids[i], 'data-slot');
    const lid = attr(layoutKids[i], 'data-lid');
    if (!slot && !lid) continue;
    let tag = elementStartTag(slideSource, slideKids[i]);
    if (slot) tag = tagWith(tag, 'data-slot', slot);
    if (lid) tag = tagWith(tag, 'data-lid', lid);
    edits.push({ start: slideKids[i].startTag.start, end: slideKids[i].startTag.end, text: tag });
  }
  return editSource(slideSource, edits);
}

/** Write the page's position into its `data-slot="page"` element, leaving everything else as written. */
export function setPageNumber(slideSource: string, page: number): string {
  const doc = parseDc(slideSource);
  if (!doc.slide) return slideSource;
  for (const el of doc.elements) {
    const name = attr(el, 'data-slot');
    if (!name || !isPageSlot(name) || !el.inner) continue;
    const current = slideSource.slice(el.inner.start, el.inner.end).trim();
    if (current === String(page)) return slideSource;
    return slideSource.slice(0, el.inner.start) + String(page) + slideSource.slice(el.inner.end);
  }
  return slideSource;
}
