/** Flat 3D (`.design/motion-enhancement-2026-12.md` §4): key tracks, parallax depth, perspective, the agent's ops and the vector check. */
import { describe, expect, it } from 'vitest';
import { editMotion, outlineMotion, parseDc, parseKeys, planScene, sampleScene, screenCounter, vectorCheck, type Box, type MotionJson, type MotionValues, type SceneElement } from '../src';

const el = (attrs: Record<string, string>, extra: Partial<SceneElement> = {}): SceneElement => ({ tag: 'div', attrs, parent: 0, ...extra });
const section = (attrs: Record<string, string> = {}): SceneElement => ({ tag: 'section', attrs });
const V = (o: Partial<MotionValues>): MotionValues => ({ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0, clip: 0, ...o });
const FRAME: Box = { x: 0, y: 0, w: 1000, h: 500 };

describe('flat-3D tracks', () => {
  it('parses rotateX, rotateY and z and samples them', () => {
    expect(parseKeys('rotateY: 0@0 180@1s ease-in-out; z: 0@0 50@1s')).toHaveLength(2);
    const els = [section(), el({ id: 'c', 'data-keys': 'rotateY: 0@0 180@1s linear; z: 0@0 40@1s linear' })];
    const plan = planScene(els, 2000);
    expect(plan.issues).toEqual([]);
    const v = sampleScene(plan, 2, 500);
    expect(v[1].rotateY).toBeCloseTo(90, 5);
    expect(v[1].z).toBeCloseTo(20, 5);
    expect(sampleScene(plan, 2, 1500)[1].rotateY).toBeCloseTo(180, 5);
  });
  it('reports a bad data-persp and a data-depth in the wrong place', () => {
    const plan = planScene([section({ 'data-persp': '5px' }), el({ 'data-depth': '9' }), el({ 'data-depth': '0.5', 'data-screen': '' }), el({ 'data-depth': '0.5' }, { parent: 1 })], 2000);
    expect(plan.issues.map((i) => i.message).join('\n')).toMatch(/data-persp "5px"[\s\S]*not a number from 0 to 4[\s\S]*say the same thing[\s\S]*child of the section/);
    expect(planScene([section({ 'data-persp': '900px' }), el({ 'data-depth': '0.4' })], 2000).issues).toEqual([]);
  });
});

describe('parallax depth', () => {
  const box: Box = { x: 100, y: 50, w: 200, h: 80 };
  const sec = V({ x: 120, y: -40, scale: 1.6, rotate: 8 });
  it('depth 0 is the screen layer and depth 1 moves with the world', () => {
    const own = V({ x: 10, y: 5 });
    const screen = screenCounter(sec, own, FRAME, box);
    expect(screenCounter(sec, own, FRAME, box, 0)).toEqual(screen);
    const world = screenCounter(sec, own, FRAME, box, 1);
    expect(world.x).toBeCloseTo(0, 9);
    expect(world.y).toBeCloseTo(0, 9);
    expect(world.scale).toBeCloseTo(1, 9);
    expect(world.rotate).toBeCloseTo(0, 9);
  });
  it('a far layer moves less than the world, a near one more', () => {
    const plan = planScene([section({ 'data-keys': 'x: 0@0 200@1s linear' }), el({ id: 'far', 'data-depth': '0.25' }), el({ id: 'near', 'data-depth': '2' })], 2000);
    const v = sampleScene(plan, 3, 1000, undefined, { box: (i) => (i === 0 ? FRAME : { x: 400, y: 200, w: 100, h: 100 }) });
    // the value is the counter: the section's 200 px move plus this makes 0.25 × 200 = 50 and 2 × 200 = 400 on screen
    expect(v[1].x).toBeCloseTo(-150, 6);
    expect(v[2].x).toBeCloseTo(200, 6);
  });
});

describe('the agent surface', () => {
  const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a'], audio: [] });
  const SRC = '<section><div id="far">a</div><div id="card" data-keys="rotateY: 0@0 180@1s"><p>x</p></div><aside>n</aside></section>\n';
  const files = { 'motion.json': MOTION, 'scenes/a.html': SRC };
  it('writes data-depth and data-persp, and refuses what does not fit', () => {
    const r = editMotion(files, [{ op: 'setDepth', scene: 'a', target: 'far', depth: 0.3 }, { op: 'setPersp', scene: 'a', target: 0, persp: 900 }]);
    const out = r.ok ? r.files['scenes/a.html'] : '';
    expect(out).toContain('data-depth="0.3"');
    expect(out).toContain('data-persp="900px"');
    const cleared = editMotion({ ...files, 'scenes/a.html': out }, [{ op: 'setDepth', scene: 'a', target: 'far', depth: null }]);
    expect(cleared.ok && cleared.files['scenes/a.html']).not.toContain('data-depth');
    for (const op of [{ op: 'setDepth', scene: 'a', target: 'far', depth: 7 }, { op: 'setDepth', scene: 'a', target: 0, depth: 1 }, { op: 'setPersp', scene: 'a', target: 0, persp: 5 }]) {
      const bad = editMotion(files, [op]);
      expect(bad.ok ? null : bad.error.code).toBe('bad3d');
    }
  });
  it('shows depth and perspective in the outline', () => {
    const r = editMotion(files, [{ op: 'setDepth', scene: 'a', target: 'far', depth: 0.3 }, { op: 'setPersp', scene: 'a', target: 0, persp: 900 }]);
    const els = outlineMotion({ ...files, ...(r.ok ? r.files : {}) }).scenes[0].elements;
    expect(els.find((e) => e.id === 'far')?.depth).toBe(0.3);
    expect(els.find((e) => e.index === 0)?.persp).toBe(900);
  });
});

describe('vector check', () => {
  it('says 3D plays flat in Lottie and SVG', () => {
    const motion = { v: 1, title: 'S', formats: { wide: { size: [1280, 720] } }, fps: 10, order: ['a'], audio: [] } as unknown as MotionJson;
    const issues = vectorCheck(motion, { a: '<section data-persp="900px"><div id="c" data-keys="rotateY: 0@0 180@1s"></div></section>' });
    expect(issues.filter((i) => i.code === 'flat3d').length).toBeGreaterThan(0);
    expect(vectorCheck(motion, { a: '<section><div id="c" data-depth="0.5"></div></section>' }).some((i) => i.code === 'flat3d')).toBe(false);
    void parseDc;
  });
});
