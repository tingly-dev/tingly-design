/**
 * `export --as lottie | dotlottie | svg` end to end: a motion piece measured in this
 * machine's Chrome by the built runtime, the files written by core's writers and read
 * back here. Skipped where there is no Chrome or the sandbox is not built (`pnpm build`).
 */
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { FORMATS, exportProject } from '../src/commands';
import { findChrome } from '../src/chrome';
import { SANDBOX_DIST } from '../src/layout';

const ready = !!findChrome() && existsSync(join(SANDBOX_DIST, 'motion.js')) && existsSync(join(SANDBOX_DIST, 'export.js'));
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
});
