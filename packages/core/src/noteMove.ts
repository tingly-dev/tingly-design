import { NOTE_SIZES, type NoteEntry } from './canvas';
import { MOVE_MARK } from './elementMove';

/**
 * A canvas-level item (a sticky note, title, shape, line, arrow, pen or picture in
 * `canvas.json`) written as one artboard element (`packages/sandbox` markup).
 *
 * Dragging such an item onto an artboard carries it into the `.dc.html` file at the
 * page position it was dropped at (`.design/element-move.md` §11): the caller turns
 * its page point into a point inside the target root's padding box and passes it as
 * `placement`. The conversion mirrors how the canvas draws the item (`Item.tsx`),
 * with the fixed content colours written out (an artboard has no editor CSS
 * variables). Nothing is read from the DOM, so it runs in core and in tests.
 */

export interface NotePlacement {
  /** from the target root's padding box, in target-artboard px */
  left: number;
  top: number;
}

export interface NoteHtmlOptions {
  /** the marker `insertElements` uses to find what was inserted; never written to a file */
  mark?: string;
  /** a stable id for the arrow marker (`<marker>`) when several arrows share an artboard */
  id?: string;
}

/** The sticky-note fills, matching the editor's `--note-*` token values. */
const FILLS: Record<string, string> = {
  default: '#fbefa2',
  gray: '#e8e8e5',
  red: '#fbd9d6',
  orange: '#fde0c2',
  green: '#d3efdb',
  teal: '#cdece9',
  blue: '#d8e4fc',
  purple: '#e6dcfb',
  pink: '#fbdbe9',
};

/** Note text colours, matching the editor's `TEXT_COLORS`. */
const TEXT: Record<string, string> = {
  default: '#2a2924',
  gray: '#5f5e59',
  red: '#b42318',
  orange: '#b54708',
  green: '#1f7a43',
  teal: '#0e7c7b',
  blue: '#1f55c4',
  purple: '#6d4fd8',
  pink: '#b4236c',
};

/** The editor draws these as its theme's ink; an artboard is its own page, so write the near-black. */
const INKS = new Set(['#1d1d1b', '#2a2924', '#000', '#000000', 'black']);
const inkOf = (c: string | undefined): string => (!c || INKS.has(c.trim().toLowerCase()) ? '#1d1d1b' : c);

const PAGE_INK = '#1e293b';

function px(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return `${Math.round(n * 10) / 10}px`;
}

/** Text content: tags could not survive as text. */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Attribute values: quotes and ampersands too. */
function escAttr(s: string): string {
  return esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function styleOf(map: Record<string, string | number | undefined>): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(map)) {
    if (v === undefined || v === '') continue;
    out.push(`${k}:${v}`);
  }
  return out.join(';');
}

function sizeOf(note: NoteEntry): number {
  if (typeof note.size === 'number') return note.size;
  if (typeof note.size === 'string' && note.size in NOTE_SIZES) return NOTE_SIZES[note.size as keyof typeof NOTE_SIZES];
  return note.kind === 'title1' ? 72 : 14;
}

/** A shape's own css (background, border, shadow…) with the pen/line stroke kept out of it, and its transform. */
function shapeCss(note: NoteEntry): Record<string, string> {
  const css: Record<string, string> = { ...(note.css ?? {}) };
  delete css.stroke;
  delete css['stroke-width'];
  const transform = [note.rotate ? `rotate(${note.rotate}deg)` : '', note.flipX ? 'scaleX(-1)' : '', note.flipY ? 'scaleY(-1)' : ''].filter(Boolean).join(' ');
  if (transform) css.transform = transform;
  return css;
}

function arrowMarker(id: string, kind: string | undefined, stroke: string, width: number): string {
  if (!kind || kind === 'none') return '';
  return kind === 'open'
    ? `<marker id="${escAttr(id)}" orient="auto-start-reverse" markerWidth="10" markerHeight="10" refX="8" refY="5" markerUnits="userSpaceOnUse" overflow="visible"><path d="M1 1 L8 5 L1 9" fill="none" stroke="${escAttr(stroke)}" stroke-width="${width}"/></marker>`
    : `<marker id="${escAttr(id)}" orient="auto-start-reverse" markerWidth="10" markerHeight="10" refX="8" refY="5" markerUnits="userSpaceOnUse" overflow="visible"><path d="M0 0 L10 5 L0 10 Z" fill="${escAttr(stroke)}"/></marker>`;
}

/** One canvas item as artboard markup at `placement` (inside the target root's padding box). */
export function noteElementHtml(note: NoteEntry, placement: NotePlacement, options: NoteHtmlOptions = {}): string {
  const mark = options.mark === undefined ? '' : ` ${MOVE_MARK}="${escAttr(options.mark)}"`;
  const text = note.text ?? '';
  const base = { position: 'absolute', left: px(placement.left), top: px(placement.top), margin: '0' };
  const kind = note.kind;

  if (kind === 'line' || kind === 'arrow') {
    const x2 = note.x2 ?? note.x;
    const y2 = note.y2 ?? note.y;
    const w = Math.max(1, Math.abs(x2 - note.x));
    const h = Math.max(1, Math.abs(y2 - note.y));
    const stroke = inkOf(note.css?.stroke);
    const width = Number(note.css?.['stroke-width'] ?? 2);
    const key = options.id ?? `${note.x}-${note.y}-${x2}-${y2}`.replace(/\./g, '_');
    const start = note.headStart ?? 'none';
    const end = kind === 'arrow' ? note.headEnd ?? 'filled' : 'none';
    const defs = `${arrowMarker(`hs-${key}`, start, stroke, width)}${arrowMarker(`he-${key}`, end, stroke, width)}`;
    return (
      `<svg${mark} style="${styleOf({ ...base, width: px(w), height: px(h), overflow: 'visible' })}" width="${w}" height="${h}">` +
      (defs ? `<defs>${defs}</defs>` : '') +
      `<line x1="0" y1="0" x2="${x2 - note.x}" y2="${y2 - note.y}" stroke="${escAttr(stroke)}" stroke-width="${width}" stroke-linecap="round"` +
      (start === 'none' ? '' : ` marker-start="url(#hs-${escAttr(key)})"`) +
      (end === 'none' ? '' : ` marker-end="url(#he-${escAttr(key)})"`) +
      `/></svg>`
    );
  }

  if (kind === 'pen') {
    const w = Math.max(1, note.w ?? 1);
    const h = Math.max(1, note.h ?? 1);
    const stroke = inkOf(note.css?.stroke);
    const width = Number(note.css?.['stroke-width'] ?? 3);
    return (
      `<svg${mark} style="${styleOf({ ...base, ...shapeCss(note), width: px(w), height: px(h) })}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<path d="${escAttr(note.d ?? '')}" fill="none" stroke="${escAttr(stroke)}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/></svg>`
    );
  }

  if (kind === 'image') {
    const w = Math.max(1, note.w ?? 1);
    const h = Math.max(1, note.h ?? 1);
    const src = escAttr(note.src ?? '');
    const alt = escAttr(note.alt ?? '');
    const crop = note.crop && note.crop.w > 0 && note.crop.h > 0 ? note.crop : null;
    if (crop) {
      const css = { ...shapeCss(note), width: px(w), height: px(h), 'border-radius': note.css?.['border-radius'] ?? undefined };
      const inner = {
        position: 'absolute',
        left: `${(-crop.x / crop.w) * 100}%`,
        top: `${(-crop.y / crop.h) * 100}%`,
        width: `${100 / crop.w}%`,
        height: `${100 / crop.h}%`,
        'object-fit': 'fill',
        display: 'block',
        'max-width': 'none',
      };
      return (
        `<div${mark} style="${styleOf({ ...base, 'box-sizing': 'border-box', overflow: 'hidden', ...css })}">` +
        `<img src="${src}" alt="${alt}" draggable="false" style="${styleOf(inner)}"/></div>`
      );
    }
    const fit = note.css?.['object-fit'] ?? 'cover';
    return `<img${mark} src="${src}" alt="${alt}" draggable="false" style="${styleOf({ ...base, ...shapeCss(note), width: px(w), height: px(h), 'object-fit': fit, display: 'block', 'box-sizing': 'border-box' })}"/>`;
  }

  if (kind === 'rect' || kind === 'oval') {
    const w = Math.max(0, note.w ?? 0);
    const h = Math.max(0, note.h ?? 0);
    return `<div${mark} style="${styleOf({ ...base, ...shapeCss(note), width: px(w), height: px(h), 'box-sizing': 'border-box', ...(kind === 'oval' ? { 'border-radius': '50%' } : {}) })}"></div>`;
  }

  if (kind === 'title1') {
    const color = note.color && note.color !== 'default' ? TEXT[note.color] ?? PAGE_INK : PAGE_INK;
    return `<div${mark} style="${styleOf({
      ...base,
      width: 'max-content',
      'max-width': note.maxW === undefined ? undefined : px(note.maxW),
      'font-size': px(sizeOf(note)),
      'line-height': '1.12',
      'letter-spacing': '-0.01em',
      'font-weight': note.bold === false ? 400 : 700,
      'font-style': note.italic ? 'italic' : undefined,
      color,
      'white-space': 'pre-wrap',
      'word-break': 'break-word',
    })}">${esc(text)}</div>`;
  }

  // a sticky note (any kind that is not one of the shapes above)
  const w = note.w ?? 240;
  return `<div${mark} style="${styleOf({
    ...base,
    width: px(w),
    'max-height': px(note.maxH ?? Math.round(w * (4 / 3))),
    'min-height': '40px',
    padding: '12px 14px',
    'border-radius': '3px',
    'box-shadow': '0 1px 2px rgba(29,29,27,0.12)',
    'white-space': 'pre-wrap',
    'word-break': 'break-word',
    'line-height': '1.45',
    overflow: 'auto',
    'box-sizing': 'border-box',
    background: FILLS[note.fill ?? 'default'] ?? FILLS.default,
    color: TEXT[note.color ?? 'default'] ?? TEXT.default,
    'font-size': px(sizeOf(note)),
    'font-weight': note.bold ? 700 : undefined,
    'font-style': note.italic ? 'italic' : undefined,
  })}">${esc(text)}</div>`;
}
