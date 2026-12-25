/** Recipes and styles: one op expands into plain attributes, the result is a clean scene and plays as said. */
import { describe, expect, it } from 'vitest';
import { RECIPES, STYLES, parseRecipeFile, projectRecipes, checkScene, editMotion, expandRecipe, parseDc, planScene, sampleScene, sceneElements } from '../src';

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

describe('scrolled-page recipes', () => {
  const PAGE = `<section id="a" data-scroll="3000px 1000px 200" data-duration="10s" style="background:#fff">
<h1 id="title" style="position:absolute;left:0px;top:100px;width:500px;height:80px;margin:0px">Hi</h1>
<p id="sub" style="position:absolute;left:0px;top:200px;width:500px;height:40px;margin:0px">There</p>
<h2 id="stage" style="position:absolute;left:0px;top:1100px;width:400px;height:80px;margin:0px">Three</h2>
<div id="s1" style="position:absolute;left:500px;top:1100px;width:300px;height:200px"></div>
<div id="s2" style="position:absolute;left:500px;top:1100px;width:300px;height:200px"></div>
<p id="n1" style="position:absolute;left:0px;top:2000px;width:200px;height:50px;margin:0px">1200</p>
<p id="n2" style="position:absolute;left:300px;top:2000px;width:200px;height:50px;margin:0px">36</p>
<div id="l1" style="position:absolute;left:0px;top:1500px;width:100px;height:100px"></div>
<div id="l2" style="position:absolute;left:300px;top:1500px;width:100px;height:100px"></div>
<h2 id="go" style="position:absolute;left:0px;top:2500px;width:400px;height:80px;margin:0px">Go</h2>
<div id="btn" style="position:absolute;left:0px;top:2600px;width:200px;height:60px"></div>
<aside>n</aside></section>
`;
  const pf = { 'motion.json': JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1000, 1000] } }, fps: 30, order: ['a'], audio: [] }), 'scenes/a.html': PAGE };
  const apply = (recipe: string, targets: Record<string, unknown>, params: Record<string, unknown> = {}) => {
    const r = editMotion(pf, [{ op: 'applyRecipe', scene: 'a', recipe, targets, params }]);
    if (!r.ok) throw new Error(`${r.error.code}: ${JSON.stringify(r.error.params)}`);
    return r.files['scenes/a.html'];
  };
  const clean = (src: string) => checkScene(parseDc(src), 'a').filter((i) => i.level === 'error');
  it('pinned-steps pins the stage and the cards for the whole stretch and trades the cards by opacity', () => {
    const out = apply('pinned-steps', { stage: 'stage', steps: ['s1', 's2'] }, { start: 5500, each: 2000 });
    expect(out).toMatch(/id="stage"[^>]*data-pin="5\.5s 9\.5s"/);
    expect(out).toMatch(/id="s2"[^>]*data-pin="5\.5s 9\.5s"/);
    expect(clean(out)).toEqual([]);
    const els = sceneElements(parseDc(out), 'wide', ['wide']).map((x) => x.element);
    const plan = planScene(els, 10000);
    expect(plan.issues.filter((i) => i.level === 'error')).toEqual([]);
    const at = (t: number, id: string) => sampleScene(plan, els.length, t)[els.findIndex((e) => e.attrs.id === id)];
    expect(at(6000, 's1').opacity).toBe(1);
    expect(at(6000, 's2').opacity).toBe(0);
    expect(at(8000, 's2').opacity).toBe(1);
    expect(at(9500, 's2').opacity).toBe(0);
  });
  it('hero, stat-row, parallax-stack and cta write plain attributes that check clean', () => {
    const hero = apply('hero', { title: 'title', lines: ['sub'] });
    expect(hero).toMatch(/id="title"[^>]*data-keys="[^"]*y: 0@0s -90@3s/);
    const stats = apply('stat-row', { values: ['n1', 'n2'] }, { start: 8000 });
    expect(stats).toMatch(/id="n1"[^>]*data-in="count/);
    expect(stats).toContain('data-stagger');
    const par = apply('parallax-stack', { layers: ['l1', 'l2'] }, { until: 6000 });
    expect(par).toMatch(/id="l1"[^>]*data-depth="0.3"/);
    expect(par).toMatch(/id="l2"[^>]*data-depth="1.5"/);
    const cta = apply('cta', { headline: 'go', button: 'btn' }, { start: 9000 });
    expect(cta).toMatch(/id="btn"[^>]*data-in="pop/);
    for (const out of [hero, stats, par, cta]) expect(clean(out)).toEqual([]);
  });
});

describe('project recipes (effects/<name>.recipe.json)', () => {
  const recipe = {
    summary: 'items lift in, then the first one pulses',
    roles: [{ name: 'items', many: true, note: 'the items' }, { name: 'hero', note: 'one element' }],
    params: { each: { type: 'ms', default: 100, min: 20, max: 1000, note: 'gap' }, shape: { type: 'enum', default: 'rise', options: ['rise', 'pop'], note: 'how' } },
    ops: [
      { $each: 'items', do: { op: 'setEntrance', target: '$item', preset: '$shape', duration: 500 } },
      { op: 'stagger', targets: '$items', each: '$each', start: { $add: ['$each', 200] } },
      { op: 'setEntrance', target: '$hero', preset: 'pop', duration: 400, start: { $mul: ['$each', 10] } },
      { op: 'markRecipe', target: { $first: 'items' } },
    ],
  };
  const withFile = { ...files, 'effects/lift-in.recipe.json': JSON.stringify(recipe) };
  it('is applied like a built-in one, expanded into plain attributes', () => {
    const r = editMotion(withFile, [{ op: 'applyRecipe', scene: 'a', recipe: 'lift-in', targets: { items: ['l1', 'l2'], hero: 'title' }, params: { each: 150, shape: 'pop' } }]);
    expect(r.ok).toBe(true);
    const out = (r as { files: Record<string, string> }).files['scenes/a.html'];
    expect(out).toMatch(/id="l1"[^>]*data-in="pop"/);
    expect(out).toMatch(/<ul id="list"[^>]*data-stagger="150ms @350ms/);
    expect(out).toMatch(/id="title"[^>]*data-in="pop 400ms @1\.5s/);
    expect(out).toMatch(/id="l1"[^>]*data-recipe="lift-in; each:150; shape:pop"/);
  });
  it('says what is wrong with a file and does not shadow a built-in', () => {
    expect(parseRecipeFile('effects/x.recipe.json', '{').ok).toBe(false);
    expect(parseRecipeFile('effects/x.recipe.json', JSON.stringify({ ...recipe, ops: [{ op: 'setEntrance', target: '$nope' }] }))).toMatchObject({ ok: false, detail: expect.stringContaining('$nope') });
    const shadow = { ...files, 'effects/card-flip.recipe.json': JSON.stringify(recipe) };
    const r = editMotion(shadow, [{ op: 'applyRecipe', scene: 'a', recipe: 'card-flip', targets: { front: 'front', back: 'back' } }]);
    expect(r.ok).toBe(true);
    expect(projectRecipes(withFile).defs.map((d) => d.id)).toEqual(['lift-in']);
  });
});
