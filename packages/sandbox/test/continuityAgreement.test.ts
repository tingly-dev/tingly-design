/**
 * The continuity vocabulary held to Chrome (`.design/motion-stack.md` §11): beats and relative
 * times, the camera (`data-camera`: an element shot, a `fit`, `all`), a morph into another
 * element's box (`morph:#id`), sizes growing round `data-origin`, `clip` key tracks, key tracks
 * holding their first key and a typed caret that goes out (`caret@…`). The real `sceneAnim.ts`
 * plays the scene in headless Chromium; at sampled moments every element's computed values must
 * match `sampleScene` given the boxes the page measured. Skipped without a Chrome, as agreement.test.ts.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseColor, planScene, sampleScene, sampledText, type Box, type SceneElement } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('continuity agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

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

const DURATION = 5000;
const SCENE = `
<div class="host" style="position:relative;width:1280px;height:720px;overflow:hidden">
<section id="s" data-beats="a 0.6s, b 2s" data-camera="all, #card fit 800ms @a, all 0.8 900ms @b+200ms smooth"
  style="position:relative;width:1280px;height:720px;font:40px/1.2 sans-serif;background:#f5f3ee;overflow:visible">
  <div id="card" style="position:absolute;left:100px;top:80px;width:200px;height:120px;background:#d97757;border-radius:8px"
    data-in="rise 500ms @a" data-origin="center"
    data-keys="width: 200@#card.end 320@b gentle; height: 120@#card.end 180@b; clip: 100@0.2s 0@a"></div>
  <button id="btn" style="position:absolute;left:600px;top:500px;width:120px;height:40px;background:#ffffff;color:#000000;border:0;border-radius:20px;padding:0"
    data-to="@#card.end+100ms 300ms; background:#16a34a | @b 700ms snappy; morph:#slot">Go</button>
  <div id="slot" style="position:absolute;left:900px;top:100px;width:300px;height:400px;border-radius:12px;background:#1f1e1c;visibility:hidden"></div>
  <p id="tag" style="position:absolute;left:100px;top:600px;margin:0" data-keys="opacity: 0@1s 1@#card.end+800ms">later</p>
  <h1 id="ty" style="position:absolute;left:100px;top:300px;margin:0;font-size:60px" data-in="type caret@b+500ms 800ms @#card" data-out="fade 300ms @4s">Hello</h1>
  <div id="w" style="position:absolute;left:500px;top:300px;width:100px;height:60px;background:#000000"
    data-keys="clip: 100@a 0@b" data-origin="top-right" data-out="fade 300ms @#ty.out-200ms"></div>
</section></div>`;

const TIMES = [0, 150, 400, 650, 900, 1111, 1350, 1600, 1999, 2150, 2400, 2555, 2777, 3000, 3333, 3777, 3900, 4100, 4500];

interface Read {
  opacity: number;
  x: number;
  y: number;
  scale: number;
  background: string;
  radius: number;
  width: number;
  height: number;
  clip: [number, number, number, number];
  text: string;
  caret?: boolean;
}

let browser: Browser | undefined;
let result: { elements: SceneElement[]; boxes: (Box | null)[]; reads: Read[][]; hostBg: string };

beforeAll(async () => {
  if (!chrome) return;
  const bundle = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/sceneAnim.ts', import.meta.url))],
    bundle: true,
    format: 'iife',
    globalName: 'SceneAnim',
    target: 'es2020',
    write: false,
    logLevel: 'warning',
  });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0">${SCENE}</body></html>`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  result = await page.evaluate(
    ({ times, duration }) => {
      type SA = typeof import('../src/sceneAnim');
      const { animateScene, layoutBox, sceneElementsOf } = (window as unknown as { SceneAnim: SA }).SceneAnim;
      const section = document.getElementById('s')!;
      const els = [section, ...Array.from(section.querySelectorAll('*'))];
      const elements = sceneElementsOf(els);
      const boxes = els.map((e) => layoutBox(e, section));
      const anim = animateScene(els, 0, duration);
      const hostBg = (section.parentElement as HTMLElement).style.backgroundColor;
      const px = (v: string) => (v === 'none' || v === 'auto' ? 0 : parseFloat(v));
      const read = (): Read[] =>
        els.map((el) => {
          const cs = getComputedStyle(el);
          const t = cs.translate === 'none' ? ['0', '0'] : cs.translate.split(' ');
          const inset = /inset\(([^)]*)\)/.exec(cs.clipPath)?.[1].split(/\s+/).map(parseFloat) ?? [0, 0, 0, 0];
          const [ct, cr = ct, cb = ct, cl = cr] = inset;
          const caret = el.querySelector(':scope > [data-dc-caret]') as HTMLElement | null;
          return {
            opacity: Number(cs.opacity),
            x: parseFloat(t[0]),
            y: parseFloat(t[1] ?? '0'),
            scale: cs.scale === 'none' ? 1 : parseFloat(cs.scale),
            background: cs.backgroundColor,
            radius: px(cs.borderTopLeftRadius),
            width: px(cs.width),
            height: px(cs.height),
            clip: [ct, cr, cb, cl] as [number, number, number, number],
            text: el.children.length && !el.hasAttribute('data-dc-split') ? '' : (el.textContent ?? ''),
            ...(caret ? { caret: caret.style.opacity === '1' } : {}),
          };
        });
      const reads = times.map((t) => {
        anim.setTime(t);
        return read();
      });
      anim.clear();
      return { elements, boxes, reads, hostBg };
    },
    { times: TIMES, duration: DURATION },
  );
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('chrome agrees with the sampler on the continuity vocabulary', () => {
  const near = (what: string, got: number, want: number, eps: number) => {
    if (Math.abs(got - want) > eps) throw new Error(`${what}: Chrome ${got}, sampler ${want}`);
  };
  const sameColor = (what: string, got: string, want: string | undefined) => {
    if (want == null) return;
    const a = parseColor(got);
    const b = parseColor(want);
    if (!a || !b) throw new Error(`${what}: unreadable colour ${got} / ${want}`);
    for (const k of ['r', 'g', 'b'] as const) near(`${what}.${k}`, a[k], b[k], 1.5);
  };

  it('plans without issues and paints the host in the section colour', () => {
    const plan = planScene(result.elements, DURATION);
    expect(plan.issues).toEqual([]);
    expect(plan.beats?.map((b) => b.name)).toEqual(['a', 'b']);
    expect(parseColor(result.hostBg)).toEqual(parseColor('#f5f3ee'));
  });

  it('at every sampled moment', () => {
    const { elements, boxes } = result;
    const plan = planScene(elements, DURATION);
    TIMES.forEach((t, k) => {
      const want = sampleScene(plan, elements.length, t, undefined, { box: (i) => boxes[i] ?? null });
      want.forEach((v, i) => {
        const g = result.reads[k][i];
        const at = `t=${t} <${elements[i].tag}>#${elements[i].attrs.id ?? i}`;
        near(`${at} opacity`, g.opacity, v.opacity, 0.005);
        near(`${at} x`, g.x, v.x, 0.5);
        near(`${at} y`, g.y, v.y, 0.5);
        near(`${at} scale`, g.scale, v.scale, 0.005);
        sameColor(`${at} background`, g.background, v.background);
        if (v.radius != null) near(`${at} radius`, g.radius, v.radius, 0.5);
        if (v.width != null) near(`${at} width`, g.width, v.width, 0.5);
        if (v.height != null) near(`${at} height`, g.height, v.height, 0.5);
        near(`${at} clip top`, g.clip[0], v.clipTop ?? 0, 0.1);
        near(`${at} clip right`, g.clip[1], v.clip, 0.1);
        near(`${at} clip bottom`, g.clip[2], v.clipBottom ?? 0, 0.1);
        near(`${at} clip left`, g.clip[3], v.clipLeft ?? 0, 0.1);
        if (elements[i].text != null && !v.caret && g.caret === undefined) expect(g.text, `${at} text`).toBe(sampledText(elements[i].text!, v));
        if (g.caret !== undefined) expect(g.caret, `${at} caret`).toBe(!!v.caret?.on);
      });
    });
  });

  it('lands the morph on its target and frames the card', () => {
    const { elements, boxes } = result;
    const plan = planScene(elements, DURATION);
    const btn = elements.findIndex((e) => e.attrs.id === 'btn');
    const slot = boxes[elements.findIndex((e) => e.attrs.id === 'slot')]!;
    const v = sampleScene(plan, elements.length, 4900, undefined, { box: (i) => boxes[i] ?? null });
    near('morph x', boxes[btn]!.x + v[btn].x, slot.x, 0.5);
    near('morph y', boxes[btn]!.y + v[btn].y, slot.y, 0.5);
    near('morph width', v[btn].width!, slot.w, 0.5);
    // the middle shot: the card's centre at the frame's centre
    const mid = sampleScene(plan, elements.length, 1900, undefined, { box: (i) => boxes[i] ?? null });
    expect(mid[0].scale).toBeGreaterThan(2);
    // the caret goes out at b + 500 ms
    const ty = elements.findIndex((e) => e.attrs.id === 'ty');
    expect(sampleScene(plan, elements.length, 2400, undefined, {})[ty].caret).toBeTruthy();
    expect(sampleScene(plan, elements.length, 2600, undefined, {})[ty].caret).toBeUndefined();
  });
});
