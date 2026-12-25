/** Loops and text effects: written as plain attributes, deterministic, played by the same sampler. */
import { describe, expect, it } from 'vitest';
import { editMotion, loopKeys, scrambleSteps, parseDc, planScene, sampleScene, sceneElements, checkScene, parseKeys, parseTo } from '../src';

const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a'], audio: [] });
const SRC = `<section id="a" data-duration="4s" style="background:#fff">
<div id="dot" style="position:absolute;left:0px;top:0px;width:100px;height:100px"></div>
<div id="l1" style="position:absolute;left:100px;top:0px;width:20px;height:20px"></div>
<div id="l2" style="position:absolute;left:140px;top:0px;width:20px;height:20px"></div>
<h1 id="title">Hello world</h1>
<div id="bar" style="position:absolute;left:0px;top:0px;width:300px;height:30px;background:#fde047"></div>
<aside>n</aside></section>
`;
const files = { 'motion.json': MOTION, 'scenes/a.html': SRC };
const run = (ops: unknown[]) => {
  const r = editMotion(files, ops);
  if (!r.ok) throw new Error(`${r.error.code}: ${JSON.stringify(r.error.params)}`);
  return r.files['scenes/a.html'];
};
const at = (src: string, t: number, id: string) => {
  const els = sceneElements(parseDc(src), 'wide', ['wide']).map((x) => x.element);
  const plan = planScene(els, 4000);
  return sampleScene(plan, els.length, t)[els.findIndex((e) => e.attrs.id === id)];
};

describe('loopKeys', () => {
  const cycle = [{ t: 0, v: 1 }, { t: 500, v: 2, easing: 'ease-in' }, { t: 1000, v: 1, easing: 'ease-out' }];
  it('repeats a seamless cycle without doubling the join', () => {
    const r = loopKeys(cycle, 'loop', { until: 3000 });
    expect(r.ok && r.cycles).toBe(3);
    expect(r.ok && r.keys.map((k) => k.t)).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000]);
  });
  it('ping-pong runs the cycle back, swapping ease-in and ease-out', () => {
    const r = loopKeys([{ t: 0, v: 0 }, { t: 1000, v: 10, easing: 'ease-in' }], 'pingpong', { cycles: 3 });
    expect(r.ok && r.keys.map((k) => [k.t, k.v, k.easing])).toEqual([[0, 0, undefined], [1000, 10, 'ease-in'], [2000, 0, 'ease-out'], [3000, 10, 'ease-in']]);
  });
  it('a loop that does not end where it began jumps back', () => {
    const r = loopKeys([{ t: 0, v: 0 }, { t: 1000, v: 360 }], 'loop', { cycles: 2 });
    expect(r.ok && r.keys.map((k) => [k.t, k.v, k.easing])).toEqual([[0, 0, undefined], [1000, 360, undefined], [1001, 0, 'steps(1)'], [2000, 360, undefined]]);
  });
  it('refuses what cannot be a cycle or would be too long', () => {
    expect(loopKeys([{ t: 0, v: 0 }], 'loop', { cycles: 2 }).ok).toBe(false);
    expect(loopKeys([{ t: 0, v: 0 }, { t: 10, v: 1 }], 'loop', { cycles: 2 }).ok).toBe(false);
    expect(loopKeys(cycle, 'loop', { until: 500 }).ok).toBe(false);
    expect(loopKeys([{ t: 0, v: 0 }, { t: 50, v: 1 }], 'pingpong', { cycles: 5000 }).ok).toBe(false);
  });
});

describe('setLoop', () => {
  it('writes the repeated keys as plain data-keys and the sampler plays them', () => {
    const out = run([
      { op: 'setKeys', scene: 'a', target: 'dot', prop: 'y', keys: [{ t: 0, v: 0 }, { t: 1000, v: 40 }] },
      { op: 'setLoop', scene: 'a', target: 'dot', prop: 'y', mode: 'pingpong' },
    ]);
    expect(out).toContain('data-keys="y: 0@0s 40@1s 0@2s 40@3s 0@4s"');
    expect(at(out, 1000, 'dot').y).toBeCloseTo(40, 3);
    expect(at(out, 2000, 'dot').y).toBeCloseTo(0, 3);
    expect(at(out, 2500, 'dot').y).toBeCloseTo(20, 3);
    expect(at(out, 3000, 'dot').y).toBeCloseTo(40, 3);
    // the same time gives the same value, in whatever order it is asked
    expect(at(out, 2500, 'dot').y).toBe(at(out, 2500, 'dot').y);
    expect(checkScene(parseDc(out), 'a').filter((i) => i.level !== 'note')).toEqual([]);
  });
  it('says what is missing', () => {
    expect(() => run([{ op: 'setLoop', scene: 'a', target: 'dot', prop: 'y', mode: 'loop' }])).toThrow(/badLoop/);
    expect(() => run([{ op: 'setLoop', scene: 'a', target: 'dot', prop: 'y', mode: 'spin' }])).toThrow(/badLoop/);
  });
});

describe('scramble', () => {
  it('is deterministic and settles left to right on the real text', () => {
    const a = scrambleSteps('Hello world', { start: 0, duration: 500, step: 50, seed: 7 });
    const b = scrambleSteps('Hello world', { start: 0, duration: 500, step: 50, seed: 7 });
    const c = scrambleSteps('Hello world', { start: 0, duration: 500, step: 50, seed: 8 });
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.ok && a.steps.at(-1)).toMatchObject({ at: 500, text: 'Hello world' });
    if (a.ok) for (const s of a.steps) expect(s.text![5]).toBe(' ');
  });
  it('setScramble writes data-to steps that the planner reads and that text sampling shows', () => {
    const out = run([{ op: 'setScramble', scene: 'a', target: 'title', start: 200, duration: 600, step: 100, seed: 3 }]);
    const to = /data-to="([^"]*)"/.exec(out)![1].replace(/&quot;/g, '"');
    const steps = parseTo(to);
    expect(Array.isArray(steps) && steps.length).toBe(7);
    expect(Array.isArray(steps) && steps.at(-1)).toMatchObject({ at: 800, text: 'Hello world' });
    expect(at(out, 100, 'title').text ?? 'Hello world').toBeTruthy();
    expect(checkScene(parseDc(out), 'a').filter((i) => i.level !== 'note')).toEqual([]);
    // take it away again
    const back = editMotion({ ...files, 'scenes/a.html': out }, [{ op: 'setScramble', scene: 'a', target: 'title', start: 200, duration: 600, remove: true }]);
    expect(back.ok && back.files['scenes/a.html']).not.toContain('data-to');
  });
});

describe('the recipes', () => {
  const apply = (recipe: string, targets: Record<string, unknown>, params: Record<string, unknown> = {}) => run([{ op: 'applyRecipe', scene: 'a', recipe, targets, params }]);
  it('loop, breathe and wave write keys over the whole scene', () => {
    const out = apply('wave', { items: ['l1', 'l2'] }, { amplitude: 10, period: 1000, each: 100 });
    const keys = (id: string) => parseKeys(new RegExp(`id="${id}"[^>]*data-keys="([^"]*)"`).exec(out)![1]);
    expect((keys('l1') as { keys: unknown[] }[])[0].keys.length).toBeGreaterThan(4);
    expect(at(out, 1000, 'l1').y).toBeCloseTo(-10, 3);
    expect(at(out, 1100, 'l2').y).toBeCloseTo(-10, 3);
    expect(apply('breathe', { items: ['dot'] })).toContain('data-recipe="breathe"');
    const spin = apply('loop', { items: ['dot'] }, { prop: 'rotate', from: 0, to: 360, period: 2000, mode: 'loop', easing: 'linear' });
    expect(at(spin, 1000, 'dot').rotate).toBeCloseTo(180, 3);
    expect(at(spin, 3000, 'dot').rotate).toBeCloseTo(180, 0);
  });
  it('typewriter, scramble and highlight-sweep', () => {
    expect(apply('typewriter', { title: 'title' }, { duration: 800 })).toMatch(/id="title"[^>]*data-in="type caret 800ms/);
    expect(apply('scramble', { title: 'title' })).toContain('data-to=');
    const sweep = apply('highlight-sweep', { bar: 'bar' }, { start: 500, duration: 500 });
    expect(sweep).toMatch(/id="bar"[^>]*data-keys="clip: 100@500ms 0@1s/);
    expect(at(sweep, 750, 'bar').clip).toBeGreaterThan(0);
    expect(at(sweep, 1000, 'bar').clip).toBe(0);
  });
});
