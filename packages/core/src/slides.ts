import { attr, type DcDoc, type DcElement } from './parse';
import { parseStyle } from './style';
import { isBoardEmbedPath } from './boardEmbed';
import { isDashBundlePath } from './dashBundle';
import { fxIssues } from './motionFx';
import { isSafeLinkUrl } from './prototype';
import { DROPPED_PROPS, droppedValue, isFragmentClass } from './slideFormat';

/**
 * A slide file, as a checker. An HTML deck (`deck.json` has `format`, see `slideFormat.ts`) is
 * ordinary HTML and CSS, so the check is what the original drops or refuses (`opts.html`); an
 * inline deck is the closed subset below (the original Slides type's `format.md`, No `format` key).
 *
 * The original editor parses each slide into a typed model and refuses
 * anything outside the subset (the slide opens read-only). Here the source
 * stays the truth and is edited in place, so the subset is a lint instead:
 * `error` is something the original would refuse, `warning` something it
 * would change on the way in, `note` a layout hint. The editor shows them and
 * the editor gets them back as feedback.
 */

export type IssueLevel = 'error' | 'warning' | 'note';

export interface SlideIssue {
  tid: number | null;
  level: IssueLevel;
  message: string;
}

export const SLIDE_TAGS = new Set([
  'section', 'h1', 'h2', 'h3', 'p', 'ul', 'ol', 'li', 'br', 'b', 'i', 'u', 'a', 'span', 'div', 'img', 'svg',
  'table', 'tbody', 'thead', 'tr', 'th', 'td', 'hr', 'aside', 'x-shape', 'x-icon', 'x-connector', 'x-embed',
]);

export const SHAPE_KINDS = ['rect', 'rounded', 'ellipse', 'diamond', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'line'] as const;

export const ICON_NAMES = [
  'Activity', 'Book', 'Chart', 'Chat', 'Check', 'CheckCircle', 'Clock', 'Cloud', 'Code', 'Database', 'Globe', 'GraduationCap',
  'Home', 'Key', 'Lightbulb', 'Lightning', 'Link', 'Lock', 'PaperPlane', 'Play', 'Search', 'Settings', 'Star', 'ThumbsUp',
  'Tool', 'Trust', 'Users', 'Verified', 'Warning', 'Wrench',
] as const;

export const TRANSITIONS = ['fade', 'push', 'magic'] as const;
export const BUILDS = ['fade', 'rise', 'drop', 'left', 'right', 'scale', 'pop'] as const;

/** Every property the subset knows. */
export const SLIDE_PROPS = new Set([
  'position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'display', 'flex-direction', 'flex-wrap', 'gap', 'align-items', 'justify-content', 'justify-items', 'align-self',
  'justify-self', 'flex', 'flex-grow', 'flex-shrink', 'flex-basis', 'grid-template-columns', 'grid-template-rows',
  'grid-column', 'grid-row', 'aspect-ratio', 'padding', 'overflow', 'font-family', 'font-size', 'font-weight', 'font-style',
  'font', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'white-space', 'text-decoration',
  'font-variant-numeric', '-webkit-text-stroke', 'color', 'background', 'background-clip', '-webkit-background-clip',
  '-webkit-text-fill-color', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius',
  'box-shadow', 'text-shadow', 'opacity', 'transform', 'filter', 'backdrop-filter', 'mix-blend-mode', 'object-fit',
]);

/** Accepted only when they change nothing. */
const NO_OPS: Record<string, RegExp> = {
  margin: /^0(px)?$/,
  'box-sizing': /^border-box$/,
  'grid-template': /^none$/,
};

/** Written by hand often enough to heal rather than refuse. */
const HEALS: Record<string, string> = {
  'background-color': 'background',
  'padding-top': 'padding',
  'padding-right': 'padding',
  'padding-bottom': 'padding',
  'padding-left': 'padding',
  'object-position': 'data-crop',
};

const HINTS: Record<string, string> = {
  iframe: 'use <x-embed> (pinned, a direct child of <section>)',
  canvas: 'put it in an <x-embed>',
  script: 'scripts run only inside <x-embed>',
  style: 'every style is inline; fonts go in deck.json "faces"',
  video: 'use <img> (a poster) or an <x-embed>',
  h4: 'use <h3>',
  h5: 'use <h3> or <p>',
  h6: 'use <p>',
  strong: 'use <b>',
  em: 'use <i>',
  button: 'a pill is a <p> with background, padding and border-radius',
  blockquote: 'use a <div> with a <p>',
  figure: 'use a <div>',
  header: 'use a <div>',
  footer: 'use a <div>',
  main: 'use a <div>',
  article: 'use a <div>',
  nav: 'use a <div>',
  small: 'use a <span style="color:…"> or a smaller <p>',
  code: 'use a <p> with a monospace font-family',
  pre: 'use a <p> with a monospace font-family',
};

/** HTML decks: tags the original reads as plain boxes and text; drawn as they are here. */
const PLAIN_TAGS = new Set([
  'h4', 'h5', 'h6', 'header', 'footer', 'main', 'article', 'nav', 'figure', 'figcaption', 'blockquote', 'dl', 'dt', 'dd',
  'pre', 'code', 'strong', 'em', 'small', 'sup', 'sub', 's', 'mark', 'q', 'cite', 'time', 'abbr',
]);

const MAX_ELEMENTS = 200;
const MAX_TEXT = 20000;
const MAX_CELLS = 4000;
const MAX_DIV_DEPTH = 15;
const MAX_PINNED = 24;
const MAX_EMBED = 16 * 1024;
const MAX_EMBEDS = 8;
const MAX_SVG = 52 * 1024;

function px(v: string): number | null {
  const m = /^(-?\d+(?:\.\d+)?)(px)?$/.exec(v.trim());
  return m ? Number(m[1]) : null;
}

export function sectionOf(doc: DcDoc): DcElement | undefined {
  return doc.children.find((n): n is DcElement => n.kind === 'el');
}

export function isPinned(el: DcElement): boolean {
  return parseStyle(attr(el, 'style') ?? '').some((d) => d.prop === 'position' && d.value === 'absolute');
}

/** Check one slide file. `id` is the id its file name gives it. */
export function checkSlide(doc: DcDoc, id?: string, opts: { html?: boolean } = {}): SlideIssue[] {
  const html = !!opts.html;
  const out: SlideIssue[] = [];
  const add = (el: DcElement | null, level: IssueLevel, message: string) => out.push({ tid: el?.tid ?? null, level, message });

  const tops = doc.children.filter((n) => n.kind === 'el') as DcElement[];
  const stray = doc.children.some((n) => n.kind === 'text' && n.text.trim());
  if (!doc.slide || tops.length !== 1 || tops[0].tag !== 'section') {
    add(null, 'error', 'A slide file is exactly one <section id="…" style="…">, with nothing before or after it.');
    if (!tops.length) return out;
  }
  if (stray) add(null, 'error', 'Text outside the <section> is dropped.');
  for (const e of doc.errors) add(null, 'error', e);

  const section = tops[0];
  const sid = attr(section, 'id');
  if (section.tag === 'section') {
    if (!sid) add(section, 'error', 'The <section> needs an id (the slide id, the same as its file name).');
    else if (id && sid !== id) add(section, 'error', `The <section> id "${sid}" differs from its file name (${id}.html).`);
    const ss = parseStyle(attr(section, 'style') ?? '');
    // an HTML deck may paint its slides from deck.css
    if (!html && !ss.some((d) => d.prop === 'background' || d.prop === 'background-color')) add(section, 'warning', 'Set a background on every slide.');
    const tr = attr(section, 'data-transition');
    if (tr && !(TRANSITIONS as readonly string[]).includes(tr)) add(section, 'error', `data-transition is fade, push or magic, not "${tr}".`);
  }

  let count = 0;
  let embeds = 0;
  let cells = 0;
  const visit = (el: DcElement, divDepth: number) => {
    count++;
    const tag = el.tag;
    if (tag === 'td' || tag === 'th') cells++;
    if (html && PLAIN_TAGS.has(tag)) {
      add(el, 'note', `<${tag}> is drawn here, but the original Slides reads it as a plain box and text.`);
    } else if (!SLIDE_TAGS.has(tag)) {
      add(el, 'error', `<${tag}> is not in the slide subset${HINTS[tag] ? `: ${HINTS[tag]}` : ''}.`);
      return;
    }
    // attributes
    for (const a of el.attrs) {
      const n = a.name.toLowerCase();
      if (/^on/.test(n)) add(el, 'error', `${a.name}= never runs on a slide; scripts live only inside <x-embed>.`);
      else if (n === 'class') {
        if (!html) add(el, 'warning', 'class is ignored in this deck: every style is inline (it has no deck.json "format").');
      } else if (n === 'data-build-in' && html) add(el, 'warning', 'data-build-in plays only in a deck without "format": write class="fragment" for a click step.');
      else if (n === 'data-goto') {
        const v = a.value.trim();
        if (!v) add(el, 'error', 'data-goto is empty: give a slide id or an http(s) / mailto URL, or remove it.');
        else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v)) {
          if (!isSafeLinkUrl(v)) add(el, 'error', `data-goto "${v}" is not allowed: only http, https or mailto links open.`);
        } else {
          const id = v.replace(/^\.?\//, '').replace(/^slides\//, '').replace(/\.html$/, '');
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) add(el, 'error', `data-goto "${v}" is not a slide id.`);
        }
      }
    }
    if (!html && isFragmentClass(attr(el, 'class'))) add(el, 'warning', 'Fragments play only in an HTML deck (deck.json "format"): use data-build-in on a pinned child here.');
    if (tag !== 'svg') (html ? checkHtmlStyle : checkStyle)(el, add);

    switch (tag) {
      case 'svg': {
        const text = doc.source.slice(el.range.start, el.range.end);
        if (text.length > MAX_SVG) add(el, 'error', `This <svg> is ${Math.round(text.length / 1024)} KB; at most 52 KB.`);
        if (/<script\b|<foreignObject\b|\son[a-z]+\s*=/i.test(text)) add(el, 'error', '<svg> may hold no script, on…= or foreignObject.');
        if (/\b(?:href|src)\s*=\s*["'](?:https?:|\/\/)/i.test(text)) add(el, 'error', '<svg> may load nothing by URL; local #id references only.');
        if (/<text\b/i.test(text)) add(el, 'note', 'Text inside <svg> never gets the deck fonts: put labels in <p>s over it.');
        if (!attr(el, 'aria-label')) add(el, 'note', '<svg aria-label="…"> is its alt text.');
        return;
      }
      case 'x-embed': {
        embeds++;
        const text = doc.source.slice(el.range.start, el.range.end);
        if (text.length > MAX_EMBED) add(el, 'error', `This <x-embed> is ${Math.round(text.length / 1024)} KB; at most 16 KB.`);
        if (el.parent !== section) add(el, 'error', '<x-embed> must be a direct child of <section>.');
        if (!isPinned(el)) add(el, 'error', '<x-embed> must be pinned: position:absolute with left/top and width/height.');
        const src = attr(el, 'src');
        const fx = attr(el, 'data-fx');
        if (fx !== undefined) {
          for (const m of fxIssues(fx)) add(el, 'error', m);
          if (src !== undefined) add(el, 'error', '<x-embed data-fx> draws a built-in effect; it takes no src.');
          if (el.inner && doc.source.slice(el.inner.start, el.inner.end).trim()) add(el, 'error', '<x-embed data-fx> draws a built-in effect; it holds no markup of its own.');
        }
        if (src !== undefined) {
          if (!isBoardEmbedPath(src) && !isDashBundlePath(src)) add(el, 'error', `<x-embed src="${src}"> must name an artboard imported under uploads/ (uploads/<from>-<board>/X.dc.html) or a frozen dashboard linked under uploads/linked/<id>/.`);
          if (el.inner && doc.source.slice(el.inner.start, el.inner.end).trim()) add(el, 'error', '<x-embed src> shows the artboard or dashboard; it holds no markup of its own.');
          if (attr(el, 'data-props') !== undefined) {
            try {
              const v = JSON.parse(attr(el, 'data-props')!);
              if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0;
            } catch {
              add(el, 'error', "<x-embed data-props> must be a JSON object of the artboard's tweaks.");
            }
          }
        }
        return;
      }
      case 'x-shape': {
        const k = attr(el, 'kind') ?? 'rect';
        if (!(SHAPE_KINDS as readonly string[]).includes(k)) add(el, 'error', `<x-shape kind="${k}"> is not a shape; use ${SHAPE_KINDS.join(', ')}.`);
        break;
      }
      case 'x-icon': {
        const n = attr(el, 'name') ?? '';
        if (!(ICON_NAMES as readonly string[]).includes(n)) add(el, 'error', `<x-icon name="${n}"> is not an icon name.`);
        break;
      }
      case 'x-connector': {
        const has = ['x1', 'y1', 'x2', 'y2'].filter((k) => attr(el, k) !== undefined).length;
        if (has && has < 4) add(el, 'error', '<x-connector> needs all of x1 y1 x2 y2 (or none, as a sized flow child).');
        break;
      }
      case 'img': {
        const src = attr(el, 'src') ?? '';
        if (attr(el, 'alt') === undefined) add(el, 'note', '<img> needs alt (alt="" when decorative).');
        if (/^data:/.test(src)) add(el, 'warning', 'Images are files, not data: URIs (the original refuses them).');
        else if (/^(https?:)?\/\//.test(src)) add(el, 'warning', 'Images are files of the deck, not URLs (the original refuses them).');
        break;
      }
      case 'aside': {
        const last = (el.parent?.children.filter((n) => n.kind === 'el') ?? []).at(-1);
        if (el.parent !== section) add(el, 'error', '<aside> (speaker notes) is a direct child of <section>.');
        else if (last !== el) add(el, 'error', '<aside> (speaker notes) is the last child of <section>.');
        if (el.children.some((c) => c.kind === 'el')) add(el, 'warning', 'Speaker notes are plain text.');
        return;
      }
      case 'li':
        if (el.parent?.tag !== 'ul' && el.parent?.tag !== 'ol') add(el, 'error', '<li> belongs in a <ul> or <ol>.');
        break;
      case 'ul':
      case 'ol': {
        let depth = 0;
        for (let a = el.parent; a; a = a.parent) if (a.tag === 'li') depth++;
        if (depth && !html) add(el, 'error', 'Lists do not nest.');
        else if (depth > 8) add(el, 'error', 'Lists nest 9 levels at most.');
        break;
      }
      case 'div':
        if (attr(el, 'data-text') !== undefined) checkTextBox(el, add);
        break;
      case 'span': {
        const st = parseStyle(attr(el, 'style') ?? '');
        if (attr(el, 'data-words') === undefined && st.some((d) => d.prop === 'font-size' || d.prop === 'font-family')) add(el, 'warning', 'A <span> takes no size or font: use two blocks.');
        break;
      }
    }
    const nextDepth = tag === 'div' ? divDepth + 1 : divDepth;
    if (nextDepth > MAX_DIV_DEPTH) add(el, 'error', `<div>s nest ${MAX_DIV_DEPTH} deep at most.`);
    let pinned = 0;
    for (const c of el.children) {
      if (c.kind === 'text' && c.text.trim() && /^(section|div|ul|ol|table|tr)$/.test(tag)) {
        add(el, 'warning', `Text directly inside <${tag}> has no box of its own: wrap it in a <p>.`);
      }
      if (c.kind !== 'el') continue;
      if (isPinned(c)) pinned++;
      visit(c, nextDepth);
    }
    if (pinned > MAX_PINNED && tag !== 'section') add(el, 'error', `At most ${MAX_PINNED} pinned children in one <div>.`);
  };
  if (section) visit(section, 0);
  if (count > MAX_ELEMENTS) add(section, 'error', `${count} elements: a slide holds at most ${MAX_ELEMENTS}.`);
  if (embeds > MAX_EMBEDS) add(section, 'error', `${embeds} <x-embed>s: at most ${MAX_EMBEDS} per slide.`);
  if (html && section) {
    if (cells > MAX_CELLS) add(section, 'error', `${cells} table cells: a slide holds at most ${MAX_CELLS}.`);
    const text = doc.source.slice(section.range.start, section.range.end).replace(/<aside\b[\s\S]*?<\/aside>/i, '').replace(/<[^>]+>/g, '');
    if (text.length > MAX_TEXT) add(section, 'error', `${text.length} characters of text: a slide holds at most ${MAX_TEXT}.`);
  }
  return out;
}

/** What a text box (`<div data-text>`) may hold: unstyled paragraphs and one-level lists, styled once on the box. */
const TEXT_BOX_BLOCKS = new Set(['p', 'ul', 'ol']);

function checkTextBox(el: DcElement, add: (el: DcElement, level: IssueLevel, message: string) => void): void {
  const v = attr(el, 'data-text') ?? '';
  if (v !== '' && textBoxIndent(el) === undefined) add(el, 'error', `data-text="${v}" is the lists' indent in px (a number), or empty.`);
  for (const c of el.children) {
    if (c.kind !== 'el') continue;
    if (!TEXT_BOX_BLOCKS.has(c.tag)) {
      add(c, 'error', `A text box (<div data-text>) holds only <p>, <ul> and <ol>, not <${c.tag}>: put it beside the box.`);
      continue;
    }
    const styled = [c, ...(c.tag === 'p' ? [] : c.children.filter((g): g is DcElement => g.kind === 'el'))].filter((x) => attr(x, 'style'));
    for (const x of styled) add(x, 'warning', 'Style the text box, not its paragraphs: a style here makes it two looks in one box.');
  }
}

/** A text box's list indent in px (`data-text="N"`); undefined when it sets none. */
export function textBoxIndent(el: DcElement): number | undefined {
  const v = (attr(el, 'data-text') ?? '').trim();
  if (!v || el.tag !== 'div') return undefined;
  const n = px(v);
  return n !== null && n >= 0 ? n : undefined;
}

function checkStyle(el: DcElement, add: (el: DcElement, level: IssueLevel, message: string) => void): void {
  const style = attr(el, 'style');
  if (!style) return;
  for (const d of parseStyle(style)) {
    if (!d.prop) {
      add(el, 'error', `"${d.value}" is not a declaration.`);
      continue;
    }
    const v = d.value.replace(/\s*!important$/, '');
    if (NO_OPS[d.prop]) {
      if (!NO_OPS[d.prop].test(v)) add(el, 'error', `${d.prop} is not in the subset (only ${d.prop}:${NO_OPS[d.prop].source.replace(/[\^$()?]/g, '')}): use padding or gap.`);
      continue;
    }
    if (HEALS[d.prop]) {
      add(el, 'warning', `${d.prop} is healed to ${HEALS[d.prop]}: write that instead.`);
      continue;
    }
    if (!SLIDE_PROPS.has(d.prop) && !(el.tag === 'x-connector' && (d.prop === 'border-width' || d.prop === 'border-style'))) {
      const hint = d.prop === 'z-index' ? ': later children paint over earlier ones' : d.prop.startsWith('margin') ? ': use padding or gap' : '';
      add(el, 'error', `${d.prop} is not in the slide subset${hint}.`);
      continue;
    }
    if (/var\(/.test(v)) add(el, 'error', `${d.prop}: var() is not in the subset; write the value.`);
    if (/currentcolor/i.test(v) && d.prop !== '-webkit-text-fill-color') add(el, 'error', `${d.prop}: currentColor is not in the subset.`);
    if (d.prop !== 'letter-spacing' && /\d(r?em|vw|vh|vmin|vmax|ch|ex)\b/.test(v)) add(el, 'error', `${d.prop}: ${v} — lengths are px (no em, rem, vw, vh).`);
    if (/\dpt\b/.test(v)) add(el, 'note', `${d.prop}: pt converts to px (×2).`);
    if (d.prop === 'font-size') {
      const n = px(v);
      if (n !== null && n < 24) add(el, 'note', `font-size ${n}px: nothing on a slide goes under 24px.`);
    }
    if (d.prop === 'position' && !/^(absolute|relative)$/.test(v)) add(el, 'error', `position is absolute or relative, not ${v}.`);
    if (d.prop === 'display' && !/^(flex|grid|none)$/.test(v)) add(el, 'error', `display is flex, grid or none, not ${v}.`);
    if (d.prop === 'transform' && /matrix|perspective|rotate[XYZ3]|translate3d|scale3d/.test(v)) add(el, 'error', `transform: ${v} — 2D translate, rotate, scale and skew only.`);
  }
}

/** An HTML deck's inline style: ordinary CSS, with what the original drops called out. */
function checkHtmlStyle(el: DcElement, add: (el: DcElement, level: IssueLevel, message: string) => void): void {
  const style = attr(el, 'style');
  if (!style) return;
  for (const d of parseStyle(style)) {
    if (!d.prop) {
      add(el, 'error', `"${d.value}" is not a declaration.`);
      continue;
    }
    if (d.prop.startsWith('--')) continue;
    const v = d.value.replace(/\s*!important$/, '');
    const hint = DROPPED_PROPS[d.prop];
    if (hint !== undefined) add(el, 'warning', `${d.prop} is dropped by Slides${hint ? `: ${hint}` : ''}.`);
    const dropped = droppedValue(d.prop, v);
    if (dropped) add(el, 'warning', `${dropped}.`);
    if (d.prop === 'font-size') {
      const n = px(v);
      if (n !== null && n < 24) add(el, 'note', `font-size ${n}px: nothing on a slide goes under 24px.`);
    }
    if (d.prop === 'transform' && /matrix3d|perspective|rotate[XYZ3]|translate3d|scale3d/.test(v)) add(el, 'warning', `transform: ${v} — 3D functions are dropped by Slides.`);
  }
}

/** One-line summaries of a slide's issues, for the editor's feedback. */
export function issueText(issues: SlideIssue[], handle: (tid: number) => string): string {
  return issues
    .filter((i) => i.level !== 'note')
    .map((i) => `- ${i.level}${i.tid !== null ? ` ${handle(i.tid)}` : ''}: ${i.message}`)
    .join('\n');
}

const RELATIVE = /(^|;)\s*position\s*:\s*relative/;

/**
 * The subset's paint order, as a z-index: children of the slide (or of a
 * position:relative div) paint in source order, and all flow content paints
 * as one layer where the first flow child sits — so a pinned backdrop written
 * first stays under the text. Plain CSS would paint every pinned box on top.
 */
export function paintLayer(el: DcElement): number | undefined {
  const parent = el.parent;
  if (!parent || (parent.parent && !RELATIVE.test(attr(parent, 'style') ?? ''))) return undefined;
  const kids = parent.children.filter((k): k is DcElement => k.kind === 'el' && k.tag !== 'aside');
  const i = kids.indexOf(el);
  if (i < 0) return undefined;
  const firstFlow = kids.findIndex((k) => !isPinned(k));
  return isPinned(el) || firstFlow < 0 ? i + 1 : firstFlow + 1;
}
