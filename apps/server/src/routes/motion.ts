import type { Context, Hono } from 'hono';
import { editMotion, isBeatsPath, isMotionFile, isRecipePath, type MotionEditError, type MotionEditResult } from '@dc/core';
import type { TFunction } from '@dc/i18n';
import { activeDelegates } from '../delegate';
import { publish, record } from '../hub';
import { trOf } from '../i18n';
import { logInfo } from '../log';
import { HttpError, kindOf, projectDir, readFolder, withLock, writeAtomic } from '../store';

/** A failed edit in the caller's words: which op, and why (`cli.motionEdit.<code>`). */
export function motionEditMessage(tf: TFunction, e: MotionEditError): string {
  const t = tf as unknown as (key: string, params?: Record<string, string | number>) => string;
  return t('cli.motionEdit.op', { n: e.op + 1, message: t(`cli.motionEdit.${e.code}`, e.params) });
}

/**
 * Typed motion edits written to a project (`.design/motion-stack.md` §7): the pure ops of core's
 * `motionEdit.ts` over the scene files as they are on disk, written through the same `writeAtomic`
 * every editor save takes, so an open editor shows them live and the change log credits them to an
 * edit from outside the editor. Refused while Claude Code works on the project: its run would read
 * files that changed under it. `dry` reports the changes and writes nothing.
 */
export async function applyMotionEdit(name: string, ops: unknown, o: { dry?: boolean } = {}): Promise<MotionEditResult> {
  if (activeDelegates.has(name)) throw new HttpError(409, 'motionRunning');
  return withLock(name, async () => {
    const all = await readFolder(projectDir(name));
    const files: Record<string, string> = {};
    for (const [path, f] of Object.entries(all)) if (isMotionFile(path) || isRecipePath(path) || isBeatsPath(path)) files[path] = f.content;
    const r = editMotion(files, ops);
    if (!r.ok || o.dry) return r;
    for (const [path, content] of Object.entries(r.files)) {
      const version = await writeAtomic(name, path, content);
      publish(name, { type: 'file', path, content, version, actor: 'external' });
      const lines = r.changes.filter((c) => c.file === path).map((c) => `${c.element} ${c.attr}${c.after === null ? ' removed' : ` → ${c.after}`}`);
      await record(name, { actor: 'external', file: path, summary: `motion edit: ${lines.join('; ')}`, version });
    }
    logInfo('motion.edit', { project: name, ops: Array.isArray(ops) ? ops.length : 0, files: Object.keys(r.files).length, changes: r.changes.length });
    return r;
  });
}

export function registerMotion(app: Hono): void {
  /** The effects the project and the person's own folder keep (`?q=` words, `?scope=`), and the project's copies that are behind. */
  app.get('/api/projects/:p/effects', async (c) => {
    const p = c.req.param('p');
    if ((await kindOf(projectDir(p))) !== 'motion') throw new HttpError(400, 'motionOnly');
    const fx = await import('../effects');
    const scope = c.req.query('scope');
    return c.json({
      effects: await fx.listEffects(projectDir(p), { query: c.req.query('q'), scope: scope === 'project' || scope === 'mine' ? scope : 'all' }),
      updates: await fx.effectUpdates(projectDir(p)),
    });
  });
  /** `{ name }`: "Save to my effects" (the person's choice, never automatic) or "use" (copy one of theirs into the project). */
  const effectsWrite = async (c: Context, what: 'save' | 'use') => {
    const p = c.req.param('p') ?? '';
    if ((await kindOf(projectDir(p))) !== 'motion') throw new HttpError(400, 'motionOnly');
    const body = await c.req.json<{ name?: string }>().catch(() => ({}) as { name?: string });
    if (!body.name) throw new HttpError(400, 'effectsNeedName');
    const fx = await import('../effects');
    const r = what === 'save' ? await fx.saveEffect(projectDir(p), body.name, p) : await fx.useEffect(projectDir(p), body.name);
    if (!r.ok) throw new HttpError(r.reason === 'missing' ? 404 : 400, r.reason === 'missing' ? 'effectsMissing' : 'effectsProblems', { name: body.name, detail: r.detail ?? '' });
    return c.json(r);
  };
  app.post('/api/projects/:p/effects/save', (c) => effectsWrite(c, 'save'));
  app.post('/api/projects/:p/effects/use', (c) => effectsWrite(c, 'use'));

  /** `{ ops, dry? }` → the changes made (or that would be made), and what the planner now says about each changed scene. */
  app.post('/api/projects/:p/motion/edit', async (c) => {
    const p = c.req.param('p');
    if ((await kindOf(projectDir(p))) !== 'motion') throw new HttpError(400, 'motionOnly');
    const body = await c.req.json<{ ops?: unknown; dry?: boolean }>().catch(() => ({}) as { ops?: unknown; dry?: boolean });
    const r = await applyMotionEdit(p, body.ops, { dry: body.dry === true });
    if (!r.ok) return c.json({ error: motionEditMessage(trOf(c), r.error), code: r.error.code, op: r.error.op }, 400);
    return c.json(r);
  });
}
