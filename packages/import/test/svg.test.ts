import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import { translator } from '@dc/i18n';
import { ImportError, decodeDataUrl, embeddedAssets, importErrorText, parseSvg, readSvg, svgLength, svgSize, toCanvas, type XElement } from '../src';

const parser = new new Window().DOMParser() as unknown as DOMParser;
const read = (text: string) => readSvg(parseSvg(text, parser));
const png = `data:image/png;base64,${'A'.repeat(4000)}`;

describe('svg sizes', () => {
  it('reads lengths in any absolute unit', () => {
    expect(svgLength('640')).toBe(640);
    expect(svgLength('1in')).toBe(96);
    expect(svgLength('100%')).toBeNull();
  });
  it('falls back to the viewBox, keeping its aspect', () => {
    const doc = parseSvg('<svg xmlns="http://www.w3.org/2000/svg" width="200" viewBox="0 0 100 50"/>', parser);
    expect(svgSize(doc.documentElement)).toEqual({ w: 200, h: 100, known: true });
  });
});

describe('readSvg', () => {
  const svg = `﻿<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="300" height="200" onload="x()">
  <title>Card</title>
  <metadata>junk</metadata>
  <script>alert(1)</script>
  <rect width="300" height="200" fill="rgb(47, 111, 237)" inkscape:label="bg"/>
  <text x="10" y="40" style="font-size: 24px">Hi {{name}}</text>
  <image xlink:href="${png}" width="10" height="10"/>
  <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>
</svg>
pasted note after the drawing`;

  it('converts the drawing, drops what the canvas cannot hold, and counts it', () => {
    const x = read(svg);
    expect(x).toMatchObject({ from: 'svg', title: 'Card', width: 300, height: 200 });
    expect(x.report).toMatchObject({ scripts: 1, dropped: { foreignObject: 1 } });
    expect(x.urls).toEqual([png]);
    expect(x.root.attrs).toEqual([['data-dc-import', 'svg']]);
    expect(x.report.svg).toMatchObject({ converted: true, shapes: 1, text: 1, images: 1 });
    const kids = x.root.children.filter((c): c is typeof x.root => c.kind === 'el');
    expect(kids.map((k) => k.tag)).toEqual(['div', 'div', 'img']);
  });

  it('writes shapes, text and images as separate editable elements', () => {
    const x = read(svg);
    const assets = embeddedAssets(x.urls);
    expect(assets.map((a) => a.ext)).toEqual(['png']);
    const out = toCanvas(x, { now: 'x', source: 'card.svg', mapUrl: (u) => (u === png ? 'assets/e.png' : undefined) });
    const html = out.files['Main.dc.html'];
    expect(html).toContain('data-dc-import="svg"');
    expect(html).toContain('background:#2f6fed');
    expect(html).toContain('font-size:24px');
    expect(html).toContain('Hi {{ \'{{\' }}name}}');
    expect(html).toContain('<img src="assets/e.png"');
    expect(html).not.toMatch(/onload|inkscape|alert|metadata/);
    const canvas = JSON.parse(out.files['canvas.json']);
    expect(canvas.boards['Main.dc.html'].imported.from).toBe('svg');
    expect(canvas.boards['Main.dc.html']).toMatchObject({ w: 300, h: 200, title: 'Card' });
    expect(canvas.notes.imported.text).toContain('Imported from SVG');
    expect(canvas.notes.imported.text).toContain('came over as editable elements');
  });

  it('notes outlined text', () => {
    const paths = '<path d="M0 0h1"/>'.repeat(3);
    expect(read(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${paths}</svg>`).report.outlinedText).toBe(true);
  });

  it('rejects what is not an svg', () => {
    expect(() => read('<html></html>')).toThrow(ImportError);
    let caught: unknown;
    try {
      read('<html></html>');
    } catch (e) {
      caught = e;
    }
    expect(importErrorText(caught)).toBe('This is not a valid SVG file');
    expect(importErrorText(caught, translator('zh'))).toBe('这不是一个有效的 SVG 文件');
  });
});

describe('svg → HTML/CSS elements', () => {
  const svg = (body: string, attrs = 'width="200" height="100"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
  const kids = (x: ReturnType<typeof read>) => x.root.children.filter((c): c is XElement => c.kind === 'el');
  const styleOf = (x: ReturnType<typeof read>, i: number) => kids(x)[i].style;

  it('maps basic shapes to divs and paths to small vectors', () => {
    const x = read(svg(`
      <rect x="10" y="10" width="40" height="20" rx="4" fill="#f00"/>
      <circle cx="80" cy="20" r="10" fill="#0f0"/>
      <ellipse cx="120" cy="20" rx="15" ry="8" fill="#00f"/>
      <line x1="10" y1="60" x2="110" y2="60" stroke="#333" stroke-width="2"/>
      <polygon points="150,50 180,90 120,90" fill="#abc"/>
      <path d="M10 80 L50 80" stroke="#000"/>`));
    expect(kids(x).map((k) => k.tag)).toEqual(['div', 'div', 'div', 'div', 'svg', 'svg']);
    expect(styleOf(x, 0)).toContain('left:10px');
    expect(styleOf(x, 0)).toContain('border-radius:4px');
    expect(styleOf(x, 0)).toContain('background:#f00');
    expect(styleOf(x, 1)).toContain('border-radius:50%');
    expect(styleOf(x, 2)).toContain('background:#00f');
    expect(styleOf(x, 3)).toContain('background:#333');
    expect(kids(x)[4].attrs.some(([k]) => k === 'viewBox')).toBe(true);
    expect(x.report.svg).toMatchObject({ converted: true, shapes: 6, vectors: 2 });
  });

  it('flattens nested transforms; rotations stay a CSS matrix', () => {
    const t = read(svg(`<g transform="translate(10 5)"><rect x="1" y="2" width="10" height="10" fill="#000"/></g>`));
    expect(styleOf(t, 0)).toContain('left:11px');
    expect(styleOf(t, 0)).toContain('top:7px');
    const r = read(svg(`<rect width="10" height="10" fill="#000" transform="rotate(45)"/>`));
    expect(styleOf(r, 0)).toContain('transform:matrix(');
    expect(styleOf(r, 0)).toContain('transform-origin:0 0');
  });

  it('turns a linear gradient into a CSS background', () => {
    const x = read(svg(`<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient></defs><rect width="100" height="50" fill="url(#g)"/>`));
    expect(styleOf(x, 0)).toContain('linear-gradient(90deg');
    expect(styleOf(x, 0)).toContain('#fff 0%');
    expect(styleOf(x, 0)).toContain('#000 100%');
  });

  it('keeps text editable, with tspans as spans and baselines as top', () => {
    const x = read(svg(`<text x="100" y="50" font-size="20" fill="#123" text-anchor="middle">Hi <tspan font-weight="bold">there</tspan></text>`));
    expect(kids(x)).toHaveLength(1);
    const div = kids(x)[0];
    expect(div.tag).toBe('div');
    expect(div.style).toContain('left:100px');
    expect(div.style).toContain('top:34px');
    expect(div.style).toContain('font-size:20px');
    expect(div.style).toContain('color:#123');
    expect(div.style).toContain('transform:translateX(-50%)');
    const span = div.children.find((c): c is XElement => c.kind === 'el' && c.tag === 'span');
    expect(span?.style).toContain('font-weight:bold');
    expect(x.report.svg?.text).toBe(1);
    expect(x.report.svg?.fonts).toEqual([]);
  });

  it('splits tspans on different baselines into separate text elements', () => {
    const x = read(svg(`<text x="0" y="10" font-size="10">A<tspan x="0" y="30">B</tspan></text>`));
    expect(kids(x)).toHaveLength(2);
    expect(kids(x)[1].style).toContain('top:22px');
  });

  it('resolves use references and CSS classes', () => {
    const u = read(svg(`<defs><rect id="r" width="10" height="10" fill="#000"/></defs><use href="#r" x="5" y="6"/>`));
    expect(styleOf(u, 0)).toContain('left:5px');
    expect(styleOf(u, 0)).toContain('top:6px');
    const c = read(svg(`<style>.a{fill:#0f0}</style><rect class="a" width="10" height="10"/>`));
    expect(styleOf(c, 0)).toContain('background:#0f0');
  });

  it('clips a group with a rectangular clipPath', () => {
    const x = read(svg(`<defs><clipPath id="c"><rect width="50" height="50"/></clipPath></defs><g clip-path="url(#c)"><rect x="20" y="20" width="100" height="100" fill="#000"/></g>`));
    expect(kids(x)[0].style).toContain('clip-path:inset(');
    expect(kids(x)[0].children.length).toBe(1);
  });

  it('falls back to a small vector for a filter or mask, and counts it', () => {
    const m = read(svg(`<defs><mask id="m"><rect width="10" height="10"/></mask></defs><rect width="20" height="20" fill="#000" mask="url(#m)"/>`));
    expect(kids(m)[0].tag).toBe('svg');
    expect(m.report.svg?.unsupported.mask).toBe(1);
    expect(m.report.svg?.vectors).toBe(1);
    const f = read(svg(`<defs><filter id="f"><feBlur/></filter></defs><g filter="url(#f)"><rect width="20" height="20" fill="#000"/></g>`));
    expect(kids(f)[0].tag).toBe('svg');
    expect(f.report.svg?.unsupported.filter).toBe(1);
  });

  it('keeps the drawing whole when nothing can be converted', () => {
    const x = read(svg(`<defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient></defs>`));
    expect(x.report.svg?.converted).toBe(false);
    expect(x.root.children[0].kind === 'el' && x.root.children[0].tag).toBe('svg');
    expect(x.root.attrs).toEqual([]);
  });

  it('can still be asked for the old whole-SVG drawing', () => {
    const x = readSvg(parseSvg(svg(`<rect width="10" height="10"/>`), parser), { convert: false });
    expect(x.report.svg?.converted).toBe(false);
    expect(x.root.children[0].kind === 'el' && x.root.children[0].tag).toBe('svg');
  });
});

describe('data urls', () => {
  it('decodes base64 and percent-encoded data', () => {
    expect(decodeDataUrl('data:image/png;base64,AQID')).toEqual({ type: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
    expect(new TextDecoder().decode(decodeDataUrl('data:image/svg+xml,%3Csvg%3E')!.bytes)).toBe('<svg>');
  });
  it('leaves small ones inline', () => {
    expect(embeddedAssets(['data:image/png;base64,AQID'])).toEqual([]);
  });
});
