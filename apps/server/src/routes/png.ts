import { timingSafeEqual } from 'node:crypto';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { isBoardFile, parseCanvas, pngRevision, type PngTask } from '@dc/core';
import { isProjectName, readProject } from '../store';
import { MAX_PNG, PngQueue } from '../pngQueue';

const queue = new PngQueue();

/** A single preconfigured trust domain. Deployment API access alone grants neither role. */
export function authorizedPng(project: string, role: 'worker' | 'caller', key?: string): boolean {
  const worker = process.env.DC_PNG_WORKER_KEY;
  const caller = process.env.DC_PNG_CALLER_KEY;
  if (!isProjectName(project) || project !== process.env.DC_PNG_PROJECT || !worker || !caller || worker === caller ||
      [worker, caller].some(k => k.length < 32 || k === process.env.DC_API_TOKEN?.trim())) return false;
  const expected = Buffer.from(role === 'worker' ? worker : caller);
  const got = Buffer.from(key ?? '');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

export async function dispatchPng(job: Omit<PngTask, 'id'>, key: string | undefined, signal: AbortSignal) {
  if (!authorizedPng(job.project, 'caller', key)) throw new Error('denied');
  const files = await readProject(job.project);
  if (job.revision !== await pngRevision(files)) throw new Error('changed');
  const board = parseCanvas(files['canvas.json']?.content).boards[job.file];
  if (!isBoardFile(job.file) || !files[job.file] || !board || board.hidden || ![1, 2].includes(job.scale) ||
      job.width !== board.w * job.scale || job.height !== board.h * job.scale || job.width * job.height > 32_000_000) throw new Error('invalid');
  const bytes = await queue.draw(job, signal);
  if (job.revision !== await pngRevision(await readProject(job.project))) throw new Error('changed');
  return bytes;
}

export function registerPng(app: Hono) {
  const base = '/api/projects/:p/png-worker/v1';
  app.use(`${base}/*`, async (c, next) => {
    if (!authorizedPng(c.req.param('p')!, c.req.path.endsWith('/draw') ? 'caller' : 'worker', c.req.header('x-dc-png-key'))) return c.body(null, 403);
    return next();
  });
  app.post(`${base}/next`, async c => {
    const task = await queue.wait(c.req.param('p'), c.req.raw.signal);
    return task ? c.json(task) : c.body(null, 204);
  });
  app.post(`${base}/reply`, bodyLimit({ maxSize: MAX_PNG }), async c => {
    const status = c.req.header('x-dc-png-error');
    const bytes = status === 'changed' || status === 'failed' ? status : Buffer.from(await c.req.arrayBuffer());
    return c.body(null, queue.finish(c.req.param('p'), c.req.header('x-dc-png-id') ?? '', bytes) ? 204 : 410);
  });
  app.post(`${base}/draw`, bodyLimit({ maxSize: 4096 }), async c => {
    const project = c.req.param('p');
    const { file, scale, revision, width, height } = await c.req.json();
    if (typeof file !== 'string' || !isBoardFile(file) || ![1, 2].includes(scale)) return c.body(null, 400);
    try {
      const png = await dispatchPng({ project, file, scale, revision, width, height }, c.req.header('x-dc-png-key'), c.req.raw.signal);
      return c.body(new Uint8Array(png), 200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    } catch (e) {
      const code = (e as Error).message;
      return c.json({ code: ['changed', 'invalid', 'timeout', 'unavailable', 'cancelled', 'denied'].includes(code) ? code : 'failed' }, 409);
    }
  });
}
