/**
 * The motion stage's shared state: which format and scene it shows. Only the field, its type and its
 * initial value live here; `openProject` still resets it where it did, and the stage, panels and
 * clipboard keep reading and writing the same single store.
 */

export interface MotionView {
  format: string;
  primary: string;
  scene: string | null;
  at: number;
  landed: boolean;
  /** the sound clip the inspector is showing; null when an element or nothing is selected */
  audio?: number | null;
}

export interface MotionState {
  /**
   * motion: the format the stage shows. Style edits in any format but the
   * primary one go to that format's `data-<format>` override.
   */
  motionView: MotionView | null;
}

export function motionInitial(): MotionState {
  return { motionView: null };
}
