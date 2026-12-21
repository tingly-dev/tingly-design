/**
 * A Markdown file opened where it lives, outside any project (`.design/standalone-markdown.md`): the
 * pure rules the server and the editor share. Which names are Markdown, the front matter the editor
 * keeps aside and writes back unchanged, and which picture addresses a file may reach beside it.
 */

/** The project a Markdown file opened on its own is shown as: `md-` and a random id the server keeps (`store/fileDocs.ts`). */
export const FILE_DOC_PROJECT = /^md-[A-Za-z0-9_-]{24}$/;
export const isFileDocProject = (name: string): boolean => FILE_DOC_PROJECT.test(name);

const MARKDOWN = /\.(md|markdown|mdown|mkd|mkdn)$/i;

/** A path naming a Markdown file by its extension. */
export function isMarkdownPath(path: string): boolean {
  return MARKDOWN.test(path);
}

const FRONT = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/;

/**
 * YAML front matter at the very top (`---` … `---`), which the rich editor would otherwise read as a
 * rule and a paragraph: kept aside as written and put back on save by `joinFrontMatter`.
 */
export function splitFrontMatter(text: string): { front: string; body: string } {
  const m = FRONT.exec(text);
  if (!m) return { front: '', body: text };
  return { front: m[0], body: text.slice(m[0].length) };
}

export function joinFrontMatter(front: string, body: string): string {
  return front + body;
}

/**
 * The path, inside the Markdown file's own folder, a picture address written in the file reaches, or
 * null when it reaches anywhere else: another scheme, an absolute or drive path, a backslash, a NUL,
 * or a `..` that climbs above the folder (after percent-decoding, so `%2e%2e` counts). Query and
 * fragment are dropped. Symbolic links are the server's to check against the disk.
 */
export function relativeAssetPath(src: string): string | null {
  const bare = src.replace(/[?#].*$/, '');
  if (!bare) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(bare);
  } catch {
    return null;
  }
  if (!decoded || /[\0\\]/.test(decoded) || decoded.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(decoded)) return null;
  const parts: string[] = [];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

const ASSET_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

/** The type a picture beside a Markdown file is served as, or null for every other file (only pictures are served). */
export function assetTypeOf(path: string): string | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();
  return (ext && ASSET_TYPES[ext]) || null;
}

/** A picture address the editor draws as written: on the web, inline, or a blob. Everything else is relative to the file. */
export function isAbsoluteAsset(src: string): boolean {
  return /^(https?:|data:|blob:)/i.test(src);
}
