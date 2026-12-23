import { describe, expect, it } from 'vitest';
import { BOARD_GROUPS, BOARD_SIZES, parseBoardSize } from '../src';

describe('BOARD_SIZES as an agent reads them', () => {
  it('every id parses back to its own size (the --size route)', () => {
    for (const p of BOARD_SIZES) expect(parseBoardSize(p.id)).toEqual([...p.size]);
  });
  it('ids are lowercase words and groups stay listed', () => {
    for (const p of BOARD_SIZES) expect(p.id).toMatch(/^[a-z0-9]+$/);
    expect(BOARD_GROUPS).toContain('app');
  });
  it('print sizes are the ISO / US paper sizes at 96 px per inch', () => {
    const px = (mm: number) => Math.round((mm / 25.4) * 96);
    const size = (id: string) => BOARD_SIZES.find((p) => p.id === id)!.size;
    expect(size('a3')).toEqual([px(297), px(420)].sort((a, b) => a - b));
    expect(size('a4')).toEqual([px(210), px(297)]);
    expect(size('a5')).toEqual([px(148), px(210)]);
    expect(size('businesscard')).toEqual([3.5 * 96, 2 * 96]);
    expect(size('poster')).toEqual([24 * 96, 36 * 96]);
  });
});
