/**
 * What a deck keeps on its stage, in the shared store: the slide being shown, the layout opened for
 * editing instead of a slide, and the full-screen presentation state. Only the fields and initial
 * values live here; `openProject` still resets them where it did, and every caller reads the same
 * single store.
 */

/** Presenting a deck: which slide, how far its builds have played, how many steps it has. */
export interface Present {
  index: number;
  step: number;
  total: number;
  /** the slide being left, while a transition plays */
  leaving: { index: number; dir: 1 | -1 } | null;
  notes: boolean;
  /** slide indexes a prototype link jumped from, so Backspace can return to them */
  history: number[];
  /** the screen is black while the speaker talks over it (B) */
  blank: boolean;
  /** the key-help overlay (?) */
  help: boolean;
  /** digits typed so far for "go to slide", shown while they are entered */
  typed: string;
  /**
   * a second window is the presenter console (notes, next slide, timer) and this
   * one is the clean audience screen; single-screen presenting leaves it undefined.
   */
  dual?: boolean;
}

export interface SlidesState {
  /** slides: the slide on the stage */
  slide: string | null;
  /** slides: a layout opened for editing on the stage (`layouts/<id>.html`), instead of a slide */
  layout: string | null;
  present: Present | null;
}

export function slidesInitial(): SlidesState {
  return { slide: null, layout: null, present: null };
}
