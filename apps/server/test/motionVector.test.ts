/**
 * `export --as lottie | dotlottie | svg` end to end: a motion piece measured in this
 * machine's Chrome by the built runtime, the files written by core's writers and read
 * back here. Skipped where there is no Chrome, its sandbox cannot start or the runtimes are not built (`pnpm build`).
 */
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { FORMATS, exportProject } from '../src/commands';
import { findChrome, launchBrowser } from '../src/chrome';
import { SANDBOX_DIST } from '../src/layout';

/** Whether this machine refuses Chrome its own sandbox. Any other failure to start is left to fail the tests. */
async function sandboxBlocked(chrome: string): Promise<boolean> {
  const run = launchBrowser({ chrome, tmp: await mkdtemp(join(tmpdir(), 'td-probe-')), timeoutMs: 30_000 });
  try {
    await run.page();
    return false;
  } catch {
    return run.cdp.sandboxBlocked;
  } finally {
    await run.close();
  }
}

const chrome = findChrome();
const built = existsSync(join(SANDBOX_DIST, 'motion.js')) && existsSync(join(SANDBOX_DIST, 'export.js'));
const blocked = !!chrome && built && (await sandboxBlocked(chrome));
if (blocked) console.warn(`motion vector export skipped: ${chrome} has no usable sandbox here (DC_CHROME names another; DC_CHROME_SANDBOX=0 opts out)`);
const ready = !!chrome && built && !blocked;
const ctx = { lang: 'en' as const };

describe('motion vector export from the command line', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'td-vec-'));
    await mkdir(join(dir, 'scenes'));
    await writeFile(join(dir, 'motion.json'), JSON.stringify({ v: 1, title: 'Vec', formats: { wide: { size: [320, 180] } }, fps: 20, order: ['a', 'b'], audio: [], faces: {}, background: '#000000' }));
    await writeFile(
      join(dir, 'scenes/a.html'),
      '<section data-duration="1s" data-transition="push 200ms" style="background:#ffffff"><h1 id="t" data-in="rise 400ms @0" style="position:absolute;left:10px;top:10px;margin:0;font-size:24px">Hi</h1><div id="box" data-keys="x: 0@0 100@1s bouncy" style="position:absolute;left:20px;top:100px;width:40px;height:40px;border-radius:8px;background:#ff0000"></div></section>',
    );
    await writeFile(join(dir, 'scenes/b.html'), '<section data-duration="1s"><p id="p" data-in="count 500ms">100</p><x-embed src="e.html"></x-embed></section>');
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('lists the vector formats for motion', () => {
    expect(FORMATS.motion).toEqual(expect.arrayContaining(['lottie', 'dotlottie', 'svg', 'webm']));
  });

  it.skipIf(!ready)(
    'writes a Lottie that plays the piece, a dotLottie and an SVG, and says what changed',
    async () => {
      const out = join(dir, 'out');
      const r = await exportProject(ctx, { name: 'vec', dir, kind: 'motion' }, { as: 'lottie', out });
      expect(r.files).toEqual([join(out, `${dir.split('/').pop()}-wide.json`)]);
      expect(r.vector?.map((v) => v.code).sort()).toEqual(['count', 'embed']);
      const lottie = JSON.parse(await readFile(r.files[0], 'utf8'));
      // 1 s + 1 s with 200 ms overlap at 20 fps
      expect(lottie).toMatchObject({ fr: 20, w: 320, h: 180, op: 36 });
      expect(lottie.layers.map((l: { nm: string }) => l.nm)).toEqual(['b', 'a', 'background']);
      const a = lottie.assets.find((x: { nm?: string }) => x.nm === 'a');
      const box = a.layers.find((l: { nm: string }) => l.nm === 'box');
      // a plain box became a vector rectangle, measured where the page laid it out
      expect(box.ty).toBe(4);
      expect(box.ks.p.k[0].s.slice(0, 2)).toEqual([40, 120]);
      expect(box.ks.p.k.at(-1).s[0]).toBeCloseTo(140, 0);
      const title = a.layers.find((l: { nm: string }) => l.nm === 't');
      expect(title.ty).toBe(2);
      const img = lottie.assets.find((x: { id: string }) => x.id === title.refId);
      expect(img.p).toMatch(/^data:image\/png;base64,/);
      expect(img.w).toBeGreaterThan(10);

      const dot = await exportProject(ctx, { name: 'vec', dir, kind: 'motion' }, { as: 'dotlottie', out });
      const zip = unzipSync(await readFile(dot.files[0]));
      expect(JSON.parse(strFromU8(zip['a/main.json'])).op).toBe(36);

      const svg = await exportProject(ctx, { name: 'vec', dir, kind: 'motion' }, { as: 'svg', out });
      const text = await readFile(svg.files[0], 'utf8');
      expect(text.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"')).toBe(true);
      expect(text).toContain('data-scene="a"');
      expect(text).toContain('@keyframes');
    },
    120_000,
  );

  it.skipIf(!ready)(
    'measures the 02a vocabulary and magic move in the page: pieces, state texts, path targets and magic boxes',
    async () => {
      const v = await mkdtemp(join(tmpdir(), 'td-vec2-'));
      try {
        await mkdir(join(v, 'scenes'));
        await writeFile(join(v, 'motion.json'), JSON.stringify({ v: 1, title: 'Vocab', formats: { wide: { size: [320, 180] } }, fps: 20, order: ['a', 'b'], audio: [], faces: {} }));
        const abs = (l: number, t: number, w: number, h: number) => `position:absolute;left:${l}px;top:${t}px;width:${w}px;height:${h}px;margin:0`;
        await writeFile(
          join(v, 'scenes/a.html'),
          `<section data-duration="1.5s" data-transition="magic 300ms linear" style="background:#ffffff">` +
            `<h1 id="t" data-in="rise 300ms @0" data-split="words 100ms" style="position:absolute;left:10px;top:10px;margin:0;font-size:20px">Two words</h1>` +
            `<p id="s" data-to="@0.8s; text:Done" style="position:absolute;left:10px;top:60px;margin:0;font-size:16px">Send</p>` +
            `<div id="dot" data-path="#goal 400ms @0 linear" style="${abs(10, 120, 10, 10)};background:#0000ff"></div>` +
            `<div id="goal" style="${abs(200, 120, 20, 20)};background:#cccccc"></div>` +
            `<div id="m" data-match="m" style="${abs(250, 20, 20, 20)};background:#00aa00"></div></section>`,
        );
        await writeFile(join(v, 'scenes/b.html'), `<section data-duration="1s"><div id="m2" data-match="m" style="${abs(40, 100, 40, 40)};background:#00aa00"></div></section>`);
        const r = await exportProject(ctx, { name: 'vocab', dir: v, kind: 'motion' }, { as: 'lottie', out: join(v, 'out') });
        expect(r.vector ?? []).toEqual([]);
        const lottie = JSON.parse(await readFile(r.files[0], 'utf8'));
        const a = lottie.assets.find((x: { nm?: string }) => x.nm === 'a');
        const names = a.layers.map((l: { nm: string }) => l.nm);
        // one picture per word, one per text the paragraph says
        expect(names).toEqual(expect.arrayContaining(['t', 't piece 1', 't piece 2', 's', 's “Done”', 'dot', 'm']));
        const at = (prop: { a: number; k: any }, f: number) => {
          if (prop.a === 0) return prop.k as number[];
          const k = prop.k as { t: number; s: number[] }[];
          let i = k.findIndex((x) => x.t >= f);
          if (i <= 0) return k[Math.max(0, i)].s;
          const p = (f - k[i - 1].t) / (k[i].t - k[i - 1].t);
          return k[i].s.map((x, d) => k[i - 1].s[d] + (x - k[i - 1].s[d]) * p);
        };
        // the dot lands on the goal's centre, measured in the page
        const dot = a.layers.find((l: { nm: string }) => l.nm === 'dot');
        expect(at(dot.ks.p, 10)[0]).toBeCloseTo(210, 0);
        expect(at(dot.ks.p, 10)[1]).toBeCloseTo(130, 0);
        // the magic pair moves from (260, 30) toward the next scene's (60, 120) over the last 6 frames of a (linear: half way at frame 27)
        const m = a.layers.find((l: { nm: string }) => l.nm === 'm');
        expect(at(m.ks.p, 24)[0]).toBeCloseTo(260, 0);
        expect(at(m.ks.p, 27)[0]).toBeCloseTo(160, 0);
        expect(at(m.ks.p, 27)[1]).toBeCloseTo(75, 0);
        // the state text swaps at 0.8 s
        const before = a.layers.find((l: { nm: string }) => l.nm === 's');
        const after = a.layers.find((l: { nm: string }) => l.nm === 's “Done”');
        expect([at(before.ks.o, 15)[0], at(after.ks.o, 15)[0]]).toEqual([100, 0]);
        expect([at(before.ks.o, 17)[0], at(after.ks.o, 17)[0]]).toEqual([0, 100]);
      } finally {
        await rm(v, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
