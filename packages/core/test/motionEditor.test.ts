import { describe, expect, it } from 'vitest';
import {
  bounceOf,
  bounceToken,
  curvePoints,
  curveRange,
  easingOf,
  magicPairsOf,
  parseDc,
  staggerPlan,
  transitionEasingToken,
  withPathKeyMoved,
  withTransition,
  type HumanOp,
} from '../src';

const attrOps = (ops: HumanOp[]) => ops.map((o) => (o.kind === 'attr' ? [o.tid, o.name, o.value] : null));

describe('curve editor helpers', () => {
  it('draws a curve from the same evaluator the sampler uses', () => {
    const pts = curvePoints('linear', 4);
    expect(pts.map((p) => p.v)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const ease = curvePoints(easingOf('ease-out')!, 10);
    expect(ease[0].v).toBe(0);
    expect(ease[10].v).toBeCloseTo(1, 6);
    expect(ease[5].v).toBeGreaterThan(0.5);
  });

  it('keeps an overshoot inside the drawn range', () => {
    const r = curveRange(curvePoints(easingOf('bouncy')!, 64));
    expect(r.min).toBe(0);
    expect(r.max).toBeGreaterThan(1.02);
    expect(curveRange(curvePoints(easingOf('gentle')!, 64)).max).toBeCloseTo(1, 2);
  });

  it('reads and writes a bounce', () => {
    expect(bounceOf('gentle')).toBe(0);
    expect(bounceOf('snappy')).toBe(0.15);
    expect(bounceOf('bouncy')).toBe(0.35);
    expect(bounceOf('spring(0.27)')).toBe(0.27);
    expect(bounceOf('spring(170,26)')).toBeNull();
    expect(bounceOf('ease-out')).toBeNull();
    expect(bounceToken(0.271)).toBe('spring(0.27)');
    expect(bounceToken(0.35)).toBe('bouncy');
    expect(bounceToken(0)).toBe('gentle');
    expect(bounceToken(5)).toBe('spring(0.8)');
    expect(easingOf(bounceToken(0.42))).not.toBeNull();
  });
});

describe('staggerPlan', () => {
  const scene = (inner: string, sec = '') => parseDc(`<section data-duration="4s"${sec}>${inner}</section>`);

  it('writes data-stagger on the parent when the selection is every entering child', () => {
    const doc = scene('<div><p data-in="rise">A</p><p data-in="rise @1s">B</p><p data-in="fade">C</p></div>');
    const ps = doc.elements.filter((e) => e.tag === 'p').map((e) => e.tid);
    const plan = staggerPlan(doc, ps.slice().reverse(), 120, 'wide', ['wide']);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.via).toBe('parent');
    const div = doc.elements.find((e) => e.tag === 'div')!.tid;
    // the group keeps its first entrance (A's automatic 200 ms)
    expect(attrOps(plan.ops)).toEqual([
      [div, 'data-stagger', '120ms @200ms'],
      [ps[1], 'data-in', 'rise'],
    ]);
  });

  it('lets a parent that enters carry the group', () => {
    const doc = scene('<div data-in="fade @1s"><p data-in="rise">A</p><p data-in="rise">B</p></div>');
    const ps = doc.elements.filter((e) => e.tag === 'p').map((e) => e.tid);
    const plan = staggerPlan(doc, ps, 80, 'wide', ['wide']);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.ops[0]).toMatchObject({ name: 'data-stagger', value: '80ms' });
  });

  it('keeps an existing stagger order and easing', () => {
    const doc = scene('<div data-stagger="50ms from-center ease-in"><p data-in="rise">A</p><p data-in="rise">B</p></div>');
    const ps = doc.elements.filter((e) => e.tag === 'p').map((e) => e.tid);
    const plan = staggerPlan(doc, ps, 150, 'wide', ['wide']);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.ops[0]).toMatchObject({ value: '150ms from-center @200ms ease-in' });
  });

  it('writes explicit starts when the selection is not one parent’s entering children', () => {
    const doc = scene('<h1 data-in="pop @0.5s">T</h1><div><p data-in="rise">A</p><p>B</p></div>');
    const h1 = doc.elements.find((e) => e.tag === 'h1')!.tid;
    const [a, b] = doc.elements.filter((e) => e.tag === 'p').map((e) => e.tid);
    const plan = staggerPlan(doc, [b, a, h1], 150, 'wide', ['wide']);
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.via).toBe('starts');
    // base: the earliest current start (A's automatic 200 ms, the first automatic slot)
    expect(attrOps(plan.ops)).toEqual([
      [h1, 'data-in', 'pop @200ms'],
      [a, 'data-in', 'rise @350ms'],
      [b, 'data-in', 'pop @500ms'],
    ]);
  });

  it('refuses one element and the section', () => {
    const doc = scene('<p data-in="rise">A</p>');
    const p = doc.elements.find((e) => e.tag === 'p')!.tid;
    expect(staggerPlan(doc, [p], 100, 'wide', ['wide'])).toEqual({ error: 'few' });
    expect(staggerPlan(doc, [0, p], 100, 'wide', ['wide'])).toEqual({ error: 'section' });
  });
});

describe('transition rewrite', () => {
  it('keeps the easing when the duration or kind changes', () => {
    expect(withTransition('magic 800ms snappy', null, 600)).toBe('magic 600ms snappy');
    expect(withTransition('magic snappy 800ms', 'fade', undefined)).toBe('fade 800ms snappy');
    expect(withTransition('fade 500ms', null, null)).toBe('fade');
    expect(withTransition('magic 800ms', 'cut', 300)).toBeNull();
    expect(withTransition(undefined, 'push', 400)).toBe('push 400ms');
    expect(withTransition('magic 800ms snappy', null, undefined, 'bouncy')).toBe('magic 800ms bouncy');
    expect(withTransition('magic 800ms snappy', null, undefined, null)).toBe('magic 800ms');
    expect(transitionEasingToken('magic 800ms snappy')).toBe('snappy');
    expect(transitionEasingToken('fade 500ms')).toBeNull();
  });
});

describe('magicPairsOf', () => {
  it('lists pairs by tid with the notes on what cannot be carried', () => {
    const a = parseDc('<section><h1 data-match="title">A</h1><p id="card">x</p><b data-match="gone" data-out="fade">g</b></section>');
    const b = parseDc('<section><p id="card">y</p><h2 data-match="title">B</h2><b data-match="gone">g</b></section>');
    const { pairs, notes } = magicPairsOf(a, b, 'wide', ['wide']);
    expect(pairs.map((p) => [p.key, p.fromTag, p.toTag])).toEqual(
      expect.arrayContaining([
        ['title', 'h1', 'h2'],
        ['card', 'p', 'p'],
      ]),
    );
    const title = pairs.find((p) => p.key === 'title')!;
    expect(a.elements[title.fromTid].tag).toBe('h1');
    expect(b.elements[title.toTid].tag).toBe('h2');
    expect(notes.some((n) => n.scene === 'out' && /data-out/.test(n.message))).toBe(true);
  });
});

describe('withPathKeyMoved', () => {
  it('moves the keys at that time on both axes', () => {
    const tracks = [
      { prop: 'x' as const, keys: [{ t: 0, v: 0 }, { t: 1000, v: 100 }] },
      { prop: 'y' as const, keys: [{ t: 0, v: 0 }, { t: 1000, v: 50 }] },
    ];
    const next = withPathKeyMoved(tracks, 1000, 20, -10, 16);
    expect(next.find((x) => x.prop === 'x')!.keys[1].v).toBe(120);
    expect(next.find((x) => x.prop === 'y')!.keys[1].v).toBe(40);
  });

  it('starts a missing axis at the other axis’s key times', () => {
    const tracks = [{ prop: 'x' as const, keys: [{ t: 0, v: 0 }, { t: 500, v: 80 }, { t: 1000, v: 0 }] }];
    const next = withPathKeyMoved(tracks, 500, 0, 30, 16);
    expect(next.find((x) => x.prop === 'y')!.keys).toEqual([
      { t: 0, v: 0 },
      { t: 500, v: 30 },
      { t: 1000, v: 0 },
    ]);
    expect(next.find((x) => x.prop === 'x')).toEqual(tracks[0]);
  });
});
