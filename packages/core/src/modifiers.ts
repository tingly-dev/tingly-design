/**
 * One reading of the modifier keys for every gesture that moves, resizes or reorders something
 * (`.design/input-modifiers.md`). The gesture decides what a key means, never the entry point:
 * a drag, a resize handle, the Scale tool, a canvas item, an artboard frame and the arrow keys all
 * ask this module instead of reading `shiftKey` / `altKey` on their own.
 *
 * The functions are pure and take the shape of a pointer, keyboard or React event (only the four
 * modifier booleans are read), so the same call works in the sandbox runtime and in the editor.
 */

/** The part of an event this module reads. A `PointerEvent`, `MouseEvent`, `KeyboardEvent` or React synonym event satisfies it. */
export interface ModifierEvent {
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

/** The gesture the keys are read for. Behaviour is chosen here, not by the code that receives it. */
export type ModifierGesture = 'move' | 'resize' | 'scale';

export interface Modifiers {
  /** Shift is down. */
  shift: boolean;
  /** Alt / Option is down. */
  alt: boolean;
  /** Shift while dragging: keep the movement on one axis (the dominant one). */
  axisLock: boolean;
  /** Alt while dragging: move a copy and leave the original behind. */
  duplicate: boolean;
  /** Alt while resizing or scaling: grow from the centre instead of the opposite edge. */
  fromCenter: boolean;
  /** Shift while resizing: keep the aspect ratio. */
  keepRatio: boolean;
}

/**
 * Read the modifiers for a gesture. Flags that do not belong to the gesture stay false, so a caller
 * cannot accidentally apply "Alt means copy" to a resize or "Shift means ratio" to a drag.
 */
export function readModifiers(e: ModifierEvent | null | undefined, gesture: ModifierGesture): Modifiers {
  const shift = !!e?.shiftKey;
  const alt = !!e?.altKey;
  const moving = gesture === 'move';
  return {
    shift,
    alt,
    axisLock: moving && shift,
    duplicate: moving && alt,
    fromCenter: !moving && alt,
    keepRatio: !moving && shift,
  };
}

/** What a click that changes a selection adds: Shift extends, ⌘ / Ctrl toggles. */
export interface SelectionModifiers {
  /** Shift: extend the selection, or a range in the layer tree. */
  shift: boolean;
  /** ⌘ / Ctrl: add or drop one item. */
  toggle: boolean;
  /** Either key: the click adds to the selection instead of replacing it. */
  additive: boolean;
}

/** Read the keys a selecting click uses (the stage, a marquee, a layer row). */
export function selectionModifiers(e: ModifierEvent | null | undefined): SelectionModifiers {
  const shift = !!e?.shiftKey;
  const toggle = !!(e?.ctrlKey || e?.metaKey);
  return { shift, toggle, additive: shift || toggle };
}

/**
 * Shift axis lock for a drag: the axis the pointer travelled further along wins, the other delta
 * becomes zero. Equal deltas keep the horizontal one.
 */
export function lockAxis(dx: number, dy: number, locked: boolean): { dx: number; dy: number } {
  if (!locked) return { dx, dy };
  return Math.abs(dx) >= Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy };
}

/** How far an arrow-key nudge moves: one pixel, ten with Shift. Alt is reserved for a finer step and is not bound yet. */
export function nudgeStep(e: ModifierEvent | null | undefined): number {
  return e?.shiftKey ? 10 : 1;
}
