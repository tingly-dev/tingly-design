import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expandScore, parseScore, scoreBeatTable, scoreIssues } from '../src';

const DIR = new URL('../../../.claude/skills/motion/reference/score-recipes/', import.meta.url);
const files = readdirSync(DIR).filter((f) => f.endsWith('.score.json'));

describe('the skill\'s score recipes', () => {
  it('has the five named in score.md', () => {
    expect(files.sort()).toEqual(['cinematic-rise.score.json', 'corporate-uplift.score.json', 'lofi.score.json', 'piano-ballad.score.json', 'playful-pizz.score.json']);
  });
  for (const f of files) {
    it(`${f} is clean, plays, and gives a beat table`, () => {
      const s = parseScore(readFileSync(new URL(f, DIR), 'utf8'))!;
      expect(scoreIssues(s)).toEqual([]);
      const x = expandScore(s);
      expect(x.events.length).toBeGreaterThan(50);
      const t = scoreBeatTable(s);
      expect(t.sections.at(-1)!.end).toBeCloseTo(x.duration * 1000, -1);
    });
  }
});
