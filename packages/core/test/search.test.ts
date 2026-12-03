import { describe, expect, it } from 'vitest';
import { buildSearchIndex, groupHits, searchIndex, snippetAround, sourceTexts } from '../src';

const board = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Board</title><script src="./support.js"></script></head><body><x-dc>${body}</x-dc></body></html>`;
const slide = (body: string) => `<section id="s1" style="width:1920px;height:1080px">${body}</section>`;
const doc = (tabs: Record<string, string>, titles: Record<string, string> = {}) =>
  JSON.stringify({ title: 'Doc', tabs: Object.keys(tabs).map((id) => ({ id, title: titles[id] ?? id })), settings: { headingFont: 'sans', bodyFont: 'sans', width: 'standard', lang: 'en' } });

describe('sourceTexts', () => {
  it('takes readable text with the element it is in and skips code and the head', () => {
    const src = board('<div><h1>Hello world</h1><style>.x{color:red}</style><script>const a = 1</script><p>Second   line</p></div>');
    const out = sourceTexts(src);
    expect(out.map((t) => t.text)).toEqual(['Hello world', 'Second line']);
    expect(out[0].tid).not.toBe(out[1].tid);
    expect(out[0].line).toBe(1);
  });
});

describe('buildSearchIndex + searchIndex', () => {
  it('finds a doc line, its tab title and where it sits', () => {
    const files = { 'doc.json': doc({ alpha: '# Alpha\n\nA rare phrase lives here.\n', beta: '' }, { alpha: 'Overview', beta: 'Notes' }), 'tabs/alpha.md': '', 'tabs/beta.md': '' };
    // buildSearchIndex reads tabs/<id>.md itself; give it the real text
    files['tabs/alpha.md'] = '# Alpha\n\nA rare phrase lives here.\n';
    const index = buildSearchIndex('docs', files);
    const hits = searchIndex(index, 'rare phrase');
    expect(hits).toHaveLength(1);
    expect(hits[0].group).toBe('docs');
    expect(hits[0].entry.title).toBe('Overview');
    expect(hits[0].entry.page).toBe('alpha');
    expect(hits[0].matchLine).toBe(3);
    expect(hits[0].snippet).toContain('A rare phrase lives here.');
    expect(hits[0].ranges.length).toBeGreaterThan(0);
    // a tab title is searchable without text
    const byTitle = searchIndex(index, 'notes');
    expect(byTitle[0].entry.page).toBe('beta');
  });

  it('finds slide text and points at the element', () => {
    const deck = JSON.stringify({ v: 4, title: 'D', order: ['s1'], sections: {}, faces: {} });
    const files = { 'deck.json': deck, 'slides/s1.html': slide('<h1>Quarterly plan</h1><p>Ship the onboarding</p>') };
    const index = buildSearchIndex('slides', files);
    const hits = searchIndex(index, 'onboarding');
    expect(hits).toHaveLength(1);
    expect(hits[0].group).toBe('slides');
    expect(hits[0].entry.page).toBe('s1');
    expect(hits[0].entry.sub).toBe('Slide 1');
    expect(hits[0].entry.tid).toBeTypeOf('number');
    expect(hits[0].entry.title).toBe('Quarterly plan');
  });

  it('finds canvas notes and artboards, and keeps them apart', () => {
    const canvas = JSON.stringify({ v: 3, title: 'C', boards: { 'Main.dc.html': { x: 0, y: 0, w: 400, h: 300, title: 'Home board' } }, order: ['Main.dc.html'], notes: { n1: { x: 10, y: 10, text: 'Remember the launch date' } }, pages: [] });
    const files = { 'canvas.json': canvas, 'Main.dc.html': board('<p>Inside the board</p>') };
    const index = buildSearchIndex('design', files);
    const note = searchIndex(index, 'launch date')[0];
    expect(note.group).toBe('canvas');
    expect(note.entry.note).toBe('n1');
    const art = searchIndex(index, 'home board')[0];
    expect(art.entry.page).toBe('Main.dc.html');
    const inside = searchIndex(index, 'inside the board')[0];
    expect(inside.entry.tid).toBeTypeOf('number');
  });

  it('finds a motion scene', () => {
    const motion = JSON.stringify({ v: 1, title: 'M', formats: { wide: { size: [1920, 1080] } }, fps: 30, order: ['cover'], sections: {} });
    const files = { 'motion.json': motion, 'scenes/cover.html': slide('<h1>Tingly Design</h1><p>AI drafts. You decide.</p>') };
    const hits = searchIndex(buildSearchIndex('motion', files), 'you decide');
    expect(hits[0].group).toBe('motion');
    expect(hits[0].entry.page).toBe('cover');
  });

  it('finds design-system colours, fonts and components and the view they live in', () => {
    const index0 = JSON.stringify({ v: 3, title: 'System', sections: {}, groups: [] });
    const tokens = JSON.stringify({ color: { themes: [{ id: 'light', name: 'Light' }], tokens: [{ name: 'brand', value: '#2563eb', usage: 'Primary action' }] }, type: { families: { sans: 'Inter, Arial' } } });
    const files = { 'design-system.json': index0, 'tokens.json': tokens, 'components/Toolbar/preview.html': '<div></div>' };
    const index = buildSearchIndex('design-system', files);
    expect(searchIndex(index, 'primary action')[0].entry.page).toBe('colors');
    expect(searchIndex(index, 'inter')[0].entry.page).toBe('type');
    expect(searchIndex(index, 'toolbar')[0].entry.page).toBe('components');
  });

  it('finds file names from what the editor holds and the folder listing', () => {
    const files = { 'doc.json': doc({ a: 'x' }), 'tabs/a.md': 'x' };
    const index = buildSearchIndex('docs', files, [{ path: 'uploads/brand-guide.png' }]);
    const hits = searchIndex(index, 'brand-guide');
    expect(hits[0].group).toBe('files');
    expect(hits[0].entry.page).toBe('uploads/brand-guide.png');
  });

  it('requires every word, and groups with a cap per type', () => {
    const many = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`tabs/t${i}.md`, `shared word ${i}`]));
    const files = { 'doc.json': doc(Object.fromEntries(Object.keys(many).map((p) => [p.slice(5, -3), 'x']))), ...many };
    const hits = searchIndex(buildSearchIndex('docs', files), 'shared word', { perGroup: 5 });
    expect(hits).toHaveLength(5);
    expect(searchIndex(buildSearchIndex('docs', files), 'shared missing')).toHaveLength(0);
    expect(groupHits(hits)).toHaveLength(1);
  });

  it('ranks a title hit above a body hit', () => {
    const files = { 'doc.json': doc({ a: 'x', b: 'x' }, { a: 'Release notes', b: 'Other' }), 'tabs/a.md': 'release once', 'tabs/b.md': 'the release notes are here' };
    const hits = searchIndex(buildSearchIndex('docs', files), 'release notes');
    expect(hits[0].entry.title).toBe('Release notes');
  });

  it('cuts a snippet at word edges and moves the ranges into it', () => {
    const text = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen';
    const { snippet, ranges } = snippetAround(text, ['nine']);
    expect(snippet).toContain('nine');
    expect(snippet.startsWith('one') || snippet.startsWith('two')).toBe(true);
    expect(snippet.slice(ranges[0][0], ranges[0][1])).toBe('nine');
  });
});
