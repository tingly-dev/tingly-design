/**
 * One-click PDF: the page an editor built (a deck laid out one slide per page, a doc) is
 * printed by the Chrome or Edge already on the machine, the same one the exact video render
 * uses. Without it the editor falls back to the browser's print dialog. See .design/export-menu.md.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChrome, launchBrowser } from './chrome';
import { makeTempDir } from './chromeTemp';
import { log } from './log';

/** How long printing waits for the page's web fonts and pictures before it prints with what it has. */
const FONT_WAIT_MS = 15_000;

export type Paper = 'page' | 'a4';

export class PdfError extends Error {
  constructor(public code: 'no-chrome' | 'failed', message = '') {
    super(message || code);
  }
}

/** Print `html` to a PDF. `origin` is where the editor's server is, so `/api/…` image paths in the page resolve. `page` takes the size from the page's own `@page` rule (slides); `a4` suits a document. */
export async function printPdf(o: { html: string; origin: string; paper: Paper; signal?: AbortSignal }): Promise<Buffer> {
  const chrome = findChrome();
  if (!chrome) throw new PdfError('no-chrome');
  const tmp = makeTempDir('pdf');
  const file = join(tmp, 'page.html');
  const base = `<base href="${o.origin.replace(/"/g, '')}/">`;
  writeFileSync(file, /<head[^>]*>/i.test(o.html) ? o.html.replace(/<head[^>]*>/i, (m) => m + base) : base + o.html);
  const run = launchBrowser({ chrome, tmp, signal: o.signal, timeoutMs: 90_000 });
  try {
    const { cdp } = run;
    const { sessionId, send: s } = await run.page();
    await s('Page.enable');
    const loaded = new Promise<void>((ok) => cdp.on((m) => m.method === 'Page.loadEventFired' && m.sessionId === sessionId && ok()));
    await s('Page.navigate', { url: `file://${file}` });
    await loaded;
    // web fonts and pictures that load late would print as their fallbacks
    const waited = await s<{ result: { value?: string[] } }>('Runtime.evaluate', {
      // a page that holds its parts in frames (a canvas: one frame per artboard) has fonts and pictures in them too
      expression: `(() => { const docs = [document, ...[...document.querySelectorAll('iframe')].map(f => { try { return f.contentDocument } catch { return null } }).filter(Boolean)];
        const loaded = Promise.all(docs.flatMap(d => [d.fonts ? d.fonts.ready : 0, ...[...d.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r }))])).then(() => new Promise(r => setTimeout(r, 200)));
        const late = new Promise(r => setTimeout(r, ${FONT_WAIT_MS}));
        return Promise.race([loaded, late]).then(() => [...new Set(docs.flatMap(d => d.fonts ? [...d.fonts].filter(f => f.status === 'error' || f.status === 'loading').map(f => f.family.replace(/^["']|["']$/g, '')) : []))]) })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    // the page is printed all the same, in the fallback face for these; the log says which
    const missing = waited.result?.value ?? [];
    if (missing.length) log('warn', 'pdf.fonts', { families: missing.join(', ') });
    const paper = o.paper === 'a4' ? { paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.6, marginBottom: 0.6, marginLeft: 0.6, marginRight: 0.6 } : { preferCSSPageSize: true };
    const { data } = await s<{ data: string }>('Page.printToPDF', { printBackground: true, ...paper });
    return Buffer.from(data, 'base64');
  } catch (e) {
    if (o.signal?.aborted) throw new PdfError('failed', 'aborted');
    throw e instanceof PdfError ? e : new PdfError('failed', (e as Error).message);
  } finally {
    await run.close();
  }
}
