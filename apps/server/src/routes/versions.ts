import type { Hono } from 'hono';
import { activeDelegates } from '../delegate';
import { HttpError, kindOf, onProjectWrite, projectDir } from '../store';
import { createVersion, listVersions, noteProjectWrite, restoreVersion, VersionFormatError, versionDetail, VERSION_ID } from '../versions';

// the project-level version store hears every write the server makes (`.design/version-history.md`)
onProjectWrite(noteProjectWrite);

const project = async (p: string): Promise<void> => {
  projectDir(p);
  if (!(await kindOf(projectDir(p)))) throw new HttpError(404, 'noProject', { name: p });
};

/** Project-level version history: the timeline, one version's diff against now, a manual version and a restore. */
export function registerVersions(app: Hono): void {
  app.get('/api/projects/:p/versions', async (c) => {
    const p = c.req.param('p');
    await project(p);
    return c.json(await listVersions(p));
  });

  /** Save a version by hand, with an optional note. `version` is null when nothing changed since the last one. */
  app.post('/api/projects/:p/versions', async (c) => {
    const p = c.req.param('p');
    await project(p);
    const { note } = await c.req.json<{ note?: string }>().catch(() => ({ note: undefined }));
    return c.json({ version: await createVersion(p, typeof note === 'string' ? note : undefined) });
  });

  /** One version, and what restoring it over the project as it is now would change. */
  app.get('/api/projects/:p/versions/:id', async (c) => {
    const p = c.req.param('p');
    await project(p);
    const id = c.req.param('id');
    if (!VERSION_ID.test(id)) throw new HttpError(404, 'versionMissing');
    try {
      const detail = await versionDetail(p, id);
      if (!detail) throw new HttpError(404, 'versionMissing');
      return c.json(detail);
    } catch (e) {
      if (e instanceof VersionFormatError) throw new HttpError(400, 'versionFormat');
      throw e;
    }
  });

  /**
   * Restore a version: the current state becomes a version first, the chosen files are written forward,
   * and the restored state becomes a version of its own. Refused while Claude Code runs.
   */
  app.post('/api/projects/:p/versions/:id/restore', async (c) => {
    const p = c.req.param('p');
    await project(p);
    const id = c.req.param('id');
    if (!VERSION_ID.test(id)) throw new HttpError(404, 'versionMissing');
    if (activeDelegates.has(p)) throw new HttpError(409, 'delegateRunning');
    try {
      return c.json(await restoreVersion(p, id, `restored version ${id}`));
    } catch (e) {
      if (e instanceof VersionFormatError) throw new HttpError(e.message === 'format' ? 400 : 404, e.message === 'format' ? 'versionFormat' : 'versionMissing');
      throw e;
    }
  });
}
