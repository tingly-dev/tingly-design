/**
 * An element being dragged out of its artboard, or a canvas-level item (a note, title, shape, line,
 * arrow, pen or picture) being dragged toward one (`.design/element-move.md`): the editor draws a
 * shadow at `place` (page px), highlights `target`, and lands the element there on release.
 */
export interface MoveDrag {
  /** the source artboard; `''` when the item started on the canvas surface (`note` names it) */
  from: string;
  /** the canvas item's id in `canvas.json`; absent for an element dragged out of an artboard */
  note?: string;
  tid: number;
  /** the element's own box in artboard px */
  rect: { x: number; y: number; w: number; h: number };
  /** the CSS width the element keeps */
  width: number;
  /** pointer in page px */
  at: { x: number; y: number };
  /** where inside the element the pointer grabbed it, so that point stays under the pointer */
  grab: { x: number; y: number };
  /** where the element started, for the Shift axis constraint */
  origin: { x: number; y: number };
  /** the element's top-left in page px after the axis constraint */
  place: { x: number; y: number };
  target: string | null;
  /** the artboard under the pointer is locked: it shows, but the element cannot land there */
  targetLocked: boolean;
  /** Alt is held: the drag leaves the original and lands a copy */
  duplicate: boolean;
  /** Shift is held: the shadow and the landing stay on one axis */
  axisLock: boolean;
}

/** Canvas surface, gestures and overlays. Shared frame and inspector state belongs to selection. */
export interface CanvasState {
  /** current page id ('' = the first page) */
  page: string;
  /** an artboard opened full window */
  focused: string | null;
  /** a note being retyped on the canvas */
  editingNote: string | null;
  /** an image item whose framing is being cropped on the canvas (the frame is the crop window) */
  cropping: string | null;
  menu: { x: number; y: number } | null;
  /** an element dragged out of its artboard, drawn and landed by the canvas (`.design/element-move.md`) */
  moveDrag: MoveDrag | null;
  /** the "Move to artboard…" list, at a screen point */
  moveMenu: { x: number; y: number } | null;
  view: { x: number; y: number; zoom: number };
  viewport: { w: number; h: number };
}

export function canvasInitial(): CanvasState {
  return {
      page: '',
      focused: null,
      editingNote: null,
      cropping: null,
      menu: null,
      moveDrag: null,
      moveMenu: null,
      view: { x: 80, y: 120, zoom: 0.5 },
      viewport: { w: 1000, h: 700 },
  };
}
