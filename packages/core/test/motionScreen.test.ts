/** The screen layer (`data-screen`, `.design/motion-stack.md` §11.7): planning, the counter-transform, sampling and the agent's surface. */
import { describe, expect, it } from 'vitest';
import { editMotion, motionLottie, outlineMotion, parseDc, planScene, sampleScene, sceneElements, screenCounter, vectorLayerIndexes, vectorModel, type Box, type MotionJson, type MotionValues, type SceneElement, type VectorCapture } from '../src';

const el = (attrs: Record<string, string>, extra: Partial<SceneElement> = {}): SceneElement => ({ tag: 'div', attrs, parent: 0, ...extra });
const section = (attrs: Record<string, string> = {}): SceneElement => ({ tag: 'section', attrs });

const FRAME: Box = { x: 0, y: 0, w: 1000, h: 500 };
const V = (o: Partial<MotionValues>): MotionValues => ({ opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0, clip: 0, ...o });

/** Where a point of the element (in its own layout px) lands on screen: its own transform round its centre, then the section's round the frame's. */
function onScreen(sec: MotionValues, own: MotionValues, box: Box, px: number, py: number) {
  const ox = box.x + box.w / 2;
  const oy = box.y + box.h / 2;
  const turn = (x: number, y: number, deg: number) => {
    const r = (deg * Math.PI) / 180;
    return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
  };
  let [x, y] = turn((px - ox) * own.scale, (py - oy) * (own.scaleY ?? own.scale), own.rotate);
  x += ox + own.x;
  y += oy + own.y;
  const fx = FRAME.w / 2;
  const fy = FRAME.h / 2;
  [x, y] = turn((x - fx) * sec.scale, (y - fy) * (sec.scaleY ?? sec.scale), sec.rotate);
  return [x + fx + sec.x, y + fy + sec.y];
}

describe('screen counter', () => {
  it('takes a screen element back to where it stands without the section transform', () => {
    const box: Box = { x: 100, y: 50, w: 200, h: 80 };
    for (const sec of [V({ x: 120, y: -40, scale: 1.6 }), V({ x: -30, y: 10, scale: 0.8, rotate: 12 }), V({})]) {
      for (const own of [V({}), V({ x: 40, y: 10, scale: 1.2, rotate: 20 })]) {
        const c = screenCounter(sec, own, FRAME, box);
        const with_ = V({ x: own.x + c.x, y: own.y + c.y, scale: own.scale * c.scale, rotate: own.rotate + c.rotate });
        for (const [px, py] of [
          [100, 50],
          [300, 130],
          [180, 90],
        ]) {
          const want = onScreen(V({}), own, box, px, py);
          const got = onScreen(sec, with_, box, px, py);
          expect(got[0]).toBeCloseTo(want[0], 6);
          expect(got[1]).toBeCloseTo(want[1], 6);
        }
      }
    }
  });

  it('is nothing when the section does not move', () => {
    expect(screenCounter(V({}), V({ x: 5 }), FRAME, { x: 0, y: 0, w: 10, h: 10 })).toEqual({ x: 0, y: 0, scale: 1, rotate: 0 });
  });
});

describe('planning data-screen', () => {
  const scene = (): SceneElement[] => [
    section({ 'data-camera': '#card 2' }),
    el({ id: 'card' }),
    el({ id: 'grain', 'data-screen': '' }),
    el({ id: 'hud', 'data-screen': '', 'data-in': 'rise 400ms @1s' }),
    el({ id: 'deep', 'data-screen': '' }, { parent: 1 }),
  ];

  it('plans one screen plan per child of the section and refuses one deeper', () => {
    const plan = planScene(scene(), 3000);
    expect(plan.plans.filter((p) => p.kind === 'screen').map((p) => p.index)).toEqual([2, 3]);
    expect(plan.issues).toEqual([{ index: 4, level: 'error', message: 'data-screen goes on a child of the section' }]);
    expect(planScene([section({ 'data-screen': '' })], 1000).issues[0].message).toBe('data-screen goes on a child of the section');
  });

  it('makes a still screen element a vector layer', () => {
    expect(vectorLayerIndexes(planScene(scene(), 3000), 5)).toContain(2);
  });

  it('samples a screen element out of the camera, and leaves it alone without boxes', () => {
    const els = scene();
    const plan = planScene(els, 3000);
    const boxes: Record<number, Box> = { 0: FRAME, 1: { x: 700, y: 300, w: 100, h: 100 }, 2: FRAME, 3: { x: 20, y: 20, w: 200, h: 40 }, 4: { x: 0, y: 0, w: 10, h: 10 } };
    const v = sampleScene(plan, els.length, 2000, undefined, { box: (i) => boxes[i] ?? null });
    expect(v[0].scale).toBe(2);
    expect(v[2].scale).toBeCloseTo(0.5, 9);
    // the full-frame grain lands on the frame: its top-left corner at 0,0
    const tl = onScreen(v[0], v[2], boxes[2], 0, 0);
    expect(tl[0]).toBeCloseTo(0, 6);
    expect(tl[1]).toBeCloseTo(0, 6);
    // the HUD's entrance still plays on top
    const early = sampleScene(plan, els.length, 1100, undefined, { box: (i) => boxes[i] ?? null });
    const mid = onScreen(early[0], early[3], boxes[3], 20, 20);
    expect(mid[1]).toBeGreaterThan(20);
    const none = sampleScene(plan, els.length, 2000, undefined, {});
    expect(none[2]).toMatchObject({ x: 0, y: 0, scale: 1 });
  });
});

describe('the agent surface', () => {
  const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['a'], audio: [] });
  const SRC = '<section data-camera="#card 1.5"><div id="card">Card</div><div id="grain" data-screen></div><aside>n</aside></section>\n';
  const files = { 'motion.json': MOTION, 'scenes/a.html': SRC };

  it('outlines screen elements', () => {
    const els = outlineMotion(files).scenes[0].elements;
    expect(els.find((e) => e.id === 'grain')?.screen).toBe(true);
    expect(els.find((e) => e.id === 'card')?.screen).toBeUndefined();
  });

  it('sets and clears data-screen with setScreen', () => {
    const on = editMotion(files, [{ op: 'setScreen', scene: 'a', target: 'card', screen: true }]);
    expect(on.ok && on.files['scenes/a.html']).toContain('<div id="card" data-screen>');
    const off = editMotion(files, [{ op: 'setScreen', scene: 'a', target: 'grain', screen: false }]);
    expect(off.ok && off.files['scenes/a.html']).toContain('<div id="grain"></div>');
    const bad = editMotion(files, [{ op: 'setScreen', scene: 'a', target: 0, screen: true }]);
    expect(bad.ok ? null : bad.error.code).toBe('badScreen');
  });
});

describe('vector export', () => {
  it('keeps a full-frame screen layer on the frame in Lottie through a camera zoom', () => {
    const motion: MotionJson = { v: 1, title: 'S', formats: { wide: { size: [1280, 720] } }, fps: 10, order: ['a'], audio: [] } as unknown as MotionJson;
    const src = '<section data-duration="2s" data-camera="all, #card 2 800ms @0.3s gentle"><div id="card"></div><div id="frame" data-screen></div></section>';
    const elements = sceneElements(parseDc(src), 'wide', ['wide']).map((x) => x.element);
    const cap: VectorCapture = {
      format: 'wide',
      size: [1280, 720],
      scale: 1,
      scenes: [
        {
          id: 'a',
          elements,
          layers: [
            { index: 0, parent: -1, box: [0, 0, 1280, 720], opacity: 1 },
            { index: 2, parent: 0, box: [20, 20, 1240, 680], opacity: 1, shape: { radius: 0, stroke: { color: 'rgb(0, 0, 0)', width: 4 } } },
          ],
          boxes: { 0: { x: 0, y: 0, w: 1280, h: 720 }, 1: { x: 800, y: 400, w: 200, h: 120 }, 2: { x: 20, y: 20, w: 1240, h: 680 } },
        },
      ],
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lottie = motionLottie(vectorModel(motion, cap), cap) as any;
    const layers = lottie.assets[0].layers;
    const sec = layers.find((l: { nm: string }) => l.nm === 'section 0' || l.ind === 1);
    const fr = layers.find((l: { nm: string }) => l.nm === 'frame');
    expect(fr.parent).toBe(sec.ind);
    type K = { t: number; s: number[] };
    const at = (prop: { a: number; k: number[] | K[] }, f: number): number[] => {
      if (!prop.a) return prop.k as number[];
      const ks = prop.k as K[];
      if (f <= ks[0].t) return ks[0].s;
      for (let i = 0; i + 1 < ks.length; i++) {
        const [a, b] = [ks[i], ks[i + 1]];
        if (f >= a.t && f <= b.t) return a.s.map((x, d) => x + (b.s[d] - x) * ((f - a.t) / (b.t - a.t || 1)));
      }
      return ks[ks.length - 1].s;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const put = (l: any, [x, y]: number[], f: number) => {
      const [ax, ay] = at(l.ks.a, f);
      const [px, py] = at(l.ks.p, f);
      const [sx, sy] = at(l.ks.s, f);
      return [((x - ax) * sx) / 100 + px, ((y - ay) * sy) / 100 + py];
    };
    for (let f = 0; f <= 20; f++) {
      for (const q of [
        [0, 0],
        [1240, 680],
      ]) {
        const [x, y] = put(sec, put(fr, q, f), f);
        expect(Math.abs(x - (20 + q[0])), `frame ${f}`).toBeLessThan(0.5);
        expect(Math.abs(y - (20 + q[1])), `frame ${f}`).toBeLessThan(0.5);
      }
    }
  });
});
