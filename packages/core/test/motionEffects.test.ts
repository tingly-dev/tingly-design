/**
 * The example boards in the motion skill (`reference/effects.md`) are code agents copy, so each one is held
 * to the contract it teaches: it passes the canvas check (including the determinism lint), declares `$time`,
 * and draws the same values at the same moment however the moment is reached, with no NaN.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCanvas, declaresTime } from '../src';

const doc = readFileSync(resolve(__dirname, '../../../.claude/skills/motion/reference/effects.md'), 'utf8');
const examples = [...doc.matchAll(/^## \d+\. ([\w-]+)\n[\s\S]*?```html\n([\s\S]*?)\n```/gm)].map((m) => ({ name: m[1], src: m[2] }));

/** The component class from a board's script, with the props its data-props declare (defaults) and the given time. */
function component(src: string, time: number): { renderVals(): Record<string, unknown> } {
  const script = /<script type="text\/x-dc"[^>]*data-props='([^']*)'[^>]*>([\s\S]*?)<\/script>/.exec(src)!;
  const declared = JSON.parse(script[1]) as Record<string, { default?: unknown }>;
  const props: Record<string, unknown> = { time };
  for (const [k, v] of Object.entries(declared)) if (!k.startsWith('$') && v && typeof v === 'object' && 'default' in v) props[k] = v.default;
  const make = new Function('DCLogic', `${script[2]}\nreturn Component;`) as (base: unknown) => new (props: unknown) => { renderVals(): Record<string, unknown> };
  class DCLogic {
    props: unknown;
    constructor(p: unknown) {
      this.props = p;
    }
  }
  return new (make(DCLogic))(props);
}

describe('effect examples in the motion skill', () => {
  it('has twelve', () => {
    expect(examples.map((e) => e.name)).toEqual([
      'drifting-blobs', 'card-flip', 'isometric-tiles', 'ring-carousel', 'page-fold', 'extrude-text', 'seeded-particles', 'starfield-parallax', 'ripple-rings', 'ring-progress', 'perspective-floor', 'sine-waves',
    ]);
  });
  for (const e of examples) {
    describe(e.name, () => {
      it('passes the canvas check with no error or warning', () => {
        expect(declaresTime(e.src)).toBe(true);
        const issues = checkCanvas({ canvas: JSON.stringify({ v: 3, boards: { 'X.dc.html': { x: 0, y: 0, w: 1920, h: 1080 } }, order: ['X.dc.html'] }), boards: { 'X.dc.html': e.src } });
        expect(issues, JSON.stringify(issues)).toEqual([]);
      });
      it('draws the same values at the same time, in any order, with no NaN', () => {
        const at = (t: number) => JSON.stringify(component(e.src, t).renderVals());
        const first = [0, 500, 1234, 2000, 4999].map(at);
        const again = [4999, 2000, 1234, 500, 0].map(at).reverse();
        expect(again).toEqual(first);
        for (const s of first) expect(s).not.toMatch(/NaN|undefined|Infinity/);
        expect(new Set(first).size).toBeGreaterThan(1); // it moves
        expect(at(6000)).toBe(at(0)); // and the loop is seamless
      });
    });
  }
});
