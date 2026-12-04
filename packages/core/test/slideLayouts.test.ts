import { describe, expect, it } from 'vitest';
import {
  applyLayoutToSlide,
  attr,
  checkSlide,
  layoutFromSlide,
  layoutFile,
  layoutIdOf,
  parseDc,
  parseDeck,
  reflowSlide,
  slideFromLayout,
  slideLayout,
  STARTER_LAYOUTS,
  starterLayoutSource,
  stringifyDeck,
  isLayoutFile,
} from '../src';

const LAYOUT = `<section id="L" style="background:#fff;padding:100px;display:flex;flex-direction:column;gap:20px">
<h2 data-slot="title" style="font-size:60px;color:#111">Placeholder</h2>
<div data-slot="body" style="font-size:30px;color:#333"></div>
<p data-slot="page" style="position:absolute;right:40px;bottom:40px"></p>
</section>
`;

const SLIDE = `<section id="s1" data-transition="fade" data-layout="L" style="background:#fff;padding:100px;display:flex;flex-direction:column;gap:20px">
<h2 data-slot="title" style="font-size:60px;color:#111">Real title</h2>
<div data-slot="body" style="font-size:30px;color:#333"><p>Hello</p></div>
<p style="font-size:20px">Extra element</p>
<aside>Speaker note</aside>
</section>
`;

describe('deck layouts', () => {
  it('parses layouts and the default without inventing one', () => {
    const d = parseDeck('{"v":4,"layouts":{"cover-clean":{"name":"Cover clean"},"bad id":{"name":"x"}},"defaultLayout":"cover-clean"}');
    expect(d.layouts).toEqual({ 'cover-clean': { name: 'Cover clean' } });
    expect(d.defaultLayout).toBe('cover-clean');
    expect(parseDeck('{"layouts":{"x":{"name":""}}}').layouts).toBeUndefined();
    expect(parseDeck(stringifyDeck(d)).layouts).toEqual({ 'cover-clean': { name: 'Cover clean' } });
  });

  it('knows its files', () => {
    expect(layoutFile('cover')).toBe('layouts/cover.html');
    expect(isLayoutFile('layouts/cover.html')).toBe(true);
    expect(isLayoutFile('layouts/../x.html')).toBe(false);
    expect(layoutIdOf('layouts/cover.html')).toBe('cover');
    expect(layoutIdOf('slides/cover.html')).toBeNull();
  });

  it('reads the layout a slide uses', () => {
    expect(slideLayout(SLIDE)).toBe('L');
    expect(slideLayout('<section id="x"></section>')).toBeNull();
    expect(slideLayout(undefined)).toBeNull();
  });

  it('has six starting layouts that are valid slides', () => {
    expect(STARTER_LAYOUTS).toHaveLength(6);
    for (const kind of STARTER_LAYOUTS) {
      const src = starterLayoutSource(kind);
      expect(src).toContain(`<section id="${kind}"`);
      expect(src).toContain('data-slot="');
      const issues = checkSlide(parseDc(src), kind).filter((i) => i.level === 'error');
      expect(issues, kind).toEqual([]);
    }
  });

  it('saves a page as a skeleton: content emptied, decorations kept, notes dropped', () => {
    const page = `<section id="s" data-transition="fade" style="background:#fff;padding:64px;display:flex;flex-direction:column;gap:20px">
<h1 style="font-size:90px">A real heading</h1>
<p style="font-size:30px">Body words</p>
<img src="uploads/a.png" alt="A picture" style="width:400px;height:300px">
<x-embed style="position:absolute;left:0;top:0;width:100px;height:100px"><b>not a layout</b></x-embed>
<div style="position:absolute;left:0;bottom:0;width:100%;height:8px;background:#2563eb"></div>
<aside>note</aside>
</section>
`;
    const layout = layoutFromSlide(page, 'my-layout');
    expect(layout).toContain('<section id="my-layout" style="background:#fff;padding:64px;display:flex;flex-direction:column;gap:20px">');
    expect(layout).not.toContain('data-transition');
    expect(layout).toContain('data-slot="title"');
    expect(layout).toContain('data-slot="body"');
    expect(layout).toContain('data-slot="image"');
    expect(layout).not.toContain('A real heading');
    expect(layout).not.toContain('Body words');
    expect(layout).toContain('src=""');
    // an embed is content, not a frame: it stays on the page, and the decoration after it keeps its place
    expect(layout).not.toContain('<x-embed');
    expect(layout).toContain('data-lid="d0"');
    expect(layout).not.toContain('<aside>');
    expect(checkSlide(parseDc(layout), 'my-layout').filter((i) => i.level === 'error')).toEqual([]);
  });

  it('applies a layout to a page: content maps to slots, nothing is dropped', () => {
    const page = `<section id="s2" data-transition="push" style="background:#eee;padding:40px">
<h1>Old title</h1>
<p>First paragraph</p>
<img src="uploads/a.png" alt="A picture">
<p>Second paragraph</p>
<aside>Keep me</aside>
</section>
`;
    const withImage = LAYOUT.replace('<div data-slot="body"', '<img data-slot="image" src="" alt="" style="width:400px;height:300px">\n<div data-slot="body"');
    const { source, plan } = applyLayoutToSlide(withImage, 'L', page, 's2', 2);
    const doc = parseDc(source);
    const root = doc.elements[0];
    expect(attr(root, 'id')).toBe('s2');
    expect(attr(root, 'data-transition')).toBe('push');
    expect(attr(root, 'data-layout')).toBe('L');
    const title = doc.elements.find((e) => attr(e, 'data-slot') === 'title')!;
    expect(source.slice(title.inner!.start, title.inner!.end)).toBe('Old title');
    const image = doc.elements.find((e) => attr(e, 'data-slot') === 'image')!;
    expect(attr(image, 'src')).toBe('uploads/a.png');
    const body = doc.elements.find((e) => attr(e, 'data-slot') === 'body')!;
    expect(source.slice(body.inner!.start, body.inner!.end)).toContain('First paragraph');
    // the second paragraph has no slot and stays on the page
    expect(source).toContain('Second paragraph');
    expect(source).toContain('Keep me');
    expect(plan.kept).toBe(1);
    expect(checkSlide(doc, 's2').filter((i) => i.level === 'error')).toEqual([]);
  });

  it('reflows: layout changes reach the page, its words and its own style overrides stay', () => {
    const changed = LAYOUT.replace('font-size:60px', 'font-size:72px').replace('right:40px', 'right:80px');
    const out = reflowSlide(changed, 'L', SLIDE, 3);
    const doc = parseDc(out);
    const title = doc.elements.find((e) => attr(e, 'data-slot') === 'title')!;
    expect(attr(title, 'style')).toContain('font-size:72px');
    expect(out.slice(title.inner!.start, title.inner!.end)).toBe('Real title');
    const page = doc.elements.find((e) => attr(e, 'data-slot') === 'page')!;
    expect(out.slice(page.inner!.start, page.inner!.end)).toBe('3');
    expect(out).toContain('Extra element');
    expect(out).toContain('Speaker note');
    expect(slideLayout(out)).toBe('L');
    expect(checkSlide(doc, 's1').filter((i) => i.level === 'error')).toEqual([]);

    // a page that changed a layout element's look keeps it
    const overridden = SLIDE.replace('data-slot="title" style="font-size:60px;color:#111"', 'data-slot="title" data-ov="style" style="font-size:40px;color:#c00"');
    const keep = reflowSlide(changed, 'L', overridden, 1);
    const keptTitle = parseDc(keep).elements.find((e) => attr(e, 'data-slot') === 'title')!;
    expect(attr(keptTitle, 'style')).toContain('font-size:40px');
    expect(attr(keptTitle, 'data-ov')).toBe('style');
  });

  it('builds a new page from a layout with the starter copy it is given', () => {
    const source = slideFromLayout(LAYOUT, 'L', 'slide-2', { title: 'Quarterly review', body: 'What changed' }, 2);
    const doc = parseDc(source);
    const title = doc.elements.find((e) => attr(e, 'data-slot') === 'title')!;
    expect(source.slice(title.inner!.start, title.inner!.end)).toBe('Quarterly review');
    const page = doc.elements.find((e) => attr(e, 'data-slot') === 'page')!;
    expect(source.slice(page.inner!.start, page.inner!.end)).toBe('2');
    expect(attr(doc.elements[0], 'id')).toBe('slide-2');
    expect(attr(doc.elements[0], 'data-layout')).toBe('L');
    expect(checkSlide(doc, 'slide-2').filter((i) => i.level === 'error')).toEqual([]);
  });
});
