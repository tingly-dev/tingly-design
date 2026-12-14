/**
 * A seeked frame must not depend on the frames shown before it (`check --snapshots`' seek check,
 * `apps/server/src/render.ts` `checkSeek`). The smallest scene that broke it: a section scaled
 * by an animation (the camera, or `data-keys` scale), holding a box with a blurred shadow whose
 * width is animating and a line of text. Chrome re-rasters only the part of the scaled layer that
 * changed and keeps the rest from the frame before, and a blur clipped to that part comes out a
 * little different (up to 11/255) from the same frame drawn whole. The player (`motion.ts` `seek`)
 * draws each sought frame afresh. The real player plays the scene in headless Chrome (the same
 * flags as `chrome.ts`), seeks frames forward and back as the check does and compares the
 * screenshots byte for byte. Skipped without a Chrome, as agreement.test.ts.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// a headless shell first (it reproduces the flake as the full Chrome the check uses does, and starts under a long TMPDIR)
const chrome = [process.env.CHROME, ...installed(), process.env.DC_CHROME].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('seek raster skipped: no Chrome (set DC_CHROME or PLAYWRIGHT_BROWSERS_PATH)');

function installed(): string[] {
  const dir = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!dir || !existsSync(dir)) return [];
  const names = readdirSync(dir).filter((n) => /^chromium(_headless_shell)?-\d+$/.test(n));
  names.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]) || Number(b.includes('shell')) - Number(a.includes('shell')));
  return names.flatMap((n) => [join(dir, n, 'chrome-headless-shell-linux64', 'chrome-headless-shell'), join(dir, n, 'chrome-linux64', 'chrome')]);
}

const W = 1920;
const H = 1080;
const PILL =
  'position:absolute;left:150px;top:486px;width:900px;height:108px;border-radius:54px;background:#ffffff;box-shadow:0 1px 2px rgba(31,30,28,0.06), 0 16px 40px rgba(31,30,28,0.07)';
const WORDS = 'position:absolute;left:52px;top:32px;margin:0;font:40px/44px sans-serif;white-space:nowrap;color:#1f1e1c';
const scene = (section: string) => `<section id="s" data-duration="10s" ${section} style="background:#f5f3ee;color:#1f1e1c">
<div id="pill" data-origin="center" style="${PILL}" data-keys="width: 108@0.2s 900@0.9s gentle">
<p style="${WORDS}">A poster for a late jazz night in Lisbon.</p>
</div>
</section>`;

let browser: Browser | undefined;
let player = '';

beforeAll(async () => {
  if (!chrome) return;
  const built = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/motion.ts', import.meta.url))],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    write: false,
    logLevel: 'warning',
    define: { __DC_SNAP__: '""' },
  });
  player = built.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  browser = await chromium.launch({
    executablePath: chrome,
    args: ['--no-sandbox', '--headless=new', '--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
  });
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

const MOTION = { v: 1, formats: { wide: { size: [W, H] } }, fps: 30, order: ['s'], audio: [], faces: {} };

interface Stage {
  page: Page;
  duration: number;
  /** Seek to `t` and take a screenshot as the check does. */
  shot(t: number): Promise<string>;
}

/** A new page playing the scene in the real player. */
async function open(html: string): Promise<Stage> {
  const page = await browser!.newPage({ viewport: { width: W, height: H } });
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}</style></head><body><div id="root"></div><script>${player}</script></body></html>`);
  const duration = await page.evaluate(
    async ({ motion, html }) => {
      const w = window as unknown as { dcMotion: { mount(o: unknown): Promise<{ duration: number }> }; __stage: unknown };
      const stage = await w.dcMotion.mount({ motion, scenes: { s: html }, files: {}, format: 'wide', root: document.getElementById('root') });
      w.__stage = stage;
      return stage.duration;
    },
    { motion: MOTION, html },
  );
  const cdp = await page.context().newCDPSession(page);
  return {
    page,
    duration,
    async shot(t) {
      await page.evaluate((t) => (window as unknown as { __stage: { seek(t: number): Promise<void> } }).__stage.seek(t), t);
      return (await cdp.send('Page.captureScreenshot', { format: 'png' })).data;
    },
  };
}

/**
 * The check's procedure on one scene: frames in order, then again in reverse; the times whose
 * frame came out different. With `fresh` (frame numbers), also minus the time of each of those
 * frames that differs from a new page sought straight there: a fix that froze the raster would be
 * steady but wrong.
 */
async function seekCheck(html: string, fresh: number[] = []): Promise<number[]> {
  const stage = await open(html);
  try {
    const n = 16;
    const times = Array.from({ length: n }, (_, i) => Math.round((stage.duration * (i + 0.5)) / n));
    const forward: string[] = [];
    for (const t of times) forward.push(await stage.shot(t));
    const differ: number[] = [];
    for (let i = n - 1; i >= 0; i--) if ((await stage.shot(times[i])) !== forward[i]) differ.push(times[i]);
    for (const i of fresh) {
      const other = await open(html);
      try {
        if ((await other.shot(times[i])) !== forward[i]) differ.push(-times[i]);
      } finally {
        await other.page.close();
      }
    }
    return differ.sort((a, b) => a - b);
  } finally {
    await stage.page.close();
  }
}

describe.skipIf(!chrome)('a sought frame does not depend on the frames before it', () => {
  it('under a camera', async () => {
    expect(await seekCheck(scene('data-camera="#pill 1.3, all 1.8s @3.5s gentle, all 0.94 3.2s @6.4s smooth"'), [0, 5, 9, 14])).toEqual([]);
  }, 120_000);

  it('under a section scaled by key frames', async () => {
    expect(await seekCheck(scene('data-keys="scale: 1.3@0s 1.3@3.5s 1@5.3s 0.94@9s"'))).toEqual([]);
  }, 120_000);
});
