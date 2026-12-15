import { describe, expect, it } from 'vitest';
import { checkCanvas, fillPictureSlot, linkCardSpot, linkTarget, moveSection, noteBox, parseCanvas, parseDc, pictureSlots, projectHref, sectionAround, sectionMembers, slotRefusal, type CanvasJson } from '../src';

const canvas = (over: Partial<CanvasJson>): CanvasJson => parseCanvas(JSON.stringify({ v: 3, title: 't', boards: {}, order: [], notes: {}, ...over }));

describe('sections', () => {
  const c = () =>
    canvas({
      boards: {
        'In.dc.html': { x: 0, y: 0, w: 400, h: 300 },
        'Half.dc.html': { x: 800, y: 0, w: 400, h: 300 },
        'Out.dc.html': { x: 3000, y: 0, w: 400, h: 300 },
        'Big.dc.html': { x: -200, y: -200, w: 2000, h: 2000 },
        'Locked.dc.html': { x: 100, y: 400, w: 100, h: 100, locked: true },
        'Other.dc.html': { x: 0, y: 0, w: 100, h: 100, page: 'p2' },
      },
      pages: [
        { id: 'p1', name: 'One' },
        { id: 'p2', name: 'Two' },
      ],
      notes: {
        s: { kind: 'section', x: -80, y: -80, w: 1100, h: 700, name: 'Flow' },
        inner: { kind: 'section', x: -40, y: -40, w: 200, h: 200, name: 'Inner' },
        sticky: { x: 600, y: 100, w: 200, text: 'hi' },
        arrow: { kind: 'arrow', x: 10, y: 10, x2: 300, y2: 10 },
      },
    });

  it('holds what has half its width and height inside, never a frame it would fit in, other sections only whole', () => {
    const m = sectionMembers(c(), 's');
    // Half sits 800..1200 against 1020: 220 of 400 in, so it counts; Big holds the section, so it does not
    expect(m.boards.sort()).toEqual(['Half.dc.html', 'In.dc.html']);
    expect(m.notes.sort()).toEqual(['arrow', 'inner', 'sticky']);
    expect(sectionMembers(c(), 's', { includeLocked: true }).boards).toContain('Locked.dc.html');
  });

  it('moves with what it holds, lines by both ends, locked entries and other pages left alone', () => {
    const cv = c();
    moveSection(cv, 's', 100, 50);
    expect(cv.notes.s).toMatchObject({ x: 20, y: -30 });
    expect(cv.boards['In.dc.html']).toMatchObject({ x: 100, y: 50 });
    expect(cv.notes.arrow).toMatchObject({ x: 110, y: 60, x2: 400, y2: 60 });
    expect(cv.boards['Locked.dc.html']).toMatchObject({ x: 100, y: 400 });
    expect(cv.boards['Other.dc.html']).toMatchObject({ x: 0, y: 0 });
    expect(cv.boards['Out.dc.html']).toMatchObject({ x: 3000, y: 0 });
  });

  it('is drawn round boxes with room on every side', () => {
    expect(sectionAround([{ x: 0, y: 0, w: 100, h: 100 }, { x: 200, y: 50, w: 100, h: 100 }])).toEqual({ x: -80, y: -80, w: 460, h: 310 });
    expect(sectionAround([])).toBeNull();
    expect(noteBox({ kind: 'section', x: 1, y: 2, w: 3, h: 4 })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
  });
});

describe('link cards', () => {
  it('open a project of this editor or an http(s) address, nothing else', () => {
    expect(linkTarget('?p=my%20deck')).toEqual({ type: 'project', name: 'my deck' });
    expect(linkTarget(projectHref('a-b'))).toEqual({ type: 'project', name: 'a-b' });
    expect(linkTarget('https://claude.ai/artifact/x')).toEqual({ type: 'url', url: 'https://claude.ai/artifact/x' });
    expect(linkTarget('javascript:alert(1)')).toBeNull();
    expect(linkTarget('/etc/passwd')).toBeNull();
    expect(linkTarget(undefined)).toBeNull();
    expect(noteBox({ kind: 'link', x: 5, y: 6 })).toEqual({ x: 5, y: 6, w: 640, h: 112 });
  });

  it('go 120 px under what they were made from, then down the column past anything in the way', () => {
    const c = canvas({ boards: { 'A.dc.html': { x: 0, y: 0, w: 800, h: 600 }, 'B.dc.html': { x: 0, y: 760, w: 800, h: 400 }, 'C.dc.html': { x: 900, y: 0, w: 400, h: 400 } } });
    expect(linkCardSpot(c, ['C.dc.html'])).toEqual({ x: 900, y: 520 });
    // under A stands B (its name strip too): the card goes 120 px under B
    expect(linkCardSpot(c, ['A.dc.html'])).toEqual({ x: 0, y: 1280 });
  });
});

describe('picture slots', () => {
  const src = (inner: string) => `<!doctype html><html><head><script src="./support.js"></script></head><body><x-dc><div style="width:400px;height:300px">${inner}</div></x-dc></body></html>`;

  it('fill with one picture that covers the box, keeping the box and the attribute', () => {
    const s = src('<div data-picture-slot style="width:100%;aspect-ratio:4 / 3;background:#eee">Team <b>photo</b></div>');
    const doc = parseDc(s);
    const slot = pictureSlots(doc);
    expect(slot).toEqual([{ tid: 1, label: 'Team photo', refusal: null }]);
    const out = fillPictureSlot(s, 1, 'uploads/team.png', 'Team')!;
    expect(out).toContain('<div data-picture-slot style="width:100%;aspect-ratio:4 / 3;background:#eee"><img src="uploads/team.png" alt="Team" style="display:block;width:100%;height:100%;object-fit:cover"></div>');
    // a second picture replaces the first
    expect(fillPictureSlot(out, 1, 'uploads/b.png')).toContain('<img src="uploads/b.png" alt=""');
  });

  it('show a logo whole, and refuse rows, imports, locks and non-boxes', () => {
    const logo = src('<span data-picture-slot="contain" style="width:120px;height:40px">Logo</span>');
    expect(fillPictureSlot(logo, 1, 'uploads/l.svg')).toContain('object-fit:contain');
    const loop = parseDc(src('<sc-for list="{{xs}}" as="x"><div data-picture-slot>Photo</div></sc-for>'));
    expect(slotRefusal(loop, 2)).toBe('in-loop');
    const locked = parseDc(src('<div data-lock><div data-picture-slot>Photo</div></div>'));
    expect(slotRefusal(locked, 2)).toBe('locked');
    const p = parseDc(src('<p data-picture-slot>Photo</p>'));
    expect(slotRefusal(p, 1)).toBe('not-box');
    expect(fillPictureSlot(src('<div>Photo</div>'), 1, 'x.png')).toBeNull();
  });
});

describe('checkCanvas on sections, link cards, frames and slots', () => {
  const board = (root: string) => `<!doctype html><html><head><script src="./support.js"></script></head><body><x-dc>${root}</x-dc></body></html>`;
  const ok = board('<div style="width:400px;height:300px"></div>');
  const rules = (c: object, boards: Record<string, string> = { 'Main.dc.html': ok }) => checkCanvas({ canvas: JSON.stringify(c), boards }).map((i) => i.rule);

  it('warns of frames that cover one another on the same page', () => {
    const boards = { 'Main.dc.html': ok, 'B.dc.html': ok };
    expect(rules({ boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 }, 'B.dc.html': { x: 300, y: 0, w: 400, h: 300 } }, order: ['Main.dc.html', 'B.dc.html'] }, boards)).toEqual(['board-overlap']);
    expect(rules({ boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 }, 'B.dc.html': { x: 300, y: 0, w: 400, h: 300, page: 'b' } }, order: ['Main.dc.html', 'B.dc.html'], pages: [{ id: 'a' }, { id: 'b' }] }, boards)).toEqual([]);
  });

  it('says a section or a link card with text, or a card that opens nothing', () => {
    const base = { boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } }, order: ['Main.dc.html'] };
    expect(rules({ ...base, notes: { s: { kind: 'section', x: 0, y: 0, w: 10, h: 500, text: 'x' } } })).toEqual(['section-text', 'section-size']);
    expect(rules({ ...base, notes: { l: { kind: 'link', x: 0, y: 500, href: 'javascript:x', text: 'x' } } })).toEqual(['link-text', 'link-href']);
    expect(rules({ ...base, notes: { l: { kind: 'link', x: 0, y: 500, href: '?p=deck' } } })).toEqual([]);
  });

  it('warns of a picture slot inside a list', () => {
    const b = board('<div style="width:400px;height:300px"><sc-for list="{{xs}}" as="x"><div data-picture-slot>Photo</div></sc-for></div>');
    expect(rules({ boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300 } }, order: ['Main.dc.html'] }, { 'Main.dc.html': b })).toEqual(['slot-in-loop']);
  });
});
