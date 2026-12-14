/**
 * Magic move held together across the two players (`.design/motion-magic.md`,
 * `.design/motion-stack.md` §5): two scenes joined by `magic` are played in
 * headless Chromium by the player's own code (`sceneAnim.ts` for each scene,
 * `magicSnapshot.ts` for the moves) and sampled by core's model from the
 * snapshots the page measured. The carried elements animate before the
 * transition (keyed colour, rotation, translation, scale and a `data-to`
 * colour), so the move must start from what those left on screen: at every
 * moment of the overlap the two copies lie on each other in the same colour,
 * and Chrome agrees with the sampler. A third carried element morphs onto another's
 * box at a beat-relative time (`@turn`), so the move also starts from where the
 * continuity layer's references and measured boxes left it.
 *
 * The browser is found as in `agreement.test.ts`; without one the test is skipped.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { motionModelOf, motionTimeline, parseColor, sampleScene, type Box, type MagicSnapshot, type SceneElement, type SceneWindow } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('magic agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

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

const box = (l: number, t: number, w: number, h: number, more = '') => `position:absolute;left:${l}px;top:${t}px;width:${w}px;height:${h}px;margin:0${more}`;
const SCENE_A = `
<section id="a" data-beats="turn 1.2s" data-duration="3.5s" data-transition="magic 900ms" style="position:relative;width:1280px;height:720px;font:40px/1.2 sans-serif;background:#fff">
  <div id="mark" style="${box(100, 100, 200, 200, ';background:#c6f432;border-radius:0px')}"
    data-keys="background: #c6f432@1.5s #7c5cff@2.6s; rotate: 0@0 30@1s; x: 0@0 120@1s; y: 0@0 -40@1s; scale: 1@0 1.25@1s"></div>
  <p id="label" style="${box(100, 450, 300, 60, ';color:#000000')}" data-to="@1s 300ms; color:#ff0000">Hello</p>
  <div id="chip" style="${box(500, 120, 80, 80, ';background:#ff8800;border-radius:0px')}" data-to="@turn+100ms 600ms; morph:#slot"></div>
  <div id="slot" style="${box(900, 300, 240, 120, ';background:#2563eb;border-radius:0px')}"></div>
</section>`;
const SCENE_B = `
<section id="b" data-duration="2s" style="position:relative;width:1280px;height:720px;font:40px/1.2 sans-serif;background:#fff">
  <div id="mark" style="${box(800, 200, 300, 300, ';background:#7c5cff;border-radius:0px')}"></div>
  <p id="label" style="${box(700, 600, 300, 60, ';color:#0000ff')}">Hello</p>
  <div id="chip" style="${box(200, 500, 160, 90, ';background:#16a34a;border-radius:0px')}"></div>
</section>`;

const timeline = motionTimeline([
  { id: 'a', duration: '3.5s', transition: 'magic 900ms' },
  { id: 'b', duration: '2s' },
]);
const T0 = timeline.scenes[1].start;
const TIMES = [T0 - 1, T0, T0 + 1, T0 + 200, T0 + 450, T0 + 700, T0 + 899];

interface Read {
  opacity: number;
  x: number;
  y: number;
  scale: number;
  scaleY: number;
  rotate: number;
  color: string;
  background: string;
  /** Centre of the drawn box and its width, in the section's px. */
  cx: number;
  cy: number;
  w: number;
}

interface PageResult {
  elements: SceneElement[][];
  snaps: Record<string, MagicSnapshot>[];
  /** Layout boxes by scene and element, as the player measures them for the camera and morphs. */
  boxes: (Box | null)[][];
  /** reads[time][scene][element] */
  reads: Read[][][];
}

let browser: Browser | undefined;
let result: PageResult;

beforeAll(async () => {
  if (!chrome) return;
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const bundle = await esbuild.build({
    stdin: { contents: "export * from './sceneAnim'; export * from './magicSnapshot';", resolveDir: src, loader: 'ts' },
    bundle: true,
    format: 'iife',
    globalName: 'Magic',
    target: 'es2020',
    write: false,
    logLevel: 'warning',
  });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const host = (html: string) => `<div class="host" style="position:absolute;left:0;top:0">${html}</div>`;
  await page.setContent(`<!doctype html><html><body style="margin:0">${host(SCENE_A)}${host(SCENE_B)}</body></html>`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  result = await page.evaluate(
    ({ times, wins }) => {
      type M = typeof import('../src/sceneAnim') & typeof import('../src/magicSnapshot');
      const { animateScene, sceneElementsOf, layoutBox, planMagicMoves, playMagicMoves, snapshot } = (window as unknown as { Magic: M }).Magic;
      const sections = ['a', 'b'].map((id) => document.getElementById(id)!);
      const lists = sections.map((s) => [s, ...Array.from(s.querySelectorAll('*'))]);
      const elements = lists.map((els) => sceneElementsOf(els));
      const anims = lists.map((els, i) => animateScene(els, wins[i].start, wins[i].duration));
      const hosts = lists.map((els, i) => ({ win: wins[i] as SceneWindow, els, elements: elements[i] }));
      // as the player does: plan with every animation set aside, so the snapshots are the elements as written
      const all = document.getAnimations();
      const effects = all.map((a) => a.effect);
      for (const a of all) a.effect = null;
      const snaps = lists.map((els) => {
        const sr = els[0].getBoundingClientRect();
        return Object.fromEntries(els.map((el, i) => [i, snapshot(el, sr, 1)]));
      });
      const boxes = lists.map((els) => els.map((el) => layoutBox(el, els[0])));
      const planned = planMagicMoves([[hosts[0], hosts[1]]], 1280);
      all.forEach((a, i) => (a.effect = effects[i]));
      const magic = playMagicMoves(planned);
      const read = (els: Element[]): Read[] => {
        const sr = els[0].getBoundingClientRect();
        return els.map((el) => {
          const cs = getComputedStyle(el);
          const t = cs.translate === 'none' ? ['0', '0'] : cs.translate.split(' ');
          const sc = cs.scale === 'none' ? ['1'] : cs.scale.split(' ');
          const r = el.getBoundingClientRect();
          return {
            opacity: Number(cs.opacity),
            x: parseFloat(t[0]),
            y: parseFloat(t[1] ?? '0'),
            scale: parseFloat(sc[0]),
            scaleY: parseFloat(sc[1] ?? sc[0]),
            rotate: cs.rotate === 'none' ? 0 : parseFloat(cs.rotate),
            color: cs.color,
            background: cs.backgroundColor,
            cx: r.left + r.width / 2 - sr.left,
            cy: r.top + r.height / 2 - sr.top,
            w: (el as HTMLElement).offsetWidth * parseFloat(sc[0]),
          };
        });
      };
      const reads = times.map((t) => {
        for (const a of anims) a.setTime(t);
        for (const a of magic) a.currentTime = t;
        return lists.map(read);
      });
      return { elements, snaps, boxes, reads };
    },
    { times: TIMES, wins: timeline.scenes },
  );
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('magic move: chrome agrees with the sampler', () => {
  const near = (what: string, got: number, want: number, eps: number) => {
    if (!(Math.abs(got - want) <= eps)) throw new Error(`${what}: ${got} vs ${want}`);
  };
  const sameColor = (what: string, got: string, want: string) => {
    const a = parseColor(got);
    const b = parseColor(want);
    if (!a || !b) throw new Error(`${what}: unreadable colour ${got} / ${want}`);
    for (const k of ['r', 'g', 'b'] as const) near(`${what}.${k}`, a[k], b[k], 1.5);
  };
  const model = () =>
    motionModelOf(
      { formats: { wide: { size: [1280, 720] } }, fps: 30, speed: 1 },
      'wide',
      ['a', 'b'].map((id, i) => ({ id, elements: result.elements[i] })),
      (scene, _side, index) => result.snaps[scene === 'a' ? 0 : 1][index],
      (scene) => ({ box: (index) => result.boxes[scene === 'a' ? 0 : 1][index] ?? null }),
    );
  const MARK = 1;
  const LABEL = 2;
  const CHIP = 3;

  it('pairs the mark and the label', () => {
    expect(model().scenes[0].magic?.map((p) => p.key)).toEqual(['mark', 'label', 'chip']);
  });

  it('the two copies lie on each other from the first frame of the transition, in the colour on screen', () => {
    TIMES.slice(1).forEach((t, k) => {
      const [a, b] = result.reads[k + 1];
      for (const [i, prop] of [
        [MARK, 'background'],
        [LABEL, 'color'],
        [CHIP, 'background'],
      ] as const) {
        const at = `t=${t} #${i}`;
        near(`${at} cx`, a[i].cx, b[i].cx, 1);
        near(`${at} cy`, a[i].cy, b[i].cy, 1);
        near(`${at} w`, a[i].w, b[i].w, 1);
        near(`${at} rotate`, a[i].rotate, b[i].rotate, 0.1);
        sameColor(`${at} ${prop}`, a[i][prop], b[i][prop]);
      }
    });
    // and the transition starts from what the keys and the state change left, not from the written look
    const [before] = result.reads[0];
    const [atStart] = result.reads[1];
    sameColor('mark at the start', atStart[MARK].background, before[MARK].background);
    sameColor('mark keyed', atStart[MARK].background, '#7c5cff');
    sameColor('label at the start', atStart[LABEL].color, '#ff0000');
    near('mark centre held', atStart[MARK].cx, before[MARK].cx, 1);
    near('mark rotation held', atStart[MARK].rotate, 30, 0.1);
    // the chip starts from the slot it morphed onto, in the slot's colour and size
    sameColor('chip morphed', atStart[CHIP].background, '#2563eb');
    near('chip centre held', atStart[CHIP].cx, before[CHIP].cx, 1);
    near('chip on the slot', atStart[CHIP].cx, 900 + 120, 1);
    near('chip width', atStart[CHIP].w, 240, 1);
  });

  it('every value Chrome draws is what the sampler says', () => {
    const m = model();
    TIMES.forEach((t, k) => {
      m.scenes.forEach((s, si) => {
        const local = t - s.start;
        if (local < 0 || local > s.duration) return;
        const want = sampleScene(s.plan, s.elements.length, local, undefined, { box: (index) => result.boxes[si][index] ?? null });
        for (const i of [MARK, LABEL, CHIP]) {
          const g = result.reads[k][si][i];
          const v = want[i];
          const at = `t=${t} ${s.id} #${i}`;
          near(`${at} opacity`, g.opacity, v.opacity, 0.005);
          near(`${at} x`, g.x, v.x, 0.5);
          near(`${at} y`, g.y, v.y, 0.5);
          near(`${at} scale`, g.scale, v.scale, 0.005);
          near(`${at} scaleY`, g.scaleY, v.scaleY ?? v.scale, 0.005);
          near(`${at} rotate`, g.rotate, v.rotate, 0.05);
          if (v.background) sameColor(`${at} background`, g.background, v.background);
          if (v.color) sameColor(`${at} color`, g.color, v.color);
        }
      });
    });
  });
});
