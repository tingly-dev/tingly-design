import type { CanvasJson } from './canvas';
import { bakedBoardHtml } from './crossKind';
import { escapeMarkdownText, markupBlocks } from './slidesMarkdown';

/**
 * A canvas's artboards as Markdown for reading and pasting (.design/copy-markdown.md): each artboard
 * is a heading with its name, and under it the text the artboard shows, in source order — headings,
 * paragraphs, lists, tables and pictures — with the template filled from its defaults and every row
 * of a list written out. Shapes, icons and embeds say nothing in text and are left out, and so are
 * the canvas-level items (sticky notes, shapes), which are the designer's notes, not the work.
 */

export interface CanvasMarkdownOptions {
  /** one artboard (its file) instead of the whole canvas */
  only?: string;
  /** the canvas's name when its index has no title */
  fallbackTitle?: string;
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The name an artboard is shown by: its title, else its file without `.dc.html`. */
function boardName(c: CanvasJson, file: string): string {
  return norm(c.boards[file]?.title ?? '') || file.replace(/\.dc\.html$/, '');
}

/** One artboard's text as Markdown blocks, its own headings one level under `level`. */
function boardBlocks(source: string | undefined, level: number): string[] {
  return source ? markupBlocks(bakedBoardHtml(source), Math.min(6, level + 1)) : [];
}

/**
 * `source` reads an artboard's file. Hidden artboards are left out of the whole canvas (one asked for by name
 * still reads). With more than one page holding artboards, each page is a heading of its own.
 */
export function canvasToMarkdown(c: CanvasJson, source: (file: string) => string | undefined, opts: CanvasMarkdownOptions = {}): string {
  if (opts.only) {
    const out = [`# ${escapeMarkdownText(boardName(c, opts.only))}`, ...boardBlocks(source(opts.only), 1)];
    return out.join('\n\n') + '\n';
  }
  const files = c.order.filter((f) => c.boards[f] && !c.boards[f].hidden);
  const pageOf = (f: string) => c.boards[f].page || c.pages[0]?.id || '';
  const pages = [...new Set(files.map(pageOf))];
  // pages in the canvas's own order; a page id the index no longer lists keeps its place at the end
  const known = c.pages.map((p) => p.id);
  pages.sort((a, b) => (known.indexOf(a) + 1 || Infinity) - (known.indexOf(b) + 1 || Infinity));
  const paged = pages.length > 1;
  const level = paged ? 3 : 2;
  const out: string[] = [];
  const title = norm(c.title || opts.fallbackTitle || '');
  if (title) out.push(`# ${escapeMarkdownText(title)}`);
  for (const page of pages) {
    if (paged) out.push(`## ${escapeMarkdownText(norm(c.pages.find((p) => p.id === page)?.name ?? '') || page)}`);
    for (const f of files.filter((x) => pageOf(x) === page)) out.push(`${'#'.repeat(level)} ${escapeMarkdownText(boardName(c, f))}`, ...boardBlocks(source(f), level));
  }
  return out.length ? out.join('\n\n') + '\n' : '';
}
