/**
 * The runtime as the editor drives it: the bundled `runtime.tsx` in a sandboxed frame, fed `render`
 * messages over postMessage, the way an artboard (`boardView.tsx`), a slide and a motion scene on
 * the stage (`SlideFrame.tsx`) do.
 *
 * - A page that threw (an agent's edit left the script half-written for a moment) must draw again
 *   once its file is whole: the error box may not outlive the source that caused it.
 * - A message that only moves the selection draws nothing again: the runtime compares what it was
 *   handed by value (postMessage copies every object), so a scene's timing is not rebuilt on a click,
 *   while a real change to the boards, pictures or content.json values still draws.
 *
 * The browser as agreement.test.ts finds it (its headless shell first, which starts under a long
 * TMPDIR); without one the test is skipped and says so.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const chrome = [process.env.CHROME, process.env.DC_CHROME, ...installed(), safe(() => chromium.executablePath())].find((p): p is string => !!p && existsSync(p));
if (!chrome) console.warn('runtime render skipped: no Chrome (set CHROME or PLAYWRIGHT_BROWSERS_PATH)');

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

let browser: Browser | undefined;
let host = '';

beforeAll(async () => {
  if (!chrome) return;
  const built = await esbuild.build({
    entryPoints: [fileURLToPath(new URL('../src/runtime.tsx', import.meta.url))],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    write: false,
    logLevel: 'warning',
    define: { 'process.env.NODE_ENV': '"production"', __DC_SNAP__: '""' },
  });
  const runtime = built.outputFiles[0].text;
  const frame = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body><div id="dc-app"></div><script>${runtime.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  // the editor's side: a sandboxed frame, and every message it sends back kept in order
  host = `<!doctype html><body><iframe id="f" sandbox="allow-scripts" style="width:1280px;height:720px;border:0"></iframe><script>
window.msgs = [];
addEventListener('message', (e) => { if (e.source === f.contentWindow) msgs.push(e.data); });
f.srcdoc = ${JSON.stringify(frame).replace(/<\//g, '<\\/')};
</script></body>`;
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

interface Case {
  name: string;
  file: string;
  good: (words: string) => string;
  /** what the frame shows for the half-written file: the error box where the page threw */
  broken: string;
  shows: string;
  extra: Record<string, unknown>;
}

const script = (body: string) => `<script type="text/x-dc" data-dc-script>\nclass Component extends DCLogic { renderVals() { ${body} } }\n</script>`;
const STAGE = { format: 'main', formats: ['main'], size: [1280, 720], t: 1000, landed: true };

// Slides and scenes run no page script, and no half-written slide markup found throws (parse5 reads
// any prefix); their cases hold the same broken-then-whole sequence to drawing the whole file.
const CASES: Case[] = [
  {
    name: 'canvas artboard, script cut off mid-edit',
    file: 'a.dc.html',
    good: (w) => `<x-dc><div style="width:400px;height:200px"><p>${w}</p></div></x-dc>\n${script('return {};')}`,
    broken: `<x-dc><div style="width:400px;height:200px"><p>half</p></div></x-dc>\n${script('return {')}`,
    shows: 'failed',
    extra: {},
  },
  {
    name: 'canvas artboard, renderVals throws',
    file: 'a.dc.html',
    good: (w) => `<x-dc><div style="width:400px;height:200px"><p>${w}</p></div></x-dc>\n${script('return {};')}`,
    broken: `<x-dc><div style="width:400px;height:200px"><p>{{x}}</p></div></x-dc>\n${script('return { x: missing.y };')}`,
    shows: 'failed',
    extra: {},
  },
  {
    name: 'slide, markup cut off mid-edit',
    file: 'slides/s1.html',
    good: (w) => `<section style="width:1280px;height:720px"><h1>${w}</h1></section>`,
    broken: `<section style="width:1280px;height:720px"><h1>half</h1><di`,
    shows: 'half',
    extra: { slide: { head: '', base: '' } },
  },
  {
    name: 'motion scene on the stage, markup cut off mid-edit',
    file: 'scenes/s1.html',
    good: (w) => `<section data-duration="2s" style="width:1280px;height:720px"><h1 data-in="fade 300ms">${w}</h1></section>`,
    broken: `<section data-duration="2s" style="width:1280px;height:720px"><h1 data-in="fade 300ms @">half</h1><di`,
    shows: 'half',
    extra: { slide: { head: '', base: '' }, motion: STAGE },
  },
];

async function open(): Promise<Page> {
  const page = await browser!.newPage();
  await page.setContent(host);
  await page.waitForFunction(() => (window as unknown as { msgs: { dc?: string }[] }).msgs.some((m) => m.dc === 'ready'));
  return page;
}

async function render(page: Page, s: Case, source: string, more: Record<string, unknown> = {}): Promise<void> {
  const count = await page.evaluate(() => (window as unknown as { msgs: unknown[] }).msgs.length);
  await page.evaluate(
    ([file, source, extra]) => {
      const f = document.getElementById('f') as HTMLIFrameElement;
      f.contentWindow!.postMessage({ dc: 'render', file, source, files: {}, props: {}, mode: 'edit', selected: null, ...extra }, '*');
    },
    [s.file, source, { ...s.extra, ...more }] as const,
  );
  // render() answers with an error report first; then let React commit
  await page.waitForFunction((n) => (window as unknown as { msgs: unknown[] }).msgs.length > n, count);
  await page.waitForTimeout(150);
}

const drawn = (page: Page) => page.frames()[1].evaluate(() => (document.getElementById('dc-app') as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
const lastError = (page: Page) =>
  page.evaluate(() => {
    const errs = (window as unknown as { msgs: { dc?: string; message?: string | null }[] }).msgs.filter((m) => m.dc === 'error');
    return errs.length ? errs[errs.length - 1].message : undefined;
  });

describe.skipIf(!chrome)('runtime render', () => {
  for (const c of CASES) {
    it(`${c.name}: draws again once the file is whole`, async () => {
      const page = await open();
      await render(page, c, c.good('first'));
      expect(await drawn(page)).toContain('first');
      await render(page, c, c.broken);
      expect(await drawn(page)).toContain(c.shows);
      await render(page, c, c.good('second'));
      expect(await drawn(page)).toContain('second');
      expect(await drawn(page)).not.toContain('failed');
      expect(await lastError(page)).toBeNull();
      await page.close();
    });
  }

  it('canvas artboard: a page that threw on its props draws again when only the props change', async () => {
    const c = CASES[0];
    const src = `<x-dc><div><p>{{label}}</p></div></x-dc>\n<script type="text/x-dc" data-dc-script>\nclass Component extends DCLogic { renderVals() { if (!this.props.n) throw new Error('no n'); return { label: 'n=' + this.props.n }; } }\n</script>`;
    const page = await open();
    await render(page, c, src, { props: { n: 0 } });
    expect(await drawn(page)).toContain('failed');
    await render(page, c, src, { props: { n: 2 } });
    expect(await drawn(page)).toContain('n=2');
    await page.close();
  });

  const renders = (page: Page) => page.evaluate(() => (window as unknown as { msgs: { dc?: string }[] }).msgs.filter((m) => m.dc === 'error').length);
  const send = (page: Page, c: Case, source: string, more: Record<string, unknown>) =>
    page.evaluate(
      ([file, source, extra]) => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ dc: 'render', file, source, files: { 'b.dc.html': '<x-dc><p>b</p></x-dc>' }, props: {}, mode: 'edit', selected: null, content: { greeting: 'hi' }, ...extra }, '*'),
      [c.file, source, { ...c.extra, ...more }] as const,
    );

  for (const c of CASES.filter((x) => !x.name.includes('throws'))) {
    it(`${c.name.split(',')[0]}: ten selection-only messages draw it once`, async () => {
      const page = await open();
      const src = c.good('selected');
      await send(page, c, src, {});
      await page.waitForTimeout(300);
      const first = await renders(page);
      expect(first).toBe(1);
      // the scene's running animations, to see whether a click rebuilds them
      await page.frames()[1].evaluate(() => ((window as unknown as { kept: Animation[] }).kept = document.getAnimations()));
      for (let i = 0; i < 10; i++) {
        await send(page, c, src, { selected: i % 2, selection: [i % 2] });
        await page.waitForTimeout(40);
      }
      await page.waitForTimeout(300);
      expect(await renders(page)).toBe(first);
      expect(await page.frames()[1].evaluate(() => { const kept = (window as unknown as { kept: Animation[] }).kept; const now = document.getAnimations(); return kept.every((a) => now.includes(a)); })).toBe(true);
      expect(await drawn(page)).toContain('selected');
      await page.close();
    });
  }

  it('canvas artboard: a real change to the boards, pictures or content values still draws', async () => {
    const c = CASES[0];
    const page = await open();
    const src = c.good('values');
    await send(page, c, src, {});
    await page.waitForTimeout(300);
    const first = await renders(page);
    for (const more of [{ files: { 'b.dc.html': '<x-dc><p>b2</p></x-dc>' } }, { images: { 'uploads/a.png': 'data:,' } }, { content: { greeting: 'hello' } }]) {
      const before = await renders(page);
      await send(page, c, src, more);
      await page.waitForTimeout(200);
      expect(await renders(page), JSON.stringify(more)).toBe(before + 1);
    }
    expect(await renders(page)).toBe(first + 3);
    await page.close();
  });
});
