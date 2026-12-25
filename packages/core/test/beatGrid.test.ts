import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { editMotion, parseScore, scoreBeatTable, formatRef, gridLines, parseBeatTable, parseDc, parseGridRef, parseMotion, parseRef, planScene, sceneElements, sceneGridOf } from '../src';

const table = { bpm: 120, beats: Array.from({ length: 16 }, (_, i) => i * 500), downbeats: [0, 2000, 4000, 6000], sections: [{ name: 'intro', at: 0 }, { name: 'chorus', at: 4000 }] };
const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a', 'b'], audio: [{ src: 'audio/song.mp3', start: 1, offset: 0.5 }] });
const A = `<section id="a" data-duration="4s"><h1 id="t" data-in="rise 400ms @480ms">One</h1><p id="p" data-in="fade 300ms @1.3s">Two</p></section>\n`;
const B = `<section id="b" data-duration="4s"><h1 id="u" data-in="rise 400ms @beat:9">Three</h1></section>\n`;
const files = { 'motion.json': MOTION, 'scenes/a.html': A, 'scenes/b.html': B, 'audio/song.beats.json': JSON.stringify(table) };
const ok = (r: ReturnType<typeof editMotion>) => {
  if (!r.ok) throw new Error(`${r.error.code} ${JSON.stringify(r.error.params)}`);
  return r;
};

describe('beat references', () => {
  it('parse and print', () => {
    expect(parseGridRef('beat:16')).toEqual({ kind: 'beat', n: 16 });
    expect(parseGridRef('beat:0')).toBeNull();
    expect(parseRef('section:chorus+200ms')).toMatchObject({ grid: { kind: 'section', name: 'chorus' }, offset: 200 });
    expect(formatRef(parseRef('bar:5-1s')!)).toBe('bar:5-1s');
  });
  it('the table is read from a beats file and rejects bad ones', () => {
    expect(parseBeatTable(JSON.stringify(table))).toMatchObject({ bpm: 120 });
    expect(parseBeatTable('{"beats":[]}')).toHaveProperty('error');
    expect(parseBeatTable('x')).toHaveProperty('error');
  });
  it('the grid lands in scene time through the clip start, offset, scene start and speed', () => {
    const g = { ...table, start: 1, offset: 0.5 };
    // the table's beat 1 (0 ms) plays at 1 s − 0.5 s = 0.5 s of the video
    expect(sceneGridOf(g, 0)!.beats.slice(0, 3)).toEqual([500, 1000, 1500]);
    expect(sceneGridOf(g, 4000)!.beats[0]).toBe(-3500);
    expect(sceneGridOf(g, 0, 2)!.beats[1]).toBe(2000);
  });
  it('planScene places an entrance on the beat; with no grid the reference is an error', () => {
    const els = sceneElements(parseDc(B), 'wide', ['wide']).map((x) => x.element);
    const grid = sceneGridOf({ ...table, start: 0, offset: 0 }, 0);
    expect(planScene(els, 4000, grid).plans.find((p) => p.kind === 'in')!.delay).toBe(4000);
    expect(planScene(els, 4000).issues.map((i) => i.message).join()).toContain('no beat grid');
    const far = sceneGridOf({ ...table, beats: [0, 500] }, 0);
    expect(planScene(els, 4000, far).issues.map((i) => i.message).join()).toContain('only 2 beats');
  });
});

describe('setGrid and snapToBeats', () => {
  const withGrid = ok(editMotion(files, [{ op: 'setGrid', src: 'audio/song.beats.json' }]));
  const gridded = { ...files, ...withGrid.files };
  it('copies the table into motion.json with the clip it plays from', () => {
    const m = parseMotion(withGrid.files['motion.json']);
    expect(m.grid).toMatchObject({ src: 'audio/song.beats.json', start: 1, offset: 0.5, bpm: 120 });
    expect(m.grid!.beats).toHaveLength(16);
    expect(ok(editMotion(gridded, [{ op: 'setGrid', src: null }])).files['motion.json']).not.toContain('"grid"');
    const bad = editMotion(files, [{ op: 'setGrid', src: 'audio/nope.beats.json' }]);
    expect(bad.ok).toBe(false);
  });
  it('snaps entrances onto beats and keeps them as references', () => {
    // the grid puts beat 1 at 500 ms in scene a
    const r = ok(editMotion(gridded, [{ op: 'snapToBeats', scene: 'a', grid: 'beat', tolerance: 100 }]));
    const out = r.files['scenes/a.html'];
    expect(out).toMatch(/id="t"[^>]*data-in="rise 400ms @beat:1"/); // 480 → 500, 20 ms away
    expect(out).toMatch(/id="p"[^>]*@1\.3s/); // 1300 is 200 ms from 1500 and 1000+: too far
    const half = ok(editMotion(gridded, [{ op: 'snapToBeats', scene: 'a', grid: 'half', tolerance: 100, targets: ['p'] }])).files['scenes/a.html'];
    expect(half).toMatch(/id="p"[^>]*@beat:2\+250ms/); // 1250 is 50 ms from 1300
    // the reference then plans to the number it names
    const els = sceneElements(parseDc(out), 'wide', ['wide']).map((x) => x.element);
    expect(planScene(els, 4000, sceneGridOf(parseMotion(gridded['motion.json']).grid, 0)).plans.find((p) => p.kind === 'in')!.delay).toBe(500);
  });
  it('says when there is no grid or nothing to snap', () => {
    expect(editMotion(files, [{ op: 'snapToBeats', scene: 'a' }])).toMatchObject({ ok: false, error: { code: 'noGrid' } });
    expect(editMotion(gridded, [{ op: 'snapToBeats', scene: 'a', tolerance: 5 }])).toMatchObject({ ok: false, error: { code: 'nothingToSnap' } });
  });
  it('snaps a scene end to the bar', () => {
    const r = ok(editMotion(gridded, [{ op: 'setSceneDuration', scene: 'a', duration: '3.7s', snap: 'bar' }]));
    // bars at 500, 2500, 4500: 3.7 s is nearest 4.5 s
    expect(r.files['scenes/a.html']).toContain('data-duration="4.5s"');
  });
  it('lists grid lines inside a scene', () => {
    const g = sceneGridOf({ ...table }, 0)!;
    expect(gridLines(g, 'half', 1000).map((l) => l.at)).toEqual([0, 250, 500, 750, 1000]);
  });
});

describe('score beats drive the grid', () => {
  const score = parseScore(readFileSync(new URL('../../../.claude/skills/motion/reference/score-example.json', import.meta.url), 'utf8'))!;
  const table = scoreBeatTable(score);
  const piece = (extra: Record<string, string>) => ({ 'motion.json': MOTION, 'scenes/a.html': A, 'scenes/b.html': B, ...extra });
  it('the table a score writes is read as it is, bare, in `score beats --json`\'s wrapper, or straight from the score', () => {
    const bare = ok(editMotion(piece({ 'audio/s.beats.json': JSON.stringify(table) }), [{ op: 'setGrid', src: 'audio/s.beats.json' }]));
    const wrapped = ok(editMotion(piece({ 'audio/s.beats.json': JSON.stringify({ beats: table }) }), [{ op: 'setGrid', src: 'audio/s.beats.json' }]));
    const direct = ok(editMotion(piece({ 'scores/s.score.json': JSON.stringify(score) }), [{ op: 'setGrid', src: 'scores/s.score.json' }]));
    const grids = [bare, wrapped, direct].map((r) => parseMotion(r.files['motion.json']).grid!);
    for (const g of grids) {
      expect(g.beats).toEqual(table.beats);
      expect(g.downbeats).toEqual(table.downbeats);
      expect(g.sections.map((x) => x.name)).toEqual(table.sections.map((x) => x.name));
    }
  });
  it('snapToBeats lands on the score\'s own beats', () => {
    const files = piece({ 'scores/s.score.json': JSON.stringify(score) });
    const gridded = { ...files, ...ok(editMotion(files, [{ op: 'setGrid', src: 'scores/s.score.json' }])).files };
    // hand-time an entrance 30 ms after the score's third beat, then snap it back
    const third = Math.round(table.beats[2]);
    const hand = { ...gridded, 'scenes/a.html': A.replace('@480ms', `@${third + 30}ms`) };
    const out = ok(editMotion(hand, [{ op: 'snapToBeats', scene: 'a', targets: ['t'], grid: 'beat', tolerance: 60 }])).files['scenes/a.html'];
    expect(out).toMatch(/id="t"[^>]*@beat:3/);
  });
});

describe('motion_look picks the frames', () => {
  const gridded = () => ({ ...files, ...ok(editMotion(files, [{ op: 'setGrid', src: 'audio/song.beats.json' }])).files });
  it('uses what was asked, else the beats, else the scenes', async () => {
    const { lookFrames } = await import('../src');
    expect(lookFrames(files, { at: [0, 1500, 99999] }).frames.map((f) => f.t)).toEqual([0, 1500, 7999]);
    expect(lookFrames(files, { every: 2000 }).frames.map((f) => f.t)).toEqual([0, 2000, 4000, 6000]);
    // no beats and no grid: the middle of each scene
    expect(lookFrames(files).frames.map((f) => f.label.split(' ')[0])).toEqual(['a', 'b']);
    // with a grid: the bars of the music, at most one every 1.5 s
    const g = lookFrames(gridded()).frames;
    expect(g.length).toBeGreaterThan(1);
    expect(g.every((f) => f.label.startsWith('bar'))).toBe(true);
    expect(lookFrames(gridded(), { by: 'scenes', max: 1 }).frames).toHaveLength(1);
  });
});

describe('the check reads the grid too', () => {
  it('a start on a beat is no problem when motion.json has the grid, and an error when it has not', async () => {
    const { checkProject } = await import('../src');
    const bare = { 'motion.json': MOTION, 'scenes/a.html': A, 'scenes/b.html': B };
    expect(checkProject('motion', bare).map((p) => `${p.file}: ${p.message ?? p.code}`).join('\n')).toContain('no beat grid');
    const gridded = { ...bare, ...ok(editMotion({ ...bare, 'audio/song.beats.json': JSON.stringify(table) }, [{ op: 'setGrid', src: 'audio/song.beats.json' }])).files };
    expect(checkProject('motion', gridded).filter((p) => p.level === 'error')).toEqual([]);
  });
});
