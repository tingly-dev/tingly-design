import { describe, expect, it } from 'vitest';
import { checkScene, editMotion, parseDc, parseMotion, parseTransition, planScene, sampleScene, sceneElements, vectorCheck } from '../src';

const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a', 'b'], audio: [] });
const A = `<section id="a" data-duration="3s"><div id="m" style="position:absolute;left:0;top:0;width:100px;height:100px"></div><svg id="v" viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg></section>\n`;
const B = `<section id="b" data-duration="3s"><h1>x</h1></section>\n`;
const files = { 'motion.json': MOTION, 'scenes/a.html': A, 'scenes/b.html': B };
const ok = (r: ReturnType<typeof editMotion>) => {
  if (!r.ok) throw new Error(`${r.error.code} ${JSON.stringify(r.error.params)}`);
  return r;
};

describe('mask and stroke tracks, iris and wipe', () => {
  it('writes and plans circle and draw tracks', () => {
    const out = ok(
      editMotion(files, [
        { op: 'setKeys', scene: 'a', target: 'm', prop: 'circle', keys: [{ t: 500, v: 0 }, { t: 1500, v: 100 }] },
        { op: 'setKeys', scene: 'a', target: 'v', prop: 'draw', keys: [{ t: 0, v: 0 }, { t: 1000, v: 100 }] },
      ]),
    ).files['scenes/a.html'];
    expect(out).toMatch(/id="m"[^>]*data-keys="circle: 0@500ms 100@1\.5s/);
    const els = sceneElements(parseDc(out), 'wide', ['wide']).map((x) => x.element);
    const plan = planScene(els, 3000);
    expect(plan.issues).toEqual([]);
    const at = (t: number) => sampleScene(plan, els.length, t);
    const m = els.findIndex((e) => e.attrs.id === 'm');
    const v = els.findIndex((e) => e.attrs.id === 'v');
    expect(at(1000)[m].circle).toBeCloseTo(50, 0);
    expect(at(0)[v].draw).toBe(0);
    expect(at(500)[v].draw).toBeCloseTo(50, 0);
    expect(at(2000)[m].circle).toBe(100);
    expect(checkScene(parseDc(out), 'a').filter((i) => i.level === 'error')).toEqual([]);
  });
  it('knows wipe and iris, and the vector check says masks are left out', () => {
    const out = ok(editMotion(files, [{ op: 'setTransition', scene: 'a', kind: 'iris', duration: 700 }, { op: 'setKeys', scene: 'a', target: 'm', prop: 'circle', keys: [{ t: 0, v: 0 }, { t: 500, v: 100 }] }])).files['scenes/a.html'];
    expect(out).toContain('data-transition="iris 700ms"');
    expect(parseTransition('wipe 400ms')).toMatchObject({ kind: 'wipe', duration: 400 });
    expect(parseTransition('iris')).toMatchObject({ kind: 'iris' });
    const issues = vectorCheck(parseMotion(MOTION), { a: out, b: B });
    expect(issues.map((i) => i.code)).toContain('mask');
  });
});
