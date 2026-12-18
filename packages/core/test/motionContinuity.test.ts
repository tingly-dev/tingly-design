/** The continuity vocabulary (`.design/motion-stack.md` §11): parsing, resolving, planning, sampling and the agent's ops. */
import { describe, expect, it } from 'vitest';
import {
  cameraPlans,
  clipInset,
  editMotion,
  fillOf,
  formatAnim,
  formatCamera,
  hardCuts,
  morphPlans,
  outlineMotion,
  parseAnim,
  parseBeats,
  parseCamera,
  parseKeys,
  parseRef,
  parseTo,
  planScene,
  resolveRefs,
  sampleScene,
  checkProject,
  type Box,
  type SceneElement,
} from '../src';

const el = (attrs: Record<string, string>, extra: Partial<SceneElement> = {}): SceneElement => ({ tag: 'div', attrs, parent: 0, ...extra });
const section = (attrs: Record<string, string> = {}): SceneElement => ({ tag: 'section', attrs });

describe('references', () => {
  it('reads beats and elements with offsets that carry a unit', () => {
    expect(parseRef('turn')).toEqual({ beat: 'turn', edge: 'start', offset: 0 });
    expect(parseRef('turn-200ms')).toEqual({ beat: 'turn', edge: 'start', offset: -200 });
    expect(parseRef('scene-2')).toEqual({ beat: 'scene-2', edge: 'start', offset: 0 });
    expect(parseRef('#title.end+0.1s')).toEqual({ id: 'title', edge: 'end', offset: 100 });
    expect(parseRef('#a.out')).toEqual({ id: 'a', edge: 'out', offset: 0 });
    expect(parseRef('2s')).toBeNull();
  });

  it('keeps a reference through parse and format', () => {
    const spec = parseAnim('rise 600ms @turn+200ms snappy', 'in');
    expect(spec).toMatchObject({ start: null, at: 'turn+200ms' });
    expect(formatAnim(spec as never, 'in')).toBe('rise 600ms @turn+200ms snappy');
    const keys = parseKeys('x: 0@turn 100@#a.end');
    expect(keys).toEqual([{ prop: 'x', keys: [{ t: 0, v: 0, ref: 'turn' }, { t: 0, v: 100, ref: '#a.end' }] }]);
    expect(parseTo('@turn 300ms; morph:#slot')).toMatchObject([{ atRef: 'turn', duration: 300, morph: 'slot' }]);
  });

  it('parses beats and refuses bad ones', () => {
    expect(parseBeats('hook 0, turn 2.4s')).toEqual([
      { name: 'hook', at: 0 },
      { name: 'turn', at: 2400 },
    ]);
    expect(parseBeats('end 2s')).toHaveProperty('error');
    expect(parseBeats('a 1s, a 2s')).toHaveProperty('error');
  });

  it('resolves beats, entrances, landings and exits', () => {
    const els = [
      section({ 'data-beats': 'turn 1s' }),
      el({ id: 'a', 'data-in': 'rise 500ms @turn' }),
      el({ id: 'b', 'data-in': 'fade 300ms @#a.end-100ms', 'data-out': 'fade 200ms @#c.out' }),
      el({ id: 'c', 'data-in': 'fade @#a', 'data-out': 'fade 300ms' }),
      el({ id: 'd', 'data-keys': 'x: 0@turn 100@end', 'data-to': '@#b.end text:hi @x' }, { text: 'x' }),
    ];
    const r = resolveRefs(els, 4000);
    expect(r.issues).toEqual([]);
    expect(r.elements[1].attrs['data-in']).toBe('rise 500ms @1000ms');
    expect(r.elements[2].attrs['data-in']).toBe('fade 300ms @1400ms');
    expect(r.elements[2].attrs['data-out']).toBe('fade 200ms @3700ms');
    expect(r.elements[3].attrs['data-in']).toBe('fade @1000ms');
    expect(r.elements[4].attrs['data-keys']).toBe('x: 0@1000ms 100@4000ms');
    // text after the step head is left alone
    expect(r.elements[4].attrs['data-to']).toBe('@1700ms text:hi @x');
  });

  it('places entrances after their anchors even through a stagger', () => {
    const els = [
      section({ 'data-beats': 'go 2s' }),
      el({ id: 'list', 'data-in': 'fade @#t.end', 'data-stagger': '100ms' }),
      el({ 'data-in': 'rise 400ms' }, { parent: 1 }),
      el({ 'data-in': 'rise 400ms' }, { parent: 1 }),
      el({ id: 't', 'data-in': 'fade 500ms @go' }),
    ];
    const plan = planScene(els, 6000);
    const starts = plan.plans.filter((p) => p.kind === 'in').map((p) => [p.index, p.delay]);
    expect(starts).toEqual([
      [1, 2500],
      [2, 2500],
      [3, 2600],
      [4, 2000],
    ]);
  });

  it('says what it cannot resolve and drops it', () => {
    const plan = planScene([section(), el({ id: 'a', 'data-in': 'fade @nope' }), el({ id: 'b', 'data-in': 'fade @#b.end' })], 4000);
    expect(plan.issues.map((i) => i.message)).toEqual(expect.arrayContaining([expect.stringContaining('no beat "nope"'), expect.stringContaining('loop')]));
  });
});

describe('the camera', () => {
  it('parses and formats shots', () => {
    const shots = parseCamera('all, #chart fit 1200ms @turn gentle, all 0.9 @end-1.5s');
    expect(shots).toMatchObject([
      { target: null, zoom: 1, duration: null },
      { target: 'chart', zoom: 'fit', duration: 1200, startRef: 'turn' },
      { target: null, zoom: 0.9, startRef: 'end-1.5s' },
    ]);
    expect(formatCamera(shots as never, (c) => (c.startsWith('linear(') ? 'gentle' : c))).toBe('all, #chart fit 1.2s @turn gentle, all 0.9 @end-1.5s');
    expect(parseCamera('all fit')).toHaveProperty('error');
  });

  it('centres an element and zooms round the frame centre', () => {
    const plan = planScene([section({ 'data-camera': '#a 2, all 1 1s' }), el({ id: 'a' })], 4000);
    expect(plan.issues).toEqual([]);
    const boxes: Box[] = [
      { x: 0, y: 0, w: 1000, h: 500 },
      { x: 700, y: 100, w: 100, h: 100 },
    ];
    const cam = plan.plans.find((p) => p.kind === 'camera')!;
    const steps = cameraPlans(cam, (i) => boxes[i]);
    expect(steps[0].keyframes[1]).toEqual({ translate: '-500px 200px', scale: '2' });
    const v = sampleScene(plan, 2, 500, undefined, { box: (i) => boxes[i] });
    expect(v[0]).toMatchObject({ x: -250, y: 100, scale: 1.5 });
    // the point framed lands on the frame centre: F + T + Z(C − F)
    const at0 = sampleScene(plan, 2, 0, undefined, { box: (i) => boxes[i] })[0];
    expect(500 + at0.x + at0.scale * (750 - 500)).toBeCloseTo(500);
    expect(250 + at0.y + at0.scale * (150 - 250)).toBeCloseTo(250);
  });

  it('frames a box with fit and needs an element in the scene', () => {
    const plan = planScene([section({ 'data-camera': '#a fit' }), el({ id: 'a' })], 4000);
    const steps = cameraPlans(plan.plans[0], (i) => [{ x: 0, y: 0, w: 1000, h: 500 }, { x: 0, y: 0, w: 200, h: 100 }][i]);
    expect(steps[0].keyframes[1].scale).toBe(String(0.8 * 5));
    expect(planScene([section({ 'data-camera': '#zz' })], 4000).issues[0].message).toContain('no element #zz');
  });
});

describe('morph, origin, clip, held tracks, caret end', () => {
  it('morphs onto another element’s box and look', () => {
    const plan = planScene(
      [section(), el({ id: 'b', style: 'width:100px;height:40px;border-radius:20px;background:#ffffff', 'data-to': '@1s 500ms; morph:#slot' }), el({ id: 'slot', style: 'border-radius:12px;background:#000000' })],
      4000,
    );
    expect(plan.issues).toEqual([]);
    const m = plan.plans.find((p) => p.morph)!;
    const boxes: Box[] = [
      { x: 0, y: 0, w: 1000, h: 500 },
      { x: 10, y: 20, w: 100, h: 40 },
      { x: 500, y: 100, w: 300, h: 200 },
    ];
    const [move, look] = morphPlans(m, (i) => boxes[i]);
    expect(move.keyframes[1].translate).toBe('490px 80px');
    expect(look.keyframes).toEqual([
      { width: '100px', height: '40px', borderRadius: '20px', backgroundColor: '#ffffff' },
      { width: '300px', height: '200px', borderRadius: '12px', backgroundColor: '#000000' },
    ]);
    const end = sampleScene(plan, 3, 3000, undefined, { box: (i) => boxes[i] })[1];
    expect(end).toMatchObject({ x: 490, y: 80, width: 300, height: 200, radius: 12 });
    // place and size belong to the morph
    expect(planScene([section(), el({ id: 'b', 'data-to': '@1s; morph:#c; x:4' }), el({ id: 'c' })], 4000).issues[0].message).toContain('cannot change in the same step');
  });

  it('grows a size round its origin', () => {
    const plan = planScene([section(), el({ 'data-origin': 'center', 'data-keys': 'width: 100@0 200@1s' })], 4000);
    const v = sampleScene(plan, 2, 1000);
    expect(v[1]).toMatchObject({ width: 200, x: -50 });
    const to = planScene([section(), el({ 'data-origin': 'right', style: 'width:100px', 'data-to': '@0s 1s; width:160' })], 4000);
    expect(sampleScene(to, 2, 1000)[1]).toMatchObject({ width: 160, x: -60 });
  });

  it('clips round the origin, from the left by default', () => {
    expect(clipInset(40)).toBe('inset(0% 40% 0% 0%)');
    expect(clipInset(40, 'center')).toBe('inset(20% 20% 20% 20%)');
    expect(clipInset(40, 'top-right')).toBe('inset(0% 0% 40% 40%)');
    const plan = planScene([section(), el({ 'data-origin': 'bottom', 'data-keys': 'clip: 100@1s 0@2s' })], 4000);
    expect(sampleScene(plan, 2, 0)[1]).toMatchObject({ clipTop: 100, clip: 0 });
    expect(sampleScene(plan, 2, 1500)[1]).toMatchObject({ clipTop: 50 });
  });

  it('holds a replacing track’s first key unless the entrance animates that property', () => {
    const plan = planScene([section(), el({ 'data-keys': 'opacity: 0@1s 1@2s; background: #000000@1s #ffffff@2s' }), el({ 'data-in': 'fade @2s', 'data-keys': 'opacity: 0.5@1s 1@2s' })], 4000);
    const keys = plan.plans.filter((p) => p.kind === 'keys');
    expect(keys.map((p) => fillOf(p))).toEqual(['both', 'both', 'forwards']);
    expect(sampleScene(plan, 3, 0)[1]).toMatchObject({ opacity: 0, background: 'rgb(0, 0, 0)' });
  });

  it('puts a typed caret out at its end', () => {
    const plan = planScene([section(), el({ 'data-in': 'type caret@#t.end+300ms 500ms @0s', id: 't' }, { text: 'Hi' })], 4000);
    expect(plan.issues).toEqual([]);
    expect(sampleScene(plan, 2, 700)[1].caret).toBeTruthy();
    expect(sampleScene(plan, 2, 900)[1].caret).toBeUndefined();
  });
});

describe('continuity taste', () => {
  it('counts hard cuts past the limit', () => {
    const w = (kind: string) => ({ transition: { kind } }) as never;
    expect(hardCuts([w('fade'), w('magic'), w('push'), w('cut')])).toBeNull();
    expect(hardCuts([w('fade'), w('fade'), w('push'), w('cut')])?.count).toBe(3);
  });

  it('warns of a slide change inside a scene', () => {
    const plan = planScene(
      [section(), ...['a', 'b', 'c'].map((id) => el({ id, 'data-in': 'fade @0s', 'data-out': 'fade 300ms @2s' })), ...['d', 'e', 'f'].map((id) => el({ id, 'data-in': 'fade @2.4s' }))],
      5000,
    );
    expect(plan.issues.some((i) => i.message.includes('slide change inside the scene'))).toBe(true);
  });

  it('reports cuts in the project check and the outline', () => {
    const order = ['a', 'b', 'c', 'd'];
    const files: Record<string, string> = { 'motion.json': JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order, audio: [] }) };
    for (const id of order) files[`scenes/${id}.html`] = `<section data-duration="2s" data-transition="fade 300ms"><h1 data-in="fade">${id}</h1></section>`;
    expect(checkProject('motion', files).some((p) => p.code === 'cuts')).toBe(true);
    expect(outlineMotion(files).cuts?.count).toBe(3);
  });
});

describe('agent ops for continuity', () => {
  const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['one'], audio: [] });
  const ONE = `<section id="one" data-duration="6s" data-beats="turn 2s">
<h1 id="title" data-in="rise 600ms @turn">Hi</h1>
<p id="sub" data-in="fade @#title.end-100ms">There</p>
<div id="slot"></div>
</section>
`;
  const files = { 'motion.json': MOTION, 'scenes/one.html': ONE };
  const run = (ops: unknown) => {
    const r = editMotion(files, ops);
    if (!r.ok) throw new Error(`${r.error.code} ${JSON.stringify(r.error.params)}`);
    return r.files['scenes/one.html'];
  };

  it('writes beats, camera and origin', () => {
    expect(run([{ op: 'setBeats', scene: 'one', beats: [{ name: 'turn', at: 2500 }, { name: 'hook', at: 0 }] }])).toContain('data-beats="hook 0s, turn 2.5s"');
    expect(run([{ op: 'setCamera', scene: 'one', shots: [{ target: 'all' }, { target: '#title', zoom: 'fit', start: '@turn', duration: 900, easing: 'gentle' }] }])).toContain(
      'data-camera="all, #title fit 900ms @turn gentle"',
    );
    expect(run([{ op: 'setOrigin', scene: 'one', target: 'slot', origin: 'center' }])).toContain('<div id="slot" data-origin="center">');
    const bad = editMotion(files, [{ op: 'setCamera', scene: 'one', value: '#nope' }]);
    expect(bad.ok ? null : bad.error.code).toBe('noTarget');
  });

  it('takes references as starts and writes morphs', () => {
    expect(run([{ op: 'setEntrance', scene: 'one', target: 'sub', start: '#title' }])).toContain('data-in="fade @#title"');
    expect(run([{ op: 'setStates', scene: 'one', target: 'title', steps: [{ at: '@turn+1s', duration: 500, morph: '#slot' }] }])).toContain('data-to="@turn+1s 500ms; morph:#slot"');
  });

  it('retimes a whole scene by moving its beats and scaling offsets', () => {
    const out = run([{ op: 'retime', scene: 'one', scale: 2 }]);
    expect(out).toContain('data-beats="turn 4s"');
    expect(out).toContain('data-in="rise 1.2s @turn"');
    expect(out).toContain('data-in="fade 1s @#title.end-200ms"');
  });

  it('retimes one element by moving its offset, keeping the anchor', () => {
    expect(run([{ op: 'retime', scene: 'one', targets: ['sub'], shift: 300 }])).toContain('data-in="fade @#title.end+200ms"');
  });
});
