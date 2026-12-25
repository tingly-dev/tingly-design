/**
 * Masks and strokes held to Chrome (`.design/motion-primitives.md`): a `circle` key track (a circle clip-path
 * from 0 to the box's corners) and a `draw` key track (a stroke drawn along an SVG path). The real `sceneAnim.ts`
 * plays the scene in headless Chromium; at sampled moments the clip radius and the dash offset must match `sampleScene`. Skipped without a Chrome, as agreement.test.ts.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CIRCLE_K, planScene, sampleScene, type SceneElement } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('masks agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

function installed(): string[] {
  const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!dir || !existsSync(dir)) return [];
  const names = readdirSync(dir).filter((n) => /^chromium(_headless_shell)?-\d+$/.test(n));
  names.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]) || Number(b.includes('shell')) - Number(a.includes('shell')));
  return names.flatMap((n) => [join(dir, n, 'chrome-headless-shell-linux64', 'chrome-headless-shell'), join(dir, n, 'chrome-linux64', 'chrome'), join(dir, n, 'chrome-linux', 'chrome')]);
}

function safe<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const DURATION = 4000;
const SCENE = `
<div style="position:relative;width:1280px;height:720px;overflow:hidden">
<section id="s" style="position:relative;width:1280px;height:720px;background:#f5f3ee;overflow:visible">
  <div id="m" style="position:absolute;left:100px;top:100px;width:300px;height:200px;background:#d97757" data-keys="circle: 0@0.5s 100@2s ease-in-out"></div>
  <svg id="v" viewBox="0 0 200 100" style="position:absolute;left:500px;top:100px;width:400px;height:200px;fill:none;stroke:#1f1e1c;stroke-width:6" data-keys="draw: 0@0.2s 100@1.8s">
    <path d="M10 80 C 60 0, 140 0, 190 80"/>
  </svg>
</section></div>`;
const TIMES = [0, 300, 700, 1000, 1400, 1900, 2200, 3000];

let browser: Browser | undefined;
let result: { elements: SceneElement[]; reads: { circle: number | null; offset: number | null; length: string | null; dash: string }[][] };

beforeAll(async () => {
  if (!chrome) return;
  const bundle = await esbuild.build({ entryPoints: [fileURLToPath(new URL('../src/sceneAnim.ts', import.meta.url))], bundle: true, format: 'iife', globalName: 'SceneAnim', target: 'es2020', write: false, logLevel: 'warning' });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0">${SCENE}</body></html>`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  result = await page.evaluate(
    ({ times, duration }) => {
      type SA = typeof import('../src/sceneAnim');
      const { animateScene, sceneElementsOf } = (window as unknown as { SceneAnim: SA }).SceneAnim;
      const section = document.getElementById('s')!;
      const els = [section, ...Array.from(section.querySelectorAll('*'))];
      const elements = sceneElementsOf(els);
      const anim = animateScene(els, 0, duration);
      const path = document.querySelector('path')!;
      const reads = times.map((t) => {
        anim.setTime(t);
        return els.map((el) => {
          const cs = getComputedStyle(el);
          const c = /circle\(\s*([\d.]+)%/.exec(cs.clipPath);
          const off = el.id === 'v' ? parseFloat(getComputedStyle(path).strokeDashoffset) : NaN;
          return { circle: c ? Number(c[1]) : null, offset: Number.isFinite(off) ? off : null, length: path.getAttribute('pathLength'), dash: getComputedStyle(path).strokeDasharray };
        });
      });
      const during = reads[1][els.findIndex((e) => e.id === 'v')];
      anim.clear();
      return { elements, reads, restored: path.getAttribute('pathLength'), during };
    },
    { times: TIMES, duration: DURATION },
  );
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('chrome agrees with the sampler on masks and strokes', () => {
  it('plans without issues', () => {
    expect(planScene(result.elements, DURATION).issues).toEqual([]);
  });
  it('at every sampled moment', () => {
    const plan = planScene(result.elements, DURATION);
    const m = result.elements.findIndex((e) => e.attrs.id === 'm');
    const v = result.elements.findIndex((e) => e.attrs.id === 'v');
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, result.elements.length, t);
      // the circle mask: a radius in % of the box's diagonal / √2, key value 100 = the corners
      const c = result.reads[k][m].circle;
      expect(c, `t=${t} circle drawn`).not.toBeNull();
      expect(Math.abs(c! / CIRCLE_K - (want[m].circle ?? 0)), `t=${t} circle: Chrome ${c}, sampler ${want[m].circle}`).toBeLessThan(0.1);
      // the stroke: dashoffset is what is still undrawn of a path of length 100
      const o = result.reads[k][v].offset;
      expect(Math.abs(o! - (100 - (want[v].draw ?? 0))), `t=${t} dashoffset: Chrome ${o}, sampler ${want[v].draw}`).toBeLessThan(0.1);
    });
  });
  it('gives the path a length of 100 while it draws', () => {
    expect(result.reads[1][result.elements.findIndex((e) => e.attrs.id === 'v')].length).toBe('100');
  });
});
