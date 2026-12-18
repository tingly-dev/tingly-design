import { toCanvas } from 'html-to-image';

export interface RasterOptions {
  /** CSS pixels of the box to draw; defaults to the node's own size. */
  width?: number;
  height?: number;
  /** Output pixels per CSS pixel. */
  pixelRatio?: number;
  /** @font-face CSS with fonts as data: URLs, built once (see `fontCss`) so frames don't fetch them again. */
  fontEmbedCSS?: string;
  backgroundColor?: string;
  /** Let html-to-image read the page's own stylesheets and inline the fonts they name (for a one-off picture of a live page; frames use `fontEmbedCSS`). */
  embedFonts?: boolean;
  /** Styles forced on the root of the picture (a `margin: auto` is copied as the pixels it resolved to, so a node laid out in a wider page needs `margin: '0'`). */
  style?: Partial<CSSStyleDeclaration>;
  /** Return false to leave a node out of the picture. */
  filter?: (node: Node) => boolean;
}

/** A picture of a DOM tree on a canvas: the tree goes into an SVG foreignObject, which the browser draws. */
export function rasterize(node: HTMLElement, o: RasterOptions = {}): Promise<HTMLCanvasElement> {
  return toCanvas(node, {
    width: o.width,
    height: o.height,
    pixelRatio: o.pixelRatio ?? 1,
    fontEmbedCSS: o.fontEmbedCSS ?? '',
    skipFonts: !o.embedFonts && o.fontEmbedCSS === undefined,
    filter: o.filter,
    style: o.style as Record<string, string> | undefined,
    backgroundColor: o.backgroundColor,
    cacheBust: false,
  });
}

/** A canvas as a PNG file. */
export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the picture could not be encoded'))), 'image/png'));
}

const FONT_MIME: Record<string, string> = { woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', ttc: 'font/collection' };

async function toDataUrl(url: string): Promise<string | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const b = await r.blob();
    const ext = url.split(/[?#]/)[0].split('.').pop()?.toLowerCase() ?? '';
    const type = b.type && b.type !== 'application/octet-stream' ? b.type : FONT_MIME[ext] ?? 'font/woff2';
    const buf = new Uint8Array(await b.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(s)}`;
  } catch {
    return null;
  }
}

/** The characters of `text` as code points, for matching a face's unicode-range. */
function inRange(range: string | undefined, points: Set<number>): boolean {
  if (!range) return true;
  for (const part of range.split(',')) {
    const m = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part.trim());
    if (!m) continue;
    let lo: number;
    let hi: number;
    if (m[1].includes('?')) {
      lo = parseInt(m[1].replace(/\?/g, '0'), 16);
      hi = parseInt(m[1].replace(/\?/g, 'F'), 16);
    } else {
      lo = parseInt(m[1], 16);
      hi = m[2] ? parseInt(m[2], 16) : lo;
    }
    for (const p of points) if (p >= lo && p <= hi) return true;
  }
  return false;
}

const GOOGLE = /^https:\/\/fonts\.googleapis\.com\/css2?\?/;
/** Characters per `text=` request: Google Fonts sends the whole font, not a cut of it, once the URL passes about 8 KB (some 900 CJK characters). */
const PER_SHEET = 300;

async function sheet(href: string): Promise<string | null> {
  try {
    const r = await fetch(href);
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}

/**
 * A Google Fonts sheet cut to the characters in `points` (`text=`): each face is a font of just those
 * glyphs, a few KB, where the unicode-range slices of a CJK family are tens of KB each and a page of text
 * needs dozens of them in every weight. Every face in the answer names its characters in its own
 * unicode-range, so the cuts of a long text, asked for a few hundred characters at a time, add up.
 */
async function cutSheet(href: string, points: Set<number>): Promise<string | null> {
  const chars = [...points].map((p) => String.fromCodePoint(p));
  const parts: string[] = [];
  for (let i = 0; i < chars.length; i += PER_SHEET) {
    const css = await sheet(`${href}&text=${encodeURIComponent(chars.slice(i, i + PER_SHEET).join(''))}`);
    if (css === null) return null;
    parts.push(css);
  }
  return parts.join('\n');
}

/**
 * Where a picture's fonts come from: a stylesheet's URL, one font file of a family, or a style block's own
 * `@font-face` rules (descriptors kept) with the address their relative files resolve against.
 */
export type FontSource = string | { family: string; url: string } | { css: string; base: string };

/** `url` against `base`; a base's query (`?v=3`, a cache buster) is not part of the folder. Null when it cannot be read. */
function against(url: string, base: string): string | null {
  try {
    return new URL(url.replace(/&amp;/g, '&'), base.split('?')[0] || undefined).href;
  } catch {
    return null;
  }
}

/**
 * The web fonts a piece of markup names, as `fontCss` takes them: every `<link rel="stylesheet">`, every
 * sheet a `<style>` block `@import`s, and the `@font-face` rules the blocks declare themselves, relative
 * addresses read against `base` (where the page's files are served). It reads the text, not a live
 * document, so it serves a page drawn in a sandboxed frame the editor cannot look into: an artboard's
 * `<helmet>` as well as a page of its own (`htmlToPng`).
 */
export function fontSources(markup: string, base: string): FontSource[] {
  const sheets: string[] = [];
  const faces: string[] = [];
  const add = (url: string | undefined) => {
    const href = url ? against(url.trim(), base) : null;
    if (href && !sheets.includes(href)) sheets.push(href);
  };
  for (const [tag] of markup.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel\s*=\s*["']?stylesheet\b/i.test(tag)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    add(href?.[1] ?? href?.[2] ?? href?.[3]);
  }
  for (const [, css] of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const m of css.matchAll(/@import\s+(?:url\(\s*(["']?)([^"')]+)\1\s*\)|(["'])([^"']+)\3)/gi)) add(m[2] ?? m[4]);
    for (const [face] of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) faces.push(face);
  }
  return faces.length ? [...sheets, { css: faces.join('\n'), base }] : sheets;
}

/**
 * `fontEmbedCSS` for web fonts named by stylesheet URLs (Google Fonts and the
 * like): each sheet is fetched, and each @font-face whose unicode-range covers
 * a character of `text` gets its file inlined as a data: URL; a Google Fonts
 * sheet is asked for a font of just those characters. A picture drawn
 * from a foreignObject cannot load a font from the network, so without this it
 * is set in the fallback face. Run it where the network is reachable (the
 * editor, not a sandboxed frame), once per export.
 */
export async function fontCss(sources: FontSource[], text = ''): Promise<string> {
  const points = new Set(Array.from(text, (c) => c.codePointAt(0)!));
  points.add(0x20);
  const out: string[] = [];
  const here = typeof location !== 'undefined' ? location.href : undefined;
  for (const source of sources) {
    let href: string;
    let css: string;
    if (typeof source === 'string') {
      href = new URL(source, here).href;
      const cut = text && GOOGLE.test(href) ? await cutSheet(href, points) : null;
      const whole = cut ?? (await sheet(href));
      if (whole === null) continue;
      css = whole;
    } else if ('css' in source) {
      href = new URL(source.base.split('?')[0] || '.', here).href;
      css = source.css;
    } else {
      href = new URL(source.url, here).href;
      css = `@font-face{font-family:"${source.family.replace(/["\\]/g, '')}";src:url("${href}")}`;
    }
    for (const m of css.matchAll(/@font-face\s*\{[^}]*\}/g)) {
      let rule = m[0];
      if (!inRange(/unicode-range:\s*([^;]+);/.exec(rule)?.[1], points)) continue;
      const urls = [...rule.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((u) => u[1]).filter((u) => !u.startsWith('data:'));
      for (const u of new Set(urls)) {
        const d = await toDataUrl(new URL(u, href).href);
        if (d) rule = rule.split(u).join(d);
      }
      out.push(rule);
    }
  }
  return out.join('\n');
}

/**
 * A page for a machine that may have no network: every `<link rel="stylesheet">` to a hosted sheet gets
 * its faces written into the page, inlined by `fontCss` and cut to the characters in `text`. A Google
 * Fonts sheet holds nothing but faces, so its link is replaced; any other sheet keeps its link (its
 * other rules stay) with the faces added after it. Run where the fonts are reachable or cached (the
 * editor's browser), so the server's Chrome that prints the page needs nothing from the network. A
 * sheet that cannot be fetched stays a link, as it was.
 */
export async function inlineFontLinks(html: string, text: string, css: (href: string, text: string) => Promise<string> = (h, t) => fontCss([h], t)): Promise<string> {
  const out: string[] = [];
  let at = 0;
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const url = (href?.[1] ?? href?.[2] ?? '').replace(/&amp;/g, '&');
    if (!/\brel\s*=\s*["']?stylesheet/i.test(tag) || !/^https?:\/\//i.test(url)) continue;
    const faces = await css(url, text).catch(() => '');
    if (!faces) continue;
    const style = `<style>${faces.replace(/<\/(style)/gi, '<\\/$1')}</style>`;
    out.push(html.slice(at, m.index!), GOOGLE.test(url) ? style : tag + style);
    at = m.index! + tag.length;
  }
  return out.length ? out.join('') + html.slice(at) : html;
}
