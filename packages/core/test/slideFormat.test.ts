import { describe, expect, it } from 'vitest';
import { zipSync, unzipSync } from 'fflate';
import {
  DECK_CSS,
  checkDeckCss,
  checkProject,
  checkSlide,
  deckFormat,
  deckSharedCss,
  detectClaudeDesign,
  fragmentGroups,
  fragmentIndex,
  fromClaudeDesign,
  isHtmlDeck,
  newSlideSource,
  parseDc,
  parseDeck,
  sanitizeDeckCss,
  showFragments,
  slideHeadMarkup,
  toClaudeDesign,
} from '../src';

const enc = new TextEncoder();
const dec = new TextDecoder();

const HTML_DECK = JSON.stringify({ v: 5, title: 'Q3', order: ['plan'], format: { v: 1, shared: ['deck.css'] }, faces: {}, sections: {}, designSystems: [] });

describe('deck format', () => {
  it('tells an HTML deck from an inline one', () => {
    expect(isHtmlDeck(parseDeck(HTML_DECK))).toBe(true);
    expect(deckFormat(parseDeck(HTML_DECK))).toEqual({ v: 1, shared: ['deck.css'] });
    expect(isHtmlDeck(parseDeck('{"v":4,"order":[]}'))).toBe(false);
    // the original's own path, and nothing that is not the deck's stylesheet
    expect(deckFormat(parseDeck('{"format":{"v":1,"shared":["project/deck.css","../x.css","other.css"]}}'))).toEqual({ v: 1, shared: ['deck.css'] });
  });

  it('reads a 4:3 deck the original writes', () => {
    expect(parseDeck('{"size":"4:3"}').size).toEqual([1440, 1080]);
  });

  it('puts the shared CSS after the typefaces, made safe for a <style>', () => {
    const deck = parseDeck(JSON.stringify({ ...JSON.parse(HTML_DECK), faces: { inter: { family: 'Inter', href: 'https://fonts.googleapis.com/css2?family=Inter' } } }));
    const head = slideHeadMarkup(deck, (p) => (p === DECK_CSS ? '@import url(x.css);\nsection{color:red}</style><script>' : undefined));
    expect(head.indexOf('<link')).toBeLessThan(head.indexOf('<style data-deck-css>'));
    expect(head).not.toContain('@import');
    expect(head).not.toContain('</style><script>');
    expect(sanitizeDeckCss('a{}</STYLE>')).toBe('a{}<\\/STYLE>');
    expect(deckSharedCss(parseDeck('{"v":4}'), () => 'x{}')).toBe('');
  });
});

describe('fragments', () => {
  it('groups by data-fragment-index, lowest first, then document order', () => {
    const groups = fragmentGroups([
      { el: 'a', index: null },
      { el: 'b', index: 2 },
      { el: 'c', index: 1 },
      { el: 'd', index: 2 },
      { el: 'e', index: null },
    ]);
    expect(groups).toEqual([['c'], ['b', 'd'], ['a'], ['e']]);
    expect(fragmentIndex('3')).toBe(3);
    expect(fragmentIndex('x')).toBeNull();
    expect(fragmentIndex(null)).toBeNull();
  });

  it('marks every fragment visible for a still, and nothing else', () => {
    const src = '<section id="a"><p class="fragment">One</p><p class="fragments">Two</p><p class="x fragment visible">Three</p></section>';
    expect(showFragments(src)).toBe('<section id="a"><p class="fragment visible">One</p><p class="fragments">Two</p><p class="x fragment visible">Three</p></section>');
  });
});

describe('checking an HTML deck', () => {
  const slide = `<section id="plan" class="statement" data-transition="fade">
<h2 class="title">Changes</h2>
<ul><li>One<ul><li>nested</li></ul></li></ul>
<p class="fragment" style="--i:2;margin-top:1em;color:var(--accent)">Step</p>
<figure><p>caption</p></figure>
<aside>notes</aside>
</section>`;

  it('accepts classes, variables, margins and nested lists', () => {
    const issues = checkSlide(parseDc(slide), 'plan', { html: true });
    expect(issues.filter((i) => i.level !== 'note')).toEqual([]);
    // the same file in an inline deck is outside the subset
    const inline = checkSlide(parseDc(slide), 'plan');
    expect(inline.some((i) => i.message.startsWith('class is ignored'))).toBe(true);
    expect(inline.some((i) => i.message.startsWith('Fragments play only'))).toBe(true);
    expect(inline.some((i) => i.message === 'Lists do not nest.')).toBe(true);
  });

  it('warns about what the original drops, and still refuses scripts and <style>', () => {
    const src = '<section id="a"><p style="z-index:3;position:fixed">x</p><div data-build-in="fade" style="position:absolute"></div><style>p{}</style></section>';
    const msgs = checkSlide(parseDc(src), 'a', { html: true }).map((i) => `${i.level}: ${i.message}`);
    expect(msgs).toContain('warning: z-index is dropped by Slides: order the children: later ones paint on top.');
    expect(msgs).toContain('warning: position:fixed becomes absolute.');
    expect(msgs.some((m) => m.startsWith('warning: data-build-in plays only'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('error: <style> is not in the slide subset'))).toBe(true);
  });

  it('checks deck.css', () => {
    const css = `@import url("x.css");
#plan { color: red; }
section.dark { background: #111; z-index: 2; }
.card:hover { color: blue; }
@keyframes rise { from { opacity: 0; transform: translateY(32px); } }
@media (prefers-reduced-motion: reduce) { .x { animation: none; } }
.small { font-size: 18px; }`;
    const issues = checkDeckCss(css);
    const at = (line: number) => issues.filter((i) => i.line === line).map((i) => i.level);
    expect(at(1)).toEqual(['error']);
    expect(at(2)).toEqual(['warning']);
    expect(at(3)).toEqual(['warning']);
    expect(at(4)).toEqual(['note']);
    expect(at(5)).toEqual([]);
    expect(at(6)).toEqual(['warning']);
    expect(at(7)).toEqual(['note']);
  });

  it('reports a missing deck.css and checks the slides as HTML in the project check', () => {
    const files = { 'deck.json': HTML_DECK, 'slides/plan.html': '<section id="plan" class="x"><h2>Hi</h2></section>' };
    const out = checkProject('slides', files);
    expect(out.some((i) => i.code === 'missingFile' && i.ref === 'deck.css')).toBe(true);
    expect(out.some((i) => i.file === 'slides/plan.html')).toBe(false);
    const withCss = checkProject('slides', { ...files, 'deck.css': '@import "a.css";' });
    expect(withCss.some((i) => i.file === 'deck.css' && i.level === 'error')).toBe(true);
  });
});

describe('a new slide in an HTML deck', () => {
  it('copies its neighbour section classes and carries no look of its own', () => {
    const src = newSlideSource('s2', { cls: 'statement dark', like: 'background:#111;position:absolute', title: 'Title', body: 'Hint' });
    expect(src).toBe('<section id="s2" class="statement dark" style="background:#111">\n<h2>Title</h2>\n<p>Hint</p>\n</section>\n');
    // no classes: the inline default look, as before
    expect(newSlideSource('s3', {})).toContain('style="background:#fbfbf8');
  });
});

describe('Claude Design package', () => {
  it('writes deck.css as project/deck.css and 4:3 as the original does, and reads it back', () => {
    const deck = JSON.stringify({ ...JSON.parse(HTML_DECK), size: [1440, 1080] });
    const out = toClaudeDesign('slides', { 'deck.json': enc.encode(deck), 'deck.css': enc.encode('section{}'), 'slides/plan.html': enc.encode('<section id="plan"></section>') }, 'Q3');
    const index = JSON.parse(dec.decode(out.files['project/deck.json']));
    expect(index.format.shared).toEqual(['project/deck.css']);
    expect(index.size).toBe('4:3');
    expect(dec.decode(out.files['project/deck.css'])).toBe('section{}');
    const all = unzipSync(zipSync(out.files));
    const back = fromClaudeDesign(all, detectClaudeDesign(Object.keys(all))!);
    expect(back.kind).toBe('slides');
    expect(JSON.parse(dec.decode(back.files['deck.json'])).format.shared).toEqual(['deck.css']);
    expect(JSON.parse(dec.decode(back.files['deck.json'])).size).toEqual([1440, 1080]);
    expect(back.files['deck.css']).toBeDefined();
  });
});
