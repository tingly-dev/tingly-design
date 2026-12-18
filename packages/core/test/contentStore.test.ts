import { describe, expect, it } from 'vitest';
import { TEMPLATES, templateFiles } from '../src/templates';
import {
  CONTENT_FILE,
  adoptContent,
  contentTable,
  contentValues,
  fillContent,
  parseContent,
  parseDc,
  renameContentKey,
  resolveContentKey,
  setContentValue,
  dropContentValue,
  stringifyContent,
  isContentKey,
} from '../src';

const board = (props: string, body: string, script = 'class Component extends DCLogic { renderVals() { return { ...this.props }; } }') =>
  `<x-dc>${body}</x-dc><script type="text/x-dc" data-dc-script data-props='${props}'>${script}</script>`;
const canvas = (boards: string[]) =>
  JSON.stringify({ title: 'c', order: boards, boards: Object.fromEntries(boards.map((f, i) => [f, { x: i * 1000, y: 0, w: 800, h: 600, title: f.replace(/\.dc\.html$/, '') }])), notes: {} });

const PRICING = board(
  '{"accent":{"editor":"color","default":"#2f6fed"},"heading":{"default":"Choose a plan"},"$preview":{"width":800,"height":600}}',
  '<div style="color:{{accent}}"><h1>Pricing</h1><h2>{{heading}}</h2><p>Pay <b>monthly</b> or yearly</p><img src="uploads/a.png" alt="A chart"><sc-for list="{{plans}}" as="p"><span>{{p.name}}</span></sc-for></div>',
);

describe('content.json: the file and its one rule', () => {
  it('reads a missing or broken file as empty, and writes keys sorted, one language per line', () => {
    expect(parseContent(undefined)).toEqual({ v: 1, source: 'en', locales: ['en'], keys: {} });
    expect(parseContent('not json').keys).toEqual({});
    const doc = parseContent(JSON.stringify({ v: 1, source: 'zh', locales: ['zh'], keys: { 'b.x': { zh: '乙' }, 'a.x': { value: 1 } } }));
    const text = stringifyContent(doc);
    expect(text.indexOf('"a.x"')).toBeLessThan(text.indexOf('"b.x"'));
    expect(text).toContain('\n      "zh": "乙"\n');
    expect(text.endsWith('\n')).toBe(true);
  });

  it('resolves the language, else the value, else the source language', () => {
    const doc = parseContent(JSON.stringify({ v: 1, source: 'en', locales: ['en', 'ja'], keys: { t: { en: 'Hi', ja: 'やあ' }, c: { value: '#000' }, o: { en: 'Only' }, x: { value: 1, ja: 2 } } }));
    expect(resolveContentKey(doc, 't')).toBe('Hi');
    expect(resolveContentKey(doc, 't', 'ja')).toBe('やあ');
    expect(resolveContentKey(doc, 'c', 'ja')).toBe('#000');
    expect(resolveContentKey(doc, 'o', 'ja')).toBe('Only');
    expect(resolveContentKey(doc, 'x', 'ja')).toBe(2);
    expect(resolveContentKey(doc, 'nope')).toBeUndefined();
    expect(contentValues(doc, 'ja')).toEqual({ t: 'やあ', c: '#000', o: 'Only', x: 2 });
  });

  it('knows what a key looks like', () => {
    expect(isContentKey('cover.title')).toBe(true);
    expect(isContentKey('pricing.plan-2.name')).toBe(true);
    expect(isContentKey('Cover Title')).toBe(false);
    expect(isContentKey('.x')).toBe(false);
  });

  it('fills a page for a plain HTML reader: bound text and attributes, nothing else', () => {
    const src = '<section><h1 data-t="s.title"></h1><img data-t-alt="s.alt" src="a.png"><p>Literal</p><h2 data-t="s.gone">kept</h2></section>';
    const out = fillContent(src, { 's.title': 'Ship <b>faster</b>', 's.alt': 'A "chart"' });
    expect(out).toBe('<section><h1 data-t="s.title">Ship <b>faster</b></h1><img data-t-alt="s.alt" src="a.png" alt="A &quot;chart&quot;"><p>Literal</p><h2 data-t="s.gone">kept</h2></section>');
  });
});

describe('a single-language project is not touched', () => {
  it('has no content.json, its table is the one it always had, and nothing writes the file', () => {
    const files = { 'canvas.json': canvas(['Pricing.dc.html']), 'Pricing.dc.html': PRICING };
    const rows = contentTable('design', files).rows;
    expect(rows.every((r) => r.type === 'prop')).toBe(true);
    const set = setContentValue('design', files, 'prop:Pricing.dc.html#accent', '#ff0000');
    expect(set.ok && set.file).toBe('Pricing.dc.html');
  });
});

describe('nothing starts multilingual', () => {
  it('no starter template writes content.json or a key', () => {
    for (const def of TEMPLATES) {
      const files = templateFiles(def.id, { title: 'Sample', lang: 'en', t: (k: string) => k })!;
      expect(Object.keys(files)).not.toContain(CONTENT_FILE);
      expect(Object.values(files).some((s) => /\bdata-t(-[a-z-]+)?=|"key":/.test(s))).toBe(false);
    }
  });

  it('a page with no bound words is drawn as written', () => {
    const src = '<section><h1>Hello</h1></section>';
    expect(fillContent(src, { 'x.y': 'z' })).toBe(src);
  });
});

describe('content adopt: copy and values move into content.json, on demand', () => {
  const files = {
    'canvas.json': canvas(['Pricing.dc.html']),
    'Pricing.dc.html': PRICING,
  };

  it('gives literal text, picture text and declared values a key, and leaves holes and lists alone', () => {
    const r = adoptContent('design', files);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const page = r.files['Pricing.dc.html']!;
    const doc = parseContent(r.files[CONTENT_FILE]);
    expect(doc.source).toBe('en');
    expect(doc.keys).toEqual({
      'pricing.title': { en: 'Pricing' },
      'pricing.text': { en: 'Pay <b>monthly</b> or yearly' },
      'pricing.image.alt': { en: 'A chart' },
      'pricing.accent': { value: '#2f6fed' },
      'pricing.heading': { en: 'Choose a plan' },
    });
    expect(page).toContain('<h1 data-t="pricing.title"></h1>');
    expect(page).toContain('<p data-t="pricing.text"></p>');
    expect(page).toContain('data-t-alt="pricing.image.alt"');
    expect(page).not.toContain('alt="A chart"');
    // a hole and a list row stay as they are
    expect(page).toContain('<h2>{{heading}}</h2>');
    expect(page).toContain('<span>{{p.name}}</span>');
    const props = parseDc(page).props;
    expect(props.accent).toEqual({ editor: 'color', key: 'pricing.accent' });
    expect(props.heading).toEqual({ key: 'pricing.heading' });
    expect(props.$preview).toEqual({ width: 800, height: 600 });
  });

  it('draws the same words afterwards: the table reads them from content.json', () => {
    const r = adoptContent('design', files);
    if (!r.ok) throw new Error();
    const after = { ...files, ...r.files };
    const rows = contentTable('design', after).rows;
    const byId = Object.fromEntries(rows.map((x) => [x.id, x]));
    expect(byId['key:pricing.title'].value).toBe('Pricing');
    expect(byId['key:pricing.accent'].value).toBe('#2f6fed');
    expect(byId['key:pricing.accent'].spec?.editor).toBe('color');
    expect(byId['key:pricing.title'].refs).toEqual([{ file: 'Pricing.dc.html', tid: 1, how: 'text' }]);
    // only the list nothing declares is left as it was (and still missing)
    expect(rows.filter((x) => x.type === 'prop').map((x) => [x.id, x.problems])).toEqual([['prop:Pricing.dc.html#plans', ['missing']]]);
    expect(contentTable('design', after).problems).toBe(1);
  });

  it('is idempotent: a second adopt only takes what the first left', () => {
    const r = adoptContent('design', files);
    if (!r.ok) throw new Error();
    const again = adoptContent('design', { ...files, ...r.files });
    expect(again.ok && Object.keys(again.files)).toEqual([]);
  });

  it('names a source language from the words when none is given, or takes the one given', () => {
    const zh = { 'canvas.json': canvas(['A.dc.html']), 'A.dc.html': board('{}', '<div><h1>价格</h1></div>') };
    const r = adoptContent('design', zh);
    expect(r.ok && parseContent(r.files[CONTENT_FILE]).source).toBe('zh');
    const given = adoptContent('design', zh, { source: 'ja' });
    expect(given.ok && parseContent(given.files[CONTENT_FILE]).keys['a.title']).toEqual({ ja: '价格' });
  });

  it('takes a deck: slide text and the values an embed sets', () => {
    const glow = board('{"tint":{"editor":"color","default":"#000000"}}', '<div style="background:{{tint}}"></div>');
    const deck = {
      'deck.json': JSON.stringify({ title: 'd', order: ['cover'] }),
      'slides/cover.html': `<section style="width:1920px;height:1080px"><h1 style="margin:0">Hello</h1><x-embed src="uploads/c-Glow/Glow.dc.html" data-props='{"tint":"#ff0000"}' style="width:400px;height:300px"></x-embed></section>`,
      'uploads/c-Glow/Glow.dc.html': glow,
    };
    const r = adoptContent('slides', deck);
    if (!r.ok) throw new Error();
    expect(parseContent(r.files[CONTENT_FILE]).keys).toEqual({ 'cover.title': { en: 'Hello' }, 'cover.glow.tint': { value: '#ff0000' } });
    expect(r.files['slides/cover.html']).toContain('<h1 style="margin:0" data-t="cover.title"></h1>');
    expect(r.files['slides/cover.html']).toContain('data-props="{&quot;tint&quot;:{&quot;key&quot;:&quot;cover.glow.tint&quot;}}"');
    // the imported copy is the canvas's, not this deck's: it is left alone
    expect(r.files['uploads/c-Glow/Glow.dc.html']).toBeUndefined();
    const rows = contentTable('slides', { ...deck, ...r.files }).rows;
    expect(rows.find((x) => x.id === 'key:cover.glow.tint')).toMatchObject({ value: '#ff0000', spec: { editor: 'color' } });
  });

  it('has nothing to take in a kind without pages of HTML', () => {
    expect(adoptContent('docs', { 'doc.json': '{}' })).toMatchObject({ ok: false, code: 'noContent' });
  });
});

describe('editing an adopted work', () => {
  const adopted = () => {
    const files = { 'canvas.json': canvas(['Pricing.dc.html']), 'Pricing.dc.html': PRICING };
    const r = adoptContent('design', files);
    if (!r.ok) throw new Error();
    return { ...files, ...r.files } as Record<string, string>;
  };

  it('sets a key in content.json only', () => {
    const files = adopted();
    const r = setContentValue('design', files, 'key:pricing.title', 'Plans');
    expect(r.ok && r.file).toBe(CONTENT_FILE);
    expect(r.ok && parseContent(r.source).keys['pricing.title']).toEqual({ en: 'Plans' });
    const c = setContentValue('design', files, 'key:pricing.accent', '#000000');
    expect(c.ok && parseContent(c.source).keys['pricing.accent']).toEqual({ value: '#000000' });
    expect(setContentValue('design', files, 'key:pricing.accent', 4)).toMatchObject({ ok: false, code: 'badValue' });
  });

  it('reports a key nothing has and a key nothing uses, and fixes both', () => {
    const files = adopted();
    files['Pricing.dc.html'] = files['Pricing.dc.html'].replace('data-t="pricing.title"', 'data-t="pricing.titel"');
    const t = contentTable('design', files);
    expect(t.rows.find((x) => x.id === 'key:pricing.titel')?.problems).toEqual(['missing']);
    expect(t.rows.find((x) => x.id === 'key:pricing.title')?.problems).toEqual(['unused']);
    const declared = setContentValue('design', files, 'key:pricing.titel', 'Plans');
    expect(declared.ok && parseContent(declared.source).keys['pricing.titel']).toEqual({ en: 'Plans' });
    const dropped = dropContentValue('design', files, 'key:pricing.title');
    expect(dropped.ok && parseContent(dropped.source).keys['pricing.title']).toBeUndefined();
  });

  it('renames a key in content.json and every page that uses it', () => {
    const files = adopted();
    const r = renameContentKey('design', files, 'pricing.accent', 'brand.accent');
    if (!r.ok) throw new Error(r.code);
    expect(Object.keys(r.files).sort()).toEqual(['Pricing.dc.html', CONTENT_FILE]);
    expect(parseContent(r.files[CONTENT_FILE]).keys['brand.accent']).toEqual({ value: '#2f6fed' });
    expect(parseDc(r.files['Pricing.dc.html']!).props.accent).toEqual({ editor: 'color', key: 'brand.accent' });
    const t = renameContentKey('design', files, 'pricing.title', 'pricing.headline');
    expect(t.ok && t.files['Pricing.dc.html']).toContain('data-t="pricing.headline"');
    expect(renameContentKey('design', files, 'pricing.title', 'pricing.text')).toMatchObject({ ok: false, code: 'keyTaken' });
    expect(renameContentKey('design', files, 'nope', 'x.y')).toMatchObject({ ok: false, code: 'noKey' });
    expect(renameContentKey('design', files, 'pricing.title', 'Bad Key')).toMatchObject({ ok: false, code: 'badKey' });
  });
});
