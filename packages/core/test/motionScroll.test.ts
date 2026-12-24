/** Scroll as the clock (`.design/scroll-long-page.md`): `data-scroll`, `data-pin`, anchored parallax. */
import { describe, expect, it } from 'vitest';
import { anchorMs, checkScrollScene, editMotion, parseDc, parsePin, parseScroll, planScene, sampleScene, sceneElements, scrollAt, scrollDurationMs, type Box, type SceneElement } from '../src';

const el = (attrs: Record<string, string>): SceneElement => ({ tag: 'div', attrs, parent: 0 });
const section = (attrs: Record<string, string> = {}): SceneElement => ({ tag: 'section', attrs: { 'data-scroll': '3000px 1000px 200', 'data-duration': '10s', ...attrs } });
const FRAME: Box = { x: 0, y: 0, w: 1000, h: 1000 };
const boxes = (els: SceneElement[], top: Record<number, number> = {}) => (i: number): Box | null => (i === 0 ? FRAME : { x: 0, y: top[i] ?? 0, w: 100, h: 100 });

describe('data-scroll', () => {
  it('parses the three values and refuses nonsense', () => {
    expect(parseScroll('7200px 900px 200')).toEqual({ world: 7200, view: 900, pps: 200 });
    expect(parseScroll(undefined)).toBeNull();
    expect(parseScroll('900px 900px 200')).toHaveProperty('error');
    expect(parseScroll('7200px 900px 1')).toHaveProperty('error');
    expect(parseScroll('7200px')).toHaveProperty('error');
  });
  it('makes time the scroll position, held at both ends', () => {
    const s = parseScroll('3000px 1000px 200') as ReturnType<typeof parseScroll> & object;
    expect(scrollDurationMs(s as never)).toBe(10000);
    expect(scrollAt(s as never, 5000)).toBe(1000);
    expect(scrollAt(s as never, 99999)).toBe(2000);
    expect(scrollAt(s as never, -5)).toBe(0);
  });
  it('plans the camera as one section move and warns when the duration disagrees', () => {
    const ok = planScene([section(), el({})], 10000);
    expect(ok.scroll).toEqual({ world: 3000, view: 1000, pps: 200 });
    expect(ok.plans.find((p) => p.index === 0)?.keyframes[1]).toEqual({ translate: '0px -2000px' });
    expect(ok.issues).toEqual([]);
    expect(planScene([section(), el({})], 6000).issues.some((i) => i.level === 'warning' && /scroll takes 10s/.test(i.message))).toBe(true);
    expect(planScene([section({ 'data-camera': 'all' }), el({})], 10000).issues.some((i) => /not both/.test(i.message))).toBe(true);
  });
  it('samples the section at the scroll position', () => {
    const els = [section(), el({})];
    const v = sampleScene(planScene(els, 10000), 2, 5000);
    expect(v[0].y).toBeCloseTo(-1000);
    expect(sampleScene(planScene(els, 10000), 2, 12000)[0].y).toBeCloseTo(-2000);
  });
});

describe('data-pin', () => {
  it('parses a span and resolves beats', () => {
    expect(parsePin('2s 6s')).toEqual({ from: 2000, to: 6000 });
    expect(parsePin('6s 2s')).toHaveProperty('error');
    const els = [section({ 'data-beats': 'a 2s, b 6s' }), el({ id: 'x', 'data-pin': '@a @b' })];
    const plan = planScene(els, 10000);
    expect(plan.issues).toEqual([]);
    expect(plan.plans.find((p) => p.index === 1)?.pin).toEqual({ from: 2000, to: 6000 });
  });
  it('rides the world, holds still on screen over its span, then rides on', () => {
    const els = [section(), el({ 'data-pin': '2s 6s' })];
    const plan = planScene(els, 10000);
    const net = (t: number) => {
      const v = sampleScene(plan, 2, t, undefined, { box: boxes(els) });
      return v[0].y + v[1].y; // where the element lands, relative to its layout place
    };
    expect(net(1000)).toBeCloseTo(-200); // with the world
    expect(net(2000)).toBeCloseTo(-400);
    expect(net(4000)).toBeCloseTo(-400); // held
    expect(net(6000)).toBeCloseTo(-400);
    expect(net(8000)).toBeCloseTo(-800); // carried on by the world again
  });
  it('refuses a pin without data-scroll or with data-depth', () => {
    const plain = planScene([{ tag: 'section', attrs: {} }, el({ 'data-pin': '1s 2s' })], 4000);
    expect(plain.issues.some((i) => /data-scroll/.test(i.message))).toBe(true);
    const both = planScene([section(), el({ 'data-pin': '1s 2s', 'data-depth': '0.5' })], 10000);
    expect(both.issues.some((i) => /neither/.test(i.message))).toBe(true);
  });
});

describe('anchored parallax', () => {
  it('puts a layer in its own place when the scroll arrives there, drifting by (1 - depth) around it', () => {
    const s = parseScroll('3000px 1000px 200')!;
    const top = 1500; // reaches the frame's middle at scroll 1000
    expect(anchorMs(s as never, top)).toBe(5000);
    const els = [section(), el({ 'data-depth': '0.5', style: `top:${top}px` })];
    const plan = planScene(els, 10000);
    const net = (t: number) => {
      const v = sampleScene(plan, 2, t, undefined, { box: boxes(els, { 1: top }) });
      return v[0].y + v[1].y;
    };
    expect(net(5000)).toBeCloseTo(-1000); // anchored: the world has moved 1000 and the layer with it, at its anchor
    expect(net(7000)).toBeCloseTo(-1000 - 0.5 * 400); // 400 px further: half as far
  });
});

describe('editing a scrolled scene', () => {
  const page = '<section id="page" data-duration="4s" style="width:1000px;height:1000px"><div id="a" style="top:100px"></div></section>';
  const files = { 'motion.json': JSON.stringify({ v: 1, title: 't', formats: { wide: { size: [1000, 1000] } }, fps: 30, order: ['page'], audio: [], faces: {} }), 'scenes/page.html': page };
  it('setScroll writes data-scroll and the matching length, setPin a span', () => {
    const r = editMotion(files, [{ op: 'setScroll', scene: 'page', world: 3000, view: 1000, pps: 200 }, { op: 'setPin', scene: 'page', target: 'a', from: '2s', to: '6s' }]);
    expect(r.ok).toBe(true);
    const html = r.ok ? r.files['scenes/page.html'] : '';
    expect(html).toContain('data-scroll="3000px 1000px 200"');
    expect(html).toContain('data-duration="10s"');
    expect(html).toContain('data-pin="2s 6s"');
    const bad = editMotion(files, [{ op: 'setScroll', scene: 'page', world: 900, view: 1000 }]);
    expect(bad.ok ? null : bad.error.code).toBe('badScroll');
  });
});

describe('the long picture and the player', () => {
  it('draws each element at its best moment, with no scroll words left', async () => {
    const { posterHtml, posterTimes } = await import('../src');
    expect(posterHtml('<section data-scroll="3000px 1000px 200" data-scroll-narrow="1px" data-duration="10s"><div data-pin="1s 2s" data-depth="0.5" id="a"></div></section>')).toBe('<section data-duration="10s"><div id="a"></div></section>');
    const els = [section(), el({ id: 'a', 'data-keys': 'opacity: 0@1s 1@2s 1@4s 0@5s' }), el({ id: 'b' })];
    const at = posterTimes(els, 10000);
    expect(at[1]).toBe(4000); // fully shown until 4 s: the latest such moment
    expect(at[2]).toBe(10000); // never changes: the end
  });
  it('writes one page that mounts the piece in a fixed frame and follows the scroll', async () => {
    const { scrollPlayerPage } = await import('../src');
    const html = scrollPlayerPage({ title: 'T <1>', motion: { v: 1 }, scenes: { a: '<section></section>' }, files: {}, runtime: '/*runtime*/', formats: { wide: { size: [1440, 900], span: 6300, chapters: [{ name: 'hero', at: 0 }] } }, faceHtml: '', labels: { chapters: 'Chapters', progress: 'Progress', noscript: 'Needs JS' } });
    expect(html).toContain('<title>T &lt;1&gt;</title>');
    expect(html).toContain('dcMotion.mount');
    expect(html).toContain('stage.seek(t,');
    expect(html).toContain('<noscript>Needs JS</noscript>');
  });
});

describe('what a scrolled page checks', () => {
  const fmts = { wide: { size: [1000, 1000] as [number, number] }, narrow: { size: [400, 1000] as [number, number] } };
  const box = (id: string, l: number, t: number, w: number, h: number, extra = '', text = 'Words') => `<div id="${id}" ${extra} style="position:absolute;left:${l}px;top:${t}px;width:${w}px;height:${h}px"><p>${text}</p></div>`;
  const page = (body: string, section = 'data-scroll="3000px 1000px 200" data-duration="10s"') => `<section id="a" ${section} style="background:#fff">${body}</section>`;
  const msgs = (src: string, formats: Record<string, { size: [number, number] }> = fmts) => checkScrollScene(parseDc(src), formats).filter((i) => i.level === 'warning').map((i) => i.message);
  it('says what covers what, including a pinned heading meeting a card as the page scrolls', () => {
    const src = page(box('title', 100, 1100, 300, 100, 'data-pin="2s 6s"') + box('card', 100, 1900, 300, 200));
    const m = msgs(src, { wide: fmts.wide });
    expect(m.some((x) => /#title and #card cover each other/.test(x) && /pinned/.test(x))).toBe(true);
    expect(msgs(page(box('title', 100, 1100, 300, 100) + box('card', 500, 1900, 300, 200)), { wide: fmts.wide })).toEqual([]);
  });
  it('says what runs past the edge of a narrower layout', () => {
    const m = msgs(page(box('wideone', 100, 100, 600, 100)));
    expect(m.some((x) => /#wideone runs past the edge of the 400px frame in the narrow layout/.test(x))).toBe(true);
    const fixed = page(box('wideone', 100, 100, 600, 100, 'data-narrow="left:20px;width:360px"'));
    expect(msgs(fixed).filter((x) => /runs past/.test(x))).toEqual([]);
  });
  it('says when nothing is on screen for a while, and when a chapter is far too long or short', () => {
    const empty = page(box('top', 100, 100, 300, 100) + box('end', 100, 2800, 300, 100), 'data-scroll="3000px 1000px 200" data-duration="10s" data-beats="a 0s, b 1s, c 9s"');
    const m = msgs(empty, { wide: fmts.wide });
    expect(m.some((x) => /nothing is on screen from/.test(x))).toBe(true);
    expect(m.some((x) => /chapter “a” is only/.test(x))).toBe(true);
    const long = msgs(page(box('top', 100, 100, 300, 100), 'data-scroll="9000px 1000px 200" data-duration="40s" data-beats="a 0s"'), { wide: fmts.wide });
    expect(long.some((x) => /chapter “a” is 8\.0 screens/.test(x))).toBe(true);
  });
});

describe('data-play', () => {
  const html = (attrs: string) => `<section id="a" data-scroll="3000px 1000px 200" data-duration="10s"><div id="h" ${attrs} style="position:absolute;left:0px;top:0px;width:100px;height:50px"><p>Hi</p></div></section>`;
  const plan = (attrs: string) => planScene(sceneElements(parseDc(html(attrs)), 'wide', ['wide']).map((x) => x.element), 10000);
  it('lists an element that plays once, with its start', () => {
    const p = plan('data-in="rise 800ms @1s" data-play="once"');
    expect(p.issues).toEqual([]);
    expect(p.play).toEqual([{ index: 1, delay: 1000 }]);
  });
  it('refuses another value, a scene that is not scrolled, and warns when there is nothing to play', () => {
    expect(plan('data-in="rise" data-play="always"').issues.some((i) => /not "once"/.test(i.message))).toBe(true);
    expect(planScene([{ tag: 'section', attrs: {} }, { tag: 'div', attrs: { 'data-in': 'fade', 'data-play': 'once' }, parent: 0 }], 4000).issues.some((i) => /needs?|goes in a scene with data-scroll/.test(i.message))).toBe(true);
    expect(plan('data-play="once"').issues.some((i) => i.level === 'warning' && /nothing to play/.test(i.message))).toBe(true);
  });
  it('setPlay writes and removes it', () => {
    const files = { 'motion.json': JSON.stringify({ v: 1, title: 't', formats: { wide: { size: [1000, 1000] } }, fps: 30, order: ['a'], audio: [] }), 'scenes/a.html': html('data-in="rise @1s"') };
    const on = editMotion(files, [{ op: 'setPlay', scene: 'a', target: 'h', play: 'once' }]);
    expect(on.ok && on.files['scenes/a.html']).toContain('data-play="once"');
    const off = editMotion({ ...files, 'scenes/a.html': html('data-in="rise @1s" data-play="once"') }, [{ op: 'setPlay', scene: 'a', target: 'h', play: null }]);
    expect(off.ok && off.files['scenes/a.html']).not.toContain('data-play');
  });
});
