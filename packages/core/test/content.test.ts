import { describe, expect, it } from 'vitest';
import { contentTable, contentRow, dropContentValue, setContentValue, parseDc } from '../src';

const board = (props: string, body: string, script = 'class Component extends DCLogic { renderVals() { return { ...this.props }; } }') =>
  `<x-dc>${body}</x-dc><script type="text/x-dc" data-dc-script data-props='${props}'>${script}</script>`;

const canvas = (boards: string[]) =>
  JSON.stringify({ title: 'c', order: boards, boards: Object.fromEntries(boards.map((f, i) => [f, { x: i * 1000, y: 0, w: 800, h: 600, title: f.replace(/\.dc\.html$/, '') }])), notes: {} });

const PRICING = board(
  '{"accent":{"editor":"color","default":"#2f6fed"},"heading":{"default":"Choose a plan"},"plans":{"default":[{"name":"Solo"}]},"footnote":{"default":"x"},"yearly":{"editor":"boolean","default":false},"$preview":{"width":800,"height":600}}',
  '<div style="color:{{accent}}"><h2>{{heading}}</h2><sc-for list="{{plans}}" as="plan"><p>{{plan.name}} {{$index}}</p></sc-for><p>{{titel}}</p><b style="border-color:{{accent}}">{{ true }}</b></div>',
  'class Component extends DCLogic { renderVals() { return { ...this.props, on: this.props.yearly }; } }',
);

describe('the content table: template values', () => {
  const files = { 'canvas.json': canvas(['Pricing.dc.html']), 'Pricing.dc.html': PRICING };

  it('lists every declared value of every artboard, with where it is used', () => {
    const { rows } = contentTable('design', files);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(rows.filter((r) => r.type === 'prop').map((r) => r.name)).toEqual(['accent', 'heading', 'plans', 'footnote', 'yearly', 'titel']);
    expect(byName.accent.id).toBe('prop:Pricing.dc.html#accent');
    expect(byName.accent.value).toBe('#2f6fed');
    expect(byName.accent.title).toBe('Pricing');
    expect(byName.accent.refs.map((r) => r.how)).toEqual(['hole', 'hole']);
    expect(byName.plans.refs.map((r) => r.how)).toEqual(['list']);
    expect(byName.yearly.refs.map((r) => r.how)).toEqual(['script']);
    // a hole's element is the one it is drawn in
    const doc = parseDc(PRICING);
    expect(doc.elements[byName.heading.refs[0].tid!].tag).toBe('h2');
    // no language columns until a work has language versions
    expect(byName.accent.locales).toBeUndefined();
  });

  it('reports a value used nowhere and a hole with no value', () => {
    const { rows, problems } = contentTable('design', files);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName.footnote.problems).toEqual(['unused']);
    expect(byName.accent.problems).toEqual([]);
    // loop variables, $index and literals are not values
    expect(rows.some((r) => r.name === 'plan' || r.name === '$index' || r.name === 'true')).toBe(false);
    // `titel` is not declared and nothing in the script could give it
    expect(byName.titel.problems).toEqual(['missing']);
    expect(byName.titel.spec).toBeUndefined();
    expect(byName.titel.refs).toHaveLength(1);
    expect(problems).toBe(2);
  });

  it('takes the holes the runtime found empty as missing, and does not guess when the script could fill them', () => {
    const spread = board('{"a":{"default":"x"}}', '<p>{{a}} {{b}}</p>', 'class Component extends DCLogic { renderVals() { return { ...this.props, ...this.state.data }; } }');
    const f = { 'canvas.json': canvas(['S.dc.html']), 'S.dc.html': spread };
    expect(contentTable('design', f).rows.find((r) => r.name === 'b')).toBeUndefined();
    const reported = contentTable('design', f, { missing: { 'S.dc.html': ['b', 'a'] } }).rows;
    expect(reported.find((r) => r.name === 'b')?.problems).toEqual(['missing']);
    // a declared value the script does not pass on draws blank too: it stays its row, marked missing
    expect(reported.find((r) => r.name === 'a')?.problems).toEqual(['missing']);
    // a name only the script returns is not reported statically
    const named = board('{}', '<p>{{total}}</p>', 'class Component extends DCLogic { renderVals() { return { total: 3 }; } }');
    expect(contentTable('design', { 'canvas.json': canvas(['N.dc.html']), 'N.dc.html': named }).rows).toEqual([]);
  });

  it('sets a value where it is declared, checking it against its editor', () => {
    const r = setContentValue('design', files, 'prop:Pricing.dc.html#accent', '#ff0000');
    expect(r.ok && r.file).toBe('Pricing.dc.html');
    expect(r.ok && contentRow(contentTable('design', { ...files, [r.file]: r.source }), 'prop:Pricing.dc.html#accent')?.value).toBe('#ff0000');
    expect(setContentValue('design', files, 'prop:Pricing.dc.html#yearly', 'yes')).toMatchObject({ ok: false, code: 'badValue' });
    expect(setContentValue('design', files, 'prop:Pricing.dc.html#nope', 1)).toMatchObject({ ok: false, code: 'noRow' });
    // a missing value is declared by setting it
    const d = setContentValue('design', files, 'prop:Pricing.dc.html#titel', 'Hi');
    expect(d.ok && parseDc(d.source).props.titel).toEqual({ default: 'Hi' });
    // an unused value is taken out of the declaration
    const drop = dropContentValue('design', files, 'prop:Pricing.dc.html#footnote');
    expect(drop.ok && Object.keys(parseDc(drop.source).props)).toEqual(['accent', 'heading', 'plans', 'yearly', '$preview']);
    // a locked artboard is left alone
    const locked = JSON.parse(files['canvas.json']);
    locked.boards['Pricing.dc.html'].locked = true;
    expect(setContentValue('design', { ...files, 'canvas.json': JSON.stringify(locked) }, 'prop:Pricing.dc.html#accent', '#000000')).toMatchObject({ ok: false, code: 'locked' });
  });
});

describe('the content table: embedded artboards in slides and motion', () => {
  const GLOW = board('{"tint":{"editor":"color","default":"#000000"},"speed":{"editor":"float","default":1}}', '<div style="background:{{tint}}">{{speed}}</div>');
  const slide = `<section style="width:1280px;height:720px"><h1>Hi</h1><x-embed src="uploads/c-Glow/Glow.dc.html" data-props='{"tint":"#ff0000","ghost":2}' style="width:400px;height:300px"></x-embed></section>`;
  const files = {
    'deck.json': JSON.stringify({ title: 'd', order: ['cover'] }),
    'slides/cover.html': slide,
    'uploads/c-Glow/Glow.dc.html': GLOW,
  };

  it('lists what each embed sets, over the artboard defaults, and names it may not set', () => {
    const { rows, problems } = contentTable('slides', files);
    expect(rows.map((r) => [r.id, r.value, r.overridden ?? false, r.problems])).toEqual([
      ['embed:slides/cover.html#0/tint', '#ff0000', true, []],
      ['embed:slides/cover.html#0/speed', 1, false, []],
      ['embed:slides/cover.html#0/ghost', 2, true, ['embed-unknown']],
    ]);
    expect(rows[0].page).toBe('cover');
    expect(rows[0].refs).toEqual([{ file: 'slides/cover.html', tid: 2, how: 'embed' }]);
    expect(problems).toBe(1);
  });

  it('sets, resets and drops an embed value in the embed', () => {
    const set = setContentValue('slides', files, 'embed:slides/cover.html#0/speed', 2.5);
    expect(set.ok && set.source).toContain(`data-props="{&quot;tint&quot;:&quot;#ff0000&quot;,&quot;ghost&quot;:2,&quot;speed&quot;:2.5}"`);
    const reset = setContentValue('slides', files, 'embed:slides/cover.html#0/tint', null);
    expect(reset.ok && contentRow(contentTable('slides', { ...files, [reset.file]: reset.source }), 'embed:slides/cover.html#0/tint')?.overridden).toBeFalsy();
    const drop = setContentValue('slides', files, 'embed:slides/cover.html#0/ghost', null);
    expect(drop.ok && contentTable('slides', { ...files, [drop.file]: drop.source }).problems).toBe(0);
  });

  it('reads the scenes of a motion piece the same way', () => {
    const m = {
      'motion.json': JSON.stringify({ title: 'm', order: ['one'], formats: { main: [1920, 1080] } }),
      'scenes/one.html': slide.replace('<section', '<section data-duration="3s"'),
      'uploads/c-Glow/Glow.dc.html': GLOW,
    };
    expect(contentTable('motion', m).rows.map((r) => r.id)[0]).toBe('embed:scenes/one.html#0/tint');
  });

  it('has nothing for the kinds without template values', () => {
    expect(contentTable('docs', { 'doc.json': '{}' }).rows).toEqual([]);
  });
});
