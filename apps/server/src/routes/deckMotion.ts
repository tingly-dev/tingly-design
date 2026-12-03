import type { Hono } from 'hono';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DECK_FILE, MOTION_FILE, convertDeckToMotion, deckOrder, formatTime, parseDeck, sceneFile, slideFile, type ConvertNote, type ConvertReport } from '@dc/core';
import type { TFunction } from '@dc/i18n';
import { HttpError, isProjectName, kindOf, projectDir, projectNameTaken, readEntry, readOne, resolveKey, withLock, writeAtomic } from '../store';
import { trOf } from '../i18n';
import { logInfo } from '../log';

/** One deck slide converted: its id and the scene source the core built. */
interface ConvertedBody {
  name: string;
  scenes: number;
  skipped: number;
  report: string;
}

/** A project name not in use: the one asked for (or `<deck>-motion`), then `-2`, `-3` …, valid and at most 64 characters. */
function uniqueName(base: string): string {
  const stem = base.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/, '') || 'motion';
  if (!projectNameTaken(stem)) return stem;
  for (let i = 2; ; i++) {
    const name = `${stem.slice(0, 62)}-${i}`;
    if (!projectNameTaken(name)) return name;
  }
}

/** The names of the slides folders directly under a project. */
async function slideFiles(p: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  try {
    const names = await readdir(join(projectDir(p), 'slides'));
    return names.filter((n) => /\.html$/i.test(n)).map((n) => `slides/${n}`);
  } catch {
    return [];
  }
}

/** A human duration for the report: `3s`, `5.5s`, `1m 4s`. */
function duration(ms: number): string {
  if (ms < 60_000) return formatTime(ms);
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function noteText(t: TFunction, n: ConvertNote): string {
  const v = { slide: n.slide ?? '', detail: n.detail ?? '' };
  switch (n.code) {
    case 'magic':
      return t('slides.convert.report.noteMagic', v);
    case 'unknownTransition':
      return t('slides.convert.report.noteUnknownTransition', v);
    case 'externalImage':
      return t('slides.convert.report.noteExternalImage', v);
    case 'renamed':
      return t('slides.convert.report.noteRenamed', v);
    case 'embeddedSeek':
      return t('slides.convert.report.noteEmbeddedSeek', v);
    case 'missingAsset':
      return t('slides.convert.report.noteMissingAsset', v);
    case 'unreadable':
      return t('slides.convert.report.noteUnreadable', v);
  }
}

/** The report kept in the new project, as Markdown, in the person's language. */
function renderReport(t: TFunction, report: ConvertReport, extras: ConvertNote[]): string {
  const notes = [...report.notes, ...extras];
  const lines: string[] = [];
  lines.push(`# ${t('slides.convert.report.title')}`, '');
  lines.push(t('slides.convert.report.from', { deck: report.deckTitle, size: `${report.size[0]}×${report.size[1]}` }), '');
  lines.push(t('slides.convert.report.totals', { count: report.scenes.length, duration: duration(report.durationMs) }), '');
  lines.push(`## ${t('slides.convert.report.scenes')}`, '');
  lines.push(t('slides.convert.report.sceneHeader'));
  report.scenes.forEach((s, i) => {
    const builds = s.builds.length
      ? s.builds
          .map((b) => t(b.auto ? 'slides.convert.report.buildAuto' : 'slides.convert.report.buildItem', { time: formatTime(b.startMs), preset: b.preset }))
          .join('; ')
      : t('slides.convert.report.noBuilds');
    lines.push(`| ${i + 1} | ${s.slide} | ${s.id} | ${duration(s.durationMs)} | ${s.transition} | ${builds} |`);
  });
  lines.push('');
  if (report.skipped.length) {
    lines.push(`## ${t('slides.convert.report.skipped')}`, '');
    for (const s of report.skipped) lines.push(`- ${t(s.code === 'hidden' ? 'slides.convert.report.skipHidden' : 'slides.convert.report.skipEmpty', { slide: s.slide })}`);
    lines.push('');
  }
  if (notes.length) {
    lines.push(`## ${t('slides.convert.report.notes')}`, '');
    for (const n of notes) lines.push(`- ${noteText(t, n)}`);
    lines.push('');
  }
  if (report.assets.length) {
    lines.push(`## ${t('slides.convert.report.assets')}`, '');
    for (const a of report.assets) lines.push(`- \`${a}\``);
    lines.push('');
  }
  if (!report.skipped.length && !notes.length) lines.push(t('slides.convert.report.nothing'), '');
  return lines.join('\n');
}

/**
 * Convert a deck into a new motion project (.design/deck-to-motion.md). The deck is only read;
 * the new folder is written in one go and removed again if any write fails, so a failed
 * conversion leaves no half-made project. Returns the new project's name and the report.
 */
export function registerDeckMotion(app: Hono): void {
  app.post('/api/projects/:p/convert-motion', async (c) => {
    const p = c.req.param('p');
    if ((await kindOf(projectDir(p))) !== 'slides') throw new HttpError(400, 'motionFromSlides');
    const deckState = await readOne(p, DECK_FILE);
    if (!deckState) throw new HttpError(404, 'noProject', { name: p });
    const deck = parseDeck(deckState.content);
    const ids = deckOrder(deck, await slideFiles(p));
    const slides = [] as { id: string; source: string }[];
    const unreadable: ConvertNote[] = [];
    for (const id of ids) {
      const s = await readOne(p, slideFile(id));
      if (s) slides.push({ id, source: s.content });
      else unreadable.push({ code: 'unreadable', slide: id });
    }
    if (!slides.length) throw new HttpError(400, 'motionNoSlides');

    const t = trOf(c);
    const body = await c.req.json<{ name?: unknown }>().catch(() => ({ name: undefined }));
    const requested = typeof body.name === 'string' ? body.name.trim() : '';
    if (requested && !isProjectName(requested)) throw new HttpError(400, 'badProjectName');
    const name = uniqueName(requested || `${resolveKey(p)}-motion`);
    const result = convertDeckToMotion(deck, slides, { title: t('slides.convert.titleSuffix', { title: deck.title }) });

    const dir = projectDir(name);
    const extras: ConvertNote[] = [];
    try {
      await withLock(name, async () => {
        await mkdir(dir, { recursive: true });
        await writeAtomic(name, MOTION_FILE, JSON.stringify(result.motion, null, 2) + '\n');
        for (const [id, source] of Object.entries(result.scenes)) await writeAtomic(name, sceneFile(id), source);
        // copy the files the scenes and faces reference; a folder under uploads/ is copied whole so
        // a linked page's frozen dashboard or an imported artboard's siblings travel with it
        const folders = new Set<string>();
        for (const rel of result.report.assets) {
          const segs = rel.split('/');
          if (segs[0] === 'uploads' && segs.length > 2) {
            // a linked page's frozen dashboard lives in uploads/linked/<id>/; an imported artboard in uploads/<name>/
            folders.add(segs[1] === 'linked' && segs.length > 3 ? segs.slice(0, 3).join('/') : segs.slice(0, 2).join('/'));
          } else {
            await copyFile(p, name, dir, rel, extras);
          }
        }
        for (const folder of folders) {
          await cp(join(projectDir(p), folder), join(dir, folder), { recursive: true, force: true }).catch(() => extras.push({ code: 'missingAsset', detail: folder }));
        }
        await writeFile(join(dir, 'CONVERSION.md'), renderReport(t, result.report, extras), 'utf8');
      });
    } catch (e) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    logInfo('motion.converted', { project: p, created: name, scenes: result.scenes ? Object.keys(result.scenes).length : 0 });
    const answer: ConvertedBody = {
      name,
      scenes: result.report.scenes.length,
      skipped: result.report.skipped.length,
      report: renderReport(t, result.report, extras),
    };
    return c.json(answer);
  });
}

/** Copy one file from the source project into the new one, at the same relative path. */
async function copyFile(from: string, name: string, dir: string, rel: string, notes: ConvertNote[]): Promise<void> {
  const bytes = await readEntry(from, rel);
  if (!bytes) {
    notes.push({ code: 'missingAsset', detail: rel });
    return;
  }
  const dest = join(dir, rel);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
}
