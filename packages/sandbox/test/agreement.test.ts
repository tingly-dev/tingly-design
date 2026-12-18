/**
 * The two players held together (`.design/motion-stack.md` §5): a scene using
 * every timing word is played by the real runtime (`sceneAnim.ts`, bundled as
 * the editor and the player bundle it) in headless Chromium, and at sampled
 * moments the computed styles must match what core's pure sampler says.
 *
 * Chrome's `getComputedStyle().transform` is `none` when only the individual
 * `translate` / `scale` / `rotate` properties are animated, so those are read one by one.
 *
 * The browser: `CHROME` or `DC_CHROME` when set, else Playwright's own
 * (`PLAYWRIGHT_BROWSERS_PATH`; its headless shell first). Without one the test is skipped and says so.
 * A full Chrome puts a socket under TMPDIR, so a very long TMPDIR makes it abort at launch: use a short one or the shell.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseColor, planScene, sampleScene, sampledText, type SceneElement } from '@dc/core';

const chrome = [process.env.CHROME, process.env.DC_CHROME, safe(() => chromium.executablePath()), ...installed()].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('chrome-sampler agreement skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

/** Any Chromium Playwright has installed in its browsers folder, newest first, when not the build this version names. */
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
<section id="s" style="position:relative;width:1280px;height:720px;font:40px/1.2 sans-serif;background:#fff">
  <div id="box" style="width:100px;height:50px;background:#000000;border-radius:4px"
    data-in="pop 1s @0.2s bouncy" data-out="fade 400ms @3.5s ease-in"
    data-keys="x: 0@0 300@2s snappy; y: 0@0 100@2s; rotate: 0@0.5s 90@1.5s gentle; blur: 6@0 0@1s; width: 100@0 160@2s smooth; color: #000000@0 #ff8800@2s"></div>
  <ul data-in="fade 300ms @0.1s" data-stagger="120ms from-center" style="margin:0">
    <li data-in="rise 400ms">one</li><li data-in="rise 400ms snappy">two</li><li data-in="rise 400ms">three</li><li data-in="left 400ms">four</li><li data-in="rise 400ms">five</li>
  </ul>
  <h1 data-in="type caret 1s @0.3s" data-out="erase caret 600ms @3s" style="margin:0">Hello world</h1>
  <h2 data-in="rise 500ms @0.5s spring(0.3)" data-split="words 90ms from-end" style="margin:0">split by words here</h2>
  <p data-in="fade 300ms @0s" data-split="lines 200ms" style="width:220px;margin:0">a few words that wrap onto lines</p>
  <button id="btn" style="position:absolute;left:900px;top:500px;width:120px;height:40px;color:#000000;background:#ffffff;border:0"
    data-to="@1s 500ms linear; background:#16a34a; color:#ffffff; radius:12; x:20 | @2.5s 400ms text:Done; scale:1.2">Go</button>
  <img id="cur" alt="" style="position:absolute;left:10px;top:10px;width:20px;height:20px" data-in="fade 200ms @0s" data-path="tip #box @0.5s 800ms smooth, #btn 600ms">
</section>`;

const TIMES = [0, 50, 170, 333, 480, 777, 1010, 1234, 1499, 1777, 2050, 2333, 2555, 2777, 3111, 3333, 3601, 3999];

interface Read {
  opacity: number;
  x: number;
  y: number;
  scale: number;
  rotate: number;
  blur: number;
  color: string;
  background: string;
  radius: number;
  width: number;
  text: string;
  parts?: { opacity: number; x: number; y: number }[];
  caret?: { at: number; on: boolean } | null;
}

interface PageResult {
  elements: SceneElement[];
  offsets: Record<string, { dx: number; dy: number } | null>;
  lines: Record<number, number>;
  reads: Read[][];
  landed: Read[];
  /** Where the cursor's tip ended up and the target's centre, measured on the page. */
  arrival: { tip: [number, number]; centre: [number, number] };
}

let browser: Browser | undefined;
let result: PageResult;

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
      const { animateScene, pathOffset } = (window as unknown as { SceneAnim: SA }).SceneAnim;
      const section = document.getElementById('s')!;
      const els = [section, ...Array.from(section.querySelectorAll('*'))];
      const at = new Map(els.map((e, i) => [e, i]));
      const elements = els.map((el) => ({
        tag: el.tagName.toLowerCase(),
        attrs: Object.fromEntries(Array.from(el.attributes).map((a) => [a.name, a.value])),
        text: el.children.length ? undefined : (el.textContent ?? ''),
        ...(el.parentElement && at.has(el.parentElement) ? { parent: at.get(el.parentElement)! } : {}),
      }));
      const cur = document.getElementById('cur')!;
      const offsets: Record<string, { dx: number; dy: number } | null> = {};
      for (const id of ['btn', 'box']) offsets[id] = pathOffset(cur, section, id, 'tip');
      const anim = animateScene(els, 0, duration);
      const lines: Record<number, number> = {};
      const px = (v: string) => (v === 'none' ? 0 : parseFloat(v));
      const tr = (cs: CSSStyleDeclaration) => {
        const t = cs.translate === 'none' ? ['0', '0'] : cs.translate.split(' ');
        return { x: parseFloat(t[0]), y: parseFloat(t[1] ?? '0') };
      };
      const groups = (el: Element) => {
        const spans = Array.from(el.querySelectorAll('[data-dc-piece]')) as HTMLElement[];
        if (el.tagName !== 'P') return spans.map((s) => [s]);
        const out: HTMLElement[][] = [];
        let top: number | null = null;
        for (const s of spans) {
          if (top == null || Math.abs(s.offsetTop - top) > 1) {
            out.push([]);
            top = s.offsetTop;
          }
          out[out.length - 1].push(s);
        }
        return out;
      };
      els.forEach((el, i) => {
        if (el.hasAttribute('data-dc-split') && el.tagName === 'P') lines[i] = groups(el).length;
      });
      const read = (): Read[] =>
        els.map((el) => {
          const cs = getComputedStyle(el);
          const r: Read = {
            opacity: Number(cs.opacity),
            ...tr(cs),
            scale: cs.scale === 'none' ? 1 : parseFloat(cs.scale),
            rotate: cs.rotate === 'none' ? 0 : parseFloat(cs.rotate),
            blur: /blur\(([\d.]+)px\)/.exec(cs.filter)?.[1] ? Number(/blur\(([\d.]+)px\)/.exec(cs.filter)![1]) : 0,
            color: cs.color,
            background: cs.backgroundColor,
            radius: px(cs.borderTopLeftRadius),
            width: px(cs.width),
            text: el.children.length && !el.hasAttribute('data-dc-split') ? '' : (el.textContent ?? ''),
          };
          if (el.hasAttribute('data-dc-split')) {
            r.parts = groups(el).map(([s]) => {
              const c = getComputedStyle(s);
              return { opacity: Number(c.opacity), ...tr(c) };
            });
            const caret = el.querySelector('[data-dc-caret]') as HTMLElement | null;
            if (caret) {
              const spans = Array.from(el.querySelectorAll('[data-dc-piece]'));
              const before = spans.filter((s) => s.compareDocumentPosition(caret) & Node.DOCUMENT_POSITION_FOLLOWING).length;
              r.caret = caret.style.opacity === '1' ? { at: before, on: true } : null;
            }
          }
          return r;
        });
      const reads = times.map((t) => {
        anim.setTime(t);
        return read();
      });
      anim.setTime(1500, new Set(els));
      const landed = read();
      anim.setTime(duration - 1);
      const b = document.getElementById("btn")!.getBoundingClientRect();
      // the button itself moves; compare the tip against where the button's layout centre sits plus its own translate
      const boxTr = tr(getComputedStyle(document.getElementById("btn")!));
      const c = cur.getBoundingClientRect();
      const arrival = { tip: [c.left, c.top] as [number, number], centre: [b.left + b.width / 2 - boxTr.x, b.top + b.height / 2 - boxTr.y] as [number, number] };
      anim.clear();
      return { elements, offsets, lines, reads, landed, arrival };
    },
    { times: TIMES, duration: DURATION },
  );
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.skipIf(!chrome)('chrome agrees with the sampler', () => {
  const near = (what: string, got: number, want: number, eps: number) => {
    if (Math.abs(got - want) > eps) throw new Error(`${what}: Chrome ${got}, sampler ${want}`);
  };
  const sameColor = (what: string, got: string, want: string | undefined) => {
    if (want == null) return;
    const a = parseColor(got);
    const b = parseColor(want);
    if (!a || !b) throw new Error(`${what}: unreadable colour ${got} / ${want}`);
    for (const k of ['r', 'g', 'b'] as const) near(`${what}.${k}`, a[k], b[k], 1.5);
    near(`${what}.a`, a.a, b.a, 0.01);
  };

  const compare = (label: string, got: Read[], rest?: ReadonlySet<number>, t = 0) => {
    const { elements, offsets, lines } = result;
    const plan = planScene(elements, DURATION);
    const want = sampleScene(plan, elements.length, t, rest, {
      path: (_i, target) => offsets[target] ?? null,
      lines: (i) => lines[i] ?? null,
    });
    want.forEach((v, i) => {
      const g = got[i];
      const at = `${label} <${elements[i].tag}>#${i}`;
      near(`${at} opacity`, g.opacity, v.opacity, 0.005);
      near(`${at} x`, g.x, v.x, 0.5);
      near(`${at} y`, g.y, v.y, 0.5);
      near(`${at} scale`, g.scale, v.scale, 0.005);
      near(`${at} rotate`, g.rotate, v.rotate, 0.05);
      near(`${at} blur`, g.blur, v.blur, 0.05);
      sameColor(`${at} color`, g.color, v.color);
      sameColor(`${at} background`, g.background, v.background);
      if (v.radius != null) near(`${at} radius`, g.radius, v.radius, 0.5);
      if (v.width != null) near(`${at} width`, g.width, v.width, 0.5);
      if (elements[i].text != null) expect(g.text, `${at} text`).toBe(sampledText(elements[i].text!, v));
      if (v.parts) {
        expect(g.parts?.length, `${at} pieces`).toBe(v.parts.length);
        v.parts.forEach((p, k) => {
          near(`${at} piece ${k} opacity`, g.parts![k].opacity, p.opacity, 0.005);
          near(`${at} piece ${k} x`, g.parts![k].x, p.x, 0.5);
          near(`${at} piece ${k} y`, g.parts![k].y, p.y, 0.5);
        });
      }
      if (g.caret !== undefined) expect(g.caret, `${at} caret`).toEqual(v.caret?.on ? v.caret : null);
    });
  };

  it('at every sampled moment', () => {
    TIMES.forEach((t, k) => compare(`t=${t}`, result.reads[k], undefined, t));
  });

  it('with every element landed', () => {
    compare('landed', result.landed, new Set(result.elements.map((_e, i) => i)), 1500);
  });

  it('splits what the planner counted and moves along the path to the targets', () => {
    const plan = planScene(result.elements, DURATION);
    expect(plan.issues).toEqual([]);
    expect(Object.values(result.lines)[0]).toBeGreaterThan(1);
    near('tip x', result.arrival.tip[0], result.arrival.centre[0], 0.5);
    near('tip y', result.arrival.tip[1], result.arrival.centre[1], 0.5);
  });
});
