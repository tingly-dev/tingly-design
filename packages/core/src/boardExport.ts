/**
 * What an artboard export waits for, as one small contract between the editor's frame registry and
 * its exports (`.design/export-image.md` §6). A board's picture is asked of the iframe that draws it:
 * that iframe must first run its runtime (`ready`), then draw the board's source (`rendered`), and
 * only then is there something to take. The first picture a frame takes also runs html-to-image's
 * first load, which a cold browser can be slow at, so it gets a longer wait than the pictures after
 * it. Every wait is bounded, and a failure names the step it stopped on.
 */

/** How long an export waits for the frame's runtime to answer, for the board to be drawn, and for the picture. */
export const BOARD_FRAME_WAIT_MS = 20_000;
export const BOARD_DRAW_WAIT_MS = 20_000;
export const BOARD_PICTURE_WAIT_MS = 20_000;
/** The first picture in a frame also loads html-to-image; later pictures use the short wait. */
export const BOARD_PICTURE_COLD_WAIT_MS = 60_000;

/** The wait for one picture: the cold one is longer, since it carries html-to-image's first load. */
export function boardPictureWaitMs(cold: boolean): number {
  return cold ? BOARD_PICTURE_COLD_WAIT_MS : BOARD_PICTURE_WAIT_MS;
}

/**
 * What each artboard's frame has told the editor: its runtime is ready, and which source it has
 * drawn. An export reads it to know whether its request would reach a drawn board; the editor's
 * message handler writes it. One per editor window.
 */
export class BoardFrameStates {
  private readonly readyFiles = new Set<string>();
  private readonly drawnSources = new Map<string, string>();

  /** The frame's runtime answered: a message to it is heard from here on. */
  markReady(file: string): void {
    this.readyFiles.add(file);
  }

  /** The frame committed a render of `source`: the board is in its DOM. */
  markDrawn(file: string, source: string): void {
    this.drawnSources.set(file, source);
  }

  /** The frame is gone: what it said about being ready and drawn goes with it. */
  forget(file: string): void {
    this.readyFiles.delete(file);
    this.drawnSources.delete(file);
  }

  isReady(file: string): boolean {
    return this.readyFiles.has(file);
  }

  /** The source this frame has drawn, or undefined before its first commit. */
  drawnSource(file: string): string | undefined {
    return this.drawnSources.get(file);
  }

  isDrawn(file: string, source: string): boolean {
    return this.drawnSources.get(file) === source;
  }
}
