/**
 * A page link: an address that opens a project at one page, the same in every kind
 * (.design/page-links.md). `?p=<project>&at=<file>` names the page by the file that holds it, the
 * word every kind already shares: a canvas artboard (`hero.dc.html`), a slide (`slides/s3.html`), a
 * doc tab (`tabs/notes.md`, with `#<heading anchor>` for a heading), a motion scene
 * (`scenes/intro.html`), a dashboard's data source (`datasets/sales.json`) or its page. Claude Code
 * writes and reads files, so it can name a page without learning a scheme per kind, and the editor
 * shows the file the way it already shows one a run changed.
 */

/** The address key that carries the page's file. */
export const PAGE_AT = 'at';

export interface PageLink {
  project: string;
  /** the page's file, project-relative; null for the project as a whole */
  at: string | null;
  /** a place inside the page (a doc heading's anchor), without the `#` */
  anchor: string | null;
}

/** A path that may name a page: relative, no `..`, no scheme, no leading slash. */
export function isPagePath(file: string): boolean {
  return !!file && file.length <= 512 && !/^[\\/]|^[a-z][a-z0-9+.-]*:|(^|[\\/])\.\.([\\/]|$)|[\0-\x1f]/i.test(file);
}

/** The address of a page, relative to the editor (`?p=deck&at=slides%2Fs3.html`). */
export function pageHref(project: string, file?: string | null, anchor?: string | null): string {
  const q = new URLSearchParams({ p: project });
  if (file && isPagePath(file)) q.set(PAGE_AT, file);
  return `?${q}${anchor ? `#${encodeURIComponent(anchor)}` : ''}`;
}

/**
 * Reads a page link written relative to the editor (`?p=…`, what `pageHref` gives and what Claude Code
 * is told to write). Null for anything else: a web address, a file path, a link with no project.
 */
export function readPageHref(href: string): PageLink | null {
  const m = /^\?([^#]*)(?:#(.*))?$/.exec(href.trim());
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const project = q.get('p');
  if (!project) return null;
  const at = q.get(PAGE_AT);
  let anchor: string | null = m[2] || null;
  if (anchor) {
    try {
      anchor = decodeURIComponent(anchor);
    } catch {
      // a stray % is the anchor as written
    }
  }
  return { project, at: at && isPagePath(at) ? at : null, anchor };
}
