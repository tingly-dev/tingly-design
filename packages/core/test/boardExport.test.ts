import { describe, expect, it } from 'vitest';
import {
  BOARD_DRAW_WAIT_MS,
  BOARD_FRAME_WAIT_MS,
  BOARD_PICTURE_COLD_WAIT_MS,
  BOARD_PICTURE_WAIT_MS,
  BoardFrameStates,
  boardPictureWaitMs,
} from '../src';

describe('artboard export waits', () => {
  it('bounds every step, so a stuck export reports where it stopped', () => {
    for (const ms of [BOARD_FRAME_WAIT_MS, BOARD_DRAW_WAIT_MS, BOARD_PICTURE_WAIT_MS]) expect(ms).toBeGreaterThan(0);
    expect(BOARD_FRAME_WAIT_MS).toBeLessThanOrEqual(60_000);
    expect(BOARD_DRAW_WAIT_MS).toBeLessThanOrEqual(60_000);
  });

  it('gives the first picture in a frame longer than the ones after it', () => {
    expect(boardPictureWaitMs(true)).toBe(BOARD_PICTURE_COLD_WAIT_MS);
    expect(boardPictureWaitMs(false)).toBe(BOARD_PICTURE_WAIT_MS);
    expect(BOARD_PICTURE_COLD_WAIT_MS).toBeGreaterThan(BOARD_PICTURE_WAIT_MS);
  });
});

describe('BoardFrameStates', () => {
  it('starts neither ready nor drawn', () => {
    const s = new BoardFrameStates();
    expect(s.isReady('Main.dc.html')).toBe(false);
    expect(s.isDrawn('Main.dc.html', 'x')).toBe(false);
    expect(s.drawnSource('Main.dc.html')).toBeUndefined();
  });

  it('knows which source a frame drew, so an export waits for the board, not only the runtime', () => {
    const s = new BoardFrameStates();
    s.markReady('Board.dc.html');
    expect(s.isReady('Board.dc.html')).toBe(true);
    // the runtime runs, but no render committed yet: a picture asked now would find nothing
    expect(s.isDrawn('Board.dc.html', 'first')).toBe(false);
    s.markDrawn('Board.dc.html', 'first');
    expect(s.isDrawn('Board.dc.html', 'first')).toBe(true);
    expect(s.drawnSource('Board.dc.html')).toBe('first');
    // the source changed and the frame has not drawn it yet
    expect(s.isDrawn('Board.dc.html', 'second')).toBe(false);
    s.markDrawn('Board.dc.html', 'second');
    expect(s.isDrawn('Board.dc.html', 'second')).toBe(true);
  });

  it('forgets both when the frame is gone', () => {
    const s = new BoardFrameStates();
    s.markReady('A.dc.html');
    s.markDrawn('A.dc.html', 'src');
    s.forget('A.dc.html');
    expect(s.isReady('A.dc.html')).toBe(false);
    expect(s.drawnSource('A.dc.html')).toBeUndefined();
  });

  it('keeps frames apart', () => {
    const s = new BoardFrameStates();
    s.markReady('A.dc.html');
    s.markDrawn('A.dc.html', 'a');
    expect(s.isReady('B.dc.html')).toBe(false);
    expect(s.isDrawn('B.dc.html', 'a')).toBe(false);
  });
});
