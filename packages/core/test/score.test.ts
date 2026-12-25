import { describe, expect, it } from 'vitest';
import {
  audioIssues,
  checkProject,
  expandScore,
  isMotionFile,
  isScorePath,
  newMotion,
  parseChord,
  parseKey,
  parseNotes,
  parsePer,
  parseScore,
  scoreBeatTable,
  scoreDuration,
  scoreIssues,
  type Score,
} from '../src';

const SCORE: Score = {
  v: 1,
  bpm: 120,
  key: 'A minor',
  sections: [
    { name: 'intro', bars: 2, energy: 0.3 },
    { name: 'drop', bars: 2, energy: 1 },
  ],
  parts: [
    { id: 'drums', inst: 'drums.808', in: ['drop'], pattern: { kick: 'x...x...x...x...', hat: 'x.x.x.x.x.x.x.x.' } },
    { id: 'pad', inst: 'pad.warm', chords: 'i VI III VII' },
    { id: 'bass', inst: 'bass.sub', follow: 'pad', rhythm: 'x...o...' },
    { id: 'lead', inst: 'lead.square', in: ['drop'], notes: 'A4/8 C5/8 E5/4 r/4' },
  ],
};

describe('score format', () => {
  it('reads keys, roman numerals, pitches and lengths', () => {
    expect(parseKey('A minor')).toEqual({ tonic: 9, minor: true });
    expect(parseKey('Bb major')).toEqual({ tonic: 10, minor: false });
    expect(parseKey('nonsense')).toBeNull();
    const am = parseKey('A minor')!;
    expect(parseChord('i', am)).toEqual({ root: 9, tones: [0, 3, 7] });
    expect(parseChord('VI', am)).toEqual({ root: 5, tones: [0, 4, 7] });
    expect(parseChord('V7', am)?.tones).toEqual([0, 4, 7, 10]);
    expect(parseChord('H', am)).toBeNull();
    expect(parseNotes('A4/8 C5 r/4. E5')?.map((t) => [t.note, t.beats])).toEqual([[69, 0.5], [72, 0.5], [null, 1.5], [76, 1.5]]);
    expect(parseNotes('A4/7')).toBeNull();
    expect(parsePer('1/2bar', 4)).toBe(2);
    expect(parsePer('2beat', 4)).toBe(2);
    expect(parsePer('fortnight', 4)).toBeNull();
  });

  it('accepts a good score and names every field that is wrong', () => {
    expect(scoreIssues(SCORE)).toEqual([]);
    const bad = parseScore(JSON.stringify({ bpm: 5, key: 'A minor', sections: [{ name: 'a', bars: 0 }, { name: 'a', bars: 1 }], parts: [{ id: 'x', inst: 'kazoo', in: ['nope'], chords: 'i ZZ' }, { id: 'x', inst: 'drums.808', pattern: { gong: 'x' } }, { id: 'b', inst: 'bass.sub', follow: 'ghost' }] }))!;
    const codes = scoreIssues(bad).map((i) => `${i.code}@${i.path}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        'score-bad-bpm@bpm',
        'score-bad-section-bars@sections[0].bars',
        'score-dup-section@sections[1].name',
        'score-bad-inst@parts[0].inst',
        'score-bad-in@parts[0].in',
        'score-bad-chord@parts[0].chords',
        'score-dup-part@parts[1].id',
        'score-bad-voice@parts[1].pattern.gong',
        'score-follow-missing@parts[2].follow',
      ]),
    );
    expect(scoreIssues({ ...SCORE, key: 'H' }).map((i) => i.code)).toContain('score-bad-key');
    expect(parseScore('not json')).toBeNull();
    expect(scoreIssues({ ...SCORE, synth: 2 }).map((i) => i.code)).toContain('score-bad-synth');
    expect(scoreIssues({ ...SCORE, parts: [{ id: 'p', inst: 'pad.warm', chords: 'i', notes: 'A4' }] }).map((i) => i.code)).toContain('score-part-mixed');
  });

  it('expands into timed notes: drums only in their sections, chords aligned to the score, bass on the roots', () => {
    const x = expandScore(SCORE);
    expect(x.duration).toBe(scoreDuration(SCORE));
    expect(x.duration).toBeCloseTo(8, 6); // 4 bars of 4 beats at 120 bpm
    expect(x.parts.map((p) => [p.id, p.program, p.drums])).toEqual([['drums', 25, true], ['pad', 89, false], ['bass', 38, false], ['lead', 80, false]]);
    const at = (part: number) => x.events.filter((e) => e.part === part);
    // drums: nothing in the 4 s of intro; kicks on beats of the drop
    expect(at(0).every((e) => e.at >= 4 - 1e-9)).toBe(true);
    expect(at(0).filter((e) => e.note === 36).map((e) => e.at)).toEqual([4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5]);
    // pad: bar 0 is Am (A C E), bar 1 is F; each chord lasts one bar (2 s)
    const pad = at(1);
    expect(pad.filter((e) => e.at === 0).map((e) => e.note).sort()).toEqual([57, 60, 64]);
    expect(pad.filter((e) => e.at === 2).map((e) => e.note).sort((a, b) => a - b)).toEqual([53, 57, 60]);
    // bass: roots of the pad's chords two octaves below; `o` is the octave
    const bass = at(2).filter((e) => e.at < 2);
    expect(bass.map((e) => e.note)).toEqual([45, 57, 45, 57].slice(0, bass.length));
    // lead: the line restarts with the drop and stops at the end
    expect(at(3)[0].at).toBe(4);
    expect(Math.max(...x.events.map((e) => e.at + e.dur))).toBeLessThanOrEqual(8 + 1e-9);
    // the same score always gives the same events
    expect(JSON.stringify(expandScore(parseScore(JSON.stringify(SCORE))!))).toBe(JSON.stringify(x));
  });

  it('mute and an unplayed part add nothing; energy changes loudness only', () => {
    const muted = expandScore({ ...SCORE, parts: SCORE.parts.map((p) => (p.id === 'drums' ? { ...p, mute: true } : p)) });
    expect(muted.events.some((e) => e.part === 0)).toBe(false);
    const quiet = expandScore({ ...SCORE, sections: SCORE.sections.map((s) => ({ ...s, energy: 0 })) });
    const loud = expandScore({ ...SCORE, sections: SCORE.sections.map((s) => ({ ...s, energy: 1 })) });
    expect(quiet.events.length).toBe(loud.events.length);
    expect(quiet.events[0].vel).toBeLessThan(loud.events[0].vel);
  });

  it('gives the beat table in the milliseconds the motion work reads', () => {
    const t = scoreBeatTable(SCORE);
    expect(t.bpm).toBe(120);
    expect(t.beats.slice(0, 5)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(t.beats.length).toBe(16);
    expect(t.downbeats).toEqual([0, 2000, 4000, 6000]);
    expect(t.sections).toEqual([
      { name: 'intro', at: 0, end: 4000, energy: 0.3 },
      { name: 'drop', at: 4000, end: 8000, energy: 1 },
    ]);
  });

  it('is a project file of a motion piece, and a clip may point at it only when scores are on', () => {
    expect(isScorePath('scores/theme.score.json')).toBe(true);
    expect(isScorePath('scores/../x.score.json')).toBe(false);
    expect(isScorePath('audio/theme.mp3')).toBe(false);
    expect(isMotionFile('scores/theme.score.json')).toBe(true);
    const m = { ...newMotion('x').motion, audio: [{ src: 'scores/theme.score.json' }] };
    expect(audioIssues(m).map((i) => i.code)).toEqual(['audio-bad-src']);
    expect(audioIssues(m, { scores: true })).toEqual([]);
  });
});

describe('ramps, sweeps, ducking and cues', () => {
  const base: Score = { v: 1, bpm: 120, key: 'A minor', sections: [{ name: 'build', bars: 4, ramp: 'up' }, { name: 'drop', bars: 2 }], parts: [] };

  it('an old score expands without controls, so its sound and cache key stay as they were', () => {
    expect(expandScore(SCORE).controls).toBeUndefined();
  });

  it('a ramp is expression steps that rise across the section; a sweep opens the filter; both stay on the part', () => {
    const x = expandScore({ ...base, parts: [{ id: 'p', inst: 'fx.sea', in: ['build'], notes: 'A3/1', sweep: 'open' }] });
    const level = x.controls!.filter((c) => c.cc === 11);
    const bright = x.controls!.filter((c) => c.cc === 74);
    expect(level.length).toBeGreaterThan(20);
    expect(level.every((c, i) => i === 0 || c.value >= level[i - 1].value)).toBe(true);
    expect(level[0].value).toBeLessThan(40);
    expect(bright.at(-1)!.value).toBeGreaterThan(55);
    expect(bright[0].value).toBeLessThan(20);
    expect(x.controls!.every((c) => c.part === 0)).toBe(true);
  });

  it('duck dips a part on every kick and brings it back', () => {
    const x = expandScore({ ...base, sections: [{ name: 'a', bars: 2 }], parts: [{ id: 'd', inst: 'drums.808', pattern: { kick: 'x...x...x...x...' } }, { id: 'p', inst: 'pad.warm', chords: 'i', duck: 0.8 }] });
    const c = x.controls!.filter((k) => k.part === 1 && k.cc === 11);
    expect(c.some((k) => k.value < 40)).toBe(true);
    expect(c.some((k) => k.value === 127)).toBe(true);
    expect(c[0].at).toBe(0);
  });

  it('a drum part takes ramp as hit strength and never as a controller', () => {
    const x = expandScore({ ...base, parts: [{ id: 'd', inst: 'drums.808', pattern: { kick: 'x...' } }] });
    expect(x.controls).toBeUndefined();
    const k = x.events.filter((e) => e.note === 36);
    expect(k.at(-1)!.vel).toBeGreaterThan(k[0].vel);
  });

  it('a cue plays a line once: at the start, or so that it ends at the end of the section', () => {
    const at = (cue: 'start' | 'end') => expandScore({ ...base, parts: [{ id: 'p', inst: 'timpani', in: ['build'], notes: 'A1/2 A1/2', cue }] }).events.map((e) => e.at);
    expect(at('start')).toEqual([0, 1]);
    expect(at('end')).toEqual([6, 7]);
  });

  it('checks the new fields', () => {
    const codes = (parts: Score['parts'], extra: Partial<Score> = {}) => scoreIssues({ ...base, ...extra, parts }).map((i) => `${i.level}:${i.code}`);
    expect(codes([{ id: 'p', inst: 'pad.warm', chords: 'i', ramp: [0, 2] }])).toContain('error:score-bad-ramp');
    expect(codes([{ id: 'p', inst: 'pad.warm', chords: 'i', sweep: 'wide' as never }])).toContain('error:score-bad-sweep');
    expect(codes([{ id: 'p', inst: 'pad.warm', chords: 'i', duck: 2 }])).toContain('error:score-bad-duck');
    expect(codes([{ id: 'p', inst: 'pad.warm', chords: 'i', cue: 'end' }])).toContain('error:score-bad-cue');
    expect(codes([{ id: 'd', inst: 'drums.808', pattern: { kick: 'x' }, duck: 0.5 }])).toContain('warning:score-drums-control');
    expect(codes([{ id: 'p', inst: 'pad.warm', chords: 'i' }], { sections: [{ name: 'a', bars: 1, ramp: 'sideways' as never }] })).toContain('error:score-bad-ramp');
    expect(codes([{ id: 'd', inst: 'drums.orchestra', pattern: { shaker: 'x.', claves: 'x.', crash: 'X' } }, { id: 'p', inst: 'choir.aahs', chords: 'i' }])).toEqual([]);
  });
});

describe('the switch: scores off leave a piece as it was', () => {
  const files = (clipSrc: string, score: string) => ({
    'motion.json': JSON.stringify({ v: 1, title: 'x', formats: { wide: { size: [1280, 720] } }, fps: 30, order: ['a'], audio: [{ src: clipSrc }], faces: {} }),
    'scenes/a.html': '<section id="a" data-duration="8s" style="background:#fff"><h1>x</h1></section>',
    'scores/theme.score.json': score,
  });
  const rules = (list: { code: string; rule?: string }[]) => list.filter((p) => p.code === 'audio').map((p) => p.rule);

  it('off: a score clip is an ordinary bad path and the score file is not read', () => {
    const p = checkProject('motion', files('scores/theme.score.json', '{"bpm":1}'), { present: () => true });
    expect(rules(p)).toEqual(['audio-bad-src']);
  });

  it('on: the clip is accepted and the score is checked, field by field', () => {
    expect(rules(checkProject('motion', files('scores/theme.score.json', JSON.stringify(SCORE)), { present: () => true, scores: true }))).toEqual([]);
    const bad = checkProject('motion', files('scores/theme.score.json', JSON.stringify({ ...SCORE, bpm: 1 })), { present: () => true, scores: true });
    expect(bad.filter((p) => p.rule === 'score-bad-bpm').map((p) => [p.file, p.params?.path])).toEqual([['scores/theme.score.json', 'bpm']]);
    expect(rules(checkProject('motion', files('scores/theme.score.json', 'nope'), { present: () => true, scores: true }))).toEqual(['score-bad-json']);
  });
});
