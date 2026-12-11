import { describe, expect, it } from 'vitest';
import { countRuns, runsSince } from '../src/runs';

describe('countRuns', () => {
  it('reads the common report: problems by level, looks with a picture, and their layout findings as warnings', () => {
    const report = {
      at: '2026-01-01T00:00:00.000Z',
      kind: 'design',
      problems: [
        { level: 'error', file: 'canvas.json', code: 'badFile' },
        { level: 'warning', file: 'Main.dc.html', code: 'missingFile' },
      ],
      looks: [
        { pick: 'Main.dc.html', file: 'Main.dc.html', picture: 'renders/look/Main.png', problems: [{ rule: 'clipped' }, { rule: 'contrast' }] },
        { pick: 'Other.dc.html', file: 'Other.dc.html' },
      ],
    };
    expect(countRuns(report)).toEqual({ errors: 1, warnings: 3, pictures: 1 });
  });

  it('reads a deck report: slide findings and deck findings are warnings, a kept picture counts', () => {
    const report = {
      at: '2026-01-01T00:00:00.000Z',
      kind: 'slides',
      slides: [
        { id: 'cover', picture: 'renders/look/cover.png', problems: [] },
        { id: 'draft', problems: [{ rule: 'broken' }, { rule: 'short' }] },
      ],
      deck: [{ rule: 'placeholder', file: 'slides/draft.html' }],
    };
    expect(countRuns(report)).toEqual({ errors: 0, warnings: 3, pictures: 1 });
  });

  it('reads a dashboard report: errors and drawn findings', () => {
    expect(countRuns({ at: '2026-01-01T00:00:00.000Z', errors: [{ text: 'boom' }], drawn: [{ rule: 'nan' }, { rule: 'empty' }] })).toEqual({ errors: 1, warnings: 2, pictures: 0 });
  });

  it('knows nothing about a report with no known shape', () => {
    expect(countRuns(null)).toBeNull();
    expect(countRuns({})).toBeNull();
    expect(countRuns({ at: '2026-01-01T00:00:00.000Z' })).toBeNull();
  });

  it('counts an empty common report as checked and clean', () => {
    expect(countRuns({ at: '2026-01-01T00:00:00.000Z', kind: 'docs', problems: [], looks: [] })).toEqual({ errors: 0, warnings: 0, pictures: 0 });
  });
});

describe('runsSince', () => {
  it('is true for a report written at or after the run began (a second of slack)', () => {
    const started = Date.parse('2026-01-01T00:01:00.000Z');
    expect(runsSince({ at: '2026-01-01T00:01:01.000Z' }, started)).toBe(true);
    expect(runsSince({ at: '2026-01-01T00:00:59.500Z' }, started)).toBe(true);
    expect(runsSince({ at: '2026-01-01T00:00:00.000Z' }, started)).toBe(false);
    expect(runsSince({}, started)).toBe(false);
    expect(runsSince(null, started)).toBe(false);
  });
});
