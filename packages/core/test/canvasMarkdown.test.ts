import { describe, expect, it } from 'vitest';
import { canvasToMarkdown, parseCanvas, slideToMarkdown } from '../src';

const board = (inner: string, props = '') =>
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>x</title></head><body>
<x-dc>
<helmet><style>body{margin:0}</style></helmet>
<div style="width:800px;height:600px">${inner}</div>
<script type="text/x-dc" data-dc-script${props ? ` data-props='${props}'` : ''}>window.x = 1</script>
</x-dc></body></html>`;

const files: Record<string, string> = {
  'Hero.dc.html': board(
    `<h1 style="font-size:48px">Hello {{name}}</h1>
<p>Ship <b>faster</b> with <a href="https://x.dev">us</a>.</p>
<sc-for list="{{items}}" as="it"><div style="height:20px">{{it.label}}</div></sc-for>
<img src="uploads/hero.png" alt="Hero shot">
<x-icon name="Star"></x-icon>`,
    JSON.stringify({ name: { type: 'text', default: 'Ada' }, items: { type: 'list', default: [{ label: 'One' }, { label: 'Two' }] } }),
  ),
  'Pricing.dc.html': board('<div><h2>Plans</h2><ul><li>Free</li><li>Pro</li></ul></div>'),
  'Secret.dc.html': board('<p>Hidden board</p>'),
  'Other.dc.html': board('<p>On page two</p>'),
};

const canvas = (pages: unknown[] = []) =>
  parseCanvas(
    JSON.stringify({
      v: 3,
      title: 'Launch',
      pages,
      order: ['Hero.dc.html', 'Pricing.dc.html', 'Secret.dc.html', 'Other.dc.html'],
      boards: {
        'Hero.dc.html': { x: 0, y: 0, w: 800, h: 600, title: 'Hero' },
        'Pricing.dc.html': { x: 900, y: 0, w: 800, h: 600 },
        'Secret.dc.html': { x: 0, y: 700, w: 800, h: 600, hidden: true },
        'Other.dc.html': { x: 0, y: 0, w: 800, h: 600, title: 'Other', ...(pages.length ? { page: 'p2' } : {}) },
      },
    }),
  );

describe('canvasToMarkdown', () => {
  const md = canvasToMarkdown(canvas(), (f) => files[f]);

  it('heads the document with the canvas title and each artboard with its name', () => {
    expect(md.startsWith('# Launch\n\n## Hero\n')).toBe(true);
    expect(md).toContain('\n## Pricing\n');
    expect(md).toContain('\n## Other\n');
  });

  it('fills holes with their defaults and writes every row of a list', () => {
    expect(md).toContain('### Hello Ada');
    expect(md).toContain('\nOne\n\nTwo\n');
    expect(md).not.toContain('{{');
  });

  it('keeps inline marks, links, lists and pictures, and leaves scripts, styles and icons out', () => {
    expect(md).toContain('Ship **faster** with [us](https://x.dev).');
    expect(md).toContain('![Hero shot](uploads/hero.png)');
    expect(md).toContain('### Plans\n\n- Free\n- Pro');
    expect(md).not.toMatch(/margin|window\.x|Star/);
  });

  it('leaves hidden artboards out of the whole canvas', () => {
    expect(md).not.toContain('Hidden board');
  });

  it('copies one artboard by itself, even a hidden one', () => {
    expect(canvasToMarkdown(canvas(), (f) => files[f], { only: 'Pricing.dc.html' })).toBe('# Pricing\n\n## Plans\n\n- Free\n- Pro\n');
    expect(canvasToMarkdown(canvas(), (f) => files[f], { only: 'Secret.dc.html' })).toContain('Hidden board');
  });

  it('heads each page when artboards sit on more than one', () => {
    const paged = canvasToMarkdown(canvas([{ id: 'p1', name: 'Web' }, { id: 'p2', name: 'Mobile' }]), (f) => files[f]);
    expect(paged).toContain('# Launch\n\n## Web\n\n### Hero\n\n#### Hello Ada');
    expect(paged).toContain('\n## Mobile\n\n### Other\n\nOn page two\n');
  });
});

describe('slideToMarkdown', () => {
  it('reads one slide with its title as the heading and its notes as a quote', () => {
    const src = '<section id="a" hidden style="padding:10px"><h2>Numbers</h2><p>Up <i>12%</i></p><aside>Pause here.</aside></section>';
    expect(slideToMarkdown(src, { notesLabel: 'Notes' })).toBe('# Numbers\n\nUp *12%*\n\n> **Notes** Pause here.\n');
  });
});
