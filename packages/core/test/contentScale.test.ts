import { describe, expect, it } from 'vitest';
import { attr, parseDc, scaleContent } from '../src';

/** The tid of the element with this id, as the editor addresses it. */
function tidOf(src: string, id: string): number {
  const el = parseDc(src).elements.find((e) => attr(e, 'id') === id);
  if (!el) throw new Error(`no #${id}`);
  return el.tid;
}

const BOARD = `<x-dc>
<div style="width:1200px;height:760px;position:relative;background:#fff">
  <div id="card" style="position:absolute;left:100px;top:80px;width:400px;height:200px;padding:24px;border:2px solid #000;border-radius:16px;box-shadow:0 8px 24px rgba(0,0,0,0.2)">
    <p style="font-size:20px;line-height:30px;letter-spacing:1px">Hello {{name}}</p>
    <img src="x.png" width="80" height="40" style="border-radius:8px">
    <svg width="40" height="20"><circle cx="10" cy="10" r="8" stroke-width="2"></circle></svg>
  </div>
  <div id="other" style="left:10px;top:10px;width:100px;font-size:10px">same</div>
</div>
</x-dc>`;

describe('scaleContent', () => {
  it('scales the selection and its children, not its siblings', () => {
    const r = scaleContent(BOARD, tidOf(BOARD, 'card'), 2, 2);
    expect(r.changed).toBe(true);
    expect(r.source).toContain('id="card" style="position:absolute;left:100px;top:80px;width:800px;height:400px;padding:48px;border:4px solid #000;border-radius:32px;box-shadow:0 16px 48px rgba(0,0,0,0.2)"');
    expect(r.source).toContain('font-size:40px;line-height:60px;letter-spacing:2px');
    expect(r.source).toContain('id="other" style="left:10px;top:10px;width:100px;font-size:10px"');
    expect(r.summary).toBe('scaled #dc1 200%');
  });

  it('scales size attributes and gives a box-less SVG a viewBox', () => {
    const r = scaleContent(BOARD, tidOf(BOARD, 'card'), 2, 2);
    expect(r.source).toContain('<img src="x.png" width="160" height="80"');
    expect(r.source).toContain('<svg width="80" height="40" viewBox="0 0 40 20">');
    // the drawing itself scales with the viewBox, so its own coordinates are kept
    expect(r.source).toContain('<circle cx="10" cy="10" r="8" stroke-width="2">');
  });

  it('scales each axis separately and type by the smaller factor', () => {
    const r = scaleContent(BOARD, tidOf(BOARD, 'card'), 2, 0.5);
    expect(r.source).toContain('width:800px;height:100px');
    expect(r.source).toContain('padding:12px;border:1px solid #000;border-radius:8px;box-shadow:0 4px 12px');
    expect(r.source).toContain('font-size:10px;line-height:15px;letter-spacing:0.5px');
    expect(r.source).toContain('width="160" height="20"');
    expect(r.source).toContain('width="80" height="10" viewBox="0 0 40 20"');
  });

  it('holds the anchored corner: the element moves when scaling from the bottom-right', () => {
    const r = scaleContent(BOARD, tidOf(BOARD, 'card'), 2, 2, { anchor: { x: 1, y: 1 }, rect: [400, 200] });
    expect(r.source).toContain('left:-300px;top:-120px;width:800px;height:400px');
  });

  it('scales from the centre when the anchor is the middle', () => {
    const r = scaleContent(BOARD, tidOf(BOARD, 'card'), 2, 2, { anchor: { x: 0.5, y: 0.5 }, rect: [400, 200] });
    expect(r.source).toContain('left:-100px;top:-20px;width:800px;height:400px');
  });

  it('leaves holes, percentages and functions as written', () => {
    const src = '<x-dc><div id="a" style="width:calc(100% - 40px);height:50%;padding:{{p}}px;font-size:10px;left:10%">x</div></x-dc>';
    const r = scaleContent(src, tidOf(src, 'a'), 2, 2);
    expect(r.source).toContain('width:calc(100% - 40px);height:50%;padding:{{p}}px;font-size:20px;left:10%');
  });

  it('scales a selected SVG shape inside its drawing', () => {
    const src = '<x-dc><div><svg width="200" height="100"><g id="g"><rect x="10" y="20" width="30" height="40" stroke-width="2"></rect></g></svg></div></x-dc>';
    const r = scaleContent(src, tidOf(src, 'g'), 2, 2);
    expect(r.source).toContain('<g id="g"><rect x="20" y="40" width="60" height="80" stroke-width="4"></rect></g>');
    // the outer drawing's box and viewBox are not touched when scaling a shape inside it
    expect(r.source).toContain('<svg width="200" height="100">');
  });

  it('keeps an existing viewBox when scaling the whole SVG', () => {
    const src = '<x-dc><svg id="s" width="100" height="50" viewBox="0 0 100 50"><rect width="10" height="10"></rect></svg></x-dc>';
    const r = scaleContent(src, tidOf(src, 's'), 2, 2);
    expect(r.source).toContain('<svg id="s" width="200" height="100" viewBox="0 0 100 50">');
    expect(r.source).toContain('<rect width="10" height="10">');
  });

  it('does nothing for a factor of 1 or a missing element', () => {
    expect(scaleContent(BOARD, 1, 1, 1)).toEqual({ source: BOARD, changed: false, summary: '' });
    expect(scaleContent(BOARD, 999, 2, 2).changed).toBe(false);
  });

  it('rounds to at most two decimals', () => {
    const src = '<x-dc><div id="a" style="width:10px;font-size:9px">x</div></x-dc>';
    const r = scaleContent(src, tidOf(src, 'a'), 1.5, 1.5);
    expect(r.source).toContain('width:15px;font-size:13.5px');
  });
});
