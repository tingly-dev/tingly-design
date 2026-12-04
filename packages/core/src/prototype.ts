import { attr, type DcElement } from './parse';

/**
 * Prototype links: an element that jumps somewhere when the work is presented
 * (`.design/prototype-links.md`). One ordinary attribute, no scripting.
 *
 * `data-goto` holds the target:
 * - a slide id, in a deck (`plan`);
 * - an artboard file, in a canvas (`screens/Home.dc.html`);
 * - an absolute `http:` / `https:` / `mailto:` URL.
 *
 * A legacy `<a href>` on the element is read the same way, so canvases that
 * already hand-wrote links keep working and there is one resolver for both.
 * Only the target is stored; nothing runs at edit time.
 */

/** The schemes a `data-goto` may open. Everything else (`javascript:`, `data:`, `vbscript:`, `file:`…) is refused. */
export const LINK_SCHEMES = ['http:', 'https:', 'mailto:'] as const;

export type LinkKind = 'slides' | 'design';

export type LinkTarget =
  | { kind: 'page'; page: string }
  | { kind: 'url'; url: string }
  | { kind: 'invalid'; reason: 'scheme' | 'missing'; raw: string };

/** A scheme-looking prefix (`http:`, `javascript:`, `mailto:`, `tel:`…), as opposed to a bare page id. */
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** The link an element carries: `data-goto` first, else an `<a>`'s `href`. Empty/whitespace reads as none. */
export function readLinkTarget(el: DcElement): string | null {
  const own = attr(el, 'data-goto');
  if (own !== undefined) return own.trim() || null;
  if (el.tag === 'a') {
    const href = attr(el, 'href');
    if (href !== undefined) return href.trim() || null;
  }
  return null;
}

/** Is this an absolute URL whose scheme may be opened? `mailto:` is allowed; anything else is not. */
export function isSafeLinkUrl(raw: string): boolean {
  try {
    return (LINK_SCHEMES as readonly string[]).includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

/**
 * A page reference written by hand or by the panel, as the key the project
 * uses: relative prefixes and fragments dropped; a slide written as
 * `slides/<id>.html` (or `<id>.html`) becomes its id.
 */
export function normalizePageRef(raw: string, kind: LinkKind): string {
  let v = raw.trim().split('#')[0].trim();
  v = v.replace(/^\.?\//, '');
  if (kind === 'slides') v = v.replace(/^slides\//, '').replace(/\.html$/, '');
  return v;
}

/**
 * Resolve a raw target against the pages a project offers. Returns `null` for
 * no link and for an in-page anchor (`#id`, which scrolls, it does not jump).
 * `baseFile` is the file the link sits in, so a legacy relative `<a href>` in
 * a canvas (`Hero.dc.html` from `screens/Page.dc.html`) still resolves.
 */
export function classifyLink(raw: string | null | undefined, pages: readonly string[], kind: LinkKind, baseFile?: string): LinkTarget | null {
  if (raw == null) return null;
  const v = raw.trim();
  if (!v || v.startsWith('#')) return null;
  if (SCHEME_RE.test(v)) {
    if (isSafeLinkUrl(v)) return { kind: 'url', url: v };
    return { kind: 'invalid', reason: 'scheme', raw: v };
  }
  const page = normalizePageRef(v, kind);
  const candidates: string[] = [page];
  if (kind === 'design') {
    const dir = baseFile && baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/') + 1) : '';
    if (dir) candidates.push(dir + page);
  }
  for (const c of candidates) if (pages.includes(c)) return { kind: 'page', page: c };
  return { kind: 'invalid', reason: 'missing', raw: v };
}
