/**
 * Beat references held to Chrome (`.design/motion-beats.md`): entrances and key tracks that say `@beat:N`,
 * `@bar:N` and `@section:name` against the piece's grid. The real `sceneAnim.ts` plays the scene in headless
 * Chromium given the grid; at sampled moments every element's computed values must match `sampleScene` planned
 * with the same grid. Skipped without a Chrome, as agreement.test.ts.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planScene, sampleScene, sceneGridOf, type SceneElement } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('beats agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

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

const DURATION = 6000;
const GRID = sceneGridOf({ bpm: 120, beats: Array.from({ length: 16 }, (_, i) => i * 500), downbeats: [0, 2000, 4000, 6000], sections: [{ name: 'chorus', at: 3000 }], start: 0.25 }, 0)!;
const SCENE = `
<div style="position:relative;width:1280px;height:720px;overflow:hidden">
<section id="s" style="position:relative;width:1280px;height:720px;background:#f5f3ee;overflow:visible">
  <div id="a" style="position:absolute;left:100px;top:100px;width:100px;height:100px;background:#d97757" data-in="rise 600ms @beat:3"></div>
  <div id="b" style="position:absolute;left:300px;top:100px;width:100px;height:100px;background:#1f1e1c" data-in="fade 400ms @bar:2+100ms"></div>
  <div id="c" style="position:absolute;left:500px;top:100px;width:100px;height:100px;background:#16a34a" data-keys="opacity: 0@section:chorus 1@section:chorus+700ms"></div>
</section></div>`;
const TIMES = [0, 300, 900, 1250, 1600, 1900, 2350, 2600, 3200, 3500, 3800, 4200, 5000];

let browser: Browser | undefined;
let result: { elements: SceneElement[]; reads: { opacity: number; y: number }[][] };

beforeAll(async () => {
  if (!chrome) return;
  const bundle = await esbuild.build({ entryPoints: [fileURLToPath(new URL('../src/sceneAnim.ts', import.meta.url))], bundle: true, format: 'iife', globalName: 'SceneAnim', target: 'es2020', write: false, logLevel: 'warning' });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0">${SCENE}</body></html>`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  result = await page.evaluate(
    ({ times, duration, grid }) => {
      type SA = typeof import('../src/sceneAnim');
      const { animateScene, sceneElementsOf } = (window as unknown as { SceneAnim: SA }).SceneAnim;
      const section = document.getElementById('s')!;
      const els = [section, ...Array.from(section.querySelectorAll('*'))];
      const elements = sceneElementsOf(els);
      const anim = animateScene(els, 0, duration, grid);
      const reads = times.map((t) => {
        anim.setTime(t);
        return els.map((el) => {
          const cs = getComputedStyle(el);
          const tr = cs.translate === 'none' ? ['0', '0'] : cs.translate.split(' ');
          return { opacity: Number(cs.opacity), y: parseFloat(tr[1] ?? '0') };
        });
      });
      anim.clear();
      return { elements, reads };
    },
    { times: TIMES, duration: DURATION, grid: GRID },
  );
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('chrome agrees with the sampler on beat references', () => {
  it('plans without issues, on the beats the grid names', () => {
    const plan = planScene(result.elements, DURATION, GRID);
    expect(plan.issues).toEqual([]);
    const at = (id: string) => plan.plans.find((p) => p.index === result.elements.findIndex((e) => e.attrs.id === id))!.delay;
    // the clip starts at 0.25 s: beat 3 is at 1000 + 250, bar 2 at 2000 + 250 + 100
    expect(at('a')).toBe(1250);
    expect(at('b')).toBe(2350);
  });
  it('at every sampled moment', () => {
    const plan = planScene(result.elements, DURATION, GRID);
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, result.elements.length, t);
      want.forEach((v, i) => {
        const g = result.reads[k][i];
        const at = `t=${t} #${result.elements[i].attrs.id ?? i}`;
        expect(Math.abs(g.opacity - v.opacity), `${at} opacity: Chrome ${g.opacity}, sampler ${v.opacity}`).toBeLessThan(0.005);
        expect(Math.abs(g.y - v.y), `${at} y: Chrome ${g.y}, sampler ${v.y}`).toBeLessThan(0.5);
      });
    });
  });
});
