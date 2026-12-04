import { describe, expect, it } from 'vitest';
import { clampCrop, coverCrop, isFullCrop } from '../src/canvas';

describe('image crop rectangles', () => {
  it('coverCrop takes the centred part of the picture the box shows', () => {
    // a 4:3 picture in a square box: the middle 75% of the width, full height
    expect(coverCrop(4000, 3000, 200, 200)).toEqual({ x: 0.125, y: 0, w: 0.75, h: 1 });
    // a square picture in a 16:9 box: full width, the middle 9/16 of the height
    const c = coverCrop(1000, 1000, 1600, 900);
    expect(c.x).toBe(0);
    expect(c.w).toBe(1);
    expect(c.h).toBeCloseTo(9 / 16);
    expect(c.y).toBeCloseTo((1 - 9 / 16) / 2);
  });

  it('coverCrop is the whole picture when the box has the picture’s aspect', () => {
    expect(coverCrop(4000, 3000, 800, 600)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('clampCrop keeps the rectangle inside the picture and usable', () => {
    expect(clampCrop({ x: -0.2, y: 0.9, w: 0.5, h: 0.5 })).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
    expect(clampCrop({ x: 0.2, y: 0.2, w: 2, h: 0 })).toEqual({ x: 0, y: 0.2, w: 1, h: 0.01 });
  });

  it('isFullCrop tells the whole picture from a crop', () => {
    expect(isFullCrop({ x: 0, y: 0, w: 1, h: 1 })).toBe(true);
    expect(isFullCrop({ x: 0.1, y: 0, w: 0.9, h: 1 })).toBe(false);
  });
});
