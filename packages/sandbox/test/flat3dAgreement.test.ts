/**
 * Flat 3D held to Chrome (`.design/motion-enhancement-2026-12.md` §4): `rotateX` / `rotateY` / `z` key
 * tracks and `data-depth` parallax layers, played by the real `sceneAnim.ts` in headless Chromium, must
 * match core's pure sampler. Depth layers are compared by their computed translate / scale (the same
 * channels the screen layer uses); rotations by the angle read back from the computed matrix3d.
 * The browser is found as in `agreement.test.ts`; without one the test is skipped and says so.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planScene, sampleScene, type Box, type SceneElement } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('flat-3d agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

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
<section id="s" data-persp="900px" data-camera="all, #card 2 900ms @0.4s gentle, all 0.8 900ms @2s smooth" style="position:relative;width:1280px;height:720px;font:32px/1.2 sans-serif;background:#f5f3ee">
  <div id="far" data-depth="0.3" style="position:absolute;left:100px;top:80px;width:200px;height:200px;background:#c7d7fb"></div>
  <div id="mid" data-depth="0.6" style="position:absolute;left:600px;top:300px;width:160px;height:160px;background:#a6c0f7"></div>
  <div id="near" data-depth="1.6" style="position:absolute;left:900px;top:420px;width:120px;height:120px;background:#7fa4f2"></div>
  <div id="card" style="position:absolute;left:560px;top:260px;width:240px;height:160px;background:#2f6fed" data-keys="rotateY: 0@0.3s 180@1.8s ease-in-out; z: 0@0 60@2s"></div>
  <div id="tilt" style="position:absolute;left:100px;top:420px;width:200px;height:120px;background:#16a34a" data-keys="rotateX: 0@0.5s -50@2.5s snappy"></div>
</section></div>`;

const TIMES = [0, 300, 650, 900, 1250, 1500, 1800, 2200, 2500, 2900, 3300, 3700];
const DEPTH = ['far', 'mid', 'near'];

interface Read {
  x: number;
  y: number;
  scale: number;
  ry: number;
  rx: number;
  z: number;
}

let browser: Browser | undefined;
let bundle = '';
let data: { elements: SceneElement[]; boxes: (Box | null)[]; reads: Read[][] };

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
  await page.setContent(`<!doctype html><html><body style="margin:0">${SCENE}</body></html>`);
  await page.addScriptTag({ content: bundle });
  data = await page.evaluate(
    ({ times, duration }) => {
      type SA = typeof import('../src/sceneAnim');
      const { animateScene, layoutBox, sceneElementsOf } = (window as unknown as { SceneAnim: SA }).SceneAnim;
      const section = document.getElementById('s')!;
      const els = [section, ...Array.from(section.querySelectorAll('*'))];
      const elements = sceneElementsOf(els);
      const boxes = els.map((e) => layoutBox(e, section));
      const anim = animateScene(els, 0, duration);
      const deg = (r: number) => (r * 180) / Math.PI;
      const read = () =>
        els.map((el) => {
          const cs = getComputedStyle(el);
          const t = cs.translate === 'none' ? ['0', '0'] : cs.translate.split(' ');
          const m = cs.transform === 'none' ? null : cs.transform.replace(/^matrix3d\(|^matrix\(|\)$/g, '').split(',').map(Number);
          const is3d = cs.transform.startsWith('matrix3d');
          return {
            x: parseFloat(t[0]),
            y: parseFloat(t[1] ?? '0'),
            scale: cs.scale === 'none' ? 1 : parseFloat(cs.scale),
            ry: m && is3d ? deg(Math.atan2(-m[2], m[0])) : 0,
            rx: m && is3d ? deg(Math.atan2(m[6], m[5])) : 0,
            z: m && is3d ? m[14] : 0,
          };
        });
      const reads = times.map((t) => {
        anim.setTime(t);
        return read();
      });
      const persp = getComputedStyle(section).perspective;
      anim.clear();
      return { elements, boxes, reads, persp } as never;
    },
    { times: TIMES, duration: DURATION },
  );
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('chrome agrees with the sampler on flat 3D', () => {
  const near = (what: string, got: number, want: number, eps: number) => {
    if (Math.abs(got - want) > eps) throw new Error(`${what}: Chrome ${got}, want ${want}`);
  };

  it('plans without issues', () => {
    expect(planScene(data.elements, DURATION).issues).toEqual([]);
  });

  it('matches parallax translate and scale at every moment', () => {
    const plan = planScene(data.elements, DURATION);
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, data.elements.length, t, undefined, { box: (i) => data.boxes[i] ?? null });
      data.elements.forEach((e, i) => {
        if (!DEPTH.includes(e.attrs.id ?? '')) return;
        const g = data.reads[k][i];
        const at = `t=${t} #${e.attrs.id}`;
        near(`${at} x`, g.x, want[i].x, 0.6);
        near(`${at} y`, g.y, want[i].y, 0.6);
        near(`${at} scale`, g.scale, want[i].scale, 0.005);
      });
    });
  });

  it('matches rotateX, rotateY and z', () => {
    const plan = planScene(data.elements, DURATION);
    let turned = 0;
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, data.elements.length, t, undefined, { box: (i) => data.boxes[i] ?? null });
      data.elements.forEach((e, i) => {
        const id = e.attrs.id;
        const g = data.reads[k][i];
        if (id === 'card') {
          near(`t=${t} ry`, g.ry, ((((want[i].rotateY ?? 0) + 180) % 360) + 360) % 360 - 180, 0.1);
          // the transform list is rotateY then translateZ, so the move along z is turned with the card
          near(`t=${t} z`, g.z, (want[i].z ?? 0) * Math.cos(((want[i].rotateY ?? 0) * Math.PI) / 180), 0.1);
          if (Math.abs(g.ry) > 10) turned++;
        }
        if (id === 'tilt') near(`t=${t} rx`, g.rx, want[i].rotateX ?? 0, 0.1);
      });
    });
    expect(turned).toBeGreaterThan(2);
  });

  it('puts the viewing distance on the element that says it', () => {
    expect((data as unknown as { persp: string }).persp).toBe('900px');
  });
});
