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
  sampleScene,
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
    expect(vectorLayerIndexes(els, 2000)).toEqual([0, 1, 2, 4]);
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
    expect(b.ks.p.k[0].o).toEqual({ x: [0.4], y: [0] });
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
      ['warning', 'magic'],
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
