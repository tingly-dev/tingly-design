/**
 * Scroll as the clock held to Chrome (`.design/scroll-long-page.md`): a scene with `data-scroll`, a pinned
 * element (`data-pin`) and an anchored parallax layer (`data-depth`). The real `sceneAnim.ts` plays it in
 * headless Chromium; at sampled moments every element's computed translate must match `sampleScene` given
 * the boxes the page measured, a pinned element must hold its place on screen over its span, and the
 * world must have scrolled. Skipped without a Chrome, as agreement.test.ts.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planScene, sampleScene, type Box, type SceneElement } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('screen agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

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

const DURATION = 11400;
const scene = () => `
<div class="host" style="position:relative;width:1280px;height:720px;overflow:hidden">
<section id="s" data-scroll="3000px 720px 200" data-duration="11.4s" style="position:relative;width:1280px;height:720px;font:32px/1.2 sans-serif;background:#f5f3ee">
  <div id="world" style="position:absolute;left:100px;top:900px;width:200px;height:100px;background:#444"></div>
  <div id="pinned" data-pin="2s 6s" style="position:absolute;left:400px;top:300px;width:240px;height:160px;background:#d97757" data-in="fade 300ms @0.2s"></div>
  <div id="layer" data-depth="0.5" style="position:absolute;left:800px;top:1500px;width:200px;height:200px;background:#7fa4f2"></div>
  <div id="fixed" data-screen style="position:absolute;left:20px;top:20px;width:60px;height:60px;background:#222"></div>
</section></div>`;

const TIMES = [0, 500, 1000, 2000, 3000, 4500, 6000, 7000, 9000, 11400];
interface Read {
  x: number;
  y: number;
  scale: number;
  rotate: number;
  rect: [number, number, number, number];
}

let browser: Browser | undefined;
let bundle = '';
let reads: { elements: SceneElement[]; boxes: (Box | null)[]; reads: Read[][] };

async function play(page: Page, html: string) {
  await page.setContent(`<!doctype html><html><body style="margin:0">${html}</body></html>`);
  await page.addScriptTag({ content: bundle });
  return page.evaluate(
    ({ times, duration }) => {
      type SA = typeof import('../src/sceneAnim');
      const { animateScene, layoutBox, sceneElementsOf } = (window as unknown as { SceneAnim: SA }).SceneAnim;
      const section = document.getElementById('s')!;
      const host = section.parentElement!.getBoundingClientRect();
      const els = [section, ...Array.from(section.querySelectorAll('*'))];
      const elements = sceneElementsOf(els);
      const boxes = els.map((e) => layoutBox(e, section));
      const anim = animateScene(els, 0, duration);
      const read = (): Read[] =>
        els.map((el) => {
          const cs = getComputedStyle(el);
          const t = cs.translate === 'none' ? ['0', '0'] : cs.translate.split(' ');
          const r = el.getBoundingClientRect();
          return {
            x: parseFloat(t[0]),
            y: parseFloat(t[1] ?? '0'),
            scale: cs.scale === 'none' ? 1 : parseFloat(cs.scale),
            rotate: cs.rotate === 'none' ? 0 : parseFloat(cs.rotate),
            rect: [r.left - host.left, r.top - host.top, r.width, r.height] as [number, number, number, number],
          };
        });
      const reads = times.map((t) => {
        anim.setTime(t);
        return read();
      });
      anim.clear();
      return { elements, boxes, reads };
    },
    { times: TIMES, duration: DURATION },
  );
}

beforeAll(async () => {
  if (!chrome) return;
  const built = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/sceneAnim.ts', import.meta.url))],
    bundle: true,
    format: 'iife',
    globalName: 'SceneAnim',
    target: 'es2020',
    write: false,
    logLevel: 'warning',
  });
  bundle = built.outputFiles[0].text;
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  reads = await play(page, scene());
}, 60_000);

afterAll(async () => {
  await browser?.close();
});


describe.skipIf(!chrome)('chrome agrees with the sampler on a scrolled scene', () => {
  const near = (what: string, got: number, want: number, eps: number) => {
    if (Math.abs(got - want) > eps) throw new Error(`${what}: Chrome ${got}, want ${want}`);
  };
  it('plans without issues', () => {
    expect(planScene(reads.elements, DURATION).issues).toEqual([]);
  });
  it('at every sampled moment, the values the sampler gives', () => {
    const { elements, boxes } = reads;
    const plan = planScene(elements, DURATION);
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, elements.length, t, undefined, { box: (i) => boxes[i] ?? null });
      want.forEach((v, i) => {
        const g = reads.reads[k][i];
        const at = `t=${t} #${elements[i].attrs.id ?? i}`;
        near(`${at} x`, g.x, v.x, 0.5);
        near(`${at} y`, g.y, v.y, 0.5);
      });
    });
  });
  it('scrolls the world, holds the pin and the screen element, drifts the layer at half speed', () => {
    const at = (id: string, k: number) => reads.reads[k][reads.elements.findIndex((e) => e.attrs.id === id)].rect;
    const kOf = (t: number) => TIMES.indexOf(t);
    expect(at('world', kOf(0))[1]).toBeCloseTo(900, 0);
    expect(at('world', kOf(11400))[1]).toBeCloseTo(900 - 2280, 0);
    for (const t of [2000, 3000, 4500, 6000]) near(`pinned held at ${t}`, at('pinned', kOf(t))[1], at('pinned', kOf(2000))[1], 0.75);
    near('pinned rides the world before', at('pinned', kOf(1000))[1], 300 - 200, 0.75);
    for (const t of [0, 4500, 11400]) near(`fixed at ${t}`, at('fixed', kOf(t))[1], 20, 0.75);
    // anchored at 1500 - 360 = 1140 px of scroll = 5.7 s: there it sits on its layout place, away from it by half the scroll
    near('layer 1 s on', at('layer', kOf(6000))[1] - at('layer', kOf(7000))[1], 100, 1);
  });
});
