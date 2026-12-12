/**
 * What an exported file is called: the work's own name first, then the page or board it shows,
 * then a variant (a slide number, a size, `@2x`), then the extension — `AgentBoot 架构-Main@2x.png`
 * rather than `Main.png` (`.design/export-image.md` §2). One pure module, so the editor's Export
 * menu, `tingly-design export` and the MCP tool name a file the same way; the names a person sees
 * in their downloads folder and the names written to `renders/` or `--out` therefore agree.
 *
 * Every piece is safe to write on Linux, macOS and Windows: path separators and the characters
 * those systems refuse become `-`, control characters go, trailing dots and spaces are dropped,
 * a device name is kept as an ordinary file, and a long name is cut without splitting a character.
 * Chinese, Japanese and other non-ASCII letters are kept as they are.
 */
import { parseCanvas, type CanvasJson } from './canvas';

/** What no file name may hold on Windows and macOS, plus the separators that would make a folder. */
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;
/** Names Windows keeps for devices; a file may not be called `CON` or `LPT1` there. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** A board's file without the artboard suffix: `Main.dc.html` → `Main`. */
export const boardFileStem = (file: string) => file.replace(/\.dc\.html$/i, '');

/** Cut at `max` characters (not UTF-16 units, so an emoji or a CJK letter is never split) and drop what some systems refuse at either end. */
function clip(s: string, max: number): string {
  const chars = Array.from(s);
  const out = chars.length > max ? chars.slice(0, max).join('') : s;
  // a name may not start with a dot (hidden) or end with a dot or a space (Windows); an edge dash is only
  // what a separator turned into, so it goes too
  return out.replace(/^[-. ]+|[-. ]+$/g, '');
}

/** A piece of a name, or '' when nothing usable is left; the caller picks the fallback. */
function cleanStem(value: string | null | undefined, max: number): string {
  return clip((value ?? '').replace(UNSAFE, '-').replace(/\s+/g, ' ').trim(), max);
}

/**
 * `value` as one piece of a file name, or `fallback` when it is empty or unusable. `max` bounds the
 * piece so a very long title still leaves room for what follows it (a board, a page number, `@2x`).
 */
export function safeFileStem(value: string | null | undefined, fallback: string, max = 80): string {
  const name = cleanStem(value, max);
  if (!name) return cleanStem(fallback, max) || 'file';
  // a device name stays a normal file: `CON` → `_CON`, `CON.png` → `_CON.png`
  return RESERVED.test(name) ? `_${name}` : name;
}

/**
 * A whole export name's stem: each named piece in order, joined by `-`, with unsafe characters
 * removed and the total cut to `max`. Empty pieces (no board title, no variant) are left out.
 */
export function exportStem(parts: (string | null | undefined)[], fallback = 'export', max = 160): string {
  const pieces = parts.map((p) => cleanStem(p, max)).filter(Boolean);
  return clip(pieces.join('-'), max) || safeFileStem('', fallback);
}

/** One page of a work whose file name is being made: its id (or file), its title, and what to fall back on when titles repeat. */
export interface NamedPage {
  id: string;
  name?: string;
  /** The distinguishing piece when two pages share a `name`; the name with the id appended when left out. */
  fallback?: string;
}

/**
 * Each page's own stem, and the pages kept apart when two share a name: `Main`, `Main-2`, or the
 * page's file stem for two boards both titled `Main`. The result is stable (it does not depend on
 * which page is exported first) and unique within the work.
 */
export function pageStems(pages: NamedPage[], fallback = 'page'): Map<string, string> {
  const base = pages.map((p) => ({
    id: p.id,
    fallback: p.fallback,
    stem: cleanStem(p.name, 80) || cleanStem(p.fallback ?? p.id, 80) || fallback,
  }));
  const count = new Map<string, number>();
  for (const p of base) count.set(p.stem.toLowerCase(), (count.get(p.stem.toLowerCase()) ?? 0) + 1);
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const p of base) {
    // pages with the same name are told apart by their file or id, not by the order they export in
    const same = (count.get(p.stem.toLowerCase()) ?? 0) > 1;
    const name = !same ? p.stem : p.fallback !== undefined ? cleanStem(p.fallback, 80) || p.stem : `${p.stem}-${cleanStem(p.id, 40)}`;
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name}-${n}`;
    used.add(candidate.toLowerCase());
    out.set(p.id, candidate);
  }
  return out;
}

/**
 * A canvas's own name in an export: its title, or the project's name when the canvas has none
 * (`parseCanvas` fills an untitled one with a fixed English sentence, which is not a person's name
 * for the work). `.design/export-image.md` §2.
 */
export function canvasExportStem(c: CanvasJson, project: string): string {
  const untitled = parseCanvas(undefined).title;
  return safeFileStem(!c.title || c.title === untitled ? project : c.title, project || 'canvas');
}

/**
 * The file stem of every artboard of a canvas: the canvas's name (`canvasExportStem`), then the
 * artboard's title (or its file name when it has none). Two artboards with the same title are told
 * apart by their file names, so exporting every board of a canvas writes distinct files that still
 * name their board. `.design/export-image.md` §2.
 */
export function canvasBoardStems(c: CanvasJson, project: string): Map<string, string> {
  const work = canvasExportStem(c, project);
  const files = c.order.filter((f) => c.boards[f]);
  const pages = pageStems(files.map((f) => ({ id: f, name: c.boards[f]?.title, fallback: boardFileStem(f) })), 'board');
  return new Map(files.map((f) => [f, exportStem([work, pages.get(f)!])]));
}
