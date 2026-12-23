/** Recipes and styles: one op expands into plain attributes, the result is a clean scene and plays as said. */
import { describe, expect, it } from 'vitest';
import { RECIPES, STYLES, checkScene, editMotion, expandRecipe, parseDc, planScene, sampleScene, sceneElements } from '../src';

const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a'], audio: [] });
const SRC = `<section id="a" data-duration="6s" style="background:#fff">
<div id="back1" style="position:absolute;left:0px;top:0px;width:100px;height:100px"></div>
<div id="back2" style="position:absolute;left:200px;top:0px;width:100px;height:100px"></div>
<div id="front" style="position:absolute;left:400px;top:100px;width:200px;height:200px"><p>Before</p></div>
<div id="back" style="position:absolute;left:400px;top:100px;width:200px;height:200px"><p>After</p></div>
<h1 id="title">One word at a time</h1>
<ul id="list"><li id="l1">one</li><li id="l2">two</li><li id="l3">three</li></ul>
<aside>n</aside></section>
`;
const files = { 'motion.json': MOTION, 'scenes/a.html': SRC };
const run = (ops: unknown[]) => {
  const r = editMotion(files, ops);
  if (!r.ok) throw new Error(`${r.error.code}: ${JSON.stringify(r.error.params)}`);
  return r.files['scenes/a.html'];
};
const issues = (src: string) => checkScene(parseDc(src), 'a').filter((i) => i.level !== 'note');

describe('recipes', () => {
  it('card-flip: two faces, perspective, a half-way swap, and it plays as said', () => {
    const out = run([{ op: 'applyRecipe', scene: 'a', recipe: 'card-flip', targets: { front: 'front', back: 'back' }, params: { start: 1000, duration: 800 } }]);
    expect(out).toContain('data-persp="1400px"');
    expect(out).toMatch(/id="front"[^>]*data-keys="[^"]*rotateY: 0@1s 180@1\.8s/);
    expect(out).toMatch(/id="front"[^>]*data-recipe="card-flip; duration:800"/);
    expect(issues(out)).toEqual([]);
    const els = sceneElements(parseDc(out), 'wide', ['wide']).map((x) => x.element);
    const plan = planScene(els, 6000);
    const at = (t: number, id: string) => sampleScene(plan, els.length, t)[els.findIndex((e) => e.attrs.id === id)];
    expect(at(1400, 'front').rotateY).toBeCloseTo(90, 0);
    expect(at(1000, 'front').opacity).toBe(1);
    expect(at(1600, 'front').opacity).toBe(0);
    expect(at(1600, 'back').opacity).toBe(1);
    expect(at(2400, 'back').rotateY).toBeCloseTo(360, 0);
  });
  it('stagger-rise and pop-bounce write the parent’s stagger', () => {
    const out = run([{ op: 'applyRecipe', scene: 'a', recipe: 'stagger-rise', targets: { items: ['l1', 'l2', 'l3'] }, params: { each: '120ms' } }]);
    expect(out).toMatch(/<ul id="list"[^>]*data-stagger="120ms @300ms/);
    expect(out).toMatch(/id="l1"[^>]*data-in="rise snappy"/);
    expect(issues(out)).toEqual([]);
    const pop = run([{ op: 'applyRecipe', scene: 'a', recipe: 'pop-bounce', targets: { items: ['l1', 'l2'] } }]);
    expect(pop).toMatch(/id="l1"[^>]*data-in="pop 550ms[^"]*bouncy/);
  });
  it('title-split writes the entrance and the split', () => {
    const out = run([{ op: 'applyRecipe', scene: 'a', recipe: 'title-split', targets: { title: 'title' }, params: { by: 'chars', each: 30 } }]);
    expect(out).toMatch(/id="title"[^>]*data-in="rise 600ms @300ms snappy"[^>]*data-split="chars 30ms"/);
    expect(issues(out)).toEqual([]);
  });
  it('parallax-layers spreads depths and pushes the camera', () => {
    const out = run([{ op: 'applyRecipe', scene: 'a', recipe: 'parallax-layers', targets: { layers: ['back1', 'back2', 'front'] }, params: { far: 0.2, near: 1 } }]);
    expect(out).toMatch(/id="back1"[^>]*data-depth="0.2"/);
    expect(out).toMatch(/id="back2"[^>]*data-depth="0.6"/);
    expect(out).toMatch(/id="front"[^>]*data-depth="1"/);
    expect(out).toMatch(/<section[^>]*data-camera="all 1\.2/);
    expect(issues(out)).toEqual([]);
  });
  it('push-in frames the element and pulls back', () => {
    const out = run([{ op: 'applyRecipe', scene: 'a', recipe: 'push-in', targets: { focus: '#front' }, params: { zoom: 2 } }]);
    expect(out).toMatch(/data-camera="#front 2 1\.6s @600ms gentle, all 900ms @3\.4s/);
    expect(issues(out)).toEqual([]);
  });
  it('says what is wrong, with the way out', () => {
    const bad = (op: object) => {
      const r = editMotion(files, [{ op: 'applyRecipe', scene: 'a', ...op }]);
      return r.ok ? '' : `${r.error.code} ${r.error.params?.detail ?? ''}`;
    };
    expect(bad({ recipe: 'nope', targets: {} })).toMatch(/badRecipe.*recipes: card-flip/);
    expect(bad({ recipe: 'card-flip', targets: { front: 'front' } })).toMatch(/needs targets\.back/);
    expect(bad({ recipe: 'card-flip', targets: { front: 'front', back: 'back' }, params: { axis: 'z' } })).toMatch(/axis is one of y, x/);
    expect(bad({ recipe: 'card-flip', targets: { front: 'front', back: 'back' }, params: { speed: 2 } })).toMatch(/no parameter “speed”/);
    expect(bad({ recipe: 'card-flip', targets: { front: 'front', back: 'missing' } })).toMatch(/noTarget/);
  });
  it('every recipe expands with its defaults', () => {
    for (const r of RECIPES) {
      const targets = Object.fromEntries(r.roles.map((role) => [role.name, role.many ? ['a', 'b', 'c'] : 'a']));
      expect(expandRecipe(r.id, targets, {}).ok, r.id).toBe(true);
    }
  });
});

describe('styles', () => {
  const entrances = `<section id="a" data-duration="5s" style="background:#fff"><ul id="g" data-stagger="40ms"><li id="x" data-in="rise 900ms ease-out">x</li><li id="y" data-in="fade 100ms">y</li></ul><h1 id="t" data-in="type 1.2s">hello</h1><p id="o" data-out="fade 700ms">o</p><aside>n</aside></section>\n`;
  it('puts a mood on the whole scene and leaves typing alone', () => {
    const r = editMotion({ ...files, 'scenes/a.html': entrances }, [{ op: 'setStyle', scene: 'a', style: 'playful' }]);
    expect(r.ok).toBe(true);
    const out = r.ok ? r.files['scenes/a.html'] : '';
    expect(out).toMatch(/id="x"[^>]*data-in="rise 520ms[^"]*bouncy/);
    expect(out).toMatch(/id="y"[^>]*data-in="fade 520ms/);
    expect(out).toMatch(/id="t"[^>]*data-in="type 1\.2s"/);
    expect(out).toMatch(/id="o"[^>]*data-out="fade 300ms/);
    expect(out).toContain('data-stagger="90ms"');
    expect(out).toContain('data-transition="fade 400ms"');
    expect(issues(out)).toEqual([]);
    const again = editMotion({ ...files, 'scenes/a.html': out }, [{ op: 'setStyle', scene: 'a', style: 'playful' }]);
    expect(again.ok && again.changes.length).toBe(0);
  });
  it('knows its styles', () => {
    expect(STYLES.map((s) => s.id)).toEqual(['calm', 'punchy', 'playful', 'cinematic']);
    const r = editMotion(files, [{ op: 'setStyle', scene: 'a', style: 'loud' }]);
    expect(r.ok ? '' : r.error.code).toBe('badStyle');
  });
});
