import { describe, expect, it } from 'vitest';
import { checkCanvas, declaresTime, lintTimeSource } from '../src';

const rules = (s: string) => lintTimeSource(s).map((i) => i.rule);

describe('lintTimeSource', () => {
  it('flags clocks, timers, frames, unseeded random and CSS animation', () => {
    expect(rules('requestAnimationFrame(f)')).toEqual(['time-raf']);
    expect(rules('setInterval(f, 10)')).toEqual(['time-timer']);
    expect(rules('const t = Date.now()')).toEqual(['time-clock']);
    expect(rules('x = Math.random()')).toEqual(['time-random']);
    expect(rules('<div style="animation: spin 2s linear infinite">')).toEqual(['time-css-animation']);
    expect(rules('<div style="transition: opacity .3s">')).toEqual(['time-css-animation']);
    expect(rules('@keyframes a { from {} }')).toEqual(['time-css-animation']);
  });
  it('lets pure code, comments and transition: none through', () => {
    expect(rules('const t = (this.props.time ?? 0) / 1000; // not Date.now()\n/* Math.random() */')).toEqual([]);
    expect(rules('<div style="transition: none">')).toEqual([]);
    expect(rules('<!-- setInterval( -->')).toEqual([]);
  });
  it('reports the line', () => {
    expect(lintTimeSource('a\nb\nDate.now()')).toEqual([{ line: 3, rule: 'time-clock' }]);
  });
  it('is applied to $time boards only', () => {
    const board = (extra: string) =>
      `<!doctype html><html><head><script src="./support.js"></script></head><body><x-dc><div style="width:10px;height:10px"></div></x-dc><script type="text/x-dc" data-dc-script data-props='{${extra}"$time":{"loop":"2s"}}'>\nclass Component extends DCLogic { renderVals(){ return { t: Date.now() }; } }\n</script></body></html>`;
    expect(declaresTime(board(''))).toBe(true);
    const files = { canvas: JSON.stringify({ boards: { 'A.dc.html': { x: 0, y: 0, w: 10, h: 10 } }, order: ['A.dc.html'] }), boards: { 'A.dc.html': board('') } };
    expect(checkCanvas(files).filter((i) => i.rule === 'time-clock')).toHaveLength(1);
    const plain = board('').replace('"$time":{"loop":"2s"}', '"a":1');
    expect(checkCanvas({ ...files, boards: { 'A.dc.html': plain } }).filter((i) => i.rule === 'time-clock')).toHaveLength(0);
  });
});

import { checkProject } from '../src';
describe('motion embeds', () => {
  it('lints a hand-written data-seek embed in a scene', () => {
    const scene = `<section data-duration="3s"><x-embed data-seek style="width:10px"><script>setInterval(f, 5)</script></x-embed></section>`;
    const problems = checkProject('motion', { 'motion.json': JSON.stringify({ formats: { wide: { size: [1920, 1080] } }, order: ['a'] }), 'scenes/a.html': scene });
    expect(problems.some((p) => p.code === 'issue' && /setInterval/.test(p.message ?? ''))).toBe(true);
  });
});

describe('window.seek embeds', () => {
  it('may wait for a frame to present', () => {
    expect(rules('window.seek = function (t) { return new Promise(function (r) { requestAnimationFrame(r); }); };')).toEqual([]);
    expect(rules('function tick(){ requestAnimationFrame(tick); }')).toEqual(['time-raf']);
  });
});
