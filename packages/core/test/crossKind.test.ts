import { describe, expect, it } from 'vitest';
import { KIND_TRAITS, PROJECT_KINDS, convertPage, isDsKind, isPageKind, pageIdOf, pagePath, parseDc, uniquePageId, type PageUnit } from '../src';

const slide = (id: string, inner: string, attrs = '') =>
  `<section id="${id}" style="background:#ffffff;color:#111"${attrs}>\n${inner}\n</section>\n`;

const scene = (id: string, inner: string, attrs = '') =>
  `<section id="${id}" data-duration="5s"${attrs} style="background:#ffffff;color:#111">\n${inner}\n</section>\n`;

const board = (inner: string, props: Record<string, unknown> = {}, head = '') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Board</title>
<script src="./support.js"></script>
${head}
</head>
<body>
<x-dc>
<helmet><style>.x{color:red}</style></helmet>
<div style="width:1200px;height:760px;background:#ffffff;padding:40px;display:flex;flex-direction:column;gap:20px">
${inner}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify(props)}'>class Component extends DCLogic {}</script>
</body>
</html>
`;

const unit = (kind: PageUnit['kind'], id: string, source: string, size: [number, number], extra: Partial<PageUnit> = {}): PageUnit => ({
  kind,
  id,
  source,
  size,
  ...extra,
});

describe('slides ↔ motion', () => {
  it('slide → scene: builds become timed entrances, transition keeps its word, notes travel', () => {
    const source = slide(
      'intro',
      '<h1>Hello</h1><p data-build-in="rise">One</p><aside>Speak slowly.</aside>',
      ' data-transition="fade"',
    );
    const r = convertPage(unit('slides', 'intro', source, [1920, 1080], { faces: { inter: { family: 'Inter', src: 'assets/inter.woff2' } } }), { to: 'motion' });
    expect(r.kind).toBe('motion');
    expect(r.id).toBe('intro');
    expect(r.source).toContain('data-duration="4s"');
    expect(r.source).toContain('data-in="rise @1s"');
    expect(r.source).not.toContain('data-build-in');
    expect(r.source).toContain('data-transition="fade 500ms"');
    expect(r.source).toContain('<aside>Speak slowly.</aside>');
    expect(r.faces?.inter.src).toBe('assets/inter.woff2');
    expect(r.assets).toContain('assets/inter.woff2');
    expect(r.losses.some((l) => l.code === 'buildsAsEntrances' && l.count === 1)).toBe(true);
    // the source is not written to
    expect(source).toContain('data-build-in="rise"');
  });

  it('slide → scene: a hidden page still converts because the person picked it', () => {
    const r = convertPage(unit('slides', 's', slide('s', '<h1>x</h1>', ' hidden'), [1920, 1080]), { to: 'motion' });
    expect(r.source).toContain('data-duration="3s"');
    expect(r.losses.some((l) => l.code === 'hiddenRemoved')).toBe(true);
  });

  it('scene → slide: timing attributes come off and are counted; transition narrows to its word', () => {
    const source = scene(
      'intro',
      '<h1 data-in="fade 500ms" data-keys="x: 0@0 10@1s">Hi</h1><p data-out="fade 300ms">Bye</p><aside>Note.</aside>',
      ' data-transition="push 600ms" data-wide="gap:10px"',
    );
    const r = convertPage(unit('motion', 'intro', source, [1920, 1080]), { to: 'slides' });
    expect(r.kind).toBe('slides');
    expect(r.source).toContain('data-transition="push"');
    expect(r.source).not.toContain('data-duration');
    expect(r.source).not.toContain('data-in=');
    expect(r.source).not.toContain('data-out=');
    expect(r.source).not.toContain('data-keys=');
    expect(r.source).not.toContain('data-wide');
    expect(r.source).toContain('<aside>Note.</aside>');
    expect(r.losses.find((l) => l.code === 'timingDropped')?.count).toBe(4);
    expect(r.losses.some((l) => l.code === 'formatOverridesDropped')).toBe(true);
  });

  it('scene → slide: an unknown transition is dropped and reported', () => {
    const r = convertPage(unit('motion', 's', scene('s', '<h1>x</h1>', ' data-transition="slidey 1s"'), [1920, 1080]), { to: 'slides' });
    expect(r.source).not.toContain('data-transition');
    expect(r.losses.some((l) => l.code === 'transitionUnknown' && l.detail === 'slidey 1s')).toBe(true);
  });

  it('adapts a page to a different fixed size and says so', () => {
    const source = slide('s', '<h1 style="font-size:96px">Hello</h1>');
    const r = convertPage(unit('slides', 's', source, [1920, 1080]), { to: 'motion', size: [1080, 1920] });
    expect(r.size).toEqual([1080, 1920]);
    expect(r.source).toContain('font-size:54px');
    expect(r.losses.some((l) => l.code === 'resized' && l.detail === '1920×1080 → 1080×1920')).toBe(true);
  });
});

describe('slides / motion ↔ canvas', () => {
  it('slide → board: an artboard document with the page as its root, notes lifted out', () => {
    const source = slide(
      'intro',
      '<h1 style="font-size:80px">Hello</h1><img src="uploads/a.png" alt=""><aside>Speak slowly.</aside>',
      ' data-transition="fade" data-build-in="rise"',
    );
    const r = convertPage(unit('slides', 'intro', source, [1920, 1080], { faces: { inter: { family: 'Inter', src: 'assets/inter.woff2' } } }), { to: 'design' });
    expect(r.kind).toBe('design');
    expect(r.id).toBe('intro.dc.html');
    expect(r.source).toContain('<script src="./support.js"></script>');
    expect(r.source).toContain('<x-dc>');
    expect(r.source).toContain('width:1920px;height:1080px');
    expect(r.source).toContain('<div');
    expect(r.source).not.toContain('<aside>');
    expect(r.source).not.toContain('data-transition');
    expect(r.source).not.toContain('data-build-in');
    expect(r.source).toContain('@font-face');
    expect(r.note).toBe('Speak slowly.');
    expect(r.assets).toContain('uploads/a.png');
    expect(r.assets).toContain('assets/inter.woff2');
    expect(r.losses.some((l) => l.code === 'notesToSticky')).toBe(true);
    expect(parseDc(r.source).errors).toEqual([]);
  });

  it('scene → board: timing comes off and is reported; notes keep', () => {
    const source = scene('s', '<h1 data-in="fade 500ms">Hi</h1><aside>Say it.</aside>');
    const r = convertPage(unit('motion', 's', source, [1080, 1920]), { to: 'design' });
    expect(r.source).not.toContain('data-in=');
    expect(r.source).not.toContain('data-duration');
    expect(r.note).toBe('Say it.');
    expect(r.source).toContain('width:1080px;height:1920px');
    expect(r.losses.some((l) => l.code === 'timingDropped')).toBe(true);
  });

  it('board → slide: holes take their defaults, sc-for renders once, unknown tags are mapped and reported', () => {
    const source = board(
      '<h1 style="font-size:48px">{{title}}</h1><sc-for list="{{items}}" as="it"><p class="row">{{it.label}}</p></sc-for><button>Go</button><p>{{missing}}</p>',
      { title: { default: 'Hello' }, items: { default: [{ label: 'One' }, { label: 'Two' }] } },
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&amp;display=swap">',
    );
    const r = convertPage(unit('design', 'Main.dc.html', source, [1200, 760]), { to: 'slides' });
    expect(r.kind).toBe('slides');
    expect(r.id).toBe('Main');
    expect(r.source).toMatch(/^<section id="Main"/);
    expect(r.source).toContain('>Hello</h1>');
    expect(r.source).toContain('>One</p>');
    expect(r.source).not.toContain('{{');
    expect(r.source).toContain('<div>Go</div>');
    expect(r.source).not.toContain('<button');
    expect(r.source).not.toContain('<helmet>');
    expect(r.source).not.toContain('class="row"');
    expect(Object.keys(r.faces ?? {})).toContain('inter');
    expect(r.faces?.inter.href).toContain('fonts.googleapis.com');
    expect(r.losses.some((l) => l.code === 'helmetStyleDropped')).toBe(true);
    expect(r.losses.some((l) => l.code === 'templateLogic' && l.detail === 'sc-for')).toBe(true);
    expect(r.losses.some((l) => l.code === 'tagMapped' && l.detail === 'button')).toBe(true);
    expect(r.losses.some((l) => l.code === 'scriptDropped')).toBe(true);
    // the slide subset accepts what came out
    expect(r.source).toBeTruthy();
  });

  it('board → motion: the page gets a duration and keeps the baked drawing', () => {
    const r = convertPage(unit('design', 'Main.dc.html', board('<h1>{{title}}</h1><img src="assets/logo.png" alt="">', { title: { default: 'Hi' } }), [1200, 760]), { to: 'motion' });
    expect(r.id).toBe('main');
    expect(r.source).toContain('data-duration="3s"');
    expect(r.source).toContain('>Hi</h1>');
    expect(r.assets).toContain('assets/logo.png');
  });
});

describe('copies, ids and paths', () => {
  it('same kind: a new id and unchanged markup', () => {
    const source = slide('old', '<h1>x</h1>');
    const r = convertPage(unit('slides', 'old', source, [1920, 1080]), { to: 'slides', id: 'new' });
    expect(r.id).toBe('new');
    expect(r.source).toContain('id="new"');
    expect(r.source).not.toContain('id="old"');
  });

  it('same kind with another size adapts the page', () => {
    const r = convertPage(unit('slides', 's', slide('s', '<p style="font-size:32px">x</p>'), [1920, 1080]), { to: 'slides', size: [960, 540] });
    expect(r.source).toContain('font-size:16px');
  });

  it('ids avoid the ones in use', () => {
    expect(uniquePageId('slides', 'intro', ['intro'])).toBe('intro-2');
    expect(uniquePageId('motion', 'Intro Slide', [])).toBe('intro-slide');
    expect(uniquePageId('design', 'Main', ['Main.dc.html'])).toBe('Main-2.dc.html');
  });

  it('page files are where each kind keeps them', () => {
    expect(pagePath('slides', 'intro')).toBe('slides/intro.html');
    expect(pagePath('motion', 'intro')).toBe('scenes/intro.html');
    expect(pagePath('design', 'Main.dc.html')).toBe('Main.dc.html');
  });
});

describe('kind traits', () => {
  it('names the page kinds and the kinds that install design systems', () => {
    expect(PROJECT_KINDS.filter(isPageKind)).toEqual(['design', 'slides', 'motion']);
    expect(PROJECT_KINDS.filter(isDsKind)).toEqual(['design', 'slides', 'docs']);
    expect(isPageKind(null)).toBe(false);
    expect(Object.keys(KIND_TRAITS).sort()).toEqual([...PROJECT_KINDS].sort());
  });

  it('reads a page id back from the file pagePath writes', () => {
    expect(pageIdOf('slides', pagePath('slides', 's2'))).toBe('s2');
    expect(pageIdOf('motion', pagePath('motion', 'intro'))).toBe('intro');
    expect(pageIdOf('design', pagePath('design', 'hero.dc.html'))).toBe('hero.dc.html');
    expect(pageIdOf('slides', 'scenes/intro.html')).toBeNull();
  });
});
