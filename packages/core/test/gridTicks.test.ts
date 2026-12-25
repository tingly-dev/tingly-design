import { describe, expect, it } from 'vitest';
import { gridSnapPoints, gridTicks, sceneGridOf } from '../src';

const table = { bpm: 120, beats: [0, 500, 1000, 1500, 2000, 2500], downbeats: [0, 2000], sections: [{ name: 'chorus', at: 2000 }] };

describe('gridTicks', () => {
  it('draws a bar line instead of a beat where a bar starts, and sections beside them', () => {
    const t = gridTicks(sceneGridOf(table, 0), 0, 3000);
    expect(t.filter((x) => x.kind === 'bar').map((x) => [x.at, x.n])).toEqual([[0, 1], [2000, 2]]);
    expect(t.filter((x) => x.kind === 'beat').map((x) => x.at)).toEqual([500, 1000, 1500, 2500]);
    expect(t.filter((x) => x.kind === 'section')).toEqual([{ at: 2000, kind: 'section', name: 'chorus' }]);
  });
  it('keeps to the span and to the piece’s own time (start and speed)', () => {
    const g = sceneGridOf({ ...table, start: 1 }, 0);
    expect(gridTicks(g, 1400, 2100).map((x) => x.at)).toEqual([1500, 2000]);
    expect(gridSnapPoints(sceneGridOf(table, 0, 2), 0, 1000)).toEqual([0, 1000]);
  });
  it('has nothing without a grid', () => {
    expect(gridTicks(undefined, 0, 1000)).toEqual([]);
    expect(gridSnapPoints(undefined, 0, 1000)).toEqual([]);
  });
});
