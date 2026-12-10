import { describe, expect, it } from 'vitest';
import { MOVE_MARK, noteElementHtml, parseDc, type DcElement, type NoteEntry } from '../src';

/**
 * A canvas item turned into artboard markup (`.design/element-move.md` §11): the placement is
 * inside the target root's padding box, the look is written out as fixed values, and the markup
 * parses back as one element that the insert op can take.
 */

const note = (patch: Partial<NoteEntry>): NoteEntry => ({ x: 0, y: 0, ...patch });

/** The markup parsed as an artboard fragment, expecting exactly one root element. */
function rootEl(html: string): DcElement {
  const doc = parseDc(`<x-dc>${html}</x-dc>`);
  const roots = doc.children.filter((c): c is DcElement => c.kind === 'el');
  expect(roots).toHaveLength(1);
  return roots[0];
}

const styleOf = (html: string): string => rootEl(html).attrs.find((a) => a.name === 'style')?.value ?? '';

describe('a canvas item as artboard markup', () => {
  it('places the item from the target root origin, never from the page', () => {
    const html = noteElementHtml(note({ text: 'Hi' }), { left: 12.5, top: 40.25 });
    expect(html).toContain('position:absolute');
    expect(html).toContain('left:12.5px');
    expect(html).toContain('top:40.3px');
    expect(html).toContain('margin:0');
    rootEl(html);
  });

  it('keeps a sticky note\'s fill, text colour and size', () => {
    const html = noteElementHtml(note({ text: 'Review', fill: 'blue', color: 'red', size: 20, w: 400 }), { left: 0, top: 0 });
    const css = styleOf(html);
    expect(css).toContain('background:#d8e4fc');
    expect(css).toContain('color:#b42318');
    expect(css).toContain('font-size:20px');
    expect(css).toContain('width:400px');
    expect(css).toContain('box-sizing:border-box');
  });

  it('keeps a title\'s type and weight', () => {
    const css = styleOf(noteElementHtml(note({ kind: 'title1', text: 'Title', size: 'xl', bold: false }), { left: 0, top: 0 }));
    expect(css).toContain('font-size:72px');
    expect(css).toContain('font-weight:400');
    expect(css).toContain('width:max-content');
  });

  it('keeps a shape\'s own css, radius and rotation; an oval is round', () => {
    const rect = styleOf(noteElementHtml(note({ kind: 'rect', w: 200, h: 120, css: { background: '#d8e4fc', 'border-radius': '6px' }, rotate: 15 }), { left: 0, top: 0 }));
    expect(rect).toContain('background:#d8e4fc');
    expect(rect).toContain('border-radius:6px');
    expect(rect).toContain('width:200px');
    expect(rect).toContain('height:120px');
    expect(rect).toContain('transform:rotate(15deg)');
    const oval = noteElementHtml(note({ kind: 'oval', w: 10, h: 10 }), { left: 0, top: 0 });
    expect(styleOf(oval)).toContain('border-radius:50%');
  });

  it('keeps a line\'s heads as markers with its own stroke', () => {
    const html = noteElementHtml(note({ kind: 'arrow', x: 10, y: 20, x2: 110, y2: 20, headEnd: 'open' }), { left: 10, top: 20 }, { id: 'a1' });
    expect(html).toContain('stroke="#1d1d1b"');
    expect(html).toContain('marker-end="url(#he-a1)"');
    expect(html).toContain('M1 1 L8 5 L1 9');
    expect(html).not.toContain('marker-start');
    rootEl(html);
  });

  it('writes a pen path in its box', () => {
    const html = noteElementHtml(note({ kind: 'pen', w: 30, h: 20, d: 'M0 0L30 20', css: { stroke: '#b42318', 'stroke-width': '4' } }), { left: 0, top: 0 });
    expect(html).toContain('viewBox="0 0 30 20"');
    expect(html).toContain('d="M0 0L30 20"');
    expect(html).toContain('stroke="#b42318"');
    expect(html).toContain('stroke-width="4"');
  });

  it('writes a picture with its crop window', () => {
    const html = noteElementHtml(note({ kind: 'image', w: 200, h: 100, src: 'uploads/a b.png', alt: 'A "cat"', crop: { x: 0.25, y: 0, w: 0.5, h: 1 } }), { left: 0, top: 0 });
    expect(html).toContain('src="uploads/a b.png"');
    expect(html).toContain('alt="A &quot;cat&quot;"');
    expect(html).toContain('left:-50%');
    expect(html).toContain('width:200%');
    expect(styleOf(html)).toContain('overflow:hidden');
    rootEl(html);
  });

  it('escapes text so the file still parses', () => {
    const html = noteElementHtml(note({ text: '<b>a & b</b>' }), { left: 0, top: 0 });
    expect(html).toContain('&lt;b&gt;a &amp; b&lt;/b&gt;');
    expect(html).not.toContain('<b>');
    rootEl(html);
  });

  it('carries the insert marker without leaking it into the markup text', () => {
    const html = noteElementHtml(note({ text: 'Hi' }), { left: 0, top: 0 }, { mark: 'm1' });
    expect(html).toContain(`${MOVE_MARK}="m1"`);
    expect(rootEl(html).tag).toBe('div');
  });

  it('takes an empty note and non-finite numbers without breaking', () => {
    const html = noteElementHtml(note({}), { left: Number.NaN, top: Number.POSITIVE_INFINITY });
    expect(html).toContain('left:0px');
    expect(html).toContain('top:0px');
    rootEl(html);
    expect(noteElementHtml(note({ kind: 'image' }), { left: 0, top: 0 })).toContain('src=""');
  });
});
