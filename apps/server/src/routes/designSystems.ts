import type { Hono } from 'hono';
import { editIndex } from './shared';
import { CANVAS_FILE, DECK_FILE, DOC_INDEX, DS_INDEX, DS_TOKENS, deckSize, dsFolderOf, dsGlance, isStarterCover, newSlideSource, parseDeck, parseDsIndex, resolveTokens, slideFile, type DsFont, type DsHostedFont, type ProjectKind, type DsRecord, lookOf, lookTokens } from '@dc/core';
import { HttpError, isProjectName, kindOf, projectDir, resolveKey, readAsset, readOne, removeFile, withLock, writeAsset, writeAtomic, versionOf, lookDescription } from '../store';
import { publish, record } from '../hub';
import { trOf } from '../i18n';

/** The index each kind keeps its installed design systems in. */
const INDEX_OF = { design: CANVAS_FILE, slides: DECK_FILE, docs: DOC_INDEX } as const;
type InstallableKind = keyof typeof INDEX_OF;
const installableKind = (kind: ProjectKind | null): kind is InstallableKind => kind === 'design' || kind === 'slides' || kind === 'docs';

/** The records a canvas, deck or doc keeps, read without going through the editor. */
async function installedRecords(p: string, kind: keyof typeof INDEX_OF): Promise<DsRecord[]> {
  const text = (await readOne(p, INDEX_OF[kind]))?.content;
  try {
    const list = (JSON.parse(text ?? '{}').designSystems ?? []) as unknown;
    return (Array.isArray(list) ? list : []).filter(
      (r): r is DsRecord => !!r && typeof r === 'object' && typeof (r as DsRecord).namespace === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test((r as DsRecord).namespace),
    );
  } catch {
    return [];
  }
}

/** A design system's own tokens, where an installed copy came from (`artifact`): a built-in look or a project. */
interface DsSource {
  title: string;
  artifact: string;
  content: string;
  version: string;
  /** what re-installing it names */
  choice: { from: string } | { look: string };
}

const BUILTIN_RE = /^builtin:([a-z0-9][a-z0-9-]{0,63})$/;
const PROJECT_RE = /^projects\/([A-Za-z0-9][A-Za-z0-9_-]{0,63})$/;

/**
 * Read the source of an installed record without writing anything (`.design/design-system-unified.md`):
 * a built-in look's tokens are rebuilt with the copy's own title, a project's `tokens.json` is read. The state
 * compares the source with what this project's copy actually holds (so an Undo or a hand edit counts), not only
 * with the record. A source that is gone or cannot be read is a state, never an exception; the copy stays as it is.
 */
async function dsSourceOf(p: string, rec: DsRecord): Promise<{ source: DsSource; state: 'current' | 'changed' } | { state: 'missing' | 'unreadable' }> {
  const builtin = BUILTIN_RE.exec(rec.artifact);
  if (builtin) {
    const look = lookOf(builtin[1]);
    if (!look) return { state: 'unreadable' };
    // the copy was written with the record's title; comparing content (not the translated name) survives a language switch
    const content = lookTokens(look, rec.title);
    const version = versionOf(content);
    const copy = await readOne(p, `ds/${rec.namespace}/tokens.json`);
    return {
      source: { title: rec.title, artifact: rec.artifact, content, version, choice: { look: look.id } },
      state: copy?.version === version ? 'current' : 'changed',
    };
  }
  const project = PROJECT_RE.exec(rec.artifact);
  if (!project) return { state: 'unreadable' };
  try {
    if ((await kindOf(projectDir(project[1]))) !== 'design-system') return { state: 'missing' };
    const tokens = await readOne(project[1], DS_TOKENS);
    if (!tokens) return { state: 'missing' };
    const title = parseDsIndex((await readOne(project[1], DS_INDEX))?.content).title || rec.title;
    // what this project actually holds, not only what the record last said: an Undo or a hand edit of the copy counts
    const copy = await readOne(p, `ds/${rec.namespace}/tokens.json`);
    return {
      source: { title, artifact: rec.artifact, content: tokens.content, version: tokens.version, choice: { from: project[1] } },
      state: copy?.version === tokens.version ? 'current' : 'changed',
    };
  } catch {
    return { state: 'unreadable' };
  }
}

/** Register a deck's typefaces for the fonts a system brought, replacing the ones its previous copy had. */
function syncFaces(json: Record<string, unknown>, folder: string, fonts: DsFont[], hosted: DsHostedFont[], copied: string[]): void {
  const faces = (json.faces && typeof json.faces === 'object' ? json.faces : {}) as Record<string, { family: string; src?: string; href?: string; ds?: string }>;
  for (const [key, f] of Object.entries(faces)) if (f && (f.ds === folder || (typeof f.src === 'string' && f.src.startsWith(`ds/${folder}/`)))) delete faces[key];
  const key = (family: string) => family.toLowerCase().replace(/\s+/g, '-');
  for (const f of fonts) {
    if (!copied.includes(f.file)) continue;
    const k = key(f.family);
    if (!faces[k] && Object.keys(faces).length < 4) faces[k] = { family: f.family, src: `ds/${folder}/${f.file}`, ds: folder };
  }
  for (const h of hosted) {
    const k = key(h.family);
    if (!faces[k] && Object.keys(faces).length < 4) faces[k] = { family: h.family, href: h.href, ds: folder };
  }
  json.faces = faces;
}

/** Design systems: install one into a canvas, deck or doc, tokens, components. */
export function registerDesignSystems(app: Hono): void {
  /**
   * Install a project design system or a built-in look into a canvas, deck or doc, the way
   * the original installs one: the project keeps its own copy of tokens.json (and
   * the font files it names) under ds/<folder>/, and one record in its index's
   * designSystems. A deck also gets the system's font files as typefaces. A doc keeps
   * only the copy and the record: which theme it wears is its own `theme` (the editor writes it).
   */
  app.post('/api/projects/:p/design-systems', async (c) => {
    const p = c.req.param('p');
    const { from: named, look: lookId } = await c.req.json<{ from?: string; look?: string }>();
    const from = named === undefined ? undefined : resolveKey(named);
    if (lookId !== undefined && from !== undefined) throw new HttpError(400, 'badDesignSystemName');
    const builtin = lookId !== undefined ? lookOf(String(lookId)) : undefined;
    if (lookId !== undefined && !builtin) throw new HttpError(400, 'badLook', { look: String(lookId) });
    if (!builtin && !isProjectName(from ?? '')) throw new HttpError(400, 'badDesignSystemName');
    const kind = await kindOf(projectDir(p));
    if (!installableKind(kind)) throw new HttpError(400, 'installOnlyInto');
    if (!builtin && (await kindOf(projectDir(from!))) !== 'design-system') throw new HttpError(404, 'notDesignSystem', { name: from! });
    const index = builtin
      ? { title: trOf(c)(`ds.look.${builtin.id}`, { defaultValue: builtin.id }), namespace: `look-${builtin.id}` }
      : parseDsIndex((await readOne(from!, DS_INDEX))?.content);
    const content = builtin ? lookTokens(builtin, index.title) : null;
    const tokens = content !== null ? { content, version: versionOf(content) } : await readOne(from!, DS_TOKENS);
    if (!tokens) throw new HttpError(409, 'noTokens', { name: from! });
    const folder = dsFolderOf(index.namespace);
    return withLock(p, async () => {
      const rel = `ds/${folder}/tokens.json`;
      const v = await writeAtomic(p, rel, tokens.content);
      publish(p, { type: 'file', path: rel, content: tokens.content, version: v, actor: 'human' });
      // a look with words of its own is more than values: its description goes beside the copy, for the agent that reads the project
      const readme = builtin ? lookDescription(builtin, index.title, trOf(c)) : undefined;
      if (readme !== undefined) {
        const rv = await writeAtomic(p, `ds/${folder}/README.md`, readme);
        publish(p, { type: 'file', path: `ds/${folder}/README.md`, content: readme, version: rv, actor: 'human' });
      }
      const resolved = resolveTokens(tokens.content);
      const fonts = resolved.fonts;
      const copied: string[] = [];
      for (const f of fonts) {
        const bytes = builtin ? null : await readAsset(from!, f.file).catch(() => null);
        if (!bytes) continue;
        await writeAsset(p, `ds/${folder}/${f.file}`, new Uint8Array(bytes));
        copied.push(f.file);
      }
      // a built-in look's version comes from its own values with a fixed name: its title is translated, and a
      // language switch must not read as a new version (`.design/design-system-unified.md`)
      const version = builtin ? versionOf(lookTokens(builtin, 'builtin')) : tokens.version;
      const rec: DsRecord = { title: index.title, namespace: folder, artifact: builtin ? `builtin:${builtin.id}` : `projects/${from}`, version, copiedAt: new Date().toISOString() };
      await editIndex(
        p,
        INDEX_OF[kind],
        (json) => {
          const list = (Array.isArray(json.designSystems) ? json.designSystems : []) as DsRecord[];
          const at = list.findIndex((r) => r && r.namespace === folder);
          if (at >= 0) list[at] = rec;
          else list.push(rec);
          json.designSystems = list;
          if (kind === 'slides') syncFaces(json, folder, fonts, resolved.hosted, copied);
        },
        `design system ${index.title} installed`,
      );
      // A deck that is still only its starter cover takes the system's paint, so the look
      // the person picked is what they see first; a deck already designed keeps its slides.
      if (kind === 'slides') {
        const deck = parseDeck((await readOne(p, DECK_FILE))?.content ?? '{}');
        const cover = deck.cover ?? deck.order[0];
        const rel = cover ? slideFile(cover) : '';
        const cur = rel ? await readOne(p, rel) : undefined;
        if (rel && isStarterCover(cur?.content, deck)) {
          const glance = dsGlance(resolved);
          const paint = { background: glance.paper ?? glance.surface, color: glance.ink, family: glance.headingFont ?? glance.bodyFont };
          if (paint.background && paint.color) {
            const content = newSlideSource(cover!, { title: deck.title, body: '', size: deckSize(deck), titleSize: 112, paint });
            const v = await writeAtomic(p, rel, content);
            publish(p, { type: 'file', path: rel, content, version: v, actor: 'human' });
            await record(p, { actor: 'human', file: rel, summary: `starter cover painted from ${index.title}`, version: v });
          }
        }
      }
      return c.json({ record: rec, fonts: copied });
    });
  });

  /**
   * Where each installed system stands against its source (`.design/design-system-unified.md`): `current`,
   * `changed`, `missing` (the source project is gone or has no tokens) or `unreadable`. Read-only, and never
   * polled: the editor asks when the project opens and when the Theme panel opens.
   */
  app.post('/api/projects/:p/design-systems/check', async (c) => {
    const p = c.req.param('p');
    const kind = await kindOf(projectDir(p));
    if (!installableKind(kind)) return c.json({ systems: [] });
    const systems = [];
    for (const rec of await installedRecords(p, kind)) {
      const found = await dsSourceOf(p, rec);
      systems.push({
        namespace: rec.namespace,
        title: rec.title,
        artifact: rec.artifact,
        state: found.state,
        ...('source' in found ? { version: found.source.version } : {}),
      });
    }
    return c.json({ systems });
  });

  /** An installed system's current source tokens, for the editor's explicit Sync; the copy stays as it is until it writes them. */
  app.get('/api/projects/:p/design-systems/source', async (c) => {
    const p = c.req.param('p');
    const namespace = c.req.query('namespace') ?? '';
    const kind = await kindOf(projectDir(p));
    if (!installableKind(kind)) throw new HttpError(400, 'installOnlyInto');
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(namespace)) throw new HttpError(400, 'badNamespace');
    const rec = (await installedRecords(p, kind)).find((r) => r.namespace === namespace);
    if (!rec) throw new HttpError(404, 'noDesignSystem', { name: namespace });
    const found = await dsSourceOf(p, rec);
    if (!('source' in found)) throw new HttpError(409, 'dsSourceUnavailable', { name: rec.title });
    return c.json({ tokens: found.source.content, version: found.source.version, title: found.source.title, artifact: rec.artifact, source: found.source.choice, state: found.state });
  });

  app.delete('/api/projects/:p/design-systems', async (c) => {
    const p = c.req.param('p');
    const folder = c.req.query('namespace') ?? '';
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(folder)) throw new HttpError(400, 'badNamespace');
    const kind = await kindOf(projectDir(p));
    if (!installableKind(kind)) throw new HttpError(400, 'notCanvasOrDeck');
    return withLock(p, async () => {
      await editIndex(
        p,
        INDEX_OF[kind],
        (json) => {
          // a doc wearing the system it removes goes back to its own look
          const wearing = (json.theme as { system?: string } | undefined)?.system === folder;
          if (wearing && kind === 'docs') delete json.theme;
          json.designSystems = ((Array.isArray(json.designSystems) ? json.designSystems : []) as DsRecord[]).filter((r) => r?.namespace !== folder);
        },
        `design system ${folder} removed`,
      );
      for (const file of ['tokens.json', 'README.md']) {
        const rel = `ds/${folder}/${file}`;
        if (await readOne(p, rel)) {
          await removeFile(p, rel);
          publish(p, { type: 'delete', path: rel, actor: 'human' });
        }
      }
      return c.json({ ok: true });
    });
  });
}
