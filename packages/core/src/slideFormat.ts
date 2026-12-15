/**
 * A deck's slide format (`.design/slides-html-css.md`).
 *
 * Two formats share `deck.json` and `slides/<id>.html`:
 *
 * - **HTML deck**: `deck.json` has `format: {v: 1, shared: ["deck.css"]}`. A slide is ordinary HTML
 *   and CSS: classes and `--variables` from the shared `deck.css`, inline styles where one tag
 *   differs, CSS animation that plays when the slide arrives, and reveal.js-style `class="fragment"`
 *   click steps. New decks are made this way.
 * - **Inline deck**: no `format` key (`v` 4 and older). Every style is inline, in the closed subset
 *   `slides.ts` checks, with `data-build-in` click steps on pinned children. Decks made before keep it.
 *
 * The original Slides type keeps the shared file at `project/deck.css`; here the deck folder is the
 * project, so it is `deck.css` beside `deck.json` (the Claude Design package adds and drops the
 * prefix). Everything here is pure: callers hand in what they read.
 */

import { HIDE_CSS, SLIDE_W, SLIDE_H } from './slideBase';
import { faceMarkup, type DeckJson } from './deck';

/** The one shared stylesheet an HTML deck has. */
export const DECK_CSS = 'deck.css';

/** The `v` a new HTML deck's index carries (the original's v5). */
export const HTML_DECK_V = 5;

export interface DeckFormat {
  v: number;
  /** shared stylesheets, deck-relative; only `deck.css` is honoured */
  shared: string[];
}

/** Whether `path` is the deck's shared stylesheet. */
export function isDeckCss(path: string): boolean {
  return path === DECK_CSS;
}

/** A shared path as either layout writes it (`project/deck.css` or `deck.css`), or null when it is not the deck's stylesheet. */
function sharedPath(p: unknown): string | null {
  if (typeof p !== 'string') return null;
  const r = p.trim().replace(/^\.?\//, '').replace(/^project\//, '');
  return isDeckCss(r) ? r : null;
}

/** The deck's format, or null for an inline deck (no `format` key, or one that names no stylesheet it can read). */
export function deckFormat(deck: Pick<DeckJson, 'format'> | null | undefined): DeckFormat | null {
  const f = deck?.format as { v?: unknown; shared?: unknown } | undefined;
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const shared = Array.isArray(f.shared) ? [...new Set(f.shared.map(sharedPath).filter((p): p is string => !!p))] : [];
  return { v: typeof f.v === 'number' ? f.v : 1, shared };
}

/** Whether slides of this deck are ordinary HTML and CSS (an HTML deck) rather than the inline subset. */
export function isHtmlDeck(deck: Pick<DeckJson, 'format'> | null | undefined): boolean {
  return deckFormat(deck) !== null;
}

/** The `format` value a new HTML deck's index gets. */
export function newDeckFormat(): DeckFormat {
  return { v: 1, shared: [DECK_CSS] };
}

/** What a new HTML deck's `deck.css` holds: a note on where the shared rules go, and nothing that styles. */
export const DECK_CSS_STARTER = `/* Rules and --variables every slide of this deck shares (deck.json "format").
   Style a slide by a class on its <section>, not an #id: a copied slide keeps its classes but gets a new id.
   The plain rule is the finished look; animations start from \`from\` or @starting-style. */
`;

/**
 * The shared stylesheet made safe to put in a `<style>` of the slide's page: no `@import` (it would
 * load from anywhere) and nothing that closes the element early.
 */
export function sanitizeDeckCss(css: string): string {
  return css
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/<\/(style)/gi, '<\\/$1');
}

/** The shared CSS of a deck, read through `read`; empty for an inline deck. */
export function deckSharedCss(deck: Pick<DeckJson, 'format'>, read: (path: string) => string | undefined): string {
  const f = deckFormat(deck);
  if (!f) return '';
  return f.shared.map((p) => sanitizeDeckCss(read(p) ?? '')).join('\n');
}

/** `<style>` markup for the shared CSS (empty when there is none), to put after the deck's font markup. */
export function deckCssMarkup(css: string): string {
  return css.trim() ? `<style data-deck-css>${css}</style>` : '';
}

/** What goes in a slide page's head: the deck's typefaces, then (an HTML deck) its shared CSS, so the shared rules see the faces. */
export function slideHeadMarkup(deck: DeckJson, read: (path: string) => string | undefined, base = ''): string {
  return [faceMarkup(deck, base), deckCssMarkup(deckSharedCss(deck, read))].filter(Boolean).join('\n');
}

/**
 * Base styles for an HTML deck: browser defaults, except what a slide is (a fixed canvas, its
 * padding inside it), the heading sizes the original gives h1–h3 and no default margins on text.
 * Everything a deck may restyle is in `:where()`, so any rule of `deck.css` wins over it.
 * The canvas size is written `width:1920px;height:1080px` so `sceneBaseCss` can resize it.
 */
export const SLIDE_HTML_BASE_CSS = `
${HIDE_CSS}
.dc-slide-host{position:relative;width:${SLIDE_W}px;height:${SLIDE_H}px;overflow:hidden}
.dc-slide-host>section{width:${SLIDE_W}px;height:${SLIDE_H}px;position:relative;overflow:hidden;box-sizing:border-box}
:where(.dc-slide-host) section{display:block;font-size:32px;line-height:1.4;font-weight:400}
:where(.dc-slide-host section) :where(h1,h2,h3,h4,h5,h6,p,ul,ol,dl,dd,figure,blockquote,pre){margin:0}
:where(.dc-slide-host section) h1{font-size:96px;font-weight:600;line-height:1.1}
:where(.dc-slide-host section) h2{font-size:64px;font-weight:600;line-height:1.15}
:where(.dc-slide-host section) h3{font-size:44px;font-weight:600;line-height:1.2}
:where(.dc-slide-host section) :where(img,svg){display:block;max-width:none}
:where(.dc-slide-host section) table{border-collapse:collapse;width:100%}
:where(.dc-slide-host section) :where(th,td){padding:.35em .6em;border-bottom:1px solid rgba(127,127,127,.35);text-align:left;vertical-align:top}
:where(.dc-slide-host section) hr{border:0;border-top:2px solid currentColor;width:100%;height:0}
:where(.dc-slide-host section) a{color:inherit}
.dc-slide-host section aside{display:none}
:where(.dc-slide-host section[hidden]){display:block}
:where(.dc-slide-host) :where(x-shape,x-icon,x-embed){display:block}
:where(.dc-slide-host) x-icon{width:48px;height:48px}
.dc-slide-host x-connector{display:block;position:absolute;left:0;top:0;width:0;height:0;overflow:visible}
:where(.dc-slide-host .fragment){transition:opacity .4s ease}
:where(html[data-mode=play] .dc-slide-host .fragment:not(.visible)){opacity:0}
`;

/**
 * What a still shows (the editor's stage and thumbnails, pictures, PDF, PowerPoint) and what a viewer
 * who asked for reduced motion gets: no animation and no transition, so every box is drawn in its
 * plain rule, the finished look.
 */
export const SLIDE_STILL_CSS = '.dc-slide-host *,.dc-slide-host *::before,.dc-slide-host *::after{animation:none!important;transition:none!important}';

/** The same, only for a viewer who asked for reduced motion (presenting, the downloaded player). */
export const SLIDE_REDUCED_CSS = `@media (prefers-reduced-motion:reduce){${SLIDE_STILL_CSS}}`;

/** Whether an element's `class` holds `fragment`. */
export function isFragmentClass(cls: string | undefined): boolean {
  return !!cls && /(^|\s)fragment(\s|$)/.test(cls);
}

/** Every `class="… fragment …"` in a slide's markup marked `visible`, as a still draws it (the finished look). */
export function showFragments(source: string): string {
  return source.replace(/(\sclass\s*=\s*)(["'])([^"']*)\2/gi, (m, pre: string, q: string, cls: string) =>
    isFragmentClass(cls) && !/(^|\s)visible(\s|$)/.test(cls) ? `${pre}${q}${cls} visible${q}` : m,
  );
}

/** A slide's click steps in an HTML deck: fragments grouped by `data-fragment-index` (lowest first), then those without one in document order. */
export function fragmentGroups<T>(items: { el: T; index: number | null }[]): T[][] {
  const indexed = new Map<number, T[]>();
  const plain: T[][] = [];
  for (const it of items) {
    if (it.index === null) plain.push([it.el]);
    else (indexed.get(it.index) ?? indexed.set(it.index, []).get(it.index)!).push(it.el);
  }
  return [...[...indexed.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g), ...plain];
}

/** `data-fragment-index` as a number, or null when absent or not a number. */
export function fragmentIndex(v: string | null | undefined): number | null {
  if (v === null || v === undefined || !/^\s*-?\d+\s*$/.test(v)) return null;
  return Number(v);
}

// ------------------------------------------------------------------ checking deck.css

export interface DeckCssIssue {
  level: 'error' | 'warning' | 'note';
  message: string;
  /** 1-based line of the rule */
  line: number;
}

/** CSS the original Slides type drops on read, and what to write instead. TD draws it, but a Claude Design package and PowerPoint lose it. */
export const DROPPED_PROPS: Record<string, string> = {
  'z-index': 'order the children: later ones paint on top',
  order: 'order the children in the source',
  float: 'use flex or grid',
  columns: 'use flex or grid',
  'column-count': 'use flex or grid',
  'vertical-align': 'use align-items',
  'align-content': 'use align-items',
  'grid-template-areas': 'use grid-template-columns / grid-template-rows and line numbers',
  'grid-area': 'use grid-column / grid-row line numbers',
  'grid-auto-flow': 'use grid-template-columns / grid-template-rows',
  'grid-auto-rows': 'use grid-template-rows',
  'grid-auto-columns': 'use grid-template-columns',
  'clip-path': 'use border-radius with overflow:hidden, or an <svg>',
  mask: 'use border-radius with overflow:hidden, or an <svg>',
  'background-image': 'use an <img> (or one plain gradient in background)',
  'background-size': 'use an <img>',
  'background-position': 'use an <img>',
  'object-position': "use data-crop, a person's crop",
  outline: 'use border',
  'text-indent': '',
  'word-break': 'size the box to its longest word',
  hyphens: 'size the box to its longest word',
  'text-wrap': 'size the box to its longest word',
  'text-overflow': 'size the box',
  '-webkit-line-clamp': 'size the box',
  'writing-mode': 'rotate a pinned <p>',
  'font-feature-settings': 'use font-variant-numeric:tabular-nums',
  'font-variant': 'use font-variant-numeric:tabular-nums',
  'list-style-image': 'use list-style-type',
};

/** Values of kept properties the original drops or changes. */
export function droppedValue(prop: string, value: string): string | null {
  const v = value.trim().toLowerCase();
  if (prop === 'position' && /^(fixed|sticky)$/.test(v)) return `position:${v} becomes absolute`;
  if (prop === 'display' && /^(table|inline-table|table-cell|table-row|contents)$/.test(v)) return `display:${v} is dropped: use flex or grid`;
  if (prop === 'overflow' && /^(auto|scroll|clip)$/.test(v)) return `overflow:${v} becomes hidden`;
  if (prop === 'width' && v === 'fit-content') return 'width:fit-content is dropped: use display:inline-block, or align-self:flex-start in a flex column';
  if (prop === 'background' && /url\(/.test(v)) return 'a url() background is dropped: use an <img>';
  if (prop === 'background' && /conic-gradient/.test(v)) return 'conic-gradient is dropped: one plain gradient, or an <svg>';
  if (/^(width|height|left|top|right|bottom|font-size|padding|gap|margin)$/.test(prop) && /\d(vw|vh|vmin|vmax)\b/.test(v)) return `${prop}: ${value} — the slide is a fixed canvas, use px`;
  return null;
}

interface CssBlock {
  prelude: string;
  body: string;
  line: number;
  /** the at-rules this block sits in, outermost first */
  within: string[];
}

/** Rules of a stylesheet, flat, each with the at-rules around it. Comments and strings are respected well enough for a lint. */
export function cssBlocks(css: string): CssBlock[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const out: CssBlock[] = [];
  const stack: string[] = [];
  let start = 0;
  const lineAt = (i: number) => src.slice(0, i).split('\n').length;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const j = src.indexOf(c, i + 1);
      i = j < 0 ? src.length : j;
      continue;
    }
    if (c === '{') {
      const prelude = src.slice(start, i).trim();
      // a block that holds blocks (an at-rule with rules, @keyframes) is pushed; a rule's body is read to its `}`
      if (/^@(media|supports|container|layer|document|starting-style|keyframes|-webkit-keyframes|scope)\b/i.test(prelude)) {
        stack.push(prelude);
        start = i + 1;
        continue;
      }
      let depth = 1;
      let j = i + 1;
      for (; j < src.length && depth; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}') depth--;
      }
      out.push({ prelude, body: src.slice(i + 1, j - 1), line: lineAt(start + (src.slice(start, i).length - src.slice(start, i).trimStart().length)), within: [...stack] });
      i = j - 1;
      start = j;
      continue;
    }
    if (c === '}') {
      stack.pop();
      start = i + 1;
      continue;
    }
    if (c === ';' && !stack.length) {
      // a statement at-rule (@import …;)
      const stmt = src.slice(start, i).trim();
      if (stmt) out.push({ prelude: stmt, body: '', line: lineAt(i), within: [] });
      start = i + 1;
    }
  }
  return out;
}

/** The declarations of a rule's body. */
export function cssDecls(body: string): { prop: string; value: string }[] {
  const out: { prop: string; value: string }[] = [];
  for (const part of body.split(';')) {
    const k = part.indexOf(':');
    if (k < 0) continue;
    const prop = part.slice(0, k).trim().toLowerCase();
    const value = part.slice(k + 1).trim();
    if (prop) out.push({ prop, value });
  }
  return out;
}

const MAX_DECK_CSS = 100 * 1024;

/**
 * `deck.css` checked against what the original keeps (its `format.md`): `error` is something that
 * never works (an `@import`), `warning` something the original drops or a slide copy loses, `note`
 * a hint. TD draws ordinary CSS, so most of these still look right here; they matter for the Claude
 * Design package, PowerPoint and for slides staying editable.
 */
export function checkDeckCss(css: string): DeckCssIssue[] {
  const out: DeckCssIssue[] = [];
  const add = (level: DeckCssIssue['level'], line: number, message: string) => out.push({ level, line, message });
  if (css.length > MAX_DECK_CSS) add('warning', 1, `deck.css is ${Math.round(css.length / 1024)} KB; keep the shared rules under 100 KB.`);
  for (const b of cssBlocks(css)) {
    const p = b.prelude;
    if (/^@import\b/i.test(p)) {
      add('error', b.line, '@import never loads: fonts go in deck.json "faces", rules in this file.');
      continue;
    }
    if (/^@(supports|container|property)\b/i.test(p)) add('warning', b.line, `${p.split(/\s/)[0]} is dropped by Slides.`);
    if (b.within.some((w) => /prefers-reduced-motion\s*:\s*reduce/i.test(w)) || /prefers-reduced-motion\s*:\s*reduce/i.test(p)) {
      add('warning', b.line, 'Rules under prefers-reduced-motion: reduce never run: a viewer with Reduce Motion gets no animation and sees the plain rule.');
    }
    const inKeyframes = b.within.some((w) => /^@(-webkit-)?keyframes\b/i.test(w));
    if (!inKeyframes && !/^@/.test(p)) {
      if (/#[A-Za-z_-][\w-]*/.test(p.replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"|'[^']*'/g, ''))) {
        add('warning', b.line, `"${p}": style a slide by a class on its <section>, not an #id; a copied slide keeps its classes but gets a new id.`);
      }
      if (/:(hover|focus|focus-within|active)\b/.test(p)) add('note', b.line, `"${p}": nothing on a slide reacts to the pointer.`);
      if (/\[[^\]]+\]|:(is|where|has)\(|::first-(line|letter)/.test(p) && !/\[data-/.test(p)) add('warning', b.line, `"${p}": attribute selectors, :is(), :where(), :has() and ::first-line are dropped by Slides; use classes.`);
      if (/&/.test(p) || /\{/.test(b.body)) add('warning', b.line, `"${p}": nested rules are dropped by Slides; write each rule on its own.`);
    }
    for (const d of cssDecls(b.body)) {
      if (d.prop.startsWith('--')) continue;
      const hint = DROPPED_PROPS[d.prop];
      if (hint !== undefined && !inKeyframes) add('warning', b.line, `${d.prop} is dropped by Slides${hint ? `: ${hint}` : ''}.`);
      const val = droppedValue(d.prop, d.value);
      if (val) add('warning', b.line, `${val}.`);
      if (d.prop === 'transition' && !inKeyframes && !/fragment/.test(p) && !/@starting-style/.test(css)) {
        add('note', b.line, `"${p}": a transition runs only on a fragment or with @starting-style; nothing else changes on a slide.`);
      }
      if (d.prop === 'font-size') {
        const n = /^(\d+(?:\.\d+)?)px$/.exec(d.value);
        if (n && Number(n[1]) < 24 && !inKeyframes) add('note', b.line, `"${p}" font-size ${n[1]}px: nothing on a slide goes under 24px.`);
      }
    }
  }
  return out;
}
