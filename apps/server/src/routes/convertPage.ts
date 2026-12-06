import type { Hono } from 'hono';
import { access, cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { TFunction } from '@dc/i18n';
import {
  CANVAS_FILE,
  convertPage,
  DECK_FILE,
  MOTION_FILE,
  deckSize,
  formatNameOf,
  parseCanvas,
  parseDeck,
  parseMotion,
  primaryFormat,
  sceneFile,
  sceneIdOf,
  slideFile,
  slideIdOf,
  stringifyCanvas,
  stringifyDeck,
  type DeckJson,
  type MotionJson,
  type PageKind,
  type PageLoss,
  type PageUnit,
} from '@dc/core';
import { HttpError, entryRel, isProjectName, kindOf, projectDir, projectNameTaken, readEntry, readOne, resolveKey, withLock, writeAtomic } from '../store';
import { trOf } from '../i18n';
import { logInfo } from '../log';

interface ConvertedBody {
  name: string;
  kind: PageKind;
  id: string;
  title: string;
  losses: number;
  report: string;
}

/** A project name not in use: the one asked for (or `<project>-<kind>`), then `-2`, `-3` …, valid and at most 64 characters. */
function uniqueName(base: string): string {
  const stem = base.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '') || 'page';
  if (!projectNameTaken(stem)) return stem;
  for (let i = 2; ; i++) {
    const name = `${stem.slice(0, 62)}-${i}`;
    if (!projectNameTaken(name)) return name;
  }
}

/** The source page, its size and the index data a conversion needs. */
async function readPage(
  p: string,
  kind: PageKind,
  page: string,
): Promise<{ unit: PageUnit; sourceKind: PageKind }> {
  if (kind === 'slides') {
    const deckState = await readOne(p, DECK_FILE);
    if (!deckState) throw new HttpError(404, 'noProject', { name: p });
    const deck = parseDeck(deckState.content);
    const id = slideIdOf(page) ?? page.replace(/^slides\//, '').replace(/\.html$/i, '');
    const state = await readOne(p, slideFile(id));
    if (!state) throw new HttpError(404, 'convertPageNoPage', { page });
    const imports = Array.isArray((deck as DeckJson & { imports?: unknown }).imports) ? ((deck as DeckJson & { imports?: unknown }).imports as unknown[]) : [];
    return {
      sourceKind: 'slides',
      unit: { kind: 'slides', id, source: state.content, size: deckSize(deck), faces: deck.faces, extraAssets: importPaths(imports) },
    };
  }
  if (kind === 'motion') {
    const state = await readOne(p, MOTION_FILE);
    if (!state) throw new HttpError(404, 'noProject', { name: p });
    const motion = parseMotion(state.content);
    const id = sceneIdOf(page) ?? page.replace(/^scenes\//, '').replace(/\.html$/i, '');
    const scene = await readOne(p, sceneFile(id));
    if (!scene) throw new HttpError(404, 'convertPageNoPage', { page });
    const format = primaryFormat(motion);
    const imports = Array.isArray((motion as MotionJson & { imports?: unknown }).imports) ? ((motion as MotionJson & { imports?: unknown }).imports as unknown[]) : [];
    return {
      sourceKind: 'motion',
      unit: { kind: 'motion', id, source: scene.content, size: motion.formats[format]?.size ?? [1920, 1080], faces: motion.faces, extraAssets: importPaths(imports) },
    };
  }
  const state = await readOne(p, CANVAS_FILE);
  if (!state) throw new HttpError(404, 'noProject', { name: p });
  const canvas = parseCanvas(state.content);
  const file = canvas.boards[page] ? page : page.endsWith('.dc.html') ? page : `${page}.dc.html`;
  const entry = canvas.boards[file];
  if (!entry) throw new HttpError(404, 'convertPageNoPage', { page });
  const board = await readOne(p, file);
  if (!board) throw new HttpError(404, 'convertPageNoPage', { page });
  return {
    sourceKind: 'design',
    unit: { kind: 'design', id: file, source: board.content, size: [entry.w, entry.h], title: entry.title },
  };
}

function importPaths(imports: unknown[]): string[] {
  const out: string[] = [];
  for (const rec of imports) {
    if (!rec || typeof rec !== 'object') continue;
    for (const key of ['path', 'poster']) {
      const v = (rec as Record<string, unknown>)[key];
      if (typeof v === 'string') out.push(v);
    }
  }
  return out;
}

function kindLabelKey(kind: PageKind): 'crossKind.kind.design' | 'crossKind.kind.slides' | 'crossKind.kind.motion' {
  return `crossKind.kind.${kind}` as 'crossKind.kind.design' | 'crossKind.kind.slides' | 'crossKind.kind.motion';
}

function lossText(t: TFunction, l: PageLoss): string {
  const v = { detail: l.detail ?? '', count: l.count ?? 0 };
  switch (l.code) {
    case 'renamed':
      return t('crossKind.loss.renamed', v);
    case 'hiddenRemoved':
      return t('crossKind.loss.hiddenRemoved', v);
    case 'transitionMagic':
      return t('crossKind.loss.transitionMagic', v);
    case 'transitionUnknown':
      return t('crossKind.loss.transitionUnknown', v);
    case 'buildsAsEntrances':
      return t('crossKind.loss.buildsAsEntrances', v);
    case 'timingDropped':
      return t('crossKind.loss.timingDropped', v);
    case 'formatOverridesDropped':
      return t('crossKind.loss.formatOverridesDropped', v);
    case 'embedsNotOnCanvas':
      return t('crossKind.loss.embedsNotOnCanvas', v);
    case 'embedSeekAdded':
      return t('crossKind.loss.embedSeekAdded', v);
    case 'templateLogic':
      return t('crossKind.loss.templateLogic', v);
    case 'tagMapped':
      return t('crossKind.loss.tagMapped', v);
    case 'helmetStyleDropped':
      return t('crossKind.loss.helmetStyleDropped', v);
    case 'scriptDropped':
      return t('crossKind.loss.scriptDropped', v);
    case 'eventsDropped':
      return t('crossKind.loss.eventsDropped', v);
    case 'notesToSticky':
      return t('crossKind.loss.notesToSticky', v);
    case 'resized':
      return t('crossKind.loss.resized', v);
    case 'externalUrl':
      return t('crossKind.loss.externalUrl', v);
    case 'missingAsset':
      return t('crossKind.loss.missingAsset', v);
    case 'extraRootsDropped':
      return t('crossKind.loss.extraRootsDropped', v);
  }
}

/** The report kept in the new project, as Markdown, in the person's language. */
function renderReport(
  t: TFunction,
  from: { kind: PageKind; page: string; project: string; size: [number, number] },
  to: { kind: PageKind; name: string },
  losses: PageLoss[],
  assets: string[],
  extras: PageLoss[],
): string {
  const all = [...losses, ...extras];
  const lines: string[] = [];
  lines.push(`# ${t('crossKind.report.title')}`, '');
  lines.push(t('crossKind.report.from', { kind: t(kindLabelKey(from.kind)), page: from.page, project: from.project, size: `${from.size[0]}×${from.size[1]}` }), '');
  lines.push(t('crossKind.report.to', { kind: t(kindLabelKey(to.kind)), name: to.name }), '');
  lines.push(`## ${t('crossKind.report.losses')}`, '');
  if (all.length) for (const l of all) lines.push(`- ${lossText(t, l)}`);
  else lines.push(t('crossKind.report.none'));
  lines.push('');
  if (assets.length) {
    lines.push(`## ${t('crossKind.report.assets')}`, '');
    for (const a of assets) lines.push(`- \`${a}\``);
    lines.push('');
  }
  return lines.join('\n');
}

/** The target kind's first files: one page, the index around it, and a sticky note for speaker notes on a canvas. */
async function writeTarget(
  name: string,
  to: PageKind,
  page: ReturnType<typeof convertPage>,
  title: string,
): Promise<void> {
  if (to === 'slides') {
    const deck = parseDeck(
      JSON.stringify({
        v: 4,
        title,
        size: page.size,
        createdOnFiles: { v: 1, at: new Date().toISOString() },
        cover: page.id,
        order: [page.id],
        sections: {},
        faces: page.faces ?? {},
        designSystems: [],
      }),
    );
    await writeAtomic(name, slideFile(page.id), page.source);
    await writeAtomic(name, DECK_FILE, stringifyDeck(deck));
    return;
  }
  if (to === 'motion') {
    const format = formatNameOf(page.size);
    const motion: MotionJson = { v: 1, title, formats: { [format]: { size: page.size } }, fps: 30, order: [page.id], audio: [], faces: page.faces ?? {} };
    await writeAtomic(name, sceneFile(page.id), page.source);
    await writeAtomic(name, MOTION_FILE, JSON.stringify(motion, null, 2) + '\n');
    return;
  }
  const noteId = 'n1';
  const canvas = parseCanvas(
    JSON.stringify({
      v: 3,
      title,
      createdOnFiles: { v: 1, at: new Date().toISOString() },
      boards: { [page.id]: { x: 0, y: 0, w: page.size[0], h: page.size[1], title: page.title } },
      order: [page.id],
      notes: page.note ? { [noteId]: { x: page.size[0] + 80, y: 0, text: page.note } } : {},
      pages: [],
      launch: { view: 'canvas' },
      designSystems: [],
    }),
  );
  await writeAtomic(name, page.id, page.source);
  await writeAtomic(name, CANVAS_FILE, stringifyCanvas(canvas));
}

/** Copy one file from the source project into the new one, at the same relative path. */
async function copyFile(from: string, dir: string, rel: string, notes: PageLoss[]): Promise<void> {
  const bytes = await readEntry(from, rel);
  if (!bytes) {
    notes.push({ code: 'missingAsset', detail: rel });
    return;
  }
  const dest = join(dir, rel);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}

/**
 * Send one page of the open project to a new project of another kind (.design/cross-kind-pages.md).
 * The source is only read; the new folder is written in one go and removed again if any write fails.
 */
export function registerConvertPage(app: Hono): void {
  app.post('/api/projects/:p/convert-page', async (c) => {
    const p = c.req.param('p');
    const kind = await kindOf(projectDir(p));
    if (kind !== 'slides' && kind !== 'motion' && kind !== 'design') throw new HttpError(400, 'convertPageNoKind');
    const body = await c.req.json<{ page?: unknown; to?: unknown; name?: unknown }>().catch(() => ({}) as { page?: unknown; to?: unknown; name?: unknown });
    const pageArg = typeof body.page === 'string' ? body.page.trim() : '';
    const to = body.to;
    if (!pageArg) throw new HttpError(400, 'convertPageNoPage', { page: '' });
    if (to !== 'slides' && to !== 'motion' && to !== 'design') throw new HttpError(400, 'convertPageBadTarget');
    if (to === kind) throw new HttpError(400, 'convertPageSameKind');
    const { unit } = await readPage(p, kind, pageArg);
    const result = convertPage(unit, { to });
    const t = trOf(c);
    const requested = typeof body.name === 'string' ? body.name.trim() : '';
    if (requested && !isProjectName(requested)) throw new HttpError(400, 'badProjectName');
    const name = uniqueName(requested || `${resolveKey(p)}-${to === 'design' ? 'canvas' : to}`);
    const title = result.title || t(kindLabelKey(to));
    const dir = projectDir(name);
    const extras: PageLoss[] = [];
    try {
      await withLock(name, async () => {
        await mkdir(dir, { recursive: true });
        await writeTarget(name, to, result, title);
        // copy the files the page references; an uploads/ folder is copied whole so linked copies travel
        const folders = new Set<string>();
        for (const rel of result.assets) {
          const segs = rel.split('/');
          if (segs[0] === 'uploads' && segs.length > 2) {
            folders.add(segs[1] === 'linked' && segs.length > 3 ? segs.slice(0, 3).join('/') : segs.slice(0, 2).join('/'));
          } else {
            await copyFile(p, dir, rel, extras);
          }
        }
        for (const folder of folders) {
          await cp(join(projectDir(p), folder), join(dir, folder), { recursive: true, force: true }).catch(() => extras.push({ code: 'missingAsset', detail: folder }));
        }
        const report = renderReport(t, { kind, page: unit.id, project: p, size: unit.size }, { kind: to, name }, result.losses, result.assets, extras);
        await writeFile(join(dir, 'CONVERSION.md'), report, 'utf8');
      });
    } catch (e) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    logInfo('page.converted', { project: p, page: unit.id, to, created: name });
    const answer: ConvertedBody = {
      name,
      kind: to,
      id: result.id,
      title: result.title,
      losses: result.losses.length + extras.length,
      report: renderReport(t, { kind, page: unit.id, project: p, size: unit.size }, { kind: to, name }, result.losses, result.assets, extras),
    };
    return c.json(answer);
  });

  /** Copy media a pasted page references from another project into this one, by path; existing files are kept. */
  app.post('/api/projects/:p/copy-assets', async (c) => {
    const p = c.req.param('p');
    if (!(await kindOf(projectDir(p)))) throw new HttpError(404, 'noProject', { name: p });
    const body = await c.req.json<{ from?: unknown; paths?: unknown }>().catch(() => ({}) as { from?: unknown; paths?: unknown });
    const from = typeof body.from === 'string' ? body.from : '';
    if (!from || !Array.isArray(body.paths)) throw new HttpError(400, 'badRequest', { detail: 'from and paths' });
    if (!(await kindOf(projectDir(from)))) throw new HttpError(404, 'noProject', { name: from });
    const copied: string[] = [];
    const missing: string[] = [];
    const folders = new Set<string>();
    for (const raw of body.paths) {
      if (typeof raw !== 'string') continue;
      let rel: string;
      try {
        rel = entryRel(raw);
      } catch {
        missing.push(raw);
        continue;
      }
      if (!/^(assets|uploads|fonts|ds)\//.test(rel)) {
        missing.push(rel);
        continue;
      }
      const segs = rel.split('/');
      if (segs[0] === 'uploads' && segs.length > 2) {
        // a linked page's frozen dashboard or an imported artboard's siblings travel with it
        folders.add(segs[1] === 'linked' && segs.length > 3 ? segs.slice(0, 3).join('/') : segs.slice(0, 2).join('/'));
        continue;
      }
      const bytes = await readEntry(from, rel);
      if (!bytes) {
        missing.push(rel);
        continue;
      }
      const dest = join(projectDir(p), rel);
      try {
        await access(dest);
        copied.push(rel);
        continue;
      } catch {
        // not there yet
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, bytes);
      copied.push(rel);
    }
    for (const folder of folders) {
      try {
        await cp(join(projectDir(from), folder), join(projectDir(p), folder), { recursive: true, force: false, errorOnExist: false });
        copied.push(folder);
      } catch {
        missing.push(folder);
      }
    }
    return c.json({ copied, missing });
  });
}
