import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Window } from 'happy-dom';

// x-markdown's CommonJS build requires its own stylesheets; there is nothing to style here
(createRequire(import.meta.url).extensions as Record<string, unknown>)['.css'] = () => {};

// DOMPurify and x-markdown's renderer need a DOM; node has none
const win = new Window();
// DOMPurify (3.3 and later) reads a node's name through Node.prototype's own `nodeName` getter, where a browser
// defines it, so a clobbered property cannot lie. happy-dom's Node getter answers '' and each subclass (Element,
// Text, …) overrides it, so every node would read as unnamed and be dropped. Make Node's getter answer as the
// node's own class does, as a browser's would.
Object.defineProperty(win.Node.prototype, 'nodeName', {
  configurable: true,
  get(this: object) {
    for (let proto = Object.getPrototypeOf(this); proto && proto !== win.Node.prototype; proto = Object.getPrototypeOf(proto)) {
      const own = Object.getOwnPropertyDescriptor(proto, 'nodeName')?.get;
      if (own) return own.call(this);
    }
    return '';
  },
});
Object.assign(globalThis, { window: win, document: win.document, DOMParser: win.DOMParser, Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement });

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { default: XMarkdown } = await import('@ant-design/x-markdown');
const { chatMarkdown, CHAT_MARKDOWN, chatLink } = await import('../src/chatMarkdown');

/** Both renderers the conversation uses: x-markdown (the normal one) and the marked + DOMPurify fallback. */
const RENDERERS: [string, (text: string) => string][] = [
  ['x-markdown', (text) => renderToStaticMarkup(createElement(XMarkdown, { content: text, ...CHAT_MARKDOWN }))],
  ['fallback', chatMarkdown],
];

/** What a reader sees: the rendered HTML's text. */
function textOf(html: string): string {
  const box = win.document.createElement('div');
  box.innerHTML = html;
  return box.textContent ?? '';
}

for (const [name, render] of RENDERERS) {
  test(`${name}: a literal tag in an answer is shown as text, not made an element`, () => {
    const html = render('The title is a <h1> in Main.dc.html, then more text after it.');
    assert.doesNotMatch(html, /<h1/i, html);
    assert.match(textOf(html), /The title is a <h1> in Main\.dc\.html, then more text after it\./);
    const block = render('<h1>Big</h1>\n\n<div class="card">x</div>');
    assert.doesNotMatch(block, /<h1|<div class="card"/i, block);
    assert.match(textOf(block), /<h1>Big<\/h1>/);
    assert.match(textOf(block), /<div class="card">x<\/div>/);
  });

  test(`${name}: scripts, event attributes, frames and styles in an answer stay text`, () => {
    const hostile = [
      '<script>window.__xss = 1</script>',
      '<img src="x" onerror="window.__xss = 2">',
      '<iframe src="https://example.com"></iframe>',
      '<style>body { display: none }</style>',
      '<a href="javascript:alert(1)">click</a>',
      '<svg onload="alert(1)"></svg>',
      'inline <b onmouseover="alert(1)">bold</b> here',
    ].join('\n\n');
    const html = render(hostile);
    assert.doesNotMatch(html, /<(script|img|iframe|style|svg|b)\b/i, html);
    assert.doesNotMatch(html, /<a\b[^>]*javascript/i, html);
    const box = win.document.createElement('div');
    box.innerHTML = html;
    for (const el of box.querySelectorAll('*')) assert.deepEqual([...el.attributes].map((a) => a.name).filter((n) => /^on|^href$|^src$/i.test(n)), [], el.outerHTML);
    // each block of HTML stays its own paragraph, not one run-on line
    assert.ok(box.querySelectorAll('p').length >= 7, html);
    for (const piece of ['<script>window.__xss = 1</script>', '<img src="x" onerror="window.__xss = 2">', '<iframe src="https://example.com"></iframe>', '<style>body { display: none }</style>', '<b onmouseover="alert(1)">bold</b>'])
      assert.ok(textOf(html).includes(piece), `${piece} is shown as text`);
  });

  test(`${name}: Markdown itself still renders`, () => {
    const html = render('## Done\n\n**bold** and `<h1>` inline\n\n- one\n- two\n\n[docs](https://example.com/docs)\n\n```html\n<h1 onclick="x()">Title</h1>\n```');
    assert.match(html, /<h2[^>]*>Done<\/h2>/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /<code>&lt;h1&gt;<\/code>/);
    assert.match(html, /<li>one<\/li>/);
    assert.match(html, /<a [^>]*href="https:\/\/example\.com\/docs"/);
    // a fenced block keeps its HTML as code, escaped, never as elements
    const box = win.document.createElement('div');
    box.innerHTML = html;
    assert.equal(box.querySelector('pre code')?.textContent?.trim(), '<h1 onclick="x()">Title</h1>');
    assert.equal(box.querySelector('pre h1'), null);
  });

  test(`${name}: a javascript: Markdown link never becomes a live link`, () => {
    const html = render('[danger](javascript:window.__xss=1) and [data](data:text/html,<script>1</script>)');
    assert.doesNotMatch(html, /href="(javascript|data):/i, html);
  });
}

test('only http, https, mailto and page links are followed', () => {
  assert.equal(chatLink('https://example.com'), 'external');
  assert.equal(chatLink('http://example.com'), 'external');
  assert.equal(chatLink('mailto:a@b.c'), 'external');
  assert.equal(chatLink('?p=demo&at=slides/a.html'), 'page');
  for (const bad of ['javascript:alert(1)', ' javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', '/relative', '#anchor', ''])
    assert.equal(chatLink(bad), null, bad);
});
