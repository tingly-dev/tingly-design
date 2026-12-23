import { describe, expect, it } from 'vitest';
import { fitScoreGrid } from '../src';

describe('fitScoreGrid', () => {
  it('finds a grid whose bar lines are on the cuts', () => {
    const cuts = [{ at: 6000 }, { at: 12000 }, { at: 16000 }];
    const [best] = fitScoreGrid(cuts, { bpm: [100, 140] });
    expect(best.worst).toBeLessThanOrEqual(10);
    expect(best.sections.filter((s) => s.cut != null).map((s) => s.cut)).toEqual([6000, 12000, 16000]);
  });
  it('says how far a cut that cannot land still is, and which share a bar', () => {
    const [best] = fitScoreGrid([{ at: 6000 }, { at: 6100 }], { bpm: [120, 120] });
    expect(best.shared).toEqual([6100]);
  });
  it('is empty with nothing to fit', () => {
    expect(fitScoreGrid([])).toEqual([]);
    expect(fitScoreGrid([{ at: 0 }])).toEqual([]);
  });
  it('sections add up to the piece length', () => {
    const [best] = fitScoreGrid([{ at: 5000 }], { bpm: [120, 120], duration: 21000 });
    const bars = best.sections.reduce((n, s) => n + s.bars, 0);
    expect(bars * best.barMs + best.start * 1000).toBeGreaterThanOrEqual(21000);
  });
});
