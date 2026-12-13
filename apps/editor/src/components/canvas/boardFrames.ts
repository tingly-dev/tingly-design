/**
 * The canvas artboard iframes: which are mounted, which wait to be, the listeners that wake when one
 * mounts, and what each frame's runtime has told the editor (it is ready, and the source it has
 * drawn). `Board.tsx` owns the frame elements and every message; this module only holds the sets and
 * the mount queue, so their order and timing stay the same wherever they are read.
 */

import { BOARD_DRAW_WAIT_MS, BOARD_FRAME_WAIT_MS, BoardFrameStates } from '@dc/core';

/** What each frame has said: its runtime is ready, and the source it has drawn. */
const states = new BoardFrameStates();

// An artboard's iframe is created a few at a time instead of all in one commit: a large canvas
// (hundreds of artboards) otherwise blocks the main thread for about a second while React mounts
// every frame, and the first screen waits behind it (`.design/performance.md`). A board that has
// mounted stays mounted, so panning back to it shows its content at once.
const MOUNT_BATCH = 4;
const boardLive = new Set<string>();
const boardWaiting = new Set<string>();
const boardListeners = new Map<string, Set<() => void>>();
let boardPump = false;

export function clearBoardFrames(): void {
  boardWaiting.clear();
  for (const file of boardLive) states.forget(file);
  boardLive.clear();
}

function mountNow(file: string): void {
  if (boardLive.has(file)) return;
  boardLive.add(file);
  boardWaiting.delete(file);
  for (const fn of [...(boardListeners.get(file) ?? [])]) fn();
}

function pumpBoards(): void {
  boardPump = false;
  for (const file of [...boardWaiting].slice(0, MOUNT_BATCH)) mountNow(file);
  if (boardWaiting.size) {
    boardPump = true;
    setTimeout(pumpBoards, 0);
  }
}

export function requestBoard(file: string): void {
  if (boardLive.has(file) || boardWaiting.has(file)) return;
  boardWaiting.add(file);
  if (!boardPump) {
    boardPump = true;
    setTimeout(pumpBoards, 0);
  }
}

/** Mount a board's iframe now (an export needs it whether or not it is on screen). */
export function ensureBoard(file: string): void {
  boardLive.add(file);
  boardWaiting.delete(file);
  for (const fn of [...(boardListeners.get(file) ?? [])]) fn();
}

export function isBoardLive(file: string): boolean {
  return boardLive.has(file);
}

export function listenBoard(file: string, fn: () => void): () => void {
  let set = boardListeners.get(file);
  if (!set) boardListeners.set(file, (set = new Set()));
  set.add(fn);
  return () => {
    set!.delete(fn);
    if (!set!.size && boardListeners.get(file) === set) boardListeners.delete(file);
  };
}

/** The frame's runtime said it is ready: a message to it is heard from here on. */
export function markReady(file: string): void {
  states.markReady(file);
}

/** The frame committed a render: its DOM holds `source`, so a picture can be taken of it. */
export function markDrawn(file: string, source: string): void {
  states.markDrawn(file, source);
}

/** The frame is gone: a message to it is not heard until it says it is ready again, and what it drew is gone too. */
export function unmarkReady(file: string): void {
  states.forget(file);
}

/** Waits until `pred` holds, polling; false when the wait ran out. */
async function waitFor(pred: () => boolean, ms: number, signal?: AbortSignal): Promise<boolean> {
  for (const until = Date.now() + ms; !signal?.aborted && !pred() && Date.now() < until; ) await new Promise((ok) => setTimeout(ok, 50));
  return !signal?.aborted && pred();
}

/** Waits until the artboard's frame has said it is ready, so a message to it is heard; false when it never did. */
export function frameReady(file: string, signal?: AbortSignal): Promise<boolean> {
  return waitFor(() => states.isReady(file), BOARD_FRAME_WAIT_MS, signal);
}

/**
 * Waits until the frame has drawn `source`: `ready` only says the runtime runs, and a board just added
 * or just changed may not be in the frame's DOM yet. An export must not be asked of a blank frame.
 */
export function boardDrawn(file: string, source: string, signal?: AbortSignal): Promise<boolean> {
  return waitFor(() => states.isDrawn(file, source), BOARD_DRAW_WAIT_MS, signal);
}
