import { describe, expect, it } from 'vitest';
import { dsGenerated, firstSentence, hasDocStyles, parseDsIndex, readProps, resolveTokens, tokensCard, withConsumingGuide, withoutConsumingGuide, type DsSources } from '../src';

const tokens = resolveTokens({
  name: 'Ember',
  color: {
    themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }],
    tokens: [
      { name: 'ink', value: { light: '#111111', dark: '#eeeeee' }, usage: 'Text.' },
      { name: 'accent', value: '#2f6fed' },
      { name: 'accent-hover', value: '#1d4ed8' },
      { name: 'gray-100', value: '#f4f4f4' },
      { name: 'gray-500', value: '#888888' },
      { name: 'gray-900', value: '#222222' },
    ],
  },
  type: {
    families: { sans: 'Acme Sans, sans-serif' },
    fonts: [{ family: 'Acme Sans', file: 'AcmeSans.ttc', weight: '400' }],
    groups: [{ name: 'Text', family: 'sans', styles: [{ name: 'quote', fontSize: '20px', lineHeight: 1.4, fontStyle: 'italic', letterSpacing: '0.02em' }] }],
  },
  spacing: { tokens: [{ name: 'space-2', value: '8px' }] },
});

const index = parseDsIndex(JSON.stringify({ title: 'Ember', namespace: 'Ember', groups: ['Logos'], assetGroups: { Logos: { name: 'Logos', tile: 'l', order: ['b.svg', 'a.svg'], files: {} } }, lastChange: { by: 'Ana', at: '2026-12-01T00:00:00Z', via: 'CI · acme/web@8dc01b2' } }));
const sources: DsSources = {
  index,
  tokens,
  files: ['README.md', 'Voice.md', 'tokens.json', 'components/bundle.js', 'components/index.d.ts', 'components/Button/preview.html', 'components/Button/README.md', 'components/Hero/preview.html', 'assets/Logos/a.svg', 'assets/Logos/b.svg', 'assets/Logos/README.md', 'assets/loose.png', 'api/components/Gone.md'],
  text: {
    'Voice.md': '# Voice and tone\n\nPlain words.\n',
    'components/bundle.js': '/* @ds-bundle: {"format":4,"namespace":"Ember","components":[{"name":"Button"}]} */\nwindow.Ember={};',
    'components/index.d.ts':
      "/** An action. */\nexport interface ButtonProps {\n  /** What it says. */\n  label: string;\n  /** @default 'primary' */\n  variant?: 'primary' | 'ghost';\n  onClick?: (e: { x: number; y: number }) => void;\n}\nexport type IconName = 'plus' | 'minus';\n",
    'components/Button/preview.html': '<!-- @dsCard group="Actions" height=88 -->\n<div></div>',
    'components/Button/README.md': '# Button\n\nThe one action of a view. Labels are verbs, never "OK", and one per view at most.\n',
    'components/Hero/preview.html': '<!-- @dsCard page subtitle="Home" -->\n<div></div>',
    'assets/Logos/README.md': '# Logos\n\nThe mark in ink on paper. Never recolour it.\n',
  },
};
const gen = dsGenerated(sources);
const md = gen.files['api/tokens.md'];

describe('dsGenerated', () => {
  it('writes manifest.json v3 from the index and the files', () => {
    const m = JSON.parse(gen.files['manifest.json']);
    expect(m).toMatchObject({ manifestVersion: 3, name: 'Ember', namespace: 'Ember', libraries: [] });
    expect(m.components).toEqual([
      { name: 'Button', group: 'Actions', summary: 'The one action of a view.' },
      { name: 'Hero', page: true },
    ]);
    expect(m.lastChange.via).toBe('CI · acme/web@8dc01b2');
    expect(m.assetGroups).toEqual([{ name: 'Logos', tile: 'l', order: ['b.svg', 'a.svg'] }, { name: 'Other' }]);
    expect(m.sections).toEqual({ 'Voice.md': 'Voice and tone' });
  });

  it('writes a card per component with its props, and none for a component that is gone', () => {
    const card = gen.files['api/components/Button.md'];
    expect(card).toContain('# Button\n\nThe one action of a view.');
    expect(card).toContain('`Ember.Button` · Actions');
    expect(card).toContain('container.appendChild(Ember.Button({ label: "…" }));');
    expect(card).toContain('## Props (ButtonProps)');
    expect(card).toContain("| `label` * | `string` | What it says. |");
    expect(card).toContain("| `variant` | `'primary' \\| 'ghost'` | default `'primary'` |");
    expect(card).toContain('`onClick`');
    expect(gen.files['api/components/Hero.md']).toContain('showcase page');
    expect(gen.files['api/components/Gone.md']).toBeUndefined();
  });

  it('uses JSX when the system loads React', () => {
    const r = dsGenerated({ ...sources, index: { ...index, libraries: [{ name: 'react', version: '18.3.1' }] } });
    expect(r.files['api/components/Button.md']).toContain('<Ember.Button label="…" />');
  });

  it('writes asset cards in the index order, loose files under Other, and the icons card', () => {
    const logos = gen.files['api/assets/Logos.md'];
    expect(logos.indexOf('assets/Logos/b.svg')).toBeLessThan(logos.indexOf('assets/Logos/a.svg'));
    expect(logos).toContain('Never recolour it.');
    expect(gen.files['api/assets/Other.md']).toContain('`assets/loose.png`');
    expect(gen.files['api/icons.md']).toContain('`minus`, `plus`');
  });

  it('writes the README appendix: consuming, then an index of every card', () => {
    const g = gen.guide;
    expect(g).toContain('## Consuming this system (generated — do not edit)');
    expect(g).toContain('`components/bundle.js` defines `window.Ember` (1 component)');
    expect(g).toContain('- **Standalone page:**');
    expect(g).toContain('- **Design canvas:**');
    expect(g).toContain('**Two rules.**');
    expect(g).toMatch(/\| `Acme Sans` \| files `fonts\/AcmeSans\.ttc`/);
    const i = g.indexOf('## Index (generated — do not edit)');
    expect(i).toBeGreaterThan(g.indexOf('**Two rules.**'));
    expect(g.slice(i)).toContain('- `api/tokens.md`');
    expect(g.slice(i)).toContain('- `api/assets/Logos.md`: 2 files; The mark in ink on paper.');
    expect(g.slice(i)).toContain('- `Voice.md`: Voice and tone');
    expect(g.slice(i)).toContain('- **Actions**: `Button`: The one action of a view');
    expect(g.indexOf('`Voice.md`')).toBeLessThan(g.indexOf('**Components**'));
  });
});

describe('readProps', () => {
  it('reads a component file before index.d.ts, extends and the doc comment', () => {
    const r = readProps('Card', 'export interface CardProps extends BoxProps { title: string }', 'export interface CardProps { other: number }');
    expect(r).toEqual({ props: [{ name: 'title', type: 'string', required: true }], extends: ['BoxProps'] });
    expect(readProps('Tag', 'export type TagProps = { tone?: "a" | "b"; };')?.props).toEqual([{ name: 'tone', type: '"a" | "b"', required: false }]);
    expect(readProps('Nope', 'export interface X {}')).toBeNull();
  });

  it('takes the first sentence as a summary', () => {
    expect(firstSentence('# T\n\nOne thing. Two things.')).toBe('One thing.');
  });
});

describe('tokensCard', () => {
  it('tells how themes are picked', () => {
    expect(md).toContain('data-theme="<id>"');
  });

  it('writes a colour with its variable and fallback, and sets ramps and states apart', () => {
    expect(md).toContain('`var(--ink, #111111)`');
    expect(md).toContain('Interaction states:');
    expect(md).toContain('Ramp `gray`, variables `--gray-<step>`:\n- 100 `#f4f4f4`, 500 `#888888`, 900 `#222222`');
    expect(md).not.toMatch(/\| `gray-100`/);
  });

  it('lists families and the type styles with italic and letter spacing', () => {
    expect(md).toContain('`var(--font-sans)`');
    expect(md).toMatch(/\| `quote` \| `\.quote` \| `sans` \| `20px` \| 1.4 \| {2}\| yes \| 0.02em/);
    const opsz = resolveTokens({ type: { groups: [{ name: 'T', styles: [{ name: 'big', fontSize: '64px', opticalSize: 72 }] }] } });
    expect(tokensCard(opsz)).toMatch(/\| `big` .*\| 72 \|/);
  });

  it('keeps a .ttc as a file and says browsers will not load it', () => {
    expect(tokens.fonts[0].file).toBe('fonts/AcmeSans.ttc');
    expect(gen.guide).toContain('a .ttc collection is kept as a file');
  });

  it('lists a ramp once when the themes agree, per theme when they differ', () => {
    const dark = resolveTokens({
      color: {
        themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }],
        tokens: [
          { name: 'sand-100', value: { light: '#f6efe3', dark: '#2a241a' } },
          { name: 'sand-300', value: { light: '#e3d2b4', dark: '#4a3f2a' } },
          { name: 'sand-500', value: { light: '#b99a63', dark: '#8a7340' } },
        ],
      },
    });
    const g = tokensCard(dark);
    expect(g).toContain('- Dark: 100 `#2a241a`, 300 `#4a3f2a`, 500 `#8a7340`');
    expect(md).not.toContain('- Light: 100 `#f4f4f4`');
  });
});

describe('withConsumingGuide', () => {
  it('appends once, then replaces in place', () => {
    const a = withConsumingGuide('# Ember\n\nBrand book.\n', 'G1');
    expect(a).toBe('# Ember\n\nBrand book.\n\nG1\n');
    const g = gen.guide;
    const once = withConsumingGuide(a, g);
    expect(withConsumingGuide(once, g)).toBe(once);
    const changed = withConsumingGuide(once, dsGenerated({ ...sources, tokens: resolveTokens({ color: { tokens: [{ name: 'ink', value: '#000000' }] } }) }).guide);
    expect(changed.match(/Consuming this system/g)).toHaveLength(1);
    expect(changed.startsWith('# Ember\n\nBrand book.')).toBe(true);
  });

  it('is not fooled by a marker quoted above the appendix', () => {
    const quoted = '# Ember\n\nUse `<!-- consuming-this-system:begin -->` to mark it.\n';
    const g = gen.guide;
    const once = withConsumingGuide(quoted, g);
    const again = withConsumingGuide(once, g);
    expect(again).toBe(once);
    expect(again.startsWith(quoted)).toBe(true);
  });
});

describe('withoutConsumingGuide', () => {
  it('drops the appendix and says it was there; a README without one comes back as it was', () => {
    const readme = withConsumingGuide('# Ember\n\nBrand book.\n', gen.guide);
    const r = withoutConsumingGuide(readme);
    expect(r.had).toBe(true);
    expect(r.text).toBe('# Ember\n\nBrand book.\n');
    expect(withoutConsumingGuide('# Ember\n')).toEqual({ text: '# Ember\n', had: false });
  });
});

describe('hasDocStyles', () => {
  it('is true only for a system with doc text styles', () => {
    expect(hasDocStyles(tokens)).toBe(false);
    const t = resolveTokens({ type: { groups: [{ name: 'Doc', styles: [{ name: 'doc-body', fontSize: '16px' }] }] } });
    expect(hasDocStyles(t)).toBe(true);
  });
});
