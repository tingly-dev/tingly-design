import { describe, expect, it } from 'vitest';
import { ICON_PATHS, connectorArt, drawSlideArt, iconArt, shapeArt, withStyle } from '../src/slideArt';

describe('shapeArt', () => {
  it('leaves a plain rectangle to its own CSS', () => {
    expect(shapeArt('rect', 'background:#fff')).toEqual({ style: {}, inner: '' });
  });

  it('draws a shape from its fill and border, dashed included', () => {
    const art = shapeArt('diamond', 'background:#ff0000;border:2px dashed #00ff00');
    expect(art.style).toEqual({ background: 'none', border: 'none' });
    expect(art.inner).toContain('<svg width="100%" height="100%" viewBox="0 0 100 100"');
    expect(art.inner).toContain('<path d="M50 0L100 50L50 100L0 50Z"');
    expect(art.inner).toContain('fill="#ff0000"');
    expect(art.inner).toContain('stroke="#00ff00"');
    expect(art.inner).toContain('stroke-width="2"');
    expect(art.inner).toContain('stroke-dasharray="6 4"');
  });

  it('turns an ellipse and a rounded box into a radius, and a line into a top border', () => {
    expect(shapeArt('ellipse', '')).toEqual({ style: { 'border-radius': '50%' }, inner: '' });
    expect(shapeArt('rounded', '')).toEqual({ style: { 'border-radius': '24px' }, inner: '' });
    expect(shapeArt('rounded', 'border-radius:8px')).toEqual({ style: {}, inner: '' });
    expect(shapeArt('line', 'background:#123456')).toEqual({
      style: { height: '0px', background: 'none', border: 'none', 'border-top': '2px solid #123456' },
      inner: '',
    });
  });

  it('escapes a value that would close the attribute', () => {
    expect(shapeArt('diamond', 'background:url("x")').inner).toContain('fill="url(&quot;x&quot;)"');
  });
});

describe('iconArt', () => {
  it('draws a known icon at 48px unless the style sizes it', () => {
    const art = iconArt('Check', 'color:red');
    expect(art.style).toEqual({ width: '48px', height: '48px' });
    expect(art.inner).toContain(`<path d="${ICON_PATHS.Check}"/>`);
    expect(iconArt('Check', 'width:24px;height:24px').style).toEqual({});
  });

  it('falls back to a circle for an unknown name', () => {
    expect(iconArt('Nope', '').inner).toContain('M12 3a9 9 0 110 18 9 9 0 010-18zM12 8v5M12 16v.5');
  });
});

describe('connectorArt', () => {
  it('pins a connector in slide coordinates and draws its arrow head', () => {
    const art = connectorArt({ x1: '0', y1: '0', x2: '100', y2: '50', route: 'elbow', head: 'end' }, 'color:#ff0000;border-width:3px');
    expect(art.style).toEqual({ position: 'absolute', left: '0px', top: '0px', width: '0px', height: '0px', overflow: 'visible' });
    expect(art.inner).toContain('<path d="M0 0H50V50H100"');
    expect(art.inner).toContain('stroke="#ff0000"');
    expect(art.inner).toContain('stroke-width="3"');
    expect(art.inner).toMatch(/marker-end="url\(#dcx\d+e\)"/);
    expect(art.inner).not.toContain('marker-start');
  });

  it('reads a percentage against the slide size, and draws no head when asked', () => {
    const art = connectorArt({ x1: '50%', y1: '0', x2: '50%', y2: '100%', head: 'none' }, '');
    expect(art.inner).toContain('<path d="M960 0L960 1080"');
    expect(art.inner).not.toContain('marker-end');
  });

  it('draws a flow connector corner to corner in its own box', () => {
    const art = connectorArt({ from: 'tl' }, 'width:120px;height:80px');
    expect(art.style).toEqual({
      display: 'block', position: 'relative', width: '120px', height: '80px', flex: 'none', 'align-self': 'center', overflow: 'visible',
    });
    expect(art.inner).toContain('<path d="M0 0L120 80"');
  });
});

describe('withStyle', () => {
  it('merges declarations, later ones winning', () => {
    expect(withStyle('color:red;width:10px', { width: '20px', height: '5px' })).toBe('color:red;width:20px;height:5px');
    expect(withStyle('', { width: '48px' })).toBe('width:48px');
  });
});

describe('drawSlideArt', () => {
  it('draws each element in place and leaves the rest of the page alone', () => {
    const source =
      '<section><h1>Hi</h1><x-shape kind="ellipse" style="background:#fff"></x-shape>' +
      '<x-icon name="Check"></x-icon><x-connector x1="0" y1="0" x2="100" y2="0"></x-connector></section>';
    const out = drawSlideArt(source);
    expect(out).toContain('<section><h1>Hi</h1>');
    expect(out).toContain('<x-shape kind="ellipse" style="background:#fff;border-radius:50%"></x-shape>');
    expect(out).toContain('<x-icon name="Check" style="width:48px;height:48px"><svg');
    expect(out).toContain('<x-connector x1="0" y1="0" x2="100" y2="0" style="position:absolute;');
    expect(out).toContain('<path d="M0 0L100 0"');
  });

  it('escapes the attributes it writes back and leaves a page with no drawings as it was', () => {
    expect(drawSlideArt('<p>x</p>')).toBe('<p>x</p>');
    expect(drawSlideArt('<x-shape kind="diamond" title="a&amp;b"></x-shape>')).toContain('<x-shape kind="diamond" title="a&amp;amp;b"');
  });
});
