import { describe, expect, it } from 'vitest';
import {
  animDefaults,
  authoredAt,
  buildMotionModel,
  cubicBezierAt,
  easeAt,
  easeProgress,
  easingOf,
  easingTokenOf,
  fillOf,
  formatAnim,
  formatKeys,
  linearStops,
  NEUTRAL,
  parseAnim,
  parseKeys,
  planScene,
  sampledText,
  samplePiece,
  sampleScene,
  springAt,
  springEasingOf,
  springOfBounce,
  springPoints,
  springSettle,
  stepsAt,
  type MotionJson,
} from '../src';

const close = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('easeAt', () => {
  it('matches the CSS keywords at known points', () => {
    expect(easeAt('linear', 0.3)).toBe(0.3);
    close(easeAt('ease', 0.5), 0.8024);
    close(easeAt('ease-in', 0.5), 0.3153);
    close(easeAt('ease-out', 0.5), 0.6847);
    close(easeAt('ease-in-out', 0.5), 0.5);
    expect(easeAt('ease-out', 0)).toBe(0);
    expect(easeAt('ease-out', 1)).toBe(1);
  });

  it('clamps progress and treats unknown easings as linear', () => {
    expect(easeAt('ease-out', -1)).toBe(0);
    expect(easeAt('ease-out', 2)).toBe(1);
    expect(easeAt('nonsense', 0.4)).toBe(0.4);
  });

  it('solves cubic-bezier curves, overshoot included', () => {
    close(cubicBezierAt(0, 0, 1, 1, 0.37), 0.37);
    const overshoot = Math.max(...Array.from({ length: 101 }, (_, i) => easeAt('cubic-bezier(.3,1.6,.5,1)', i / 100)));
    expect(overshoot).toBeGreaterThan(1.05);
    close(easeAt('cubic-bezier(.2,.8,.2,1)', 1), 1);
  });

  it('steps every jump position as CSS does', () => {
    expect(stepsAt(4, 'end', 0.3)).toBe(0.25);
    expect(stepsAt(4, 'start', 0.3)).toBe(0.5);
    expect(stepsAt(4, 'jump-both', 0.3)).toBe(0.4);
    expect(stepsAt(4, 'jump-none', 0.3)).toBeCloseTo(1 / 3);
    expect(easeAt('steps(5, end)', 1)).toBe(1);
    expect(easeAt('steps(5)', 0.5)).toBe(0.4);
  });

  it('reads linear() with and without positions', () => {
    expect(linearStops('0, 0.5 25%, 1')).toEqual([
      { p: 0, v: 0 },
      { p: 0.25, v: 0.5 },
      { p: 1, v: 1 },
    ]);
    close(easeAt('linear(0, 0.5 25%, 1)', 0.125), 0.25);
    close(easeAt('linear(0,1,0)', 0.25), 0.5);
    close(easeAt('linear(0,1,0)', 0.75), 0.5);
    // a stop with two positions holds its value between them
    close(easeAt('linear(0, 0.5 20% 80%, 1)', 0.5), 0.5);
  });

  it('is what easeProgress (count) follows', () => {
    expect(easeProgress('ease-out', 0.5)).toBe(easeAt('ease-out', 0.5));
  });
});

describe('springs', () => {
  it('start at rest and settle on the target', () => {
    for (const b of [-0.5, 0, 0.15, 0.35, 0.8]) {
      const s = springOfBounce(b);
      expect(springAt(s, 0)).toBeCloseTo(0, 6);
      expect(Math.abs(1 - springAt(s, springSettle(s)))).toBeLessThan(0.0011);
    }
  });

  it('overshoot grows with bounce and is absent at bounce 0 and below', () => {
    const peak = (b: number) => Math.max(...springPoints(springOfBounce(b), 200));
    expect(peak(0)).toBeLessThanOrEqual(1);
    expect(peak(-0.5)).toBeLessThanOrEqual(1);
    expect(peak(0.15)).toBeGreaterThan(1);
    expect(peak(0.35)).toBeGreaterThan(peak(0.15));
    // monotone when it does not bounce
    const pts = springPoints(springOfBounce(0), 100);
    for (let i = 1; i < pts.length; i++) expect(pts[i]).toBeGreaterThanOrEqual(pts[i - 1] - 1e-9);
  });

  it('compile to a linear() easing that ends exactly on 1', () => {
    const css = springEasingOf('bouncy')!;
    expect(css).toMatch(/^linear\(0,[^ ]+,1\)$/);
    expect(easeAt(css, 0)).toBe(0);
    expect(easeAt(css, 1)).toBe(1);
    expect(Math.max(...Array.from({ length: 101 }, (_, i) => easeAt(css, i / 100)))).toBeGreaterThan(1);
  });

  it('accept the bounce and physical forms and refuse bad numbers', () => {
    expect(springEasingOf('spring(0.3)')).toMatch(/^linear\(/);
    expect(springEasingOf('spring(170,26)')).toMatch(/^linear\(/);
    expect(springEasingOf('spring(100,10,2)')).toMatch(/^linear\(/);
    expect(springEasingOf('spring(2)')).toBeNull();
    expect(springEasingOf('spring(0,10)')).toBeNull();
    expect(springEasingOf('spring(100,-1)')).toBeNull();
    expect(springEasingOf('spring( 0.3 )')).toBeNull();
    expect(springEasingOf('spring')).toBeNull();
  });
});

describe('easing tokens in the format', () => {
  it('keeps the old words as they were', () => {
    expect(easingOf('spring')).toBe('cubic-bezier(.3,1.6,.5,1)');
    expect(easingOf('smooth')).toBe('cubic-bezier(.2,.8,.2,1)');
    expect(animDefaults('pop', 'in').easing).toBe('cubic-bezier(.3,1.6,.5,1)');
  });

  it('takes springs in data-in and writes the token back', () => {
    const spec = parseAnim('rise 600ms @0.4s snappy', 'in');
    expect(spec && !('error' in spec) && spec.easing).toBe(springEasingOf('snappy'));
    if (!spec || 'error' in spec) throw new Error('parse');
    expect(formatAnim(spec, 'in')).toBe('rise 600ms @400ms snappy');
    const phys = parseAnim('pop spring(170,26)', 'in');
    if (!phys || 'error' in phys) throw new Error('parse');
    expect(formatAnim(phys, 'in')).toBe('pop spring(170,26)');
    expect(easingTokenOf(springEasingOf('gentle')!)).toBe('gentle');
  });

  it('takes springs after a key in data-keys', () => {
    const tracks = parseKeys('x: 0@0 200@1s bouncy');
    if ('error' in tracks) throw new Error(tracks.error);
    expect(tracks[0].keys[1].easing).toBe(springEasingOf('bouncy'));
    expect(formatKeys(tracks)).toBe('x: 0@0s 200@1s bouncy');
  });
});

const el = (attrs: Record<string, string>, tag = 'div', text?: string) => ({ tag, attrs, text });

describe('sampleScene', () => {
  it('draws an entrance hidden before, eased during and landed after', () => {
    const plan = planScene([el({}, 'section'), el({ 'data-in': 'rise 400ms @1s linear' })], 4000);
    const at = (t: number) => sampleScene(plan, 2, t)[1];
    expect(at(0)).toMatchObject({ opacity: 0, y: 48 });
    expect(at(1200)).toMatchObject({ opacity: 0.5, y: 24 });
    expect(at(2000)).toMatchObject({ opacity: 1, y: 0 });
    expect(sampleScene(plan, 2, 0)[0]).toEqual(NEUTRAL);
  });

  it('applies the timing easing, springs included', () => {
    const plan = planScene([el({}, 'section'), el({ 'data-in': 'left 1s @0 bouncy' })], 4000);
    const mid = sampleScene(plan, 2, 500)[1];
    close(mid.opacity, Math.min(1, easeAt(springEasingOf('bouncy')!, 0.5)));
    // opacity is clamped as CSS clamps it, even while the spring overshoots
    expect(Math.max(...Array.from({ length: 50 }, (_, i) => sampleScene(plan, 2, i * 20)[1].opacity))).toBe(1);
    const xs = Array.from({ length: 50 }, (_, i) => sampleScene(plan, 2, i * 20)[1].x);
    expect(Math.max(...xs)).toBeGreaterThan(0); // overshoots past its place
  });

  it('holds an exit back until it starts, then keeps it gone', () => {
    const plan = planScene([el({}, 'section'), el({ 'data-in': 'fade 200ms @0 linear', 'data-out': 'fade 200ms @3s linear' })], 4000);
    expect(fillOf(plan.plans.find((p) => p.kind === 'out')!)).toBe('forwards');
    expect(sampleScene(plan, 2, 1000)[1].opacity).toBe(1);
    expect(sampleScene(plan, 2, 3100)[1].opacity).toBeCloseTo(0.5);
    expect(sampleScene(plan, 2, 3900)[1].opacity).toBe(0);
  });

  it('draws landed elements as the stage does for a selection', () => {
    const plan = planScene([el({}, 'section'), el({ 'data-in': 'rise @2s', 'data-out': 'fade @3s' })], 4000);
    expect(sampleScene(plan, 2, 0, new Set([1]))[1]).toMatchObject({ opacity: 1, y: 0 });
    expect(sampleScene(plan, 2, 3900, new Set([1]))[1]).toMatchObject({ opacity: 1, y: 0 });
  });

  it('stacks key tracks on an entrance: translate adds, scale multiplies, opacity replaces', () => {
    const plan = planScene(
      [el({}, 'section'), el({ 'data-in': 'pop 1s @0 linear', 'data-keys': 'x: 0@0 100@1s; y: 0@0 50@1s; scale: 1@0 2@1s; opacity: 1@2s 0.2@3s' })],
      4000,
    );
    const v = sampleScene(plan, 2, 500)[1];
    close(v.x, 50);
    close(v.y, 25);
    close(v.scale, (0.4 + 0.6 * 0.5) * 1.5); // the entrance's scale times the track's
    expect(v.opacity).toBeCloseTo(0.5); // the entrance's; the opacity track has not begun
    const later = sampleScene(plan, 2, 2500)[1];
    close(later.opacity, 0.6); // the track replaces once it runs
    close(later.x, 100);
  });

  it('eases each key segment with the easing written on the key it arrives at', () => {
    const plan = planScene([el({}, 'section'), el({ 'data-keys': 'x: 0@0 100@1s ease-in 300@2s' })], 4000);
    close(sampleScene(plan, 2, 500)[1].x, 100 * easeAt('ease-in', 0.5));
    close(sampleScene(plan, 2, 1500)[1].x, 200);
  });

  it('reads blur, wipe and count', () => {
    const plan = planScene(
      [el({}, 'section'), el({ 'data-in': 'blur 1s @0 linear' }), el({ 'data-in': 'wipe 1s @0 linear' }), el({ 'data-in': 'count 1s @0 linear' }, 'p', '1,000')],
      4000,
    );
    const v = sampleScene(plan, 4, 500);
    close(v[1].blur, 12);
    close(v[2].clip, 50);
    expect(v[3].count).toBeCloseTo(0.5);
    expect(sampledText('1,000', v[3])).toBe('500');
    expect(sampledText('1,000', v[0])).toBe('1,000');
  });
});

describe('MotionModel', () => {
  const motion: MotionJson = {
    v: 1,
    title: 't',
    formats: { wide: { size: [1920, 1080] }, tall: { size: [1080, 1920] } },
    fps: 30,
    order: ['a', 'b', 'missing'],
    audio: [],
    faces: {},
    speed: 2,
  };
  const sources = {
    a: '<section id="a" data-duration="2s" data-transition="fade 500ms"><h1 id="title" data-in="rise 500ms @0.2s snappy">Hello</h1><p data-only="tall" data-in="fade">Tall only</p></section>',
    b: '<section id="b" data-duration="3s" data-tall-duration="4s"><p data-in="fade 1s @0 linear">Bye</p></section>',
  };

  it('resolves windows, specs and elements in a format', () => {
    const m = buildMotionModel(motion, sources);
    expect(m.format).toBe('wide');
    expect(m.speed).toBe(2);
    expect(m.scenes.map((s) => [s.id, s.start, s.duration])).toEqual([
      ['a', 0, 2000],
      ['b', 1500, 3000],
    ]);
    expect(m.duration).toBe(4500);
    const title = m.scenes[0].elements[1];
    expect(title).toMatchObject({ tag: 'h1', id: 'title', text: 'Hello', from: 200 });
    expect(title.in?.easing).toBe(springEasingOf('snappy'));
    expect(m.scenes[0].elements).toHaveLength(2);
    expect(buildMotionModel(motion, sources, 'tall').scenes[0].elements).toHaveLength(3);
    expect(JSON.parse(JSON.stringify(m)).scenes[0].id).toBe('a');
  });

  it('samples the piece: one scene, two through a transition, the last frame held', () => {
    const m = buildMotionModel(motion, sources);
    expect(samplePiece(m, 1000).scenes.map((s) => s.id)).toEqual(['a']);
    const mid = samplePiece(m, 1750);
    expect(mid.scenes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(mid.scenes[0].leaving).toEqual({ kind: 'fade', p: 0.5 });
    expect(mid.scenes[1].local).toBe(250);
    expect(mid.scenes[1].values[1].opacity).toBeCloseTo(0.25);
    const end = samplePiece(m, 99_000);
    expect(end.t).toBe(4500);
    expect(end.scenes.map((s) => s.id)).toEqual(['b']);
    expect(end.scenes[0].values[1].opacity).toBe(1);
    expect(authoredAt(m, 1000)).toBe(2000);
  });
});
