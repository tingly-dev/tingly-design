import type { Hono } from 'hono';
import { adoptContent, dropContentValue, renameContentKey, setContentValue, type ContentSetResult, type ContentWriteResult } from '@dc/core';
import type { TFunction } from '@dc/i18n';
import { activeDelegates } from '../delegate';
import { publish, record } from '../hub';
import { trOf } from '../i18n';
import { logInfo } from '../log';
import { HttpError, kindOf, projectDir, readFolder, withLock, writeAtomic } from '../store';

export interface ContentSetRequest {
  id: string;
  value?: unknown;
  /** take the value out instead (an unused one, or a name an embed should not set) */
  remove?: boolean;
  dry?: boolean;
}

/** A refused write in the caller's words (`panel.content.error.<code>`, the same the editor says). */
export function contentSetMessage(tf: TFunction, r: Extract<ContentSetResult | ContentWriteResult, { ok: false }>): string {
  const t = tf as unknown as (key: string, params?: Record<string, string>) => string;
  return t(`panel.content.error.${r.code}`, { id: r.params?.id ?? '' });
}

/**
 * One value of the content table written to a project (`.design/content-i18n.md` §12.5): core's
 * pure `setContentValue` / `dropContentValue` over the files on disk, written through the same
 * `writeAtomic` every editor save takes, so an open editor shows it live and the change log credits
 * an edit from outside the editor. Refused while Claude Code works on the project, as motion edits are.
 */
export async function applyContentSet(name: string, req: ContentSetRequest): Promise<ContentSetResult> {
  if (activeDelegates.has(name)) throw new HttpError(409, 'contentRunning');
  return withLock(name, async () => {
    const dir = projectDir(name);
    const kind = await kindOf(dir);
    const all = await readFolder(dir);
    const files = Object.fromEntries(Object.entries(all).map(([f, s]) => [f, s.content]));
    const r = req.remove ? dropContentValue(kind!, files, req.id) : setContentValue(kind!, files, req.id, req.value);
    if (!r.ok || req.dry) return r;
    const version = await writeAtomic(name, r.file, r.source);
    publish(name, { type: 'file', path: r.file, content: r.source, version, actor: 'external' });
    await record(name, { actor: 'external', file: r.file, summary: `content set: ${r.summary}`, version });
    logInfo('content.set', { project: name, id: req.id, remove: !!req.remove });
    return r;
  });
}

/** Several files at once (adopt, rename): read, compute with core, write each, one change-log entry per file. */
async function applyContentWrite(name: string, op: 'adopt' | 'rename', dry: boolean | undefined, compute: (kind: Parameters<typeof adoptContent>[0], files: Record<string, string>) => ContentWriteResult): Promise<ContentWriteResult> {
  if (activeDelegates.has(name)) throw new HttpError(409, 'contentRunning');
  return withLock(name, async () => {
    const dir = projectDir(name);
    const kind = await kindOf(dir);
    const files = Object.fromEntries(Object.entries(await readFolder(dir)).map(([f, s]) => [f, s.content]));
    const r = compute(kind!, files);
    if (!r.ok || dry) return r;
    for (const [path, content] of Object.entries(r.files)) {
      const version = await writeAtomic(name, path, content);
      publish(name, { type: 'file', path, content, version, actor: 'external' });
      await record(name, { actor: 'external', file: path, summary: `content ${op}: ${r.summary}`, version });
    }
    logInfo(`content.${op}`, { project: name, files: Object.keys(r.files).length });
    return r;
  });
}

/**
 * Move a work's copy and values into content.json (`content adopt`, `.design/content-i18n.md` §13):
 * only when asked, never on its own; a single-language work is never adopted behind its back.
 */
export function applyContentAdopt(name: string, req: { source?: string; dry?: boolean }): Promise<ContentWriteResult> {
  return applyContentWrite(name, 'adopt', req.dry, (kind, files) => adoptContent(kind, files, { source: req.source }));
}

/** Rename a key in content.json and every page that names it (`content rename`). */
export function applyContentRename(name: string, req: { from: string; to: string; dry?: boolean }): Promise<ContentWriteResult> {
  return applyContentWrite(name, 'rename', req.dry, (kind, files) => renameContentKey(kind, files, req.from, req.to));
}

export function registerContent(app: Hono): void {
  /** `{ source?, dry? }` → the files written (or that would be). */
  app.post('/api/projects/:p/content/adopt', async (c) => {
    const body = await c.req.json<{ source?: unknown; dry?: unknown }>().catch(() => ({}) as { source?: unknown; dry?: unknown });
    const r = await applyContentAdopt(c.req.param('p'), { source: typeof body.source === 'string' ? body.source : undefined, dry: body.dry === true });
    if (!r.ok) return c.json({ error: contentSetMessage(trOf(c), r), code: r.code }, 400);
    return c.json({ ok: true, files: Object.keys(r.files), summary: r.summary });
  });
  /** `{ from, to, dry? }` → the files written (or that would be). */
  app.post('/api/projects/:p/content/rename', async (c) => {
    const body = await c.req.json<{ from?: unknown; to?: unknown; dry?: unknown }>().catch(() => ({}) as { from?: unknown; to?: unknown; dry?: unknown });
    if (typeof body.from !== 'string' || typeof body.to !== 'string') throw new HttpError(400, 'badRequest', { detail: 'from, to' });
    const r = await applyContentRename(c.req.param('p'), { from: body.from, to: body.to, dry: body.dry === true });
    if (!r.ok) return c.json({ error: contentSetMessage(trOf(c), r), code: r.code }, 400);
    return c.json({ ok: true, files: Object.keys(r.files), summary: r.summary });
  });
  /** `{ id, value?, remove?, dry? }` → the file written (or that would be). */
  app.post('/api/projects/:p/content/set', async (c) => {
    const body = await c.req.json<Partial<ContentSetRequest>>().catch(() => ({}) as Partial<ContentSetRequest>);
    if (typeof body.id !== 'string') throw new HttpError(400, 'badRequest', { detail: 'id' });
    const r = await applyContentSet(c.req.param('p'), { id: body.id, value: body.value, remove: body.remove === true, dry: body.dry === true });
    if (!r.ok) return c.json({ error: contentSetMessage(trOf(c), r), code: r.code }, 400);
    return c.json({ ok: true, file: r.file, summary: r.summary });
  });
}
