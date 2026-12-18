/**
 * The screen layer held to Chrome (`.design/motion-stack.md` §11.7): children of the section with
 * `data-screen` stay where they stand on screen while `data-camera` (and the section's own keys)
 * move the world. The real `sceneAnim.ts` plays the scene in headless Chromium twice, with and
 * without the camera; at sampled moments every element's computed translate, scale and rotation
 * must match `sampleScene` given the boxes the page measured, and every screen element's box on
 * screen must be the one it has with no camera at all, while a world element's is not. Skipped
 * without a Chrome, as agreement.test.ts.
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

const DURATION = 4000;
const CAMERA = 'data-camera="all, #card 2.2 900ms @0.4s gentle, all 0.7 900ms @2s smooth" data-keys="rotate: 0@2s 6@3.2s"';
const scene = (section: string) => `
<div class="host" style="position:relative;width:1280px;height:720px;overflow:hidden">
<section id="s" ${section} style="position:relative;width:1280px;height:720px;font:32px/1.2 sans-serif;background:#f5f3ee">
  <div id="card" style="position:absolute;left:820px;top:380px;width:240px;height:160px;background:#d97757;border-radius:10px" data-in="pop 500ms @0.2s"></div>
  <div id="grain" data-screen style="position:absolute;inset:0;background:rgba(0,0,0,0.04)"></div>
  <p id="hud" data-screen style="position:absolute;left:40px;top:30px;margin:0" data-in="rise 500ms @1s" data-keys="x: 0@1.5s 120@3s; scale: 1@1.5s 1.4@3s; rotate: 0@1.5s 10@3s">Live</p>
  <div id="glow" data-screen style="position:absolute;left:900px;top:-100px;width:500px;height:500px;border-radius:250px;background:#ffd9b0" data-out="fade 400ms @3.4s"></div>
  <svg id="mark" data-screen width="80" height="60" viewBox="0 0 80 60" style="position:absolute;left:1120px;top:600px"><rect width="80" height="60" fill="#333"/></svg>
</section></div>`;

const TIMES = [0, 300, 650, 900, 1250, 1500, 1800, 2200, 2500, 2900, 3300, 3700];
const SCREEN = ['grain', 'hud', 'glow', 'mark'];

interface Read {
  x: number;
  y: number;
  scale: number;
  rotate: number;
  rect: [number, number, number, number];
}

let browser: Browser | undefined;
let bundle = '';
let withCam: { elements: SceneElement[]; boxes: (Box | null)[]; reads: Read[][] };
let noCam: typeof withCam;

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
  withCam = await play(page, scene(CAMERA));
  noCam = await play(page, scene(''));
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('chrome agrees with the sampler on the screen layer', () => {
  const near = (what: string, got: number, want: number, eps: number) => {
    if (Math.abs(got - want) > eps) throw new Error(`${what}: Chrome ${got}, want ${want}`);
  };

  it('plans without issues', () => {
    expect(planScene(withCam.elements, DURATION).issues).toEqual([]);
  });

  it('at every sampled moment, the values the sampler gives', () => {
    const { elements, boxes } = withCam;
    const plan = planScene(elements, DURATION);
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, elements.length, t, undefined, { box: (i) => boxes[i] ?? null });
      want.forEach((v, i) => {
        const g = withCam.reads[k][i];
        const at = `t=${t} #${elements[i].attrs.id ?? i}`;
        near(`${at} x`, g.x, v.x, 0.5);
        near(`${at} y`, g.y, v.y, 0.5);
        near(`${at} scale`, g.scale, v.scale, 0.005);
        near(`${at} rotate`, g.rotate, v.rotate, 0.05);
      });
    });
  });

  it('keeps screen elements where they stand without the camera, and moves the world', () => {
    const { elements } = withCam;
    let moved = 0;
    TIMES.forEach((t, k) => {
      elements.forEach((e, i) => {
        const a = withCam.reads[k][i].rect;
        const b = noCam.reads[k][i].rect;
        const id = e.attrs.id ?? '';
        if (SCREEN.includes(id)) a.forEach((v, j) => near(`t=${t} #${id} rect[${j}]`, v, b[j], 0.75));
        else if (id === 'card' && Math.abs(a[0] - b[0]) > 5) moved++;
      });
    });
    expect(moved).toBeGreaterThan(5);
  });
});
