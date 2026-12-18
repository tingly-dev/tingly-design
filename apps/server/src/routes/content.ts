import type { Hono } from 'hono';
import { dropContentValue, setContentValue, type ContentSetResult } from '@dc/core';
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
export function contentSetMessage(tf: TFunction, r: Extract<ContentSetResult, { ok: false }>): string {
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

export function registerContent(app: Hono): void {
  /** `{ id, value?, remove?, dry? }` → the file written (or that would be). */
  app.post('/api/projects/:p/content/set', async (c) => {
    const body = await c.req.json<Partial<ContentSetRequest>>().catch(() => ({}) as Partial<ContentSetRequest>);
    if (typeof body.id !== 'string') throw new HttpError(400, 'badRequest', { detail: 'id' });
    const r = await applyContentSet(c.req.param('p'), { id: body.id, value: body.value, remove: body.remove === true, dry: body.dry === true });
    if (!r.ok) return c.json({ error: contentSetMessage(trOf(c), r), code: r.code }, 400);
    return c.json({ ok: true, file: r.file, summary: r.summary });
  });
}
