import type { SceneGrid } from './beatGrid';
import type { StatementResult } from './exec';
import type { DashReport, DataState } from './dash';
import type { Params } from './sql';

/** Messages between the editor and its sandboxed iframes. Every message carries `dc`. */

export type Mode = 'edit' | 'play';

/** What the runtime measured about the selected element. */
export interface Inspect {
  tid: number;
  rect: { x: number; y: number; w: number; h: number };
  /** rendered instances (more than 1 inside an <sc-for>) */
  count: number;
  /** a subset of getComputedStyle */
  computed: Record<string, string>;
  /** the first opaque background behind the element, for contrast checks */
  backdrop: string;
  parent: { tid: number | null; display: string; flexDirection: string; position: string; hasHeight: boolean };
}

/** A review remark's pin: where it hangs and what it says on it. */
export interface ReviewPin {
  tid: number;
  n: number;
  /** the remark being written, drawn with a ring */
  focus?: boolean;
}

/** A live edit pointer as the runtime draws it (core's `pointer.ts`): a frame round the element in the participant's colour, its name beside it. */
export interface RuntimePointer {
  /** the participant's id: the same id moves its one pointer */
  id: string;
  tid: number;
  color: string;
  label: string;
  /** idle: fades out */
  fading: boolean;
  /** 'read': the participant is looking, not changing: a dashed frame and an eye, no fill */
  mode?: 'read';
}

/** One element's share of a batch move: the declarations to set and its parent's (a flow child becomes absolute). */
export interface StyleSet {
  tid: number;
  set: Record<string, string>;
  parentTid: number | null;
  parentSet: Record<string, string>;
}

export type ToRuntime =
  | {
      dc: 'render';
      file: string;
      source: string;
      /** every board's source, for <dc-import> */
      files: Record<string, string>;
      props: Record<string, unknown>;
      mode: Mode;
      selected: number | null;
      /** every selected element in this file, for the multi-select outlines; `selected` is the primary */
      selection?: number[];
      /** a slide file: the deck's typefaces (and, in an HTML deck, its shared `deck.css`) and where its relative image paths live; `html` draws it as ordinary HTML and CSS */
      slide?: { head: string; base: string; images?: Record<string, string>; still?: boolean; size?: [number, number]; html?: boolean };
      /** a canvas artboard: the font faces of the design systems installed in the project (links and @font-face), loaded beside its markup */
      faces?: string;
      /** a canvas board: where the project's files are served, for relative paths such as assets/logo.png */
      base?: string;
      /** a canvas board: project pictures the host already read (a protected backend), by path, used before `base` */
      images?: Record<string, string>;
      /** a motion scene (with `slide`): drawn in one format, stopped at a time */
      motion?: MotionStageInfo;
      /** an adopted work: content.json's values by key in the language shown, for `data-t` and `"key"` (`.design/content-i18n.md` §13); none for a single-language work */
      content?: Record<string, unknown>;
    }
  | { dc: 'select'; tid: number | null; selection?: number[] }
  | { dc: 'hover'; tid: number | null }
  /** review mode: clicks leave remarks instead of selecting; draw these pins, `unit` stage px per screen px so they keep their size at any zoom */
  | { dc: 'review'; on: boolean; pins: ReviewPin[]; unit: number }
  /** the live edit pointers on this file; `unit` as for review pins */
  | { dc: 'pointers'; pointers: RuntimePointer[]; unit: number }
  /** the Scale tool is on: the selection's handles scale its content instead of its box (`.design/content-scale.md`) */
  | { dc: 'scaleMode'; on: boolean }
  /** batch commands: the runtime measures the elements and answers with the declarations to write, one undo group (`group`) */
  | { dc: 'moveSel'; tids: number[]; dx: number; dy: number; group: number }
  | { dc: 'place'; tids: number[]; x?: number; y?: number; w?: number; h?: number; group: number }
  | { dc: 'align'; tids: number[]; axis: 'x' | 'y'; where: 'start' | 'center' | 'end'; group: number }
  | { dc: 'distribute'; tids: number[]; axis: 'x' | 'y'; group: number }
  | { dc: 'mode'; mode: Mode }
  /** a picture of the board or one element; `fontCss` is its web fonts inlined by the host (`fontCss`), since a picture drawn in a foreignObject cannot fetch them; `waitForAssets` waits for a fresh frame's pictures and fonts first */
  | { dc: 'export'; id: string; scale: number; tid?: number; fontCss?: string; waitForAssets?: boolean }
  /** the artboard as drawn, as a standalone page (the canvas's PDF) */
  | { dc: 'snapshot'; id: string }
  /** start retyping an element's text in place */
  | { dc: 'edit'; tid: number }
  /** presenting a slide: show its builds up to this step */
  | { dc: 'step'; step: number }
  /** a motion scene: show this time (ms from the scene's start) without rendering again */
  | { dc: 'seek'; t: number; landed?: boolean }
  /** a motion scene: replay one element with an entrance or exit it does not have yet (a hovered preset), until null; nothing is written */
  | { dc: 'motionPreview'; preview: MotionPreview | null }
  /** where the artboard's root element is drawn and positioned, for a cross-artboard drop (`.design/element-move.md`) */
  /** `at`, in the artboard's own px: also say which picture slot is under that point (a picture dropped there fills it) */
  | { dc: 'measureRoot'; id: string; at?: { x: number; y: number } };

/** The artboard root as the runtime measures it, for placing an element dropped in from another artboard. */
export interface RootMeasure {
  /** the root's rect in the artboard's own px */
  rect: { x: number; y: number; w: number; h: number };
  /** border widths, the offset from the border box to the padding box absolute children are measured from */
  borderLeft: number;
  borderTop: number;
  scrollLeft: number;
  scrollTop: number;
  /** the root's computed position; static roots get position:relative before an absolute child goes in */
  position: string;
  /** the tid of the `data-picture-slot` box under `at`, when asked and there is one drawn once */
  slot?: number;
}

/** A preset tried on the stage (`.design/motion-stack.md` §6): the element plays `value` in place of its `name` attribute, looping from `from` to `to` (scene ms). */
export interface MotionPreview {
  tid: number;
  name: string;
  value: string;
  from: number;
  to: number;
}

/** How a motion scene is drawn on the editor stage. */
export interface MotionStageInfo {
  format: string;
  /** every format's name, to tell `data-<format>` overrides from other data attributes */
  formats: string[];
  size: [number, number];
  /** ms from the scene's start */
  t: number;
  /** draw every element landed, the scene read as a page: the playhead sits on the scene's first moment */
  landed?: boolean;
  /** the selected element's motion path takes drags (its key dots write `x` / `y` keys); false draws it only */
  pathEditable?: boolean;
  /** the piece's beat grid in this scene's own time, for `@beat:N` references (`beatGrid.ts`) */
  grid?: SceneGrid;
}

export type FromRuntime =
  | { dc: 'ready' }
  /** the frame committed a render: its DOM holds `source` now, so a picture can be taken of it */
  | { dc: 'rendered'; file: string; source: string }
  | { dc: 'select'; tid: number | null; shift: boolean; meta: boolean; x: number; y: number }
  /** a motion path's key dot was dragged: move the element's `x` / `y` keys at scene time `t` by `dx` / `dy` stage px */
  | { dc: 'pathKey'; tid: number; t: number; dx: number; dy: number }
  /** a marquee released on empty stage space: the elements it touched (tids in this file) */
  | { dc: 'marquee'; tids: number[]; shift: boolean; meta: boolean }
  /** the declarations a batch command worked out for one file, written as one undo group (`group` when the editor asked for it) */
  | { dc: 'styleSets'; group?: number; sets: StyleSet[] }
  /** Alt-drag: duplicate these elements and give each copy its declarations */
  | { dc: 'duplicateMoved'; sets: StyleSet[] }
  | { dc: 'inspect'; info: Inspect | null }
  | { dc: 'counts'; counts: Record<number, number> }
  | { dc: 'contextmenu'; tid: number | null; x: number; y: number }
  /** a drag inside the artboard: reorder among siblings */
  | { dc: 'move'; tid: number; target: number; where: 'before' | 'after' }
  /** a drag out of the flow: the element becomes absolutely positioned */
  | { dc: 'dragout'; tid: number; set: Record<string, string>; parentTid: number | null; parentSet: Record<string, string> }
  /**
   * The selected element is being dragged out of the artboard (`phase start|move|end`), or the drag was
   * called off (`cancel`). Points are the artboard's own px; they go past its edges. The source element is
   * dimmed while the editor draws the shadow, and the editor decides which artboard it lands on.
   */
  | { dc: 'elDrag'; phase: 'start' | 'move' | 'end' | 'cancel'; tid: number; rect: { x: number; y: number; w: number; h: number }; width: number; x: number; y: number; grab: { x: number; y: number }; duplicate: boolean; axisLock: boolean }
  /** the root measured after `measureRoot`, for a drop from another artboard */
  | { dc: 'rootRect'; id: string; measure: RootMeasure }
  /** the selected element resized by its handles: declarations to set (null removes one) */
  | { dc: 'resize'; tid: number; set: Record<string, string | null> }
  /** the selected element scaled by its handles: one factor per axis, and the anchor the drag held */
  | { dc: 'scaled'; tid: number; kx: number; ky: number; anchor: { x: number; y: number }; rect: { w: number; h: number }; clamped: boolean }
  | { dc: 'exported'; id: string; dataUrl?: string; error?: string }
  | { dc: 'snapshotted'; id: string; html?: string; size?: [number, number]; error?: string }
  | { dc: 'hover'; tid: number | null }
  /** retyped text; `from` and `item` (the row of the nearest <sc-for>) let text with holes find what changed */
  | { dc: 'text'; tid: number; text: string; from?: string; item?: number | null }
  /** a double-click on text that cannot be retyped here, and why (a RetypeError code, or: the element holds nothing to edit by hand, or is locked) */
  | { dc: 'noedit'; tid: number; why: 'data' | 'span' | 'nomatch' | 'nothing' | 'locked' }
  /** a double-click on an element that is not text but holds things to edit (a picture, a link, a card): where it is drawn (frame pixels) and the text under the pointer, to focus the right field (`.design/expand-to-edit.md`) */
  | { dc: 'expand'; tid: number; rect: { x: number; y: number; w: number; h: number }; near?: string }
  | { dc: 'wheel'; dx: number; dy: number; ctrl: boolean; x: number; y: number }
  | { dc: 'key'; key: string; meta: boolean; shift: boolean; alt: boolean }
  | { dc: 'error'; message: string | null }
  /** an artboard drew: the hole names it read and found nothing for (sorted), for the content table's missing values */
  | { dc: 'holes'; file: string; missing: string[] }
  /** a slide in play mode: how many click steps its builds take */
  | { dc: 'steps'; total: number }
  | { dc: 'navigate'; href: string }
  /** play mode: a click (or Enter) on an element with a link, or on an `<a href>`; the raw target, resolved by the host */
  | { dc: 'goto'; target: string }
  /** play mode: the pointer moved over the page, so the host may show its controls again */
  | { dc: 'activity' };

export type ToExecutor =
  /** `others`: the artboards (by file) a reply may also reach with board(); only a canvas passes them */
  | { dc: 'begin'; id: string; source: string; others?: Record<string, string> }
  | { dc: 'run'; id: string; code: string }
  | { dc: 'markup'; id: string };

export type FromExecutor =
  | { dc: 'ready' }
  | { dc: 'begun'; id: string; markup: string }
  | ({ dc: 'result'; id: string } & StatementResult)
  | { dc: 'markup'; id: string; markup: string }
  | { dc: 'fail'; id: string; error: string };

/** Messages between the dashboard editor and the frame its page runs in. */
export type ToDash =
  /** `lang`: the page's own language (dash.json `lang`), set on #dash-root; `hold`: start held (see `dash-hold`); `foot`: see `dash-foot` */
  | { dc: 'dash-page'; files: Record<string, string>; datasets: string[]; params: Params; theme: 'light' | 'dark'; link: string; mode: 'page' | 'data'; lang?: string; hold?: boolean; foot?: number }
  /** datasets' data; a query with a loader comes as `raw` for the page's loader to turn into rows */
  | { dc: 'dash-data'; states: Record<string, DataState>; raw?: Record<string, { answer: unknown; args: Record<string, unknown> }> }
  | { dc: 'dash-params'; params: Params }
  | { dc: 'dash-theme'; theme: 'light' | 'dark' }
  | { dc: 'dash-mode'; mode: 'page' | 'data' }
  /** the person is looking at the page's sources or code: a page that plays (a visual short) holds still (`#dash-root[data-dash-hold]`) */
  | { dc: 'dash-hold'; on: boolean }
  /** how much of the frame's foot the floating request bar covers, in px: `--dash-foot` on #dash-root, so a page that fits the frame (a visual short) stops above it */
  | { dc: 'dash-foot'; px: number }
  /** light up the marks of these sources (Sources hovered or opened) */
  | { dc: 'dash-spot'; ids: string[] }
  | { dc: 'dash-call-result'; call: number; answer?: unknown; error?: string }
  /** draw the whole page as a PNG and send it back */
  | { dc: 'dash-export'; id: string; scale: number }
  /** the page as drawn now, as a standalone document laid out for printing (the dashboard's PDF) */
  | { dc: 'dash-print'; id: string };

export interface DashPick {
  sources: string[];
  field?: string;
  where?: string;
  row?: number;
  /** the nearest id around what was clicked */
  at?: string;
  shown?: string;
}

export type FromDash =
  | { dc: 'ready' }
  | { dc: 'dash-declared'; loaders: string[] }
  | { dc: 'dash-want'; ids: string[] }
  | { dc: 'dash-set-params'; params: Params | null }
  | { dc: 'dash-refresh'; id?: string }
  | { dc: 'dash-link'; name: string }
  | { dc: 'dash-report'; report: DashReport; derived: Record<string, DataState> }
  | { dc: 'dash-call'; call: number; id: string; tool: string; args: Record<string, unknown> }
  | { dc: 'dash-pick'; pick: DashPick }
  | { dc: 'dash-exported'; id: string; blob?: Blob; error?: string }
  | { dc: 'dash-printed'; id: string; html?: string; error?: string }
  | { dc: 'key'; key: string; meta: boolean; shift: boolean; alt: boolean };

export function cspFor(origin: string, kind: 'runtime' | 'executor' | 'dash' | 'motion'): string {
  if (kind === 'dash') {
    // the page: scripts only from its own files (run through Function), no network at all
    return `default-src 'none'; script-src ${origin}/sandbox/ 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:`;
  }
  if (kind === 'executor') {
    return `default-src 'none'; script-src ${origin}/sandbox/ 'unsafe-eval'; style-src 'unsafe-inline'`;
  }
  return [
    `default-src 'none'`,
    `script-src ${origin}/sandbox/ 'unsafe-eval'`,
    `style-src 'unsafe-inline' https://fonts.googleapis.com`,
    `font-src https://fonts.gstatic.com ${origin}/api/ data:`,
    `frame-src ${origin}/sandbox/`,
    // html-to-image reads each picture's bytes to inline it; only the server's own files, which carry CORS headers
    `connect-src ${origin}/api/`,
    `img-src * data: blob:`,
    `media-src * data: blob:`,
  ].join('; ');
}

/** The page a slide's <x-embed> runs in: its own opaque origin, no network, inline scripts allowed. */
export const EMBED_CSP = `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:`;

/** A sandboxed frame's page. `lang` is the editor's language (an HTML lang tag): the runtime's own messages follow it. */
export function sandboxDoc(origin: string, kind: 'runtime' | 'executor' | 'dash' | 'motion', lang?: string): string {
  const script = kind === 'runtime' ? 'runtime.js' : kind === 'dash' ? 'dash.js' : kind === 'motion' ? 'motion.js' : 'executor.js';
  const attr = lang && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang) ? ` lang="${lang}"` : '';
  return `<!doctype html><html${attr}><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${cspFor(origin, kind)}">
<style>html,body{margin:0}</style></head><body><div id="dc-app"></div>
<script src="${origin}/sandbox/${script}"></script></body></html>`;
}
