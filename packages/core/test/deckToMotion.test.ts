import { describe, expect, it } from 'vitest';
import { convertDeckToMotion, parseDeck, parseDc, planScene, parseAnim } from '../src';

const deck = (order: string[], extra: Record<string, unknown> = {}) =>
  parseDeck(
    JSON.stringify({
      v: 4,
      title: 'Launch deck',
      size: [1920, 1080],
      order,
      sections: {},
      faces: { inter: { family: 'Inter', src: 'assets/inter.woff2' } },
      designSystems: [],
      ...extra,
    }),
  );

const slide = (id: string, inner: string, attrs = '') => `<section id="${id}" style="background:#ffffff;color:#111"${attrs}>\n${inner}\n</section>\n`;

describe('deck → motion: scenes and timing', () => {
  it('turns each visible slide into a scene, in deck order, and skips a hidden one', () => {
    const slides = [
      { id: 'intro', source: slide('intro', '<h1>Hello</h1>') },
      { id: 'numbers', source: slide('numbers', '<h2>Numbers</h2><p data-build-in="rise">One</p>') },
      { id: 'appendix', source: slide('appendix', '<p>Skip me</p>', ' hidden') },
    ];
    const r = convertDeckToMotion(deck(['intro', 'numbers', 'appendix']), slides);
    expect(r.motion.order).toEqual(['intro', 'numbers']);
    expect(Object.keys(r.scenes)).toEqual(['intro', 'numbers']);
    expect(r.report.skipped).toEqual([{ slide: 'appendix', code: 'hidden' }]);
    // no builds → the base 3 s; one build → 3 s + 1 s
    expect(r.report.scenes.map((s) => s.durationMs)).toEqual([3000, 4000]);
    expect(r.scenes.numbers).toContain('data-duration="4s"');
    expect(r.scenes.numbers).toContain('data-in="rise @1s"');
    expect(r.scenes.numbers).not.toContain('data-build-in');
  });

  it('keeps speaker notes, faces, the size and a copy of the markup', () => {
    const source = slide('intro', '<h1 style="font-size:96px">Hello</h1><p style="color:#a00">Body</p><aside>Speak slowly.</aside>');
    const r = convertDeckToMotion(deck(['intro'], { size: [1080, 1920] }), [{ id: 'intro', source }]);
    expect(r.motion.title).toBe('Launch deck');
    expect(r.motion.faces).toEqual({ inter: { family: 'Inter', src: 'assets/inter.woff2' } });
    expect(Object.values(r.motion.formats)[0]).toEqual({ size: [1080, 1920] });
    expect(r.scenes.intro).toContain('<aside>Speak slowly.</aside>');
    expect(r.scenes.intro).toContain('font-size:96px');
    expect(r.scenes.intro).toContain('color:#a00');
    // the face's own file is copied with the piece
    expect(r.report.assets).toContain('assets/inter.woff2');
  });

  it('orders build steps, joins auto builds and schedules them at one-second steps', () => {
    const inner =
      '<p id="a" data-build-in="fade">A</p>' +
      '<p id="b" data-build-in="pop auto">B</p>' +
      '<p id="c" data-build-in="drop order 1">C</p>';
    const r = convertDeckToMotion(deck(['s']), [{ id: 's', source: slide('s', inner) }]);
    // C has order 1, A and B follow in source order; B is auto so it joins C's step
    const scene = r.report.scenes[0];
    expect(scene.builds.map((b) => [b.preset, b.startMs, b.auto])).toEqual([
      ['drop', 1000, false],
      ['fade', 2000, false],
      ['pop', 2150, true],
    ]);
    const doc = parseDc(r.scenes.s);
    const inOf = (id: string) => parseAnim(doc.elements.find((e) => e.attrs.some((a) => a.name === 'id' && a.value === id))?.attrs.find((a) => a.name === 'data-in')?.value, 'in');
    expect(inOf('c')).toMatchObject({ preset: 'drop', start: 1000 });
    expect(inOf('a')).toMatchObject({ preset: 'fade', start: 2000 });
    expect(inOf('b')).toMatchObject({ preset: 'pop', start: 2150 });
  });

  it('maps transitions and downgrades magic with a report line', () => {
    const slides = [
      { id: 'a', source: slide('a', '<h1>A</h1>', ' data-transition="fade"') },
      { id: 'b', source: slide('b', '<h1>B</h1>', ' data-transition="magic"') },
      { id: 'c', source: slide('c', '<h1>C</h1>', ' data-transition="push"') },
    ];
    const r = convertDeckToMotion(deck(['a', 'b', 'c']), slides);
    expect(r.scenes.a).toContain('data-transition="fade 500ms"');
    expect(r.scenes.b).toContain('data-transition="magic 500ms"');
    expect(r.report.notes.some((n) => n.code === 'magic' && n.slide === 'b')).toBe(true);
  });

  it('gives every embed data-seek so the export can seek it', () => {
    const inner = '<x-embed data-fx="orbit" style="position:absolute;left:0;top:0;width:100px;height:100px"></x-embed>';
    const r = convertDeckToMotion(deck(['s']), [{ id: 's', source: slide('s', inner) }]);
    expect(r.scenes.s).toMatch(/<x-embed\b[^>]*\bdata-seek\b/);
    expect(r.report.notes.some((n) => n.code === 'embeddedSeek')).toBe(true);
  });

  it('makes slide ids that are not motion-safe into scene ids and says so', () => {
    const r = convertDeckToMotion(deck(['Cover_1']), [{ id: 'Cover_1', source: slide('Cover_1', '<h1>x</h1>') }]);
    expect(r.motion.order).toEqual(['cover-1']);
    expect(r.scenes['cover-1']).toContain('id="cover-1"');
    expect(r.report.notes.some((n) => n.code === 'renamed')).toBe(true);
  });

  it('collects assets referenced by pictures and posters', () => {
    const inner =
      '<img src="uploads/photo.png" alt="">' +
      '<x-embed src="uploads/linked/abc/frozen.dash.json" data-poster="uploads/linked/abc/frozen.png" style="position:absolute;left:0;top:0;width:10px;height:10px"></x-embed>';
    const r = convertDeckToMotion(deck(['s']), [{ id: 's', source: slide('s', inner) }]);
    expect(r.report.assets).toEqual(['assets/inter.woff2', 'uploads/linked/abc/frozen.dash.json', 'uploads/linked/abc/frozen.png', 'uploads/photo.png']);
  });

  it('produces a plan the motion checker accepts (valid timing, readable text)', () => {
    const inner = '<h1>Title</h1><p data-build-in="left">Late</p><p data-build-in="left">Later</p>';
    const r = convertDeckToMotion(deck(['s']), [{ id: 's', source: slide('s', inner) }]);
    const doc = parseDc(r.scenes.s);
    const section = doc.elements.find((e) => e.tag === 'section' && !e.parent)!;
    const els = [section, ...doc.elements.filter((e) => e !== section && within(e, section))];
    const plan = planScene(
      els.map((e) => ({
        tag: e.tag,
        attrs: Object.fromEntries(e.attrs.map((a) => [a.name, a.value])),
        text: e.children.some((c) => c.kind === 'el') ? undefined : e.children.map((c) => (c.kind === 'text' ? c.text : '')).join(''),
      })),
      5000,
    );
    // the only warnings are the two texts each on screen from 2 s / 3 s to the end
    expect(plan.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(plan.plans.filter((p) => p.kind === 'in').map((p) => p.delay)).toEqual([1000, 2000]);
  });
});

function within(el: { parent: unknown }, root: unknown): boolean {
  for (let p = el.parent as { parent: unknown } | null; p; p = p.parent as { parent: unknown } | null) if (p === root) return true;
  return false;
}
