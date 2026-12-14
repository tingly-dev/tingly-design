import { describe, expect, it } from 'vitest';
import {
  AUTO_STAGGER_MS,
  AUTO_START_MS,
  attrsForFormat,
  buildMotionModel,
  caretAt,
  checkScene,
  easeAt,
  formatAnim,
  formatColor,
  formatKeys,
  formatStagger,
  keysForEdits,
  mixColor,
  parseAnim,
  parseColor,
  parseDc,
  parseKeys,
  parsePath,
  parseSplit,
  parseStagger,
  parseTo,
  pathPlans,
  pieceCount,
  pieceDelays,
  planScene,
  sampledText,
  sampleScene,
  sceneVisibility,
  splitWords,
  staggerOffsets,
  textAt,
  type MotionJson,
  type SceneElement,
} from '../src';

const close = (a: number, b: number, eps = 1e-3) => expect(Math.abs(a - b)).toBeLessThan(eps);
const sec = (attrs: Record<string, string> = {}): SceneElement => ({ tag: 'section', attrs });

describe('stagger', () => {
  it('parses each, order, start and easing', () => {
    expect(parseStagger('80ms from-center @1s ease-in')).toEqual({ each: 80, from: 'center', start: 1000, easing: 'ease-in' });
    expect(parseStagger('0.12s')).toEqual({ each: 120, from: 'start', start: null, easing: null });
    expect(parseStagger('80ms sideways')).toEqual({ error: 'unknown word "sideways"' });
    expect(parseStagger('')).toBeNull();
    expect(formatStagger({ each: 80, from: 'edges', start: null, easing: null })).toBe('80ms from-edges');
  });

  it('orders from the start, end, centre and edges', () => {
    expect(staggerOffsets(4, 100)).toEqual([0, 100, 200, 300]);
    expect(staggerOffsets(4, 100, 'end')).toEqual([300, 200, 100, 0]);
    expect(staggerOffsets(5, 100, 'center')).toEqual([200, 100, 0, 100, 200]);
    expect(staggerOffsets(4, 100, 'center')).toEqual([100, 0, 0, 100]);
    expect(staggerOffsets(5, 100, 'edges')).toEqual([0, 100, 200, 100, 0]);
    const eased = staggerOffsets(3, 100, 'start', 'ease-in');
    expect(eased[0]).toBe(0);
    expect(eased[2]).toBeCloseTo(200);
    expect(eased[1]).toBeLessThan(100);
  });

  it('spaces the automatic entrances of a parent’s children, and moves with the parent', () => {
    const els: SceneElement[] = [
      sec(),
      { tag: 'ul', attrs: { 'data-in': 'fade @1s', 'data-stagger': '80ms' }, parent: 0 },
      { tag: 'li', attrs: { 'data-in': 'rise' }, parent: 1, text: 'a' },
      { tag: 'li', attrs: { 'data-in': 'rise' }, parent: 1, text: 'b' },
      { tag: 'li', attrs: { 'data-in': 'rise @3s' }, parent: 1, text: 'c' },
      { tag: 'li', attrs: { 'data-in': 'rise' }, parent: 1, text: 'd' },
      { tag: 'p', attrs: { 'data-in': 'fade' }, parent: 0, text: 'after' },
    ];
    const plan = planScene(els, 6000);
    const startOf = (i: number) => plan.plans.find((p) => p.index === i && p.kind === 'in')!.delay;
    expect([startOf(2), startOf(3), startOf(5)]).toEqual([1000, 1080, 1160]);
    expect(startOf(4)).toBe(3000);
    // the parent anchored the group, so the automatic slots go on as before
    expect(startOf(6)).toBe(AUTO_START_MS);
    expect(plan.issues).toEqual([]);
  });

  it('takes the next automatic slot when the parent has no entrance, and pushes later ones after it', () => {
    const els: SceneElement[] = [
      sec(),
      { tag: 'h1', attrs: { 'data-in': 'fade' }, parent: 0, text: 'title' },
      { tag: 'div', attrs: { 'data-stagger': '100ms from-end' }, parent: 0 },
      { tag: 'p', attrs: { 'data-in': 'fade' }, parent: 2, text: 'a' },
      { tag: 'p', attrs: { 'data-in': 'fade' }, parent: 2, text: 'b' },
      { tag: 'p', attrs: { 'data-in': 'fade' }, parent: 0, text: 'c' },
    ];
    const plan = planScene(els, 6000);
    const startOf = (i: number) => plan.plans.find((p) => p.index === i && p.kind === 'in')!.delay;
    const base = AUTO_START_MS + AUTO_STAGGER_MS;
    expect([startOf(3), startOf(4)]).toEqual([base + 100, base]);
    expect(startOf(5)).toBe(base + 100 + AUTO_STAGGER_MS);
  });

  it('warns when it staggers nothing and reports a bad value', () => {
    const plan = planScene([sec({ 'data-stagger': '80ms' }), { tag: 'p', attrs: { 'data-in': 'fade @1s' }, parent: 0, text: 'x' }], 4000);
    expect(plan.issues[0]).toMatchObject({ index: 0, level: 'warning' });
    expect(planScene([sec({ 'data-stagger': 'soon' })], 4000).issues[0]).toMatchObject({ level: 'error', message: 'data-stagger: unknown word "soon"' });
  });
});

describe('split and typing', () => {
  it('parses data-split and counts pieces like the runtime builds them', () => {
    expect(parseSplit('words 60ms from-center')).toEqual({ by: 'words', each: 60, from: 'center' });
    expect(parseSplit('letters')).toMatchObject({ error: expect.stringContaining('chars, words or lines') });
    expect(splitWords(' Hi  there ').map((w) => w.text)).toEqual([' ', 'Hi', '  ', 'there', ' ']);
    expect(pieceCount('Hi there', 'chars')).toBe(7);
    expect(pieceCount('Hi there', 'words')).toBe(2);
    expect(pieceCount('Hi there', 'lines')).toBeNull();
    expect(pieceCount('👍🏽 ok', 'chars')).toBe(3);
  });

  it('reads caret and erase, and round-trips them', () => {
    expect(parseAnim('type caret 1.2s', 'in')).toMatchObject({ preset: 'type', caret: true, duration: 1200 });
    expect(parseAnim('rise caret', 'in')).toEqual({ error: 'caret goes with type or erase' });
    expect(parseAnim('erase', 'in')).toMatchObject({ error: expect.stringContaining('exit') });
    const erase = parseAnim('erase caret 800ms @3s', 'out');
    expect(erase).toMatchObject({ preset: 'erase', caret: true, duration: 800, start: 3000 });
    expect(formatAnim(erase as never, 'out')).toBe('erase caret 800ms @3s');
  });

  it('types character by character with a caret, then erases from the end', () => {
    const els: SceneElement[] = [sec(), { tag: 'h1', attrs: { 'data-in': 'type caret 1s @0s', 'data-out': 'erase caret 500ms @3s' }, parent: 0, text: 'Hello' }];
    const plan = planScene(els, 4000);
    const tin = plan.plans.find((p) => p.kind === 'in')!;
    expect(tin.pieces).toMatchObject({ by: 'chars', each: 200, count: 5, caret: true });
    expect(pieceDelays(tin, 5)).toEqual([0, 200, 400, 600, 800]);
    const at = (t: number) => sampleScene(plan, 2, t)[1];
    expect(at(0).parts!.map((p) => p.opacity)).toEqual([0, 0, 0, 0, 0]);
    expect(at(450).parts!.map((p) => p.opacity)).toEqual([1, 1, 0, 0, 0]);
    expect(at(450).caret).toEqual({ at: 2, on: true });
    expect(at(1000).parts!.every((p) => p.opacity === 1)).toBe(true);
    // blinking after typing ends
    expect(at(1000 + 100).caret).toEqual({ at: 5, on: true });
    expect(at(1000 + 600).caret).toEqual({ at: 5, on: false });
    // erasing: the last character goes first, 100 ms per character
    expect(at(3150).parts!.map((p) => p.opacity)).toEqual([1, 1, 1, 1, 0]);
    expect(at(3150).caret).toEqual({ at: 4, on: true });
    expect(at(3600).caret).toBeUndefined();
    // landed: all typed, caret lit at the end
    expect(sampleScene(plan, 2, 0, new Set([1]))[1].caret).toEqual({ at: 5, on: true });
    expect(plan.visible[1]).toEqual({ index: 1, from: 0, to: 3500 });
  });

  it('keeps the old clip typing without a caret, and erases by clip too', () => {
    const plan = planScene([sec(), { tag: 'p', attrs: { 'data-in': 'type 1s @0s', 'data-out': 'erase 1s @2s' }, parent: 0, text: 'abcd' }], 4000);
    expect(plan.plans.map((p) => [p.kind, p.easing, !!p.pieces])).toEqual([
      ['in', 'steps(4, end)', false],
      ['out', 'steps(4, end)', false],
    ]);
    close(sampleScene(plan, 2, 2500)[1].clip, 50);
  });

  it('plays a preset on each word, `each` apart', () => {
    const plan = planScene([sec(), { tag: 'h2', attrs: { 'data-in': 'rise 400ms @1s', 'data-split': 'words 100ms' }, parent: 0, text: 'one two three' }], 4000);
    const p = plan.plans[0];
    expect(p.pieces).toMatchObject({ by: 'words', each: 100, count: 3 });
    const v = sampleScene(plan, 2, 1150)[1];
    expect(v.opacity).toBe(1);
    expect(v.parts!.map((x) => x.opacity > 0)).toEqual([true, true, false]);
    expect(v.parts![2].y).toBe(48);
    expect(sceneVisibility(parseDc('<section data-duration="4s"><h2 data-in="rise 400ms @1s" data-split="words 100ms">one two three</h2></section>'), 'wide', ['wide']).settled).toBe(1600);
  });

  it('reports a split that cannot be', () => {
    const issues = planScene(
      [
        sec(),
        { tag: 'div', attrs: { 'data-split': 'words', 'data-in': 'fade' }, parent: 0 },
        { tag: 'p', attrs: { 'data-split': 'lines', 'data-in': 'type' }, parent: 0, text: 'x y' },
      ],
      4000,
    ).issues.map((i) => i.message);
    expect(issues).toContain('data-split splits an element that holds only text');
    expect(issues).toContain('data-in: type goes by characters or words, not lines');
  });

  it('leaves line pieces to the caller who knows the layout', () => {
    const plan = planScene([sec(), { tag: 'p', attrs: { 'data-in': 'fade 300ms @0s', 'data-split': 'lines 200ms' }, parent: 0, text: 'a b c' }], 4000);
    expect(plan.plans[0].pieces?.count).toBeNull();
    expect(sampleScene(plan, 2, 250)[1].parts).toBeUndefined();
    const parts = sampleScene(plan, 2, 250, undefined, { lines: () => 2 })[1].parts!;
    expect(parts.map((x) => x.opacity)).toEqual([easeAt('ease-out', 250 / 300), easeAt('ease-out', 50 / 300)]);
  });
});

describe('colours', () => {
  it('reads and writes the forms motion accepts', () => {
    expect(parseColor('#16a34a')).toEqual({ r: 22, g: 163, b: 74, a: 1 });
    expect(parseColor('#f008')).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('papayawhip')).toBeNull();
    expect(formatColor({ r: 1, g: 2, b: 3, a: 1 })).toBe('rgb(1, 2, 3)');
    expect(formatColor({ r: 1, g: 2, b: 3, a: 0.5 })).toBe('rgba(1, 2, 3, 0.5)');
  });

  it('mixes premultiplied, as CSS animates colours', () => {
    expect(mixColor({ r: 0, g: 0, b: 0, a: 1 }, { r: 200, g: 100, b: 0, a: 1 }, 0.5)).toEqual({ r: 100, g: 50, b: 0, a: 1 });
    // a transparent end keeps the other's hue
    expect(mixColor({ r: 255, g: 0, b: 0, a: 1 }, { r: 0, g: 0, b: 0, a: 0 }, 0.5)).toEqual({ r: 255, g: 0, b: 0, a: 0.5 });
  });
});

describe('more key properties', () => {
  it('parses blur, colour, radius and size tracks and writes them back', () => {
    const v = 'blur: 8@0 0@1s; color: #000@0 rgb(255, 0, 0)@1s; background: #fff@0 #16a34a@2s smooth; radius: 0@0 24px@1s; width: 100@0 300@1s; height: 40@0 80@1s';
    const tracks = parseKeys(v);
    expect('error' in tracks).toBe(false);
    if ('error' in tracks) return;
    expect(tracks.map((t) => t.prop)).toEqual(['blur', 'color', 'background', 'radius', 'width', 'height']);
    expect(tracks[1].keys[1]).toMatchObject({ c: 'rgb(255,0,0)', t: 1000 });
    expect(formatKeys(tracks)).toBe('blur: 8@0s 0@1s; color: #000@0s rgb(255,0,0)@1s; background: #fff@0s #16a34a@2s smooth; radius: 0@0s 24@1s; width: 100@0s 300@1s; height: 40@0s 80@1s');
    expect(parseKeys('color: red@0 blue@1s')).toMatchObject({ error: expect.stringContaining('bad key') });
  });

  it('samples them, replacing what the style draws', () => {
    const plan = planScene([sec(), { tag: 'div', attrs: { 'data-keys': 'blur: 10@0 0@1s; background: #000000@0 #c86400@1s; radius: 0@0 20@1s; width: 100@0 300@1s' }, parent: 0 }], 4000);
    expect(plan.plans.map((p) => p.composite)).toEqual(['replace', 'replace', 'replace', 'replace']);
    const v = sampleScene(plan, 2, 500)[1];
    expect(v.blur).toBe(5);
    expect(v.background).toBe('rgb(100, 50, 0)');
    expect(v.radius).toBe(10);
    expect(v.width).toBe(200);
  });

  it('turns a style edit of a tracked colour or size into a key', () => {
    const doc = parseDc('<section><div data-keys="width: 100@0 200@1s; color: #000@0 #fff@1s">x</div></section>');
    const tid = doc.elements.find((e) => e.tag === 'div')!.tid;
    const ops = keysForEdits([{ kind: 'styles', tid, set: { width: '150px', color: '#123456', 'font-size': '20px' } }], doc, 1000, 15);
    expect(ops).toEqual([
      { kind: 'styles', tid, set: { 'font-size': '20px' } },
      { kind: 'attr', tid, name: 'data-keys', value: 'width: 100@0s 150@1s; color: #000@0s #123456@1s' },
    ]);
  });
});

describe('data-to', () => {
  it('parses steps with text, styles, duration and easing', () => {
    expect(parseTo('@2s text:Done; background:#16a34a')).toEqual([{ at: 2000, duration: 0, easing: 'ease-in-out', text: 'Done', set: { background: '#16a34a' } }]);
    const two = parseTo("@1s 300ms smooth; x:40; scale:1.2 | @2s text:'a; b'");
    expect(two).toMatchObject([
      { at: 1000, duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)', set: { x: 40, scale: 1.2 } },
      { at: 2000, text: 'a; b' },
    ]);
    expect(parseTo('2s text:x')).toMatchObject({ error: expect.stringContaining('starts with its time') });
    expect(parseTo('@2s size:3')).toEqual({ error: 'unknown property "size"' });
    expect(parseTo('@2s color:tomato')).toEqual({ error: 'bad colour "tomato"' });
    expect(parseTo('@2s text:a | @1s text:b')).toMatchObject({ error: expect.stringContaining('back in time') });
  });

  it('changes text at its time, crossfading through half way', () => {
    const plan = planScene([sec(), { tag: 'span', attrs: { 'data-to': '@1s text:Saved | @2s 400ms text:Done' }, parent: 0, text: 'Save' }], 4000);
    const at = (t: number) => sampleScene(plan, 2, t)[1];
    expect(sampledText('Save', at(999))).toBe('Save');
    expect(sampledText('Save', at(1000))).toBe('Saved');
    expect(sampledText('Save', at(2150))).toBe('Saved');
    expect(sampledText('Save', at(2200))).toBe('Done');
    expect(at(2200).opacity).toBe(0);
    // the timing easing runs first, then the dip's keyframe at 0.5
    close(at(2100).opacity, 1 - easeAt('ease-in-out', 0.25) / 0.5);
    expect(at(2400).opacity).toBe(1);
    expect(textAt(plan.plans, 1500)).toBe('Saved');
  });

  it('moves styles from the element’s own style and from step to step', () => {
    const plan = planScene(
      [sec(), { tag: 'button', attrs: { style: 'background:#000000;border-radius:4px', 'data-to': '@1s 1s linear; background:#c86400; radius:24; x:100 | @3s 1s linear; x:50; scale:2' }, parent: 0 }],
      6000,
    );
    const at = (t: number) => sampleScene(plan, 2, t)[1];
    expect(at(500).background).toBeUndefined();
    expect(at(1500)).toMatchObject({ background: 'rgb(100, 50, 0)', radius: 14, x: 50 });
    expect(at(2500)).toMatchObject({ background: 'rgb(200, 100, 0)', radius: 24, x: 100 });
    expect(at(3500)).toMatchObject({ x: 75, scale: 1.5 });
    expect(at(5000)).toMatchObject({ x: 50, scale: 2 });
  });

  it('jumps to a colour it cannot move from', () => {
    const plan = planScene([sec(), { tag: 'p', attrs: { 'data-to': '@1s color:#ff0000' }, parent: 0, text: 'x' }], 4000);
    expect(plan.plans[0].keyframes).toEqual([{ color: '#ff0000' }]);
    expect(sampleScene(plan, 2, 999)[1].color).toBeUndefined();
    expect(sampleScene(plan, 2, 1000)[1].color).toBe('rgb(255, 0, 0)');
  });

  it('refuses text on an element with children or split into pieces', () => {
    const issues = planScene(
      [sec(), { tag: 'div', attrs: { 'data-to': '@1s text:x' }, parent: 0 }, { tag: 'p', attrs: { 'data-to': '@1s text:x', 'data-in': 'type caret' }, parent: 0, text: 'ab' }],
      4000,
    ).issues.map((i) => i.message);
    expect(issues).toEqual(['data-to: text changes an element that holds only text', 'data-to: text cannot change on an element split into pieces']);
  });
});

describe('data-path', () => {
  it('parses stops, the anchor and timing', () => {
    expect(parsePath('tip #btn @1.4s, #cta 400ms smooth')).toEqual({
      anchor: 'tip',
      stops: [
        { target: 'btn', duration: 600, start: 1400, easing: 'ease-in-out' },
        { target: 'cta', duration: 400, start: null, easing: 'cubic-bezier(.2,.8,.2,1)' },
      ],
    });
    expect(parsePath('btn')).toMatchObject({ error: expect.stringContaining('#id') });
  });

  it('plans the moves after the entrance and checks the targets', () => {
    const els: SceneElement[] = [
      sec(),
      { tag: 'img', attrs: { id: 'cursor', 'data-in': 'fade 300ms @0s', 'data-path': 'tip #btn, #cta @2s, #gone' }, parent: 0 },
      { tag: 'button', attrs: { id: 'btn' }, parent: 0, text: 'a' },
      { tag: 'button', attrs: { id: 'cta' }, parent: 0, text: 'b' },
    ];
    const plan = planScene(els, 4000);
    const p = plan.plans.find((x) => x.kind === 'path')!;
    expect(p.path).toEqual({
      anchor: 'tip',
      stops: [
        { target: 'btn', delay: 300, duration: 600, easing: 'ease-in-out' },
        { target: 'cta', delay: 2000, duration: 600, easing: 'ease-in-out' },
      ],
    });
    expect(plan.issues.map((i) => i.message)).toEqual(['data-path: no element #gone in this scene']);
    const offsets: Record<string, { dx: number; dy: number }> = { btn: { dx: 100, dy: 50 }, cta: { dx: 300, dy: -50 } };
    expect(pathPlans(p, (id) => offsets[id]).map((q) => q.keyframes[1])).toEqual([{ translate: '100px 50px' }, { translate: '200px -100px' }]);
    const at = (t: number) => sampleScene(plan, 4, t, undefined, { path: (_i, id) => offsets[id] })[1];
    expect(at(0)).toMatchObject({ x: 0, y: 0 });
    expect(at(1000)).toMatchObject({ x: 100, y: 50 });
    expect(at(5000)).toMatchObject({ x: 300, y: -50 });
    // without positions, a path adds nothing
    expect(sampleScene(plan, 4, 5000)[1]).toMatchObject({ x: 0, y: 0 });
  });

  it('refuses moves that overlap', () => {
    const plan = planScene([sec(), { tag: 'i', attrs: { 'data-path': '#a @1s, #a @1.2s' }, parent: 0 }, { tag: 'b', attrs: { id: 'a' }, parent: 0 }], 4000);
    expect(plan.issues[0].message).toContain('before the move before it ends');
  });
});

describe('formats, checks and the model', () => {
  it('lets every new attribute differ per format', () => {
    const a = attrsForFormat({ 'data-to': '@1s text:a', 'data-to-tall': '@1s text:b', 'data-stagger-tall': '50ms', 'data-split': 'words', 'data-path-tall': '#x' }, 'tall', ['wide', 'tall']);
    expect(a).toMatchObject({ 'data-to': '@1s text:b', 'data-stagger': '50ms', 'data-split': 'words', 'data-path': '#x' });
    expect(attrsForFormat({ 'data-to-tall': '@1s text:b' }, 'wide', ['wide', 'tall'])).toEqual({});
  });

  it('checks a scene file with the new vocabulary, parents included', () => {
    const doc = parseDc(
      '<section id="s" data-duration="4s" style="background:#fff"><ul data-stagger="80ms"><li data-in="rise">a</li><li data-in="rise">b</li></ul><p data-path="#nope">x</p><h1 data-in="type caret">Hi &amp; bye</h1></section>',
    );
    const issues = checkScene(doc, 's');
    expect(issues.map((i) => i.message)).toEqual(['<p> data-path: no element #nope in this scene']);
  });

  it('counts decoded text, as the browser shows it', () => {
    const doc = parseDc('<section data-duration="4s"><h1 data-in="type caret 1s @0s">a&amp;b</h1></section>');
    const motion: MotionJson = { v: 1, title: 't', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['s'], audio: [], faces: {} };
    const model = buildMotionModel(motion, { s: '<section data-duration="4s"><h1 data-in="type caret 1s @0s">a&amp;b</h1></section>' });
    expect(model.scenes[0].plan.plans[0].pieces?.count).toBe(3);
    expect(doc.elements.length).toBeGreaterThan(0);
  });

  it('describes the new specs in the model', () => {
    const motion: MotionJson = { v: 1, title: 't', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['s'], audio: [], faces: {} };
    const src = '<section data-duration="4s"><div data-stagger="80ms from-center"><p data-in="fade" data-split="words" data-to="@2s x:10">a b</p></div><i id="t" data-path="#t2"></i><b id="t2"></b></section>';
    const el = buildMotionModel(motion, { s: src }).scenes[0].elements;
    expect(el[1]).toMatchObject({ stagger: { each: 80, from: 'center' }, parent: 0 });
    expect(el[2]).toMatchObject({ split: { by: 'words' }, states: [{ at: 2000, set: { x: 10 } }], parent: 1 });
    expect(el[3].path?.stops[0].target).toBe('t2');
  });

  it('places the caret only while the element types, shows or erases', () => {
    const plan = planScene([sec(), { tag: 'p', attrs: { 'data-in': 'type caret 400ms @1s' }, parent: 0, text: 'ab' }], 4000);
    expect(caretAt(plan.plans, 900, false, 2)).toBeNull();
    expect(caretAt(plan.plans, 1000, false, 2)).toEqual({ at: 0, on: true });
    expect(caretAt(plan.plans, 1250, false, 2)).toEqual({ at: 1, on: true });
  });
});
