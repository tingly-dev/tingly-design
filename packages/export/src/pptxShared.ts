/** The drawing types and small byte helpers shared by the PPTX writer, its normalizer and its theme.

These were declared in `pptx.ts`, which imports the normalizer and re-exports the theme; keeping the types in a
file both of them can import without a back edge breaks the writer ↔ normalizer/theme cycle. */

/** Resolved drawing data only: no HTML, CSS, URLs, original OOXML, or implicit rasterization.
 * Geometry/font sizes are pixels. Every unit uses widthIn / widthPx (including fonts).
 * Colours are concrete six-digit RGB without '#'. Object array order is paint order.
 */
export interface PptxDeck {
  title: string;
  widthPx: number;
  heightPx: number;
  widthIn: number;
  slides: PptxSlide[];
  assets?: Record<string, PptxAsset>;
  /** PowerPoint sections in order: each names how many slides it holds, together every slide. */
  sections?: PptxSection[];
  /** The theme the package declares (its colour and font schemes); objects still carry their own values. */
  theme?: PptxTheme;
}
export interface PptxSection { name: string; slides: number }
export type PptxThemeColor = 'dk1' | 'lt1' | 'dk2' | 'lt2' | 'accent1' | 'accent2' | 'accent3' | 'accent4' | 'accent5' | 'accent6' | 'hlink' | 'folHlink';
export interface PptxTheme { headingFont?: string; bodyFont?: string; colors?: Partial<Record<PptxThemeColor, string>> }
export interface PptxSlide { background?: string; notes?: string; objects: PptxObject[] }
/** PNG/JPEG header dimensions must match the supplied dimensions; no image decoding occurs here.
 * An SVG asset carries its rendered PNG stand-in (`fallback`): readers without SVG support (and
 * previews) show it, PowerPoint shows the SVG itself. */
export interface PptxAsset { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' | 'image/svg+xml'; widthPx: number; heightPx: number; fallback?: Uint8Array }
/** `opacity` 0..1 (1 when absent); `charSpacingPx` is extra space after each character, like CSS letter-spacing. */
export interface PptxTextStyle { fontFace: string; fontSizePx: number; color?: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; charSpacingPx?: number; opacity?: number }
/** `breakBefore` starts the run on a new line of the same paragraph (a `<br>`); `href` links it (http, https or mailto). */
export interface PptxRun { text: string; style?: Partial<PptxTextStyle>; breakBefore?: boolean; href?: string }
/** A paragraph's own bullet or number, drawn by PowerPoint at the paragraph's left edge with its text `indentPx` in. */
export type PptxBullet = { type: 'char'; char: string } | { type: 'number'; style: PptxNumberStyle; startAt: number };
export type PptxNumberStyle = 'arabicPeriod' | 'alphaLcPeriod' | 'alphaUcPeriod' | 'romanLcPeriod' | 'romanUcPeriod';
/** Spacing in pixels: before and after the paragraph, and its line height (single spacing when absent). */
export interface PptxParagraph { runs: PptxRun[]; align?: 'left' | 'center' | 'right' | 'justify'; spaceBeforePx?: number; spaceAfterPx?: number; lineHeightPx?: number; bullet?: PptxBullet; indentPx?: number }
export interface PptxBox { x: number; y: number; width: number; height: number; rotation?: number }
/** `wrap: false` keeps each paragraph on one line however the reader's fonts measure it (a line already broken by the browser).
 * `role: 'title'` puts it in the slide's title placeholder (one per slide); any other text is a text box. `name` is the
 * object's name in PowerPoint's selection pane. */
export interface PptxText extends PptxBox { type: 'text'; paragraphs: PptxParagraph[]; style: PptxTextStyle; verticalAlign?: 'top' | 'middle' | 'bottom'; paddingPx?: number; wrap?: boolean; role?: 'title'; name?: string }
/** `radiusPx` is a roundRect's corner radius (PowerPoint's default when absent); `fillOpacity` 0..1. */
export interface PptxShape extends PptxBox { type: 'shape'; shape: 'rect' | 'roundRect' | 'ellipse' | 'line'; fill?: string; fillOpacity?: number; radiusPx?: number; stroke?: { color: string; widthPx: number } }
/** cover crops centrally, contain centers within the box, stretch fills the box. */
export interface PptxImage extends PptxBox { type: 'image'; asset: string; fit?: 'contain' | 'cover' | 'stretch'; altText?: string; name?: string }
/** One side of a cell's border; null for none. `double` draws two same-width lines (cmpd="dbl"). */
export interface PptxCellBorder { color: string; widthPx: number; double?: boolean }
/** `borders` are top, right, bottom, left; `paddingPx` the same order. A cell spanning columns or rows
 * is listed once, in the row and column it starts at; the cells it covers are left out. `tl2br`/`tr2bl`
 * are the diagonal borders PowerPoint draws across a cell. */
export interface PptxTableCell {
  paragraphs: PptxParagraph[]; style: PptxTextStyle; colspan?: number; rowspan?: number;
  fill?: string; fillOpacity?: number; borders?: (PptxCellBorder | null)[]; paddingPx?: number[]; verticalAlign?: 'top' | 'middle' | 'bottom';
  tl2br?: PptxCellBorder | null; tr2bl?: PptxCellBorder | null;
  /** vertical cell text: `vert` runs top to bottom, `vert270` bottom to top */
  textDirection?: 'vert' | 'vert270';
}
/** A native PowerPoint table: column widths and row heights in pixels, each row's cells in column order. Never rotated. */
export interface PptxTable extends PptxBox { type: 'table'; columnsPx: number[]; rowsPx: number[]; rows: PptxTableCell[][] }
export type PptxObject = PptxText | PptxShape | PptxImage | PptxTable;

/** Conservative per-call allocation limits, not a promise of Office layout fidelity.
 * At most 500 slides, 10k objects, 50k paragraphs/runs, 2M UTF-16 text units total,
 * 1M per string, 2048 assets, 32MiB per asset/128MiB total, 40M pixels per image.
 * Page edges: 1..56 inches; pixel edges <=100k. Geometry may extend one page
 * outside the slide (for intentional bleed); widths/heights <=2 page extents.
 * Fonts must scale to 1..4000pt; strokes must scale to 1..20116800 EMU.
 * Only lines may have a zero width/height (not both). Rotation: -360..360 degrees.
 * Rejects unknown fields and unsupported objects rather than silently dropping them.
 * Validation completes and byte inputs are copied before the lazy dependency loads.
 */
/** A cell whose double borders or diagonals PptxGenJS cannot write: normalizePptx401 patches the
 * written table XML afterwards. `cell` is the cell's `<a:tc>` index inside its `<a:tbl>` (every grid
 * position, merge continuations included), `double` in top/right/bottom/left order. */
/** A text object `normalizePptx401` turns into the slide's title placeholder: its shape name and box in EMU. */
export interface PptxTitlePatch { slide: number; name: string; box: [number, number, number, number] }
/** What the package says about the deck as a whole, written after PptxGenJS: titles, sections, theme colours. */
export interface PptxDeckPatch { titles: PptxTitlePatch[]; sections: PptxSection[]; colors: Partial<Record<PptxThemeColor, string>> }
export interface PptxTablePatch { slide: number; table: number; cell: number; double: [boolean, boolean, boolean, boolean]; tl2br?: { color: string; emu: number }; tr2bl?: { color: string; emu: number } }

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
