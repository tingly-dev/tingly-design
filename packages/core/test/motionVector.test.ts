import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { Window } from 'happy-dom';
import {
  buildMotionModel,
  cssColor,
  keepFrames,
  motionDotLottie,
  motionLottie,
  motionSvg,
  parseDc,
  planScene,
  sampleScene,
  easeAt,
  TRANSITION_EASING,
  vectorSampleOptions,
  sceneElements,
  vectorCheck,
  vectorLayerIndexes,
  vectorModel,
  type MotionJson,
  type VectorCapture,
} from '../src';

const motion: MotionJson = {
  v: 1,
  title: 'Vector',
  formats: { wide: { size: [400, 200] } },
  fps: 10,
  order: ['a', 'b'],
  audio: [],
  faces: {},
  background: '#102030',
};
const sources = {
  a: '<section data-duration="2s" data-transition="push 400ms"><h1 id="title" data-in="rise 500ms @0 linear">Hi</h1><div id="card" data-keys="x: 0@0 100@1s bouncy; rotate: 0@0 90@1s"><p>static</p></div><p id="w" data-in="wipe 1s @0 linear">Reveal</p></section>',
  b: '<section data-duration="1s"><p id="bye" data-in="fade 500ms @0 linear" data-out="blur 300ms">Bye</p></section>',
};

/** What the sandbox would measure: boxes laid out by hand, one picture and one plain box. */
function capture(): VectorCapture {
  const els = (id: 'a' | 'b') => sceneElements(parseDc(sources[id]), 'wide', ['wide']).map((x) => x.element);
  const a = els('a');
  const b = els('b');
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  return {
    format: 'wide',
    size: [400, 200],
    scale: 1,
    scenes: [
      {
        id: 'a',
        elements: a,
        layers: [
          { index: 0, parent: -1, box: [0, 0, 400, 200], opacity: 1, shape: { fill: 'rgb(255, 255, 255)', radius: 0 } },
          { index: 1, parent: 0, box: [20, 20, 100, 40], opacity: 1, image: { x: 18, y: 18, w: 104, h: 44, src: img } },
          { index: 2, parent: 0, box: [200, 60, 80, 80], opacity: 0.5, shape: { fill: 'rgba(255, 0, 0, 0.5)', radius: 12, stroke: { color: '#000', width: 2 } } },
          { index: 4, parent: 0, box: [20, 150, 200, 30], opacity: 1, image: { x: 20, y: 150, w: 200, h: 30, src: img } },
        ],
      },
      { id: 'b', elements: b, layers: [{ index: 0, parent: -1, box: [0, 0, 400, 200], opacity: 1 }, { index: 1, parent: 0, box: [100, 80, 200, 40], opacity: 1, image: { x: 100, y: 80, w: 200, h: 40, src: img } }] },
    ],
  };
}

type Kf = { t: number; s: number[] };
/** A Lottie property's value at frame `f`, interpolated linearly between keys as the file plays it. */
function valueAt(prop: { a: number; k: number | number[] | Kf[] }, f: number): number[] {
  if (prop.a === 0) return Array.isArray(prop.k) ? (prop.k as number[]) : [prop.k as number];
  const k = prop.k as Kf[];
  if (f <= k[0].t) return k[0].s;
  for (let i = 1; i < k.length; i++) {
    if (f <= k[i].t) {
      const p = (f - k[i - 1].t) / (k[i].t - k[i - 1].t);
      return k[i].s.map((v, d) => k[i - 1].s[d] + (v - k[i - 1].s[d]) * p);
    }
  }
  return k[k.length - 1].s;
}

describe('vector capture helpers', () => {
  it('picks the section and every animated element as layers', () => {
    const els = sceneElements(parseDc(sources.a), 'wide', ['wide']).map((x) => x.element);
    expect(vectorLayerIndexes(planScene(els, 2000), els.length)).toEqual([0, 1, 2, 4]);
  });

  it('reads CSS colours', () => {
    expect(cssColor('#fff')).toEqual([1, 1, 1, 1]);
    expect(cssColor('rgba(255, 0, 0, 0.5)')).toEqual([1, 0, 0, 0.5]);
    expect(cssColor('rgb(0 0 255 / 25%)')).toEqual([0, 0, 1, 0.25]);
    expect(cssColor('linear-gradient(red, blue)')).toBeNull();
  });

  it('keeps only the frames a straight line cannot stand for', () => {
    const line = Array.from({ length: 11 }, (_, i) => [i * 2]);
    expect(keepFrames(line)).toEqual([0, 10]);
    const vee = Array.from({ length: 11 }, (_, i) => [Math.abs(i - 5)]);
    expect(keepFrames(vee)).toEqual([0, 5, 10]);
  });
});

describe('Lottie', () => {
  const model = vectorModel(motion, capture());
  const lottie = motionLottie(model, capture(), { title: motion.title, background: motion.background }) as any;

  it('writes a well-formed document: size, rate, frames, one precomp per scene, markers', () => {
    expect(lottie).toMatchObject({ v: expect.any(String), fr: 10, ip: 0, w: 400, h: 200, nm: 'Vector' });
    // 2 s + 1 s with a 400 ms overlap = 2.6 s at 10 fps
    expect(lottie.op).toBe(26);
    expect(lottie.markers.map((m: any) => [m.cm, m.tm])).toEqual([
      ['a', 0],
      ['b', 16],
    ]);
    const precomps = lottie.assets.filter((x: any) => x.layers);
    expect(precomps.map((x: any) => x.nm)).toEqual(['a', 'b']);
    // later scene on top, the background last (bottom)
    expect(lottie.layers.map((l: any) => [l.ty, l.nm])).toEqual([
      [0, 'b'],
      [0, 'a'],
      [1, 'background'],
    ]);
    expect(lottie.layers[2].sc).toBe('#102030');
    const json = JSON.parse(JSON.stringify(lottie));
    for (const l of [...json.layers, ...precomps.flatMap((p: any) => p.layers)]) {
      expect(l).toHaveProperty('ks');
      expect(typeof l.ip).toBe('number');
      expect(typeof l.op).toBe('number');
      expect(l.op).toBeGreaterThan(l.ip);
    }
  });

  it('places scenes on the timeline with their transition', () => {
    const [b, a] = lottie.layers;
    expect([a.ip, a.op, a.st]).toEqual([0, 20, 0]);
    expect([b.ip, b.op, b.st]).toEqual([16, 27, 16]);
    // push: b comes in from the right, a leaves to the left, over the same 4 frames
    expect(valueAt(b.ks.p, 16)[0]).toBe(600);
    expect(valueAt(b.ks.p, 20)[0]).toBe(200);
    expect(valueAt(a.ks.p, 20)[0]).toBe(-200);
    // eased as the runtime eases a transition (baked, so a spring would come out right too)
    expect(valueAt(b.ks.p, 18)[0]).toBeCloseTo(600 - 400 * easeAt(TRANSITION_EASING, 0.5), 0);
  });

  it('agrees with the sampler at every frame', () => {
    const scene = lottie.assets.find((x: any) => x.nm === 'a');
    const byName = (n: string) => scene.layers.find((l: any) => l.nm === n);
    const plan = model.scenes[0].plan;
    for (let f = 0; f <= 20; f++) {
      const v = sampleScene(plan, model.scenes[0].elements.length, f * 100);
      // title: rise is a translate on y and an opacity; its centre is (70, 40) on the section
      const title = byName('title');
      expect(valueAt(title.ks.p, f)[0]).toBeCloseTo(70 + v[1].x, 1);
      expect(valueAt(title.ks.p, f)[1]).toBeCloseTo(40 + v[1].y, 1);
      expect(valueAt(title.ks.o, f)[0]).toBeCloseTo(v[1].opacity * 100, 0);
      // card: a spring on x (overshoot kept) and a rotation
      const card = byName('card');
      expect(valueAt(card.ks.p, f)[0]).toBeCloseTo(240 + v[2].x, 1);
      expect(valueAt(card.ks.r, f)[0]).toBeCloseTo(v[2].rotate, 1);
    }
    const card = byName('card');
    expect(Math.max(...card.ks.p.k.map((k: Kf) => k.s[0]))).toBeGreaterThan(340);
    // anchor is the box centre against the picture's top-left
    expect(byName('title').ks.a.k).toEqual([52, 22, 0]);
    expect(byName('title').refId).toMatch(/^img_/);
    // the written opacity of a box nothing fades is kept
    expect(card.ks.o).toEqual({ a: 0, k: 50 });
    expect(card.ty).toBe(4);
    expect(card.shapes.map((g: any) => g.nm)).toEqual(['border', 'fill']);
  });

  it('turns wipe into a moving mask and blur into a Gaussian blur effect', () => {
    const a = lottie.assets.find((x: any) => x.nm === 'a');
    const w = a.layers.find((l: any) => l.nm === 'w');
    expect(w.hasMask).toBe(true);
    const keys = w.masksProperties[0].pt.k;
    expect(keys[0].s[0].v[1][0]).toBeCloseTo(0, 3);
    expect(keys[keys.length - 1].s[0].v[1][0]).toBeCloseTo(200, 3);
    const b = lottie.assets.find((x: any) => x.nm === 'b');
    const bye = b.layers.find((l: any) => l.nm === 'bye');
    expect(bye.ef[0].ty).toBe(29);
    expect(bye.ef[0].ef[0].v.a).toBe(1);
  });

  it('packs a dotLottie', () => {
    const zip = unzipSync(motionDotLottie(lottie));
    expect(JSON.parse(strFromU8(zip['manifest.json']))).toMatchObject({ version: '2', animations: [{ id: 'main' }] });
    expect(JSON.parse(strFromU8(zip['a/main.json'])).op).toBe(26);
  });
});

describe('animated SVG', () => {
  const svg = motionSvg(vectorModel(motion, capture()), capture(), { title: 'Vector', background: motion.background, loop: true });
  const doc = new new Window().DOMParser().parseFromString(svg, 'image/svg+xml');

  it('parses as SVG with a group per scene and a nested group per layer', () => {
    const root = doc.documentElement;
    expect(root.tagName.toLowerCase()).toBe('svg');
    expect(root.getAttribute('viewBox')).toBe('0 0 400 200');
    expect(root.getAttribute('data-duration')).toBe('2600');
    const scenes = Array.from(doc.querySelectorAll('g[data-scene]'));
    expect(scenes.map((g) => g.getAttribute('data-scene'))).toEqual(['a', 'b']);
    expect(doc.querySelector('#a-title image')).toBeTruthy();
    expect(doc.querySelector("g[data-scene=a] #a-title")).toBeTruthy();
    expect(doc.querySelector('rect')!.getAttribute('fill')).toBe('#102030');
  });

  it('writes the baked frames as CSS keyframes over the whole piece', () => {
    const style = doc.querySelector('style')!.textContent!;
    expect(style).toContain('animation-iteration-count:infinite');
    expect(style).toContain('animation-duration:2600ms');
    // scene b fades nothing but is pushed in from the right at 1.6 s (61.5385%)
    expect(style).toMatch(/@keyframes s1\{[^]*61\.5385%\{[^}]*translate:400px 0px/);
    // the title rises from 0 % to 19.2308 % (500 ms of 2600)
    const title = doc.querySelector('#a-title')!.getAttribute('class')!.split(' ')[1];
    const kf = new RegExp(`@keyframes ${title}\\{([^]*?)\\}\\}`).exec(style)![1];
    expect(kf).toContain('0%{');
    expect(kf).toMatch(/19\.2308%\{[^}]*translate:0px 0px/);
    expect(kf).toMatch(/opacity:0[;}]/);
    // the wipe moves the clip's right edge
    expect(style).toMatch(/clip-path:inset\(0px 200px 0px 0px\)/);
    expect(style).toMatch(/clip-path:inset\(0px 0px 0px 0px\)/);
  });
});

describe('vectorCheck', () => {
  it('lists what cannot go, from the files', () => {
    const m: MotionJson = { ...motion, audio: [{ src: 'a.mp3' }], background: 'linear-gradient(red, blue)', order: ['x'] };
    const issues = vectorCheck(m, {
      x: '<section data-transition="magic"><x-embed data-seek src="e.html"></x-embed><video src="v.mp4"></video><p data-in="count">100</p><img src="uploads/a.gif"><div style="mix-blend-mode: multiply"></div></section>',
    });
    expect(issues.map((i) => [i.level, i.code])).toEqual([
      ['error', 'embed'],
      ['error', 'video'],
      ['warning', 'count'],
      ['warning', 'gif'],
      ['warning', 'blend'],
      ['warning', 'audio'],
      ['warning', 'background'],
    ]);
    expect(vectorCheck(motion, sources)).toEqual([{ level: 'warning', code: 'blur', scene: 'b', tag: 'p', id: 'bye' }]);
  });

  it('builds the same model from files and from a capture', () => {
    const a = buildMotionModel(motion, sources);
    const b = vectorModel(motion, capture());
    expect(b.scenes.map((s) => [s.start, s.duration])).toEqual(a.scenes.map((s) => [s.start, s.duration]));
    expect(b.duration).toBe(a.duration);
  });
});

// ------------------------------------------------------------------ the vocabulary of layer 02a and magic move

describe('vector export of the 02a vocabulary and magic move', () => {
  const m: MotionJson = { ...motion, background: undefined, order: ['v', 'w'] };
  const src = {
    v: '<section data-duration="2s" data-transition="magic 400ms linear">' +
      '<h1 id="t" data-in="rise 300ms @0 linear" data-split="words 200ms">Two words</h1>' +
      '<button id="btn" data-to="@1s; text:Done">Send</button>' +
      '<div id="box" data-keys="background: #ff0000@0 #0000ff@1s; width: 100@0 200@1s"></div>' +
      '<div id="ptr" data-path="#btn 500ms @0 linear"></div>' +
      '<div id="badge" data-match="b"></div></section>',
    w: '<section data-duration="1s"><div id="badge2" data-match="b"></div></section>',
  };
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  const els = (id: 'v' | 'w') => sceneElements(parseDc(src[id]), 'wide', ['wide']).map((x) => x.element);
  const cap = (): VectorCapture => ({
    format: 'wide',
    size: [400, 200],
    scale: 1,
    scenes: [
      {
        id: 'v',
        elements: els('v'),
        layers: [
          { index: 0, parent: -1, box: [0, 0, 400, 200], opacity: 1 },
          { index: 1, parent: 0, box: [10, 10, 200, 40], opacity: 1 },
          { index: 1, parent: 0, piece: 0, box: [10, 10, 80, 40], opacity: 1, image: { x: 10, y: 10, w: 80, h: 40, src: img } },
          { index: 1, parent: 0, piece: 1, box: [100, 10, 100, 40], opacity: 1, image: { x: 100, y: 10, w: 100, h: 40, src: img } },
          { index: 2, parent: 0, state: null, box: [10, 100, 60, 30], opacity: 1, image: { x: 10, y: 100, w: 60, h: 30, src: img } },
          { index: 2, parent: 0, state: 'Done', box: [10, 100, 60, 30], opacity: 1, image: { x: 10, y: 100, w: 60, h: 30, src: img } },
          { index: 3, parent: 0, box: [100, 100, 100, 50], opacity: 1, shape: { fill: 'rgb(255, 0, 0)', radius: 0 } },
          { index: 4, parent: 0, box: [300, 150, 20, 20], opacity: 1, image: { x: 300, y: 150, w: 20, h: 20, src: img } },
          { index: 5, parent: 0, box: [20, 160, 20, 20], opacity: 1, shape: { fill: 'rgb(0, 128, 0)', radius: 0 } },
        ],
        paths: [{ index: 4, target: 'btn', anchor: 'center', dx: -270, dy: -45 }],
        magic: { 5: { box: { x: 20, y: 160, w: 20, h: 20 }, opacity: 1, rotate: 0 } },
      },
      {
        id: 'w',
        elements: els('w'),
        layers: [
          { index: 0, parent: -1, box: [0, 0, 400, 200], opacity: 1 },
          { index: 1, parent: 0, box: [300, 20, 40, 40], opacity: 1, shape: { fill: 'rgb(0, 128, 0)', radius: 0 } },
        ],
        magic: { 1: { box: { x: 300, y: 20, w: 40, h: 40 }, opacity: 1, rotate: 0 } },
      },
    ],
  });
  const model = vectorModel(m, cap());
  const lottie = motionLottie(model, cap()) as any;
  const scene = (id: string) => lottie.assets.find((x: any) => x.nm === id);
  const layer = (id: string, nm: string) => scene(id).layers.find((l: any) => l.nm === nm);
  const values = (t: number) => sampleScene(model.scenes[0].plan, model.scenes[0].elements.length, t, undefined, vectorSampleOptions(cap().scenes[0]));

  it('moves each split piece by its own values, under the element', () => {
    const one = layer('v', 't piece 1');
    const two = layer('v', 't piece 2');
    expect(one.parent).toBe(layer('v', 't').ind);
    for (let f = 0; f <= 6; f++) {
      const v = values(f * 100)[1].parts!;
      expect(valueAt(one.ks.o, f)[0]).toBeCloseTo(v[0].opacity * 100, 0);
      expect(valueAt(two.ks.o, f)[0]).toBeCloseTo(v[1].opacity * 100, 0);
    }
    // the second word starts 200 ms after the first
    expect(valueAt(two.ks.o, 1)[0]).toBe(0);
    expect(valueAt(one.ks.o, 2)[0]).toBeGreaterThan(50);
  });

  it('swaps the picture of a state change’s text at its time', () => {
    const before = layer('v', 'btn');
    const after = layer('v', 'btn “Done”');
    expect([valueAt(before.ks.o, 9)[0], valueAt(after.ks.o, 9)[0]]).toEqual([100, 0]);
    expect([valueAt(before.ks.o, 11)[0], valueAt(after.ks.o, 11)[0]]).toEqual([0, 100]);
  });

  it('animates a plain box’s fill and size from key tracks', () => {
    const fill = layer('v', 'box').shapes.find((g: any) => g.nm === 'fill');
    const rc = fill.it[0];
    const fl = fill.it[1];
    expect(valueAt(rc.s, 0)[0]).toBeCloseTo(100, 0);
    expect(valueAt(rc.s, 10)[0]).toBeCloseTo(200, 0);
    expect(valueAt(fl.c, 0).slice(0, 3)).toEqual([1, 0, 0]);
    expect(valueAt(fl.c, 10).slice(0, 3)).toEqual([0, 0, 1]);
  });

  it('follows a path to its measured target', () => {
    const ptr = layer('v', 'ptr');
    expect(valueAt(ptr.ks.p, 0)[0]).toBeCloseTo(310, 1);
    expect(valueAt(ptr.ks.p, 5)[0]).toBeCloseTo(310 - 270, 1);
    expect(valueAt(ptr.ks.p, 5)[1]).toBeCloseTo(160 - 45, 1);
  });

  it('carries a magic pair across the overlap from the measured boxes', () => {
    expect(model.scenes[0].magic).toEqual([expect.objectContaining({ key: 'b', from: 5, to: 1 })]);
    const leaving = layer('v', 'badge');
    const arriving = layer('w', 'badge2');
    // the overlap is the last 4 frames of v (16…20) and the first 4 of w
    const f = 18;
    const v = values(f * 100)[5];
    expect(valueAt(leaving.ks.p, f)[0]).toBeCloseTo(30 + v.x, 1);
    expect(v.x).toBeGreaterThan(50);
    expect(valueAt(leaving.ks.s, f)[0]).toBeGreaterThan(100);
    // the arriving copy starts on the leaving one's place and lands on its own
    expect(valueAt(arriving.ks.p, 0)[0]).toBeCloseTo(30, 0);
    expect(valueAt(arriving.ks.p, 4)[0]).toBeCloseTo(320, 0);
    // the scene under it fades in as a fade transition does
    const w = lottie.layers.find((l: any) => l.nm === 'w');
    expect(valueAt(w.ks.o, 16)[0]).toBe(0);
    expect(valueAt(w.ks.o, 20)[0]).toBe(100);
  });

  it('writes the same in the animated SVG', () => {
    const svg = motionSvg(model, cap());
    const doc = new new Window().DOMParser().parseFromString(svg, 'image/svg+xml');
    // pieces nest in the element's group; the text pictures stand side by side
    expect(doc.querySelectorAll('#v-t > g image').length).toBe(2);
    expect(doc.querySelectorAll('[id="v-btn"]').length).toBe(2);
    const style = doc.querySelector('style')!.textContent!;
    expect(style).toMatch(/width:200px;height:50px;rx:0px;ry:0px;fill:#0000ff/);
    expect(style).toMatch(/scale:1\.\d+ 1\.\d+|scale:[\d.]+[;}]/);
  });

  it('warns about the caret and a picture’s look, and no longer about magic move', () => {
    const issues = vectorCheck(m, {
      v: '<section data-transition="magic"><h1 data-in="type caret">Hi</h1><p data-to="@1s; color:#f00">x</p></section>',
    });
    expect(issues.map((i) => i.code)).toEqual(['caret', 'look']);
  });
});

describe('vector export of a magic move after keys and a path', () => {
  const m: MotionJson = { ...motion, formats: { wide: { size: [400, 200] } }, order: ['p', 'q'] };
  const src = {
    p: '<section id="p" data-duration="2s" data-transition="magic 500ms linear"><div id="dot" style="position:absolute;left:0px;top:0px;width:20px;height:20px;background:#c6f432" data-keys="background: #c6f432@0.2s #7c5cff@0.8s; rotate: 0@0 45@1s" data-path="#to @0s 600ms"></div><b id="to" style="position:absolute;left:200px;top:100px;width:10px;height:10px"></b></section>',
    q: '<section id="q" data-duration="2s"><div id="dot" style="position:absolute;left:300px;top:20px;width:40px;height:40px;background:#7c5cff"></div></section>',
  };
  const els = (id: 'p' | 'q') => sceneElements(parseDc(src[id]), 'wide', ['wide']).map((x) => x.element);
  const cap = (): VectorCapture => ({
    format: 'wide',
    size: [400, 200],
    scale: 1,
    scenes: [
      {
        id: 'p',
        elements: els('p'),
        layers: [],
        // the dot's centre (10, 10) onto the target's (205, 105)
        paths: [{ index: 1, target: 'to', anchor: 'center', dx: 195, dy: 95 }],
        magic: { 1: { box: { x: 0, y: 0, w: 20, h: 20 }, opacity: 1, rotate: 0, background: 'rgb(198, 244, 50)' } },
      },
      { id: 'q', elements: els('q'), layers: [], magic: { 1: { box: { x: 300, y: 20, w: 40, h: 40 }, opacity: 1, rotate: 0, background: 'rgb(124, 92, 255)' } } },
    ],
  });

  it('starts the move where the path and the keys left the element, in the keyed colour', () => {
    const model = vectorModel(m, cap());
    const sample = (si: number, t: number) => sampleScene(model.scenes[si].plan, model.scenes[si].elements.length, t, undefined, vectorSampleOptions(cap().scenes[si]))[1];
    const out = sample(0, 1500);
    const inn = sample(1, 0);
    expect(out).toMatchObject({ x: 195, y: 95, background: 'rgb(124, 92, 255)' });
    expect(out.rotate).toBeCloseTo(45, 6);
    // the arriving copy (centre 320, 40, twice the size) lies on the leaving one (centre 205, 105)
    expect(320 + inn.x).toBeCloseTo(205, 3);
    expect(40 + inn.y).toBeCloseTo(105, 3);
    expect(inn.scale).toBeCloseTo(0.5, 3);
    expect(inn.rotate).toBeCloseTo(45, 6);
  });
});
