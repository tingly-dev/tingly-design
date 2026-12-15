import { describe, expect, it } from 'vitest';
import { outlineOf, wordCount, docColorCss, docToArticle, docToMarkdown, isDocColor, markdownToTab, captionsAsFigures, docAnchors, docAnchorOf, relinkDoc, headingBySlug } from '../src';

const index = (title: string, tabs: object[]) => JSON.stringify({ title, tabs });
const files = (m: Record<string, string>) => (id: string) => m[id];

describe('docToMarkdown', () => {
  const doc = index('Guide', [{ id: 'a', title: 'Intro' }, { id: 'b', title: 'Setup', parent: 'a' }, { id: 'c', title: 'FAQ' }]);
  const tabs = files({
    a: '# Intro\n\nHello ==world==.\n\n## Why\n\nBecause `==x==`.\n',
    b: '## Install\n\n![shot](../assets/a%20b.png)\n\n<img src="../uploads/x.jpg" alt="">\n',
    c: '# Questions\n\n```md\n# not a heading\n![x](../assets/no.png)\n```\n',
  });

  it('puts the doc title first and each tab under it, subtabs one deeper', () => {
    const { markdown } = docToMarkdown(doc, tabs);
    expect(markdown.split('\n').filter((l) => /^#{1,6} /.test(l) && !l.startsWith('# not'))).toEqual(['# Guide', '## Intro', '### Why', '### Setup', '#### Install', '## Questions']);
  });

  it('uses the index title for a tab with no heading of its own', () => {
    expect(docToMarkdown(doc, tabs).markdown).toContain('### Setup\n\n#### Install');
  });

  it('turns highlights into <mark> but leaves code alone', () => {
    const { markdown } = docToMarkdown(doc, tabs);
    expect(markdown).toContain('Hello <mark>world</mark>.');
    expect(markdown).toContain('Because `==x==`.');
  });

  it('makes local pictures resolve from the file and lists them', () => {
    const { markdown, images } = docToMarkdown(doc, tabs);
    expect(markdown).toContain('![shot](assets/a%20b.png)');
    expect(markdown).toContain('<img src="uploads/x.jpg"');
    expect(images).toEqual(['assets/a b.png', 'uploads/x.jpg']);
  });

  it('leaves fenced code as written', () => {
    const { markdown, images } = docToMarkdown(doc, tabs);
    expect(markdown).toContain('```md\n# not a heading\n![x](../assets/no.png)\n```');
    expect(images).not.toContain('assets/no.png');
  });

  it('exports one tab as its own document', () => {
    const { markdown } = docToMarkdown(doc, tabs, 'a');
    expect(markdown.startsWith('# Intro\n\nHello')).toBe(true);
    expect(markdown).toContain('\n## Why\n');
    expect(markdown).not.toContain('# Guide');
  });

  it('takes a first tab titled like the doc as its introduction', () => {
    const { markdown } = docToMarkdown(index('Guide', [{ id: 'a', title: 'Home' }, { id: 'b', title: 'More' }]), files({ a: '# Guide\n\nIntro.\n\n## Why\n\nx\n', b: '# More\n\ny\n' }));
    expect(markdown).toBe('# Guide\n\nIntro.\n\n## Why\n\nx\n\n## More\n\ny\n');
  });

  it('does not repeat the title of a one-tab doc', () => {
    const { markdown } = docToMarkdown(index('Notes', [{ id: 'm', title: 'Notes' }]), files({ m: '# Notes\n\n## A\n\ntext\n' }));
    expect(markdown).toBe('# Notes\n\n## A\n\ntext\n');
  });

  it('sees a fence that opens a list item or sits in a quote', () => {
    const { markdown, images } = docToMarkdown(index('D', [{ id: 'a', title: 'A' }]), files({ a: '- ```bash\n  # install\n  ```\n\n## Next\n\n==hi== ![](../assets/z.png)\n\n> ```\n> ==x==\n> ```\n' }));
    expect(markdown).toContain('  # install\n');
    expect(markdown).toContain('\n### Next\n');
    expect(markdown).toContain('<mark>hi</mark> ![](assets/z.png)');
    expect(markdown).toContain('> ==x==');
    expect(images).toEqual(['assets/z.png']);
  });

  it('does not open a fence inside an indented code block', () => {
    const { markdown } = docToMarkdown(index('D', [{ id: 'a', title: 'A' }]), files({ a: 'Write:\n\n    ```\n    code\n\n## Next\n\n==hi==\n' }));
    expect(markdown).toContain('\n### Next\n');
    expect(markdown).toContain('<mark>hi</mark>');
  });

  it('keeps a # that ends a title, and a stray % in a picture path', () => {
    const { markdown, images } = docToMarkdown(index('C#', [{ id: 'a', title: 'x' }]), files({ a: '# C#\n\n![](../assets/50%off.png)\n' }));
    expect(markdown).toBe('# C#\n\n![](assets/50%off.png)\n');
    expect(images).toEqual(['assets/50%off.png']);
  });

  it('keeps remote pictures and handles an empty doc', () => {
    expect(docToMarkdown(index('D', [{ id: 'm', title: 'M' }]), files({ m: '![](https://x.dev/a.png)' })).images).toEqual([]);
    expect(docToMarkdown(index('Empty', []), files({})).markdown).toBe('# Empty\n');
  });
});

describe('text colour', () => {
  it('keeps a coloured span through the export and names only palette colours', () => {
    const { markdown } = docToMarkdown(index('T', [{ id: 'a', title: 'A' }]), files({ a: '# A\n\nsee <span data-color="red">**this**</span> ==now==\n' }));
    expect(markdown).toContain('see <span data-color="red">**this**</span> <mark>now</mark>');
    expect(isDocColor('red')).toBe(true);
    expect(isDocColor('#f00')).toBe(false);
    expect(docColorCss()).toContain('span[data-color="red"]{color:#c62828}');
  });
});

describe('text colour in counts and outlines', () => {
  it('does not count the tag as words or show it in a heading', () => {
    expect(wordCount('<span data-color="red">hello</span>')).toBe(1);
    expect(outlineOf('# A <span data-color="red">Big</span> title')[0].text).toBe('A Big title');
  });
});

describe('markdownToTab', () => {
  it('reads <mark> as the editor highlight and leaves code alone', () => {
    expect(markdownToTab('a <mark>b</mark> `<mark>c</mark>`\n```\n<mark>d</mark>\n```')).toBe('a ==b== `<mark>c</mark>`\n```\n<mark>d</mark>\n```');
  });

  it('round-trips an export', () => {
    const { markdown } = docToMarkdown(index('T', [{ id: 'a', title: 'A' }]), files({ a: '# A\n\nx ==y== z\n' }));
    expect(markdownToTab(markdown)).toContain('x ==y== z');
  });
});

describe('docToArticle', () => {
  const doc = index('Guide', [{ id: 'a', title: 'Intro' }, { id: 'b', title: 'Setup', parent: 'a' }]);
  const tabs = files({ a: '# Intro\n\nHello ==world==.\n', b: '## Install\n\n![shot](../assets/a.png)\n' });

  it('is the tabs as written with one divider between them: no doc title, no tab names, no re-levelled heading, the picture and the highlight made to stand alone', () => {
    const a = docToArticle(doc, tabs);
    expect(a.markdown).toBe('# Intro\n\nHello <mark>world</mark>.\n\n---\n\n## Install\n\n![shot](assets/a.png)\n');
    expect(a.images).toEqual(['assets/a.png']);
  });

  it('one tab is just that tab', () => {
    expect(docToArticle(doc, tabs, 'b').markdown).toBe('## Install\n\n![shot](assets/a.png)\n');
  });
});

describe('captionsAsFigures', () => {
  it('turns a lone picture with a title into a figure and drops the tooltip title', () => {
    expect(captionsAsFigures('<p><img src="a.png" alt="shot" title="A screenshot"></p>')).toBe(
      '<figure><img src="a.png" alt="shot"><figcaption>A screenshot</figcaption></figure>',
    );
  });

  it('leaves an untitled picture, a picture among words and a titled inline mention alone', () => {
    expect(captionsAsFigures('<p><img src="a.png" alt="shot"></p>')).toBe('<p><img src="a.png" alt="shot"></p>');
    expect(captionsAsFigures('<p>see <img src="a.png" alt="shot" title="x"></p>')).toBe('<p>see <img src="a.png" alt="shot" title="x"></p>');
  });
});

describe('docAnchors and links into the doc', () => {
  const doc = index('Guide', [{ id: 'a', title: 'Guide' }, { id: 'b', title: 'Setup' }, { id: 'c', title: 'FAQ' }]);
  const tabs = files({
    a: '# Guide\n\nSee [install](b.md#install), [the FAQ](c.md) and [why](#why).\n\n## Why\n\n![pic](#why)\n',
    b: '## Install\n\nBack to [why](a.md#why). `[code](#install)` and [web](https://x.dev/#install).\n\n## Install\n\nTwice.\n',
    c: '# Questions\n\n## Why\n\n[missing](#nowhere) and [gone](zz.md#why)\n',
  });

  it('counts GitHub anchors over the joined file: doc title, tab headings, then their own', () => {
    const a = docAnchors(doc, tabs);
    expect(a.tabs).toEqual({ a: 'guide', b: 'setup', c: 'questions' });
    expect(a.ids).toEqual({ a: ['guide', 'why'], b: ['install', 'install-1'], c: ['questions', 'why-1'] });
    expect(a.local.b).toEqual(['install', 'install-1']);
  });

  it('points links at those anchors in the Markdown export and leaves the rest as written', () => {
    const { markdown } = docToMarkdown(doc, tabs);
    expect(markdown).toContain('See [install](#install), [the FAQ](#questions) and [why](#why).');
    expect(markdown).toContain('![pic](#why)');
    expect(markdown).toContain('Back to [why](#why). `[code](#install)` and [web](https://x.dev/#install).');
    expect(markdown).toContain('[missing](#nowhere) and [gone](zz.md#why)');
  });

  it('a heading that repeats in another tab gets the next number', () => {
    expect(docAnchorOf(docAnchors(doc, tabs), 'c', '#why')).toBe('#why-1');
  });

  it('one tab exported alone counts from its own title', () => {
    const a = docAnchors(doc, tabs, 'c');
    expect(a.ids).toEqual({ c: ['questions', 'why'] });
    expect(relinkDoc('[a](#why) [b](b.md#install)', 'c', a)).toBe('[a](#why) [b](b.md#install)');
  });

  it('reads a heading with & and quotes as its characters', () => {
    expect(outlineOf('## Risks & "fallbacks"\n')[0].text).toBe('Risks & "fallbacks"');
    expect(headingBySlug('## Risks & fallbacks\n', 'risks--fallbacks')?.text).toBe('Risks & fallbacks');
  });
});
