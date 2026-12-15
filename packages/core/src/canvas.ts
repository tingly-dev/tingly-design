/** The canvas index (`canvas.json`) and the shared journal types. */

export interface BoardEntry {
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string;
  page?: string;
  expand?: 'fill';
  is_interactive?: boolean;
  radius?: number;
  /** the layers tree's switches: not drawn / not movable or pickable on the canvas */
  hidden?: boolean;
  locked?: boolean;
  [k: string]: unknown;
}

export type NoteFill = 'gray' | 'red' | 'orange' | 'green' | 'teal' | 'blue' | 'purple' | 'pink';

/** Which part of an image item's own file is shown, normalized to the picture (0..1). */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

export type ShapeKind = 'rect' | 'oval' | 'line' | 'arrow' | 'pen' | 'image';

/** What a link card's artifact is, the icon it shows (`linkKind`); the original's set, `design` our canvas. */
export type LinkCardKind = 'slides' | 'motion' | 'doc' | 'design' | 'dashboard' | 'whiteboard';
export type ArrowHead = 'none' | 'open' | 'filled';

/**
 * Everything on the canvas that isn't an artboard: sticky notes (no kind),
 * sections (`section`, a named area behind artboards), link cards (`link`),
 * titles (`title1`) and shapes. Field names follow the original editor so
 * canvases move between the two.
 */
export interface NoteEntry {
  x: number;
  y: number;
  text?: string;
  kind?: 'title1' | ShapeKind | 'section' | 'link' | string;
  /** shapes: box size (rect/oval/pen/image) */
  h?: number;
  /** line/arrow: the end point */
  x2?: number;
  y2?: number;
  headStart?: ArrowHead;
  headEnd?: ArrowHead;
  /** pen: SVG path in box coordinates */
  d?: string;
  /** image */
  src?: string;
  alt?: string;
  /** section: the name drawn above its top edge (a section has no `text`) */
  name?: string;
  /** link card: the work it opens, `?p=<project>` or an http(s) address, and what kind of work that is */
  href?: string;
  linkKind?: LinkCardKind | string;
  /** image: the part of the file shown, normalized to the picture; absent = the old cover fit over the whole picture */
  crop?: CropRect;
  rotate?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** shape styling: background, border-*, opacity, box-shadow, stroke, stroke-width… */
  css?: Record<string, string>;
  w?: number;
  maxW?: number;
  maxH?: number;
  size?: number | 's' | 'm' | 'l' | 'xl' | 'xxl';
  fill?: NoteFill | 'default';
  color?: NoteFill | 'default';
  bold?: boolean;
  italic?: boolean;
  page?: string;
  /** the layers tree's switches: not drawn / not movable or editable on the canvas */
  hidden?: boolean;
  locked?: boolean;
  [k: string]: unknown;
}

export interface CanvasJson {
  v: number;
  title: string;
  boards: Record<string, BoardEntry>;
  order: string[];
  notes: Record<string, NoteEntry>;
  pages: { id: string; name: string }[];
  launch: { view: 'canvas' | 'focused'; file?: string; page?: string };
  designSystems: unknown[];
  [k: string]: unknown;
}

export const CANVAS_FILE = 'canvas.json';

export const NOTE_SIZES = { s: 14, m: 24, l: 40, xl: 72, xxl: 120 } as const;

export function isShape(n: NoteEntry): boolean {
  return n.kind === 'rect' || n.kind === 'oval' || n.kind === 'line' || n.kind === 'arrow' || n.kind === 'pen' || n.kind === 'image';
}

/** A link card is always drawn at this size, as in the original. */
export const LINK_CARD = { w: 640, h: 112 } as const;

/** Bounding box of any canvas item, in canvas px. */
export function noteBox(n: NoteEntry): { x: number; y: number; w: number; h: number } {
  if (n.kind === 'section') return { x: n.x, y: n.y, w: n.w ?? 0, h: n.h ?? 0 };
  if (n.kind === 'link') return { x: n.x, y: n.y, w: LINK_CARD.w, h: LINK_CARD.h };
  if (n.kind === 'line' || n.kind === 'arrow') {
    const x2 = n.x2 ?? n.x;
    const y2 = n.y2 ?? n.y;
    return { x: Math.min(n.x, x2), y: Math.min(n.y, y2), w: Math.abs(x2 - n.x), h: Math.abs(y2 - n.y) };
  }
  if (isShape(n)) return { x: n.x, y: n.y, w: n.w ?? 0, h: n.h ?? 0 };
  const size = typeof n.size === 'number' ? n.size : n.size ? NOTE_SIZES[n.size as keyof typeof NOTE_SIZES] : n.kind === 'title1' ? 72 : 14;
  const w = n.kind === 'title1' ? Math.min(n.maxW ?? 1600, Math.max(200, (n.text ?? '').length * size * 0.9)) : n.w ?? 240;
  const lines = Math.max(1, (n.text ?? '').split('\n').length);
  return { x: n.x, y: n.y, w, h: Math.min(n.maxH ?? 99999, Math.round(size * 1.45 * lines) + (n.kind === 'title1' ? 0 : 32)) };
}

/**
 * Clamp a crop rectangle to the picture: inside `0..1`, with a usable smallest
 * side. A rectangle already inside is returned as it is.
 */
export function clampCrop(c: CropRect, min = 0.01): CropRect {
  const w = Math.min(1, Math.max(min, c.w));
  const h = Math.min(1, Math.max(min, c.h));
  const x = Math.min(Math.max(0, c.x), 1 - w);
  const y = Math.min(Math.max(0, c.y), 1 - h);
  return { x, y, w, h };
}

/** The part of a picture that `object-fit: cover` shows in a box, as a crop rectangle. */
export function coverCrop(nw: number, nh: number, w: number, h: number): CropRect {
  if (!(nw > 0 && nh > 0 && w > 0 && h > 0)) return { ...FULL_CROP };
  if (nw / nh > w / h) {
    const cw = (w / h) / (nw / nh);
    return { x: (1 - cw) / 2, y: 0, w: cw, h: 1 };
  }
  const ch = (nw / nh) / (w / h);
  return { x: 0, y: (1 - ch) / 2, w: 1, h: ch };
}

/** Whether a crop shows the whole picture (within a small tolerance). */
export function isFullCrop(c: CropRect, eps = 1e-4): boolean {
  return c.x <= eps && c.y <= eps && c.w >= 1 - eps && c.h >= 1 - eps;
}

export function uniqueNoteId(c: CanvasJson, prefix = 'n'): string {
  let i = Object.keys(c.notes).length + 1;
  while (c.notes[prefix + i]) i++;
  return prefix + i;
}

export function parseCanvas(text: string | undefined): CanvasJson {
  let raw: Partial<CanvasJson> = {};
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    raw = {};
  }
  const boards = raw.boards ?? {};
  const order = (raw.order ?? []).filter((f) => boards[f]);
  for (const f of Object.keys(boards)) if (!order.includes(f)) order.push(f);
  return {
    ...raw,
    v: raw.v ?? 3,
    title: raw.title ?? 'Untitled canvas',
    boards,
    order,
    notes: raw.notes ?? {},
    pages: raw.pages ?? [],
    launch: raw.launch ?? { view: 'canvas' },
    designSystems: raw.designSystems ?? [],
  };
}

export function stringifyCanvas(c: CanvasJson): string {
  return JSON.stringify(c, null, 2) + '\n';
}

export function isBoardFile(path: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*\.dc\.html$/.test(path) && !path.includes('..');
}

/** A new, empty artboard file. */
export function newBoardSource(opts: { title: string; w: number; h: number; lang?: string; hint?: string }): string {
  const { title, w, h, lang = 'en', hint = 'Double-click to edit text, or ask AI below to change it.' } = opts;
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<title>${title.replace(/</g, '&lt;')}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0;font-family:system-ui,-apple-system,"PingFang SC","Noto Sans SC",sans-serif;color:#1f2430}
</style>
</helmet>
<div style="width:${w}px;height:${h}px;box-sizing:border-box;padding:48px;display:flex;flex-direction:column;gap:16px;background:#ffffff">
  <h1 style="margin:0;font-size:32px">${title.replace(/</g, '&lt;')}</h1>
  <p style="margin:0;color:#5b6475;font-size:16px">${hint.replace(/</g, '&lt;')}</p>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
class Component extends DCLogic {
  renderVals() {
    return {};
  }
}
</script>
</body>
</html>
`;
}

/** Where a new artboard goes: to the right of the top row. */
export function nextBoardPosition(c: CanvasJson, w: number): { x: number; y: number } {
  const top = Object.values(c.boards).filter((b) => b.y <= 0 + 40);
  if (!top.length) return { x: 0, y: 0 };
  const right = Math.max(...top.map((b) => b.x + b.w));
  void w;
  return { x: right + 80, y: 0 };
}

export function uniqueBoardName(c: CanvasJson, stem: string): string {
  const clean = stem.replace(/[^A-Za-z0-9_-]/g, '') || 'Board';
  const base = /^[A-Za-z0-9_]/.test(clean) ? clean : 'B' + clean;
  let name = `${base}.dc.html`;
  for (let i = 2; c.boards[name]; i++) name = `${base}${i}.dc.html`;
  return name;
}

export type Actor = 'human' | 'jquery' | 'claude' | 'external' | 'undo';

export interface JournalEntry {
  id: string;
  at: string;
  actor: Actor;
  file: string;
  summary: string;
  prompt?: string;
  version?: string;
}

/** Who made a change, as a model reads it in a prompt. The editor shows `app.actor.<actor>` from @dc/i18n. */
export const ACTOR_NAME: Record<Actor, string> = {
  human: 'by hand',
  jquery: 'jQuery',
  claude: 'Claude Code',
  external: 'outside the editor',
  undo: 'undo',
};
