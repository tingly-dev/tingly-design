import { describe, expect, it } from 'vitest';
import { editMotion, outlineMotion, planScene, sampleMotion, TASTE, type MotionEditOp, type SceneElement } from '../src';

const MOTION = JSON.stringify({ v: 1, title: 'T', formats: { wide: { size: [1920, 1080] }, tall: { size: [1080, 1920] } }, fps: 30, order: ['intro', 'cards'], audio: [], faces: {} });

const INTRO = `<section id="intro" data-duration="4s" style="background:#fff">
<h1 id="title" data-in="rise 600ms @0.4s">Hello</h1>
<p id="sub" data-in="fade">Subtitle</p>
<div id="logo" data-keys="x: 0@0 120@2s ease-in-out">L</div>
</section>
`;

const CARDS = `<section id="cards" data-duration="5s" data-transition="fade 400ms">
<div id="a" data-in="pop">A</div>
<div id="b" data-in="pop">B</div>
<div id="c" data-in="pop">C</div>
<div id="d">D</div>
<p id="note" data-out="fade 300ms">bye</p>
</section>
`;

const FILES = { 'motion.json': MOTION, 'scenes/intro.html': INTRO, 'scenes/cards.html': CARDS };

function run(ops: MotionEditOp[] | unknown, files: Record<string, string> = FILES) {
  const r = editMotion(files, ops);
  if (!r.ok) throw new Error(`${r.error.code} ${JSON.stringify(r.error.params)}`);
  return r;
}
const err = (ops: unknown) => {
  const r = editMotion(FILES, ops);
  if (r.ok) throw new Error('expected an error');
  return r.error;
};
/** The one changed line of a file, so each test reads as source in → source out. */
const line = (src: string, id: string) => src.split('\n').find((l) => l.includes(`id="${id}"`))!;

describe('editMotion: setEntrance / setExit', () => {
  it('changes only the fields given and keeps the rest of the attribute', () => {
    const r = run([{ op: 'setEntrance', scene: 'intro', target: 'title', easing: 'bouncy', duration: '800ms' }]);
    expect(line(r.files['scenes/intro.html'], 'title')).toBe('<h1 id="title" data-in="rise 800ms @400ms bouncy">Hello</h1>');
    // nothing else in the file moves
    expect(r.files['scenes/intro.html'].replace(/<h1[^\n]*/, '')).toBe(INTRO.replace(/<h1[^\n]*/, ''));
    expect(r.changes).toEqual([{ op: 0, scene: 'intro', file: 'scenes/intro.html', tid: expect.any(Number), element: '#title', attr: 'data-in', before: 'rise 600ms @0.4s', after: 'rise 800ms @400ms bouncy' }]);
  });

  it('adds an entrance from a preset, takes one by index, and goes back to automatic with start: null', () => {
    const r = run([
      { op: 'setEntrance', scene: 'cards', target: 'd', preset: 'rise', start: 1200 },
      { op: 'setEntrance', scene: 'intro', target: '#title', start: null },
    ]);
    expect(line(r.files['scenes/cards.html'], 'd')).toBe('<div id="d" data-in="rise @1.2s">D</div>');
    expect(line(r.files['scenes/intro.html'], 'title')).toBe('<h1 id="title" data-in="rise 600ms">Hello</h1>');
    const byIndex = run([{ op: 'setEntrance', scene: 'intro', target: 2, preset: 'left' }]);
    expect(line(byIndex.files['scenes/intro.html'], 'sub')).toBe('<p id="sub" data-in="left">Subtitle</p>');
  });

  it('writes exits, removes them, and writes a format override when asked', () => {
    const r = run([
      { op: 'setExit', scene: 'cards', target: 'note', start: '4.2s' },
      { op: 'setExit', scene: 'cards', target: 'a', preset: 'fade', duration: 250 },
      { op: 'setEntrance', scene: 'cards', target: 'b', format: 'tall', preset: 'left' },
      { op: 'setEntrance', scene: 'cards', target: 'c', remove: true },
    ]);
    const src = r.files['scenes/cards.html'];
    expect(line(src, 'note')).toBe('<p id="note" data-out="fade 300ms @4.2s">bye</p>');
    expect(line(src, 'a')).toBe('<div id="a" data-in="pop" data-out="fade 250ms">A</div>');
    expect(line(src, 'b')).toBe('<div id="b" data-in="pop" data-in-tall="left">B</div>');
    expect(line(src, 'c')).toBe('<div id="c">C</div>');
  });

  it('refuses what would write a bad attribute', () => {
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', preset: 'wobble' }]).code).toBe('badPreset');
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', easing: 'wiggly' }]).code).toBe('badEasing');
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', duration: 'soon' }]).code).toBe('badTime');
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', duration: 0 }]).code).toBe('badDuration');
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', start: -5 }]).code).toBe('negativeTime');
    expect(err([{ op: 'setEntrance', scene: 'cards', target: 'd', duration: 300 }]).code).toBe('needPreset');
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'nope' }])).toEqual({ op: 0, code: 'noTarget', params: { target: 'nope', scene: 'intro' } });
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', format: 'square', preset: 'fade' }]).code).toBe('badFormat');
  });
});

describe('editMotion: setKeys', () => {
  it('replaces one track, adds another after it, and drops one', () => {
    const r = run([
      { op: 'setKeys', scene: 'intro', target: 'logo', prop: 'x', keys: [{ t: 0, v: 0 }, { t: '1.5s', v: 200, easing: 'snappy' }] },
      { op: 'setKeys', scene: 'intro', target: 'logo', prop: 'scale', keys: [{ t: 1500, v: 1 }, { t: 2000, v: 1.2 }] },
    ]);
    expect(line(r.files['scenes/intro.html'], 'logo')).toBe('<div id="logo" data-keys="x: 0@0s 200@1.5s snappy; scale: 1@1.5s 1.2@2s">L</div>');
    const dropped = run([{ op: 'setKeys', scene: 'intro', target: 'logo', prop: 'x', keys: null }]);
    expect(line(dropped.files['scenes/intro.html'], 'logo')).toBe('<div id="logo">L</div>');
  });

  it('takes the whole attribute as text, and the section as the camera', () => {
    const r = run([{ op: 'setKeys', scene: 'intro', target: 'section', value: 'scale: 1@0 1.1@4s gentle' }]);
    expect(r.files['scenes/intro.html'].split('\n')[0]).toBe('<section id="intro" data-duration="4s" style="background:#fff" data-keys="scale: 1@0s 1.1@4s gentle">');
  });

  it('refuses tracks that go back in time, unknown properties and single keys', () => {
    expect(err([{ op: 'setKeys', scene: 'intro', target: 'logo', prop: 'x', keys: [{ t: 500, v: 0 }, { t: 100, v: 1 }] }]).code).toBe('badKeys');
    expect(err([{ op: 'setKeys', scene: 'intro', target: 'logo', prop: 'skew', keys: [] }]).code).toBe('badProp');
    expect(err([{ op: 'setKeys', scene: 'intro', target: 'logo', prop: 'x', keys: [{ t: 0, v: 1 }] }]).code).toBe('badKeys');
    expect(err([{ op: 'setKeys', scene: 'intro', target: 'logo', value: 'x: 0@0' }]).code).toBe('badKeys');
  });
});

describe('editMotion: retime', () => {
  it('shifts chosen elements, writing out an automatic start, and leaves an end-tied exit tied', () => {
    const r = run([{ op: 'retime', scene: 'cards', targets: ['b', 'note'], shift: 500 }]);
    const src = r.files['scenes/cards.html'];
    // b entered automatically at 0.2 + 0.15 s
    expect(line(src, 'b')).toBe('<div id="b" data-in="pop @850ms">B</div>');
    expect(line(src, 'note')).toBe('<p id="note" data-out="fade 300ms">bye</p>');
    expect(line(src, 'a')).toBe('<div id="a" data-in="pop">A</div>');
  });

  it('scales a whole scene: starts, durations, keys and the scene length', () => {
    const r = run([{ op: 'retime', scene: 'intro', scale: 0.5 }]);
    const src = r.files['scenes/intro.html'];
    expect(src.split('\n')[0]).toBe('<section id="intro" data-duration="2s" style="background:#fff">');
    expect(line(src, 'title')).toBe('<h1 id="title" data-in="rise 300ms @200ms">Hello</h1>');
    expect(line(src, 'sub')).toBe('<p id="sub" data-in="fade 250ms @100ms">Subtitle</p>');
    expect(line(src, 'logo')).toBe('<div id="logo" data-keys="x: 0@0s 120@1s ease-in-out">L</div>');
  });

  it('refuses a retime that does nothing, a bad scale and times before the scene', () => {
    expect(err([{ op: 'retime', scene: 'intro' }]).code).toBe('nothingToRetime');
    expect(err([{ op: 'retime', scene: 'intro', scale: -1 }]).code).toBe('badScale');
    expect(err([{ op: 'retime', scene: 'intro', targets: ['title'], shift: -1000 }]).code).toBe('negativeTime');
    expect(err([{ op: 'retime', scene: 'intro', targets: [], shift: 10 }]).code).toBe('needTargets');
  });
});

describe('editMotion: stagger', () => {
  it('writes explicit starts in the order given, from the first entrance', () => {
    const r = run([{ op: 'stagger', scene: 'cards', targets: ['c', 'b', 'a'], each: 120 }]);
    const src = r.files['scenes/cards.html'];
    expect([line(src, 'c'), line(src, 'b'), line(src, 'a')]).toEqual(['<div id="c" data-in="pop @200ms">C</div>', '<div id="b" data-in="pop @320ms">B</div>', '<div id="a" data-in="pop @440ms">A</div>']);
  });

  it('staggers from the centre, gives a preset to a target with no entrance, and refuses one without', () => {
    const r = run([{ op: 'stagger', scene: 'cards', targets: ['a', 'b', 'c', 'd'], each: '100ms', start: '1s', from: 'center', preset: 'rise' }]);
    const src = r.files['scenes/cards.html'];
    expect(line(src, 'a')).toBe('<div id="a" data-in="pop @1.15s">A</div>');
    expect(line(src, 'b')).toBe('<div id="b" data-in="pop @1.05s">B</div>');
    expect(line(src, 'd')).toBe('<div id="d" data-in="rise @1.15s">D</div>');
    expect(err([{ op: 'stagger', scene: 'cards', targets: ['a', 'd'], each: 100 }]).code).toBe('needPreset');
    expect(err([{ op: 'stagger', scene: 'cards', targets: ['a', 'a'], each: 100 }]).code).toBe('duplicateTarget');
    expect(err([{ op: 'stagger', scene: 'cards', targets: ['a', 'b'], each: 100, from: 'random' }]).code).toBe('badFrom');
  });
});

describe('editMotion: setEasing, setTransition, setSceneDuration', () => {
  it('sets the easing of everything an element has, or one part of it', () => {
    const r = run([
      { op: 'setEasing', scene: 'intro', targets: ['title', 'logo'], easing: 'snappy' },
      { op: 'setEasing', scene: 'cards', target: 'note', easing: 'ease-in-out', on: 'out' },
    ]);
    expect(line(r.files['scenes/intro.html'], 'title')).toBe('<h1 id="title" data-in="rise 600ms @400ms snappy">Hello</h1>');
    expect(line(r.files['scenes/intro.html'], 'logo')).toBe('<div id="logo" data-keys="x: 0@0s 120@2s snappy">L</div>');
    expect(line(r.files['scenes/cards.html'], 'note')).toBe('<p id="note" data-out="fade 300ms ease-in-out">bye</p>');
    expect(err([{ op: 'setEasing', scene: 'cards', target: 'd', easing: 'snappy' }]).code).toBe('nothingToEase');
  });

  it('writes the transition on the section and takes it away for a cut', () => {
    const r = run([{ op: 'setTransition', scene: 'intro', kind: 'push', duration: 600 }]);
    expect(r.files['scenes/intro.html'].split('\n')[0]).toBe('<section id="intro" data-duration="4s" style="background:#fff" data-transition="push 600ms">');
    const cut = run([{ op: 'setTransition', scene: 'cards', kind: 'cut' }]);
    expect(cut.files['scenes/cards.html'].split('\n')[0]).toBe('<section id="cards" data-duration="5s">');
    expect(err([{ op: 'setTransition', scene: 'cards', kind: 'spin' }]).code).toBe('badTransition');
  });

  it('sets a scene length within the editor limits', () => {
    const r = run([{ op: 'setSceneDuration', scene: 'cards', duration: '6.5s' }]);
    expect(r.files['scenes/cards.html'].split('\n')[0]).toBe('<section id="cards" data-duration="6.5s" data-transition="fade 400ms">');
    const tall = run([{ op: 'setSceneDuration', scene: 'cards', duration: 3000, format: 'tall' }]);
    expect(tall.files['scenes/cards.html'].split('\n')[0]).toBe('<section id="cards" data-duration="5s" data-transition="fade 400ms" data-duration-tall="3s">');
    expect(err([{ op: 'setSceneDuration', scene: 'cards', duration: 100 }]).code).toBe('badSceneDuration');
  });
});

describe('editMotion: the list', () => {
  it('applies ops in order, each on what the last wrote, and fails the whole list on one bad op', () => {
    const r = run([
      { op: 'setEntrance', scene: 'intro', target: 'title', preset: 'pop' },
      { op: 'setEasing', scene: 'intro', target: 'title', easing: 'gentle' },
    ]);
    expect(line(r.files['scenes/intro.html'], 'title')).toBe('<h1 id="title" data-in="pop 600ms @400ms gentle">Hello</h1>');
    expect(err([{ op: 'setEntrance', scene: 'intro', target: 'title', preset: 'pop' }, { op: 'stretch', scene: 'intro' }])).toMatchObject({ op: 1, code: 'unknownOp' });
    expect(err([]).code).toBe('badOps');
    expect(err({}).code).toBe('badOps');
    expect(err([{ op: 'setEntrance', scene: 'outro', target: 'x' }]).code).toBe('noScene');
  });

  it('returns no file when nothing changed, and the issues of each changed scene', () => {
    const same = run([{ op: 'setEntrance', scene: 'intro', target: 'title', duration: 600 }]);
    expect(same.files).toEqual({});
    expect(same.changes).toEqual([]);
    const fast = run([{ op: 'setEntrance', scene: 'intro', target: 'title', duration: 60 }]);
    expect(fast.issues).toEqual([expect.objectContaining({ scene: 'intro', element: '#title', level: 'warning', message: expect.stringContaining('too quick') })]);
  });
});

describe('motion taste warnings', () => {
  const el = (attrs: Record<string, string>, text = 'Words') => ({ tag: 'p', attrs, text });
  const warnings = (els: SceneElement[]) => planScene([{ tag: 'section', attrs: {} }, ...els], 6000).issues.filter((i) => i.level === 'warning').map((i) => i.message);

  it('flags entrances too quick or too slow, but not a slam, an instant cut or typed text', () => {
    expect(warnings([el({ 'data-in': 'fade 80ms' })])[0]).toMatch(/may be too quick/);
    expect(warnings([el({ 'data-in': 'rise 2.5s' })])[0]).toMatch(/may drag/);
    expect(warnings([el({ 'data-in': 'slam 80ms' }), el({ 'data-in': 'fade 1ms @1s' }), el({ 'data-in': 'type 3s @2s' })])).toEqual([]);
  });

  it('flags more than four entrances starting in one beat, not the automatic stagger', () => {
    const together = Array.from({ length: TASTE.maxEntering + 1 }, () => el({ 'data-in': 'fade @0.5s' }));
    expect(warnings(together)).toEqual([expect.stringMatching(/^5 elements may be starting to enter at once around 500ms/)]);
    expect(warnings(Array.from({ length: 8 }, () => el({ 'data-in': 'rise 700ms' })))).toEqual([]);
  });

  it('flags a bouncy spring on text, not on a shape', () => {
    expect(warnings([el({ 'data-in': 'pop spring(0.6)' })])[0]).toMatch(/bounce 0.6 may be hard to read/);
    expect(warnings([el({ 'data-keys': 'y: 0@0 10@1s spring(200,4)' })])[0]).toMatch(/bounce 0.86/);
    expect(warnings([el({ 'data-in': 'pop bouncy' }), { tag: 'div', attrs: { 'data-in': 'pop @1s spring(0.8)' } }])).toEqual([]);
  });
});

describe('outlineMotion and sampleMotion', () => {
  it('outlines the piece with timing as attributes and indexes edit ops take', () => {
    const o = outlineMotion(FILES);
    expect(o).toMatchObject({ format: 'wide', formats: ['wide', 'tall'], size: [1920, 1080], fps: 30, speed: 1 });
    expect(o.scenes.map((s) => [s.id, s.start, s.duration])).toEqual([
      ['intro', 0, 4000],
      ['cards', 4000, 5000],
    ]);
    expect(o.scenes[0].elements[1]).toEqual({ index: 1, tag: 'h1', id: 'title', text: 'Hello', from: 400, to: 4000, in: 'rise 600ms @400ms' });
    expect(o.scenes[0].elements[3]).toMatchObject({ id: 'logo', keys: 'x: 0@0s 120@2s ease-in-out' });
    expect(outlineMotion(FILES, 'tall').format).toBe('tall');
    // what the outline says is what an op takes back
    expect(run([{ op: 'setEntrance', scene: 'intro', target: o.scenes[0].elements[1].index, easing: 'snappy' }]).changes[0].element).toBe('#title');
  });

  it('samples what is on screen without a browser', () => {
    const [before, during, after] = sampleMotion(FILES, [0, 700, 3000], { only: ['title'] });
    expect(before.scenes[0].elements).toEqual([{ index: 1, id: 'title', visible: false, opacity: 0, y: 48 }]);
    expect(during.scenes[0].elements[0].visible).toBe(true);
    expect(during.scenes[0].elements[0].opacity).toBeGreaterThan(0);
    expect(after.scenes[0].elements).toEqual([{ index: 1, id: 'title', visible: true }]);
    // two scenes during the transition... intro has none (a cut), so the second scene alone after 4 s
    const [late] = sampleMotion(FILES, [4100]);
    expect(late.scenes.map((s) => s.id)).toEqual(['cards']);
  });
});
