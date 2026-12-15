import { docLinkTarget, headingSlug, outlineOf, parseDoc, tabOrder } from './docs';

/**
 * A doc as one Markdown file for reading and sharing outside the editor. A tab's source
 * (`tabs/<id>.md`) is written to be edited, so joined as it is it reads badly: every tab keeps
 * its own `# Title`, the doc's title is nowhere, pictures point at `../assets/…` and the
 * editor's `==highlight==` is not Markdown anyone else reads. So:
 *
 *   - the doc's title is the one `#`; each tab is a `##` section (a subtab `###`) and the tab's
 *     own headings move under it, deeper by the same amount (capped at `######`);
 *   - a tab's leading `# Title` is its section heading, not repeated; a tab without one gets its
 *     title from the index. A first tab titled like the doc is its introduction: the title is
 *     the doc's `#` already, so the tab adds no heading of its own;
 *   - local pictures lose the `../` so they resolve from the file's own folder (`assets/x.png`),
 *     and are returned in `images` for the caller to put beside the file;
 *   - `==text==` becomes `<mark>text</mark>`; code spans and fenced blocks are left untouched;
 *   - comments are other people's remarks about the doc, not its text, and are not exported.
 *
 * Nothing is rewritten otherwise: the author's list markers, table padding and line breaks stay.
 */

export interface DocMarkdown {
  markdown: string;
  /** project-relative paths of the local pictures the text points at (`assets/x.png`) */
  images: string[];
}

const LOCAL = /^(?:\.\.\/)?((?:assets|uploads)\/[^)\s"'>]+)/;
/** A fence that opens, also one opening a list item or inside a quote (`- ```bash`, `> ````), never in an indented code block. */
const FENCE = /^(?: {0,3}(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+))* {0,3}(`{3,}|~{3,})/;
/** A fence that closes: at any indent, since a list item's or a quote's closing fence sits at its content's. */
const CLOSE = /^[ \t>]*(`{3,}|~{3,})/;

/** Runs `fn` over the lines outside fenced code blocks, handing it each line's text. */
function mapOutsideCode(source: string, fn: (line: string) => string): string {
  let fence: string | null = null;
  return source
    .split('\n')
    .map((line) => {
      const m = (fence ? CLOSE : FENCE).exec(line);
      if (fence) {
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null;
        return line;
      }
      if (m) {
        fence = m[1];
        return line;
      }
      return fn(line);
    })
    .join('\n');
}

/** Applies `fn` to the parts of a line that are not inline code spans. */
function outsideSpans(line: string, fn: (text: string) => string): string {
  return line
    .split(/(`+[^`]*`+)/)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join('');
}

function shiftHeadings(source: string, by: number): string {
  if (!by) return source;
  return mapOutsideCode(source, (line) => line.replace(/^( {0,3})(#{1,6})(?=\s|$)/, (_m, sp: string, h: string) => sp + '#'.repeat(Math.min(6, h.length + by))));
}

/** The shallowest heading level outside code (7 when there is none). */
function topLevel(source: string): number {
  let top = 7;
  mapOutsideCode(source, (line) => {
    const m = /^ {0,3}(#{1,6})(?=\s|$)/.exec(line);
    if (m) top = Math.min(top, m[1].length);
    return line;
  });
  return top;
}

function tidy(source: string, images: Set<string>): string {
  const take = (src: string) => {
    const m = LOCAL.exec(src);
    if (!m) return src;
    const path = m[1].replace(/[?#].*$/, '');
    // a stray % (`50%off.png`) is the path as written
    let decoded = path;
    try {
      decoded = decodeURI(path);
    } catch {}
    images.add(decoded);
    return src.replace(LOCAL, '$1');
  };
  return mapOutsideCode(source, (line) =>
    outsideSpans(line, (text) =>
      text
        .replace(/(!\[[^\]]*\]\()([^)\s]+)/g, (_m, pre: string, src: string) => pre + take(src))
        .replace(/(<img\b[^>]*?\bsrc=["'])([^"']+)/gi, (_m, pre: string, src: string) => pre + take(src))
        .replace(/==(?=\S)([^=]+?)(?<=\S)==/g, '<mark>$1</mark>'),
    ),
  );
}

/** The first line of a tab if it is its `# Title` (after blank lines): the heading text and what follows it. */
function leadTitle(source: string): { title: string; rest: string } | null {
  // a closing run of # only after a space: `# C#` is titled C#
  const m = /^\s*#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\n|$)/.exec(source);
  return m ? { title: m[1], rest: source.slice(m[0].length) } : null;
}

/**
 * `docSource` is doc.json's text, `tabSource(id)` the text of `tabs/<id>.md`; `only` limits the
 * export to one tab (it is then a section of its own: the tab's title is the `#`).
 */
export function docToMarkdown(docSource: string | undefined, tabSource: (id: string) => string | undefined, only?: string): DocMarkdown {
  const d = parseDoc(docSource);
  const tabs = tabOrder(d).filter((t) => !only || t.id === only);
  const images = new Set<string>();
  const sections: string[] = [];
  const head = (level: number, text: string) => `${'#'.repeat(level)} ${text.replace(/\s+/g, ' ').trim()}`;
  // a first tab that opens with the doc's own title is the doc's introduction, not a section
  const intro = !only && tabs.length && leadTitle(tabSource(tabs[0].id) ?? '')?.title.trim() === d.title.trim() ? tabs[0].id : null;
  if (!only) sections.push(head(1, d.title));

  const anchors = docAnchors(docSource, tabSource, only);
  for (const t of tabs) {
    // where this tab's `#` lands: the doc title is level 1, so tabs are 2 and subtabs 3
    const level = only || t.id === intro ? 1 : t.parent ? 3 : 2;
    const raw = (tabSource(t.id) ?? '').replace(/\r\n?/g, '\n');
    const lead = leadTitle(raw);
    // a link to a heading or a tab of the doc points at that heading of this one file
    const body = relinkDoc(lead ? lead.rest : raw, t.id, anchors);
    // the body's headings sit under the tab's heading: `##` right below it, a stray `#` too
    const shifted = tidy(shiftHeadings(body, topLevel(body) >= 2 ? level - 1 : level), images).replace(/^\n+|\s+$/g, '');
    sections.push([t.id === intro ? '' : head(level, lead ? lead.title : t.title), shifted].filter(Boolean).join('\n\n'));
  }
  return { markdown: sections.filter(Boolean).join('\n\n') + '\n', images: [...images] };
}

/**
 * Where a doc's headings land once its tabs are one page (the Markdown, HTML, PDF and Word exports).
 * A tab links to its own heading with `#slug` and to another tab's with `tab.md#slug` (`docLinkTarget`);
 * joined into one file, those must become anchors of that file, and two tabs may have headings of
 * the same name. So the anchors are GitHub's, counted over the joined file in its order (the doc's
 * title, then each tab's section heading and its own headings), which is what a Markdown viewer gives
 * the exported file and what the HTML and Word exports write.
 */
export interface DocAnchors {
  /** each tab's anchor per heading, in the order `outlineOf` lists the tab's own source (its leading `# Title` included) */
  ids: Record<string, string[]>;
  /** the anchor a link to the tab itself lands on: its section heading */
  tabs: Record<string, string>;
  /** each tab's own slugs per heading (GitHub's, counted in the tab alone), the names its links use */
  local: Record<string, string[]>;
}

export function docAnchors(docSource: string | undefined, tabSource: (id: string) => string | undefined, only?: string): DocAnchors {
  const d = parseDoc(docSource);
  const tabs = tabOrder(d).filter((t) => !only || t.id === only);
  const used = new Map<string, number>();
  const take = (text: string) => {
    const base = headingSlug(text.replace(/\s+/g, ' '));
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };
  const intro = !only && tabs.length && leadTitle(tabSource(tabs[0].id) ?? '')?.title.trim() === d.title.trim() ? tabs[0].id : null;
  const docTitle = only ? '' : take(d.title);
  const out: DocAnchors = { ids: {}, tabs: {}, local: {} };
  for (const t of tabs) {
    const raw = (tabSource(t.id) ?? '').replace(/\r\n?/g, '\n');
    const lead = leadTitle(raw);
    const outline = outlineOf(raw);
    const head = t.id === intro ? docTitle : take(lead ? (outline[0]?.text ?? lead.title) : t.title);
    out.tabs[t.id] = head;
    out.ids[t.id] = outline.map((h, i) => (lead && i === 0 ? head : take(h.text)));
    const seen = new Map<string, number>();
    out.local[t.id] = outline.map((h) => {
      const base = headingSlug(h.text);
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return n ? `${base}-${n}` : base;
    });
  }
  return out;
}

/** The `#anchor` a link in tab `from` lands on in the joined file, or null when it points outside the doc or at something not in this export. */
export function docAnchorOf(anchors: DocAnchors, from: string, href: string): string | null {
  const target = docLinkTarget(href);
  if (!target) return null;
  const tab = target.tab ?? from;
  if (!anchors.ids[tab]) return null;
  if (!target.slug) return target.tab ? `#${anchors.tabs[tab]}` : null;
  const i = anchors.local[tab].indexOf(target.slug);
  return i < 0 ? null : `#${anchors.ids[tab][i]}`;
}

/** A tab's Markdown with every link into the doc pointing at its anchor in the joined file (code left alone; a link to nothing in the export stays as written). */
export function relinkDoc(source: string, from: string, anchors: DocAnchors): string {
  return mapOutsideCode(source, (line) =>
    outsideSpans(line, (text) =>
      text.replace(/(?<!!)(\[[^\]]*\]\()(<[^>\n]+>|[^)\s]+)/g, (all, pre: string, href: string) => {
        const to = docAnchorOf(anchors, from, href.replace(/^<|>$/g, ''));
        return to ? pre + to : all;
      }),
    ),
  );
}

/**
 * The doc (or one tab) as an article, for a platform that has a title field of its own (the WeChat Official
 * Account): the tabs' own text in their order, exactly as the editor shows it, one divider between tabs. Nothing
 * else is added (no doc title above, no tab title that is not in the text) and no heading is re-levelled; only the pictures' paths are made
 * to stand on their own and `==x==` is written as `<mark>`, as in the Markdown export.
 */
export function docToArticle(docSource: string | undefined, tabSource: (id: string) => string | undefined, only?: string): DocMarkdown {
  const tabs = tabOrder(parseDoc(docSource)).filter((t) => !only || t.id === only);
  const images = new Set<string>();
  const parts = tabs.map((t) => tidy((tabSource(t.id) ?? '').replace(/\r\n?/g, '\n'), images).replace(/^\n+|\s+$/g, ''));
  return { markdown: parts.filter(Boolean).join('\n\n---\n\n') + '\n', images: [...images] };
}

/** What a Markdown file from elsewhere needs to be a tab: `<mark>x</mark>` is the editor's `==x==` (the inverse of the export; code is left alone). */
export function markdownToTab(source: string): string {
  return mapOutsideCode(source, (line) => outsideSpans(line, (text) => text.replace(/<mark>([^<\n]+?)<\/mark>/gi, '==$1==')));
}

/**
 * A picture's Markdown title is its caption (`![alt](x.png "the caption")`): an HTML paragraph that holds
 * nothing but such a picture becomes a figure, with the picture and the caption underneath, and the
 * title attribute (the browser's tooltip, now a duplicate) is dropped. The `alt` attribute stays. A
 * paragraph that holds other words too is left alone, as is every picture without a caption.
 */
export function captionsAsFigures(html: string): string {
  return html.replace(/<p>\s*(<img\b[^>]*?\stitle="([^"]*)"[^>]*>)\s*<\/p>/g, (all, img: string, caption: string) =>
    caption ? `<figure>${img.replace(/\s+title="[^"]*"/, '')}<figcaption>${caption}</figcaption></figure>` : all,
  );
}
