import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { canvasBoardStems, isBoardFile, parseCanvas, pngRevision, projectRoute, type PngTask } from '@dc/core';
import { translator } from '@dc/i18n';
import type { Ctx, Project } from './commandContext';
import { PageExportError, type PageJob, type PageResult } from './pageExport';
import { MAX_PNG, verifyPng } from './pngQueue';
import { dispatchPng } from './routes/png';
import { nameOfFolder, readFolder } from './store';

/** Never send a credential to a URL read from a project's .server.json. */
async function worker(ctx: Ctx, root: string | undefined, task: Omit<PngTask, 'id'>, signal: AbortSignal) {
  if (ctx.inServer) return dispatchPng(task, ctx.pngKey, signal);
  const key = process.env.DC_PNG_CALLER_KEY;
  if (!root || !key) throw new Error('unavailable');
  const url = new URL(root);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('denied');
  const headers = new Headers({ 'x-dc-png-key': key, 'content-type': 'application/json' });
  if (process.env.DC_API_TOKEN) headers.set('authorization', `Bearer ${process.env.DC_API_TOKEN}`);
  const res = await fetch(`${root.replace(/\/$/, '')}/${projectRoute(task.project).pngWorker}/draw`, {
    method: 'POST', redirect: 'error', signal, headers, body: JSON.stringify(task),
  });
  if (res.status === 401 || res.status === 403) throw new Error('denied');
  if (res.status === 409) throw new Error((await res.json()).code);
  if (!res.ok || !res.body || res.headers.get('content-type') !== 'image/png') throw new Error('unavailable');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks);
      if ((size += value.length) > MAX_PNG) throw new Error('invalid');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
}

/** A renderer that ignores cancellation still loses its lease; it cannot write a file. */
async function bounded<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let stop!: () => void;
  const aborted = new Promise<never>((_, reject) => { stop = () => reject(signal.reason); });
  signal.addEventListener('abort', stop, { once: true });
  try { return await Promise.race([run(), aborted]); }
  finally { signal.removeEventListener('abort', stop); }
}

/** A single board only. The fallback has no output path and can never commit a file itself. */
export async function automaticPng(ctx: Ctx, p: Project, job: PageJob, local: (signal: AbortSignal) => Promise<PageResult[]>) {
  const t = translator(ctx.lang);
  // startEditor can change DC_SERVER_URL to its own temporary server. Only trust the initial grant.
  const endpoint = process.env.DC_SERVER_URL;
  const total = AbortSignal.timeout(160_000);
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, total]) : total;
  const files = await readFolder(p.dir);
  const revision = await pngRevision(files);
  const c = parseCanvas(files['canvas.json']?.content);
  const want = job.pick?.trim().toLowerCase();
  const file = c.order.find(f => f.toLowerCase() === want || f.replace(/\.dc\.html$/, '').toLowerCase() === want)
    ?? c.order.find(f => c.boards[f]?.title?.trim().toLowerCase() === want);
  if (!file || !isBoardFile(file) || !files[file] || c.boards[file].hidden) throw new Error(t('cli.noPick', { what: job.pick ?? '' }));
  if (c.boards[file].w <= 0 || c.boards[file].h <= 0) throw new Error(t('cli.noPick', { what: file }));
  const scale = job.item === 'png2' ? 2 : 1;
  const task: Omit<PngTask, 'id'> = { project: p.name, revision, file, scale, width: c.boards[file].w * scale, height: c.boards[file].h * scale };
  const name = `${canvasBoardStems(c, p.name).get(file)}${scale === 2 ? '@2x' : ''}.png`;
  const primary = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  let data: Buffer;
  let stage = 'local';
  try {
    signal.throwIfAborted();
    try {
      const results = await bounded(primary, () => local(primary));
      primary.throwIfAborted();
      if (results.length === 1 && !results[0].files.length && results[0].errors.length) return results;
      if (results.length !== 1 || results[0].errors.length || results[0].files.length !== 1) throw new Error('invalid');
      data = results[0].files[0].data;
    } catch (e) {
      signal.throwIfAborted();
      if (!primary.aborted && (!(e instanceof PageExportError) || !['no-chrome', 'sandbox', 'disconnected'].includes(e.code))) throw e;
      stage = primary.aborted ? 'timeout' : (e as PageExportError).code;
      if (nameOfFolder(p.dir) !== p.name) throw new Error('unavailable');
      const fallback = AbortSignal.any([signal, AbortSignal.timeout(65_000)]);
      data = await bounded(fallback, () => worker(ctx, endpoint, task, fallback));
    }
    if (!verifyPng(task, data)) throw new Error('invalid');
    if (revision !== await pngRevision(await readFolder(p.dir))) throw new Error('changed');
    signal.throwIfAborted();
    return [{ ...job, files: [{ name, type: 'image/png', data }], errors: [], warnings: [] }];
  } catch (e) {
    if (signal.aborted) throw new Error(t(ctx.signal?.aborted ? 'cli.pngCancelled' : 'cli.pngTimeout'));
    const code = (e as Error).name === 'TimeoutError' ? 'timeout' : (e as Error).message;
    if (stage === 'local' && !['invalid', 'changed'].includes(code)) throw e;
    const reason = ['changed', 'invalid', 'denied', 'unavailable', 'timeout', 'failed', 'cancelled'].includes(code) ? code : 'disconnected';
    throw new Error(t('cli.pngStages', { stage, reason }));
  }
}

export async function commitPng(out: string, data: Buffer, signal?: AbortSignal) {
  const tmp = `${out}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, data, { flag: 'wx', signal });
    signal?.throwIfAborted();
    await rename(tmp, out);
  } finally { await rm(tmp, { force: true }); }
}
