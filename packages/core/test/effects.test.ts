import { describe, expect, it } from 'vitest';
import { effectsIndex, isEffectFile, searchEffects, withEffectMeta, parseEffectsIndex } from '../src';

const board = (extra = '') => `<!doctype html><html><head><title>Glow ring</title><meta name="description" content="A pulsing ring"><meta name="keywords" content="ring, glow"></head><body><x-dc><div></div></x-dc>
<script type="text/x-dc" data-dc-script data-props='{"c":{"editor":"color","default":"#fff"},"$time":{"loop":"4s","still":"1s"}}'>${extra}</script></body></html>`;
const recipe = JSON.stringify({ summary: 'lift items in', roles: [{ name: 'items', many: true }], params: { each: { type: 'ms', default: 80 } }, ops: [{ op: 'stagger', targets: '$items', each: '$each' }] });

describe('effects catalog', () => {
  const files = { 'effects/glow-ring.dc.html': board(), 'effects/bad.dc.html': board('setInterval(f, 1)'), 'effects/lift.recipe.json': recipe, 'effects/index.json': JSON.stringify({ v: 1, effects: { lift: { tags: ['list', 'enter'], source: 'mine', version: 2 } } }), 'scenes/a.html': '' };
  const list = effectsIndex(files);
  it('reads boards and recipes, with props, tags and problems', () => {
    expect(list.map((e) => e.name)).toEqual(['bad', 'glow-ring', 'lift']);
    const g = list.find((e) => e.name === 'glow-ring')!;
    expect(g).toMatchObject({ kind: 'artboard', description: 'A pulsing ring', tags: ['ring', 'glow'], props: [{ name: 'c', editor: 'color', default: '#fff' }], time: { loop: '4s', still: '1s' }, problems: [] });
    expect(list.find((e) => e.name === 'bad')!.problems.join()).toContain('time-timer');
    expect(list.find((e) => e.name === 'lift')).toMatchObject({ kind: 'recipe', tags: ['list', 'enter'], source: 'mine', version: 2, props: [{ name: 'each', editor: 'number', default: 80 }] });
  });
  it('searches by every word, name and tag first', () => {
    expect(searchEffects(list, 'glow').map((e) => e.name)).toEqual(['glow-ring', 'bad']);
    expect(searchEffects(list, 'enter list').map((e) => e.name)).toEqual(['lift']);
    expect(searchEffects(list, 'nothing here')).toEqual([]);
    expect(searchEffects(list, '')).toHaveLength(3);
  });
  it('knows its files and writes index rows', () => {
    expect(isEffectFile('effects/x.dc.html') && isEffectFile('effects/index.json') && !isEffectFile('scenes/a.html')).toBe(true);
    expect(parseEffectsIndex(withEffectMeta(undefined, 'x', { version: 1, source: 'p' })).effects.x).toEqual({ version: 1, source: 'p' });
  });
});
