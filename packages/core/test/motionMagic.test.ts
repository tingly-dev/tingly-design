import { describe, expect, it } from 'vitest';
import {
  buildMotionModel,
  checkScene,
  easeAt,
  easingOf,
  fillOf,
  matchMagic,
  mixRgba,
  parseDc,
  parseRgba,
  parseTransition,
  planMagic,
  planMagicPair,
  RADIUS_STEPS,
  samplePiece,
  sampleScene,
  snapshotOf,
  TRANSITION_EASING,
  type MagicElement,
  type MotionJson,
} from '../src';

const close = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps);
const el = (attrs: Record<string, string>, extra: Partial<MagicElement> = {}): MagicElement => ({ tag: 'div', attrs, ...extra });
const section = el({ id: 'scene' }, { tag: 'section' });

describe('matchMagic', () => {
  it('pairs by data-match first, then by id, never the section', () => {
    const out = [section, el({ id: 'logo' }), el({ 'data-match': 'card', id: 'x' }), el({ id: 'gone' })];
    const inn = [el({ id: 'scene' }, { tag: 'section' }), el({ 'data-match': 'card' }), el({ id: 'logo' }), el({ id: 'new' })];
    const { pairs, issues } = matchMagic(out, inn);
    expect(pairs).toEqual([
      { key: 'logo', by: 'id', from: 1, to: 2 },
      { key: 'card', by: 'match', from: 2, to: 1 },
    ]);
    expect(issues).toEqual([]);
  });

  it('refuses a key used twice in one scene instead of guessing', () => {
    const out = [section, el({ 'data-match': 'a' }), el({ 'data-match': 'a' }), el({ id: 'b' })];
    const inn = [section, el({ 'data-match': 'a' }), el({ id: 'b' })];
    const { pairs, issues } = matchMagic(out, inn);
    expect(pairs.map((p) => p.key)).toEqual(['b']);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ scene: 'out', index: 1, level: 'warning' });
  });

  it('leaves out elements that say how they leave or come', () => {
    const out = [section, el({ id: 'a', 'data-out': 'fade' }), el({ id: 'b' })];
    const inn = [section, el({ id: 'a' }), el({ id: 'b', 'data-in': 'rise' })];
    const { pairs, issues } = matchMagic(out, inn);
    expect(pairs).toEqual([]);
    expect(issues.map((i) => [i.scene, i.index])).toEqual([
      ['out', 1],
      ['in', 2],
    ]);
  });

  it('lets a pair inside a matched ancestor ride with it', () => {
    const out = [section, el({ id: 'card' }, { parent: 0 }), el({ id: 'label' }, { parent: 1 })];
    const inn = [section, el({ id: 'card' }, { parent: 0 }), el({ id: 'label' }, { parent: 1 })];
    expect(matchMagic(out, inn).pairs.map((p) => p.key)).toEqual(['card']);
  });
});

describe('colours', () => {
  it('reads hex, rgb and transparent', () => {
    expect(parseRgba('#f00')).toEqual([255, 0, 0, 1]);
    expect(parseRgba('#00000080')![3]).toBeCloseTo(0.502, 2);
    expect(parseRgba('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 0.5]);
    expect(parseRgba('rgb(10 20 30 / 50%)')).toEqual([10, 20, 30, 0.5]);
    expect(parseRgba('transparent')).toEqual([0, 0, 0, 0]);
    expect(parseRgba('red')).toBeNull();
  });

  it('mixes in sRGB with premultiplied alpha, as CSS animations do', () => {
    expect(mixRgba('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
    // from transparent the colour does not pass through black
    expect(mixRgba('transparent', '#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(mixRgba('red', '#fff', 0.2)).toBe('red');
    expect(mixRgba('red', '#fff', 0.7)).toBe('#fff');
  });
});

describe('snapshotOf', () => {
  it('knows an absolutely placed box and the look written inline', () => {
    const s = snapshotOf(
      el({ style: 'position:absolute;left:100px;top:50px;width:200px;height:80px;opacity:.5;rotate:15deg;color:#111;background:#ff0000;border-radius:12px' }),
    );
    expect(s).toEqual({ box: { x: 100, y: 50, w: 200, h: 80 }, opacity: 0.5, rotate: 15, color: '#111', background: '#ff0000', radius: 12 });
  });

  it('leaves geometry out for an element in the flow', () => {
    const s = snapshotOf(el({ style: 'width:200px;height:80px' }, { text: 'Hi' }));
    expect(s.box).toBeUndefined();
    expect(s).toMatchObject({ opacity: 1, rotate: 0, text: true });
  });
});

describe('planMagicPair', () => {
  const pair = { key: 'k', by: 'id' as const, from: 3, to: 5 };
  const timing = { outDelay: 1500, duration: 500, easing: 'linear' };

  it('moves both copies between the two boxes, centre to centre', () => {
    const a = { box: { x: 0, y: 0, w: 100, h: 100 }, rotate: 0 };
    const b = { box: { x: 400, y: 200, w: 200, h: 50 }, rotate: 90 };
    const p = planMagicPair(pair, a, b, timing);
    expect(p.in).toHaveLength(1);
    expect(p.in[0]).toMatchObject({ index: 5, kind: 'magic', delay: 0, duration: 500, composite: 'add' });
    expect(p.in[0].keyframes).toEqual([
      { translate: '-450px -175px', scale: '0.5 2', rotate: '-90deg' },
      { translate: '0px 0px', scale: '1 1', rotate: '0deg' },
    ]);
    expect(p.out[0]).toMatchObject({ index: 3, delay: 1500, composite: 'add' });
    expect(p.out[0].keyframes[1]).toEqual({ translate: '450px 175px', scale: '2 0.5', rotate: '90deg' });
  });

  it('keeps text from stretching: scaled by height on both axes', () => {
    const p = planMagicPair(pair, { box: { x: 0, y: 0, w: 300, h: 100 }, text: true }, { box: { x: 0, y: 0, w: 120, h: 50 }, text: true }, timing);
    expect(p.in[0].keyframes[0].scale).toBe('2 2');
  });

  it('moves text by the edge it is set from, so the two copies lie on each other', () => {
    const a = { box: { x: 100, y: 0, w: 300, h: 100 }, text: true };
    const b = { box: { x: 500, y: 0, w: 120, h: 50 }, text: true };
    const left = (box: { x: number; w: number }, tx: number, s: number) => box.x + box.w / 2 + tx - (s * box.w) / 2;
    const tx = (kf: Record<string, string | number>) => parseFloat(String(kf.translate));
    const start = planMagicPair(pair, a, b, timing);
    // the arriving copy starts with its left edge on the old one's, the leaving one ends on the new one's
    close(left(b.box, tx(start.in[0].keyframes[0]), 2), 100);
    close(left(a.box, tx(start.out[0].keyframes[1]), 0.5), 500);
    const right = (box: { x: number; w: number }, t: number, s: number) => box.x + box.w / 2 + t + (s * box.w) / 2;
    const end = planMagicPair(pair, { ...a, align: 'end' as const }, { ...b, align: 'end' as const }, timing);
    close(right(b.box, tx(end.in[0].keyframes[0]), 2), 400);
    close(right(a.box, tx(end.out[0].keyframes[1]), 0.5), 620);
    const centre = planMagicPair(pair, { ...a, align: 'center' as const }, { ...b, align: 'center' as const }, timing);
    expect(tx(centre.in[0].keyframes[0])).toBe(250 - 560);
  });

  it('tweens appearance on both copies with the same values, and adds nothing for alike elements', () => {
    const p = planMagicPair(pair, { opacity: 1, color: '#000', background: '#fff', radius: 0 }, { opacity: 0.5, color: '#000', background: '#00f', radius: 20 }, timing);
    expect(p.in).toHaveLength(1);
    expect(p.in[0].composite).toBe('replace');
    expect(p.in[0].keyframes).toEqual([
      { opacity: 1, backgroundColor: '#fff', borderRadius: '0px' },
      { opacity: 0.5, backgroundColor: '#00f', borderRadius: '20px' },
    ]);
    expect(p.out[0].keyframes).toEqual(p.in[0].keyframes);
    expect(planMagicPair(pair, { opacity: 1, box: { x: 1, y: 1, w: 2, h: 2 } }, { opacity: 1, box: { x: 1, y: 1, w: 2, h: 2 } }, timing)).toEqual({ out: [], in: [] });
  });
});

describe('scaled corners', () => {
  it('stay round on screen in both copies while the box changes shape', () => {
    const pair = { key: 'k', by: 'id' as const, from: 1, to: 1 };
    const a = { box: { x: 0, y: 0, w: 100, h: 100 }, radius: 20 };
    const b = { box: { x: 0, y: 0, w: 400, h: 200 }, radius: 40 };
    const p = planMagicPair(pair, a, b, { outDelay: 0, duration: 1000, easing: 'linear' });
    const radIn = p.in.find((x) => 'borderRadius' in x.keyframes[0])!;
    const radOut = p.out.find((x) => 'borderRadius' in x.keyframes[0])!;
    expect(radIn.keyframes).toHaveLength(RADIUS_STEPS + 1);
    for (const t of [0, 250, 500, 999]) {
      const vIn = sampleScene({ plans: p.in }, 2, t)[1];
      const vOut = sampleScene({ plans: p.out }, 2, t)[1];
      const u = t / 1000;
      const want = 20 + 20 * u;
      // on screen: written radius times the scale of the moment, on each axis, in each copy
      close(vIn.radius! * vIn.scale, want, 0.5);
      close(vIn.radiusY! * vIn.scaleY!, want, 0.5);
      close(vOut.radius! * vOut.scale, want, 0.5);
      close(vOut.radiusY! * (vOut.scaleY ?? vOut.scale), want, 0.5);
    }
  });
});

describe('transition tokens', () => {
  it('takes an optional easing beside the duration', () => {
    expect(parseTransition('magic 600ms snappy')).toEqual({ kind: 'magic', duration: 600, easing: easingOf('snappy') });
    expect(parseTransition('magic ease-out 1s')).toEqual({ kind: 'magic', duration: 1000, easing: easingOf('ease-out') });
    expect(parseTransition('fade 500ms')).toEqual({ kind: 'fade', duration: 500 });
    expect(parseTransition('magic')).toEqual({ kind: 'magic', duration: 500 });
  });

  it('is checked word by word', () => {
    const check = (tr: string) => checkScene(parseDc(`<section id="s" style="background:#fff" data-transition="${tr}"><h1>x</h1></section>`), 's').map((i) => i.message);
    expect(check('magic 600ms snappy')).toEqual([]);
    expect(check('magic 600ms wobbly')[0]).toMatch(/"wobbly" is neither a duration nor an easing/);
    expect(check('swirl')[0]).toMatch(/cut, fade, push, wipe, iris or magic/);
  });
});

describe('magic plans in the sampler', () => {
  it('act only inside the transition (fill none)', () => {
    expect(fillOf({ kind: 'magic', composite: 'add' })).toBe('none');
    const out = [section, el({ id: 'dot', style: 'position:absolute;left:0px;top:0px;width:100px;height:100px;background:#000000' })];
    const inn = [section, el({ id: 'dot', style: 'position:absolute;left:300px;top:0px;width:200px;height:200px;background:#ffffff' })];
    const m = planMagic(out, inn, 2000, { duration: 500 });
    expect(m.pairs).toHaveLength(1);
    expect(m.in.every((p) => p.easing === TRANSITION_EASING)).toBe(true);
    // the arriving copy: at the old place when the transition starts, landed after
    const at0 = sampleScene({ plans: m.in }, 2, 0)[1];
    expect(at0).toMatchObject({ x: -350, y: -50, scale: 0.5, background: 'rgb(0, 0, 0)' });
    expect(at0.scaleY).toBeUndefined();
    const after = sampleScene({ plans: m.in }, 2, 500)[1];
    expect(after).toMatchObject({ x: 0, y: 0, scale: 1 });
    expect(after.background).toBeUndefined();
    // the leaving copy: untouched before, and both copies agree in the middle
    expect(sampleScene({ plans: m.out }, 2, 1000)[1]).toMatchObject({ x: 0, scale: 1 });
    expect(sampleScene({ plans: m.out }, 2, 1499)[1].background).toBeUndefined();
    const e = easeAt(TRANSITION_EASING, 0.5);
    const mid = sampleScene({ plans: m.in }, 2, 250)[1];
    const midOut = sampleScene({ plans: m.out }, 2, 1750)[1];
    close(mid.x, -350 * (1 - e));
    expect(mid.background).toBe(midOut.background);
    // on screen both are at the same spot: leaving copy origin 50 + x, arriving copy origin 400 + x
    close(50 + midOut.x, 400 + mid.x);
    close(100 * midOut.scale, 200 * mid.scale);
  });

  it('stacks a two-axis scale on what the element already does', () => {
    const plans = [
      { index: 0, kind: 'keys' as const, keyframes: [{ scale: 2 }, { scale: 2 }], delay: 0, duration: 1000, easing: 'linear', composite: 'add' as const },
      { index: 0, kind: 'magic' as const, keyframes: [{ scale: '0.5 2' }, { scale: '1 1' }], delay: 0, duration: 1000, easing: 'linear', composite: 'add' as const },
    ];
    const v = sampleScene({ plans }, 1, 0)[0];
    expect(v.scale).toBe(1);
    expect(v.scaleY).toBe(4);
    const later = sampleScene({ plans: [...plans].reverse() }, 1, 500)[0];
    close(later.scale, 0.75 * 2);
    close(later.scaleY!, 1.5 * 2);
  });
});

describe('magic in the MotionModel', () => {
  const motion: MotionJson = { v: 1, title: 't', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a', 'b'], audio: [], faces: {} };
  const box = (l: number, t: number, w: number, h: number, more = '') => `position:absolute;left:${l}px;top:${t}px;width:${w}px;height:${h}px${more}`;

  it('carries matched elements across and lists the pairs', () => {
    const m = buildMotionModel(motion, {
      a: `<section id="a" data-duration="2s" data-transition="magic 1s linear"><div id="logo" style="${box(100, 100, 200, 200, ';background:#000000')}"></div><p data-match="tag" style="${box(0, 900, 400, 60)}">Hello</p><p>Only here</p></section>`,
      b: `<section id="b" data-duration="2s"><p data-match="tag" style="${box(1000, 100, 800, 120)}">Hello</p><div id="logo" style="${box(1500, 800, 100, 100, ';background:#ffffff')}"></div></section>`,
    });
    expect(m.scenes[0].magic).toEqual([
      { key: 'logo', by: 'id', from: 1, to: 2 },
      { key: 'tag', by: 'match', from: 2, to: 1 },
    ]);
    // halfway through the overlap both copies of the logo are at the same place, in the same colour
    const mid = samplePiece(m, 1500);
    expect(mid.scenes.map((s) => s.id)).toEqual(['a', 'b']);
    const [a, b] = mid.scenes;
    close(200 + a.values[1].x, 1550 + b.values[2].x);
    close(200 + a.values[1].y, 850 + b.values[2].y);
    close(200 * a.values[1].scale, 100 * b.values[2].scale);
    expect(a.values[1].background).toBe('rgb(127.5, 127.5, 127.5)'); // the sampler reports unrounded channels (layer 02a); Chrome rounds
    expect(b.values[2].background).toBe(a.values[1].background);
    close(b.values[1].scale, 0.75);
    // the unmatched paragraph is not touched: the crossfade takes it away
    expect(a.values[3]).toMatchObject({ x: 0, y: 0, scale: 1, opacity: 1 });
    // after the transition the arriving scene is as written
    expect(samplePiece(m, 2500).scenes[0].values[2]).toMatchObject({ x: 0, y: 0, scale: 1 });
  });

  it('falls back to the fade when nothing matches', () => {
    const sources = {
      a: '<section id="a" data-duration="2s" data-transition="magic 500ms"><h1 id="one">A</h1></section>',
      b: '<section id="b" data-duration="2s"><h1 id="two">B</h1></section>',
    };
    const m = buildMotionModel(motion, sources);
    const fade = buildMotionModel(motion, { ...sources, a: sources.a.replace('magic', 'fade') });
    expect(m.scenes[0].magic).toEqual([]);
    expect(m.scenes.map((s) => s.plan.plans)).toEqual(fade.scenes.map((s) => s.plan.plans));
    for (const t of [1500, 1750, 2000]) {
      expect(samplePiece(m, t).scenes.map((s) => s.values)).toEqual(samplePiece(fade, t).scenes.map((s) => s.values));
    }
    expect(samplePiece(m, 1750).scenes[0].leaving).toEqual({ kind: 'magic', p: 0.5 });
  });

  it('a matched element in the flow keeps its look tween without geometry', () => {
    const m = buildMotionModel(motion, {
      a: '<section id="a" data-duration="2s" data-transition="magic 500ms"><h1 id="t" style="color:#000000">A</h1></section>',
      b: '<section id="b" data-duration="2s"><h1 id="t" style="color:#ffffff">A</h1></section>',
    });
    expect(m.scenes[1].plan.plans.map((p) => [p.kind, p.composite])).toEqual([['magic', 'replace']]);
  });
});

describe('magic starts from what the leaving scene shows', () => {
  const motion: MotionJson = { v: 1, title: 't', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a', 'b'], audio: [], faces: {} };
  const box = (l: number, t: number, w: number, h: number, more = '') => `position:absolute;left:${l}px;top:${t}px;width:${w}px;height:${h}px${more}`;
  const sources = {
    a: `<section id="a" data-duration="3.5s" data-transition="magic 900ms linear"><div id="mark" style="${box(100, 100, 200, 200, ';background:#c6f432')}" data-keys="background: #c6f432@1.5s #7c5cff@2.6s; rotate: 0@0 30@1s; x: 0@0 120@1s; scale: 1@0 1.5@1s"></div></section>`,
    b: `<section id="b" data-duration="2s"><div id="mark" style="${box(1000, 500, 400, 400, ';background:#7c5cff')}"></div></section>`,
  };
  const T0 = 3500 - 900;

  it('takes keyed colour, rotation, translation and scale over instead of the written style', () => {
    const m = buildMotionModel(motion, sources);
    // just before the transition: the keys' values
    const before = samplePiece(m, T0 - 1).scenes[0].values[1];
    expect(parseRgba(before.background)?.slice(0, 3).map(Math.round)).toEqual([124, 92, 255]);
    // at its start, the leaving copy still wears the keyed violet (not the written lime) and the arriving copy lies on it
    for (const t of [T0, T0 + 300, T0 + 450, T0 + 899]) {
      const [a, b] = samplePiece(m, t).scenes;
      const va = a.values[1];
      const vb = b.values[1];
      expect(parseRgba(va.background)?.slice(0, 3).map(Math.round), `t=${t}`).toEqual([124, 92, 255]);
      // the arriving copy wears its written violet (nothing to tween): the same colour
      expect(parseRgba(vb.background ?? '#7c5cff')?.slice(0, 3).map(Math.round), `t=${t}`).toEqual([124, 92, 255]);
      close(va.rotate, vb.rotate);
      // centres: leaving 200 + x, arriving 1200 + x; sizes 200·scale vs 400·scale
      close(200 + va.x, 1200 + vb.x);
      close(200 + va.y, 700 + vb.y);
      close(200 * va.scale, 400 * vb.scale, 0.2); // keyframes carry three decimals
    }
    const [a0, b0] = samplePiece(m, T0).scenes;
    close(a0.values[1].rotate, 30);
    close(a0.values[1].x, 120);
    close(b0.values[1].rotate, 30);
    close(1200 + b0.values[1].x, 320);
    close(400 * b0.values[1].scale, 300);
    // landed: the arriving scene as written
    expect(samplePiece(m, 3600).scenes[0].values[1]).toMatchObject({ x: 0, y: 0, scale: 1, rotate: 0 });
  });

  it('keyed opacity on the leaving copy is where the fade of the pair starts', () => {
    const m = buildMotionModel(motion, {
      a: sources.a.replace('data-keys="', 'data-keys="opacity: 1@0 0.4@1s; '),
      b: sources.b,
    });
    const [a, b] = samplePiece(m, T0).scenes;
    close(a.values[1].opacity, 0.4);
    close(b.values[1].opacity, 0.4);
  });
});
