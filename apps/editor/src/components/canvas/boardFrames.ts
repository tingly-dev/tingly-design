/**
 * The canvas artboard iframes: which are mounted, which wait to be, the listeners that wake when one
 * mounts, and which runtimes have said they are ready. `Board.tsx` owns the frame elements and every
 * message; this module only holds the sets and the mount queue, so their order and timing stay the
 * same wherever they are read.
 */

/** Frames whose runtime has said it is ready, so a picture asked of them gets an answer. */
const readyFrames = new Set<string>();

// An artboard's iframe is created a few at a time instead of all in one commit: a large canvas
// (hundreds of artboards) otherwise blocks the main thread for about a second while React mounts
// every frame, and the first screen waits behind it (`.design/performance.md`). A board that has
// mounted stays mounted, so panning back to it shows its content at once.
const MOUNT_BATCH = 4;
const boardLive = new Set<string>();
const boardWaiting = new Set<string>();
const boardListeners = new Map<string, Set<() => void>>();
let boardPump = false;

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
  readyFrames.add(file);
}

/** The frame is gone: a message to it is not heard until it says it is ready again. */
export function unmarkReady(file: string): void {
  readyFrames.delete(file);
}

/** Waits until the artboard's frame has said it is ready (`pickBoard` does the same), so a message to it is heard. */
export async function frameReady(file: string): Promise<void> {
  for (const until = Date.now() + 20_000; !readyFrames.has(file) && Date.now() < until; ) await new Promise((ok) => setTimeout(ok, 50));
}
