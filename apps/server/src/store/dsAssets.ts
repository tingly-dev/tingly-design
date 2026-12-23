import { rm, readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { hasLookDescription, type TFunction } from '@dc/i18n';
import { NODE_MODULES_DIR, isHiddenName, DS_INDEX, DS_README, DS_TOKENS, DS_TOKENS_CSS, compileTokensCss, dsGenerated, dsGeneratedReads, lookOf, parseDsIndex, resolveTokens, withConsumingGuide } from '@dc/core';
import { listProjectEntries, removeFile } from './files';
import { assetRel } from './paths';
import { projectDir } from './state';
import { readOne, writeAtomic } from './write';

/**
 * A design system's assets: the words a look starts from, the generated tokens.css / README
 * appendix, and the binary files its project keeps. Reads and writes through `store/write.ts`;
 * `store.ts` re-exports it, so callers are unchanged.
 */

/** A look's own description (its words, in the person's language), when it has one; the html-ppt looks have none and carry its credit line instead. */
export function lookDescription(look: NonNullable<ReturnType<typeof lookOf>>, title: string, t: TFunction): string | undefined {
  return hasLookDescription(look.id) ? t(`starter.lookDescription.${look.id}`, { title }) : undefined;
}

/** The README a design system started from a look begins with. */
export function lookReadme(look: NonNullable<ReturnType<typeof lookOf>>, title: string, t: TFunction): string {
  return lookDescription(look, title, t) ?? t('starter.dsLookReadme', { title, look: t(`ds.look.${look.id}`, { defaultValue: look.id }), id: look.id });
}

type Written = { content: string; version: string };
/** A file the page wrote (`content`) or took away (`null`) while regenerating. */
export type Generated = { path: string; content: string | null; version?: string };

/**
 * Everything a design system's page writes from its sources (`.design/design-system-generated.md`):
 * tokens.css from tokens.json, `manifest.json` and the `api/` cards from the index, tokens,
 * components and assets, and the README's generated appendix (Consuming this system, Index).
 * Rebuilt whenever a source changes, from the editor, Claude Code or a terminal; a card whose
 * thing is gone is removed. Returns what changed. One run per project at a time; a change during
 * a run asks for one more.
 */
export async function regenDs(name: string): Promise<Generated[]> {
  const cur = running.get(name);
  if (cur) {
    again.add(name);
    return cur.then(() => (again.delete(name) ? regenDs(name) : []));
  }
  const run = regenOnce(name).finally(() => running.delete(name));
  running.set(name, run);
  return run;
}
const running = new Map<string, Promise<Generated[]>>();
const again = new Set<string>();

async function regenOnce(name: string): Promise<Generated[]> {
  const indexFile = await readOne(name, DS_INDEX);
  if (!indexFile) return [];
  const index = parseDsIndex(indexFile.content);
  const tokensFile = await readOne(name, DS_TOKENS);
  const t = tokensFile ? resolveTokens(tokensFile.content) : undefined;
  const out: Generated[] = [];
  const put = async (path: string, content: string) => {
    const was = await readOne(name, path);
    if (was?.content === content) return;
    out.push({ path, content, version: await writeAtomic(name, path, content) });
  };
  if (t) await put(DS_TOKENS_CSS, compileTokensCss(t, { title: index.title || t.name }));
  const files = (await listProjectEntries(name)).map((e) => e.path);
  const text: Record<string, string | undefined> = {};
  for (const f of dsGeneratedReads(files)) text[f] = (await readOne(name, f))?.content;
  const gen = dsGenerated({ index, tokens: t, text, files });
  for (const [path, content] of Object.entries(gen.files)) await put(path, content);
  for (const f of files) {
    if (/^api\/.*\.md$/.test(f) && !(f in gen.files)) {
      await removeFile(name, f);
      out.push({ path: f, content: null });
    }
  }
  const readme = await regenGuide(name, gen.guide);
  if (readme) out.push({ path: DS_README, ...readme });
  return out;
}

/** The README's appendix; the file is read again just before it is written so a brand-book edit made meanwhile is kept (a system without a README gets none). */
async function regenGuide(name: string, guide: string): Promise<Written | null> {
  for (let tries = 0; tries < 3; tries++) {
    const cur = await readOne(name, DS_README);
    if (!cur) return null;
    const next = withConsumingGuide(cur.content, guide);
    if (next === cur.content) return null;
    if ((await readOne(name, DS_README))?.version !== cur.version) continue;
    return { content: next, version: await writeAtomic(name, DS_README, next) };
  }
  return null;
}

/** Binary files of a project (images, fonts), for the asset views. */
export async function listAssets(name: string): Promise<{ path: string; size: number }[]> {
  const dir = projectDir(name);
  const out: { path: string; size: number }[] = [];
  const visit = async (d: string) => {
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    const pending: Promise<{ path: string; size: number } | null>[] = [];
    for (const e of entries) {
      if (isHiddenName(e.name) || e.name === NODE_MODULES_DIR) continue;
      const p = join(d, e.name);
      if (e.isDirectory()) await visit(p);
      else {
        const rel = relative(dir, p).split(sep).join('/');
        try {
          assetRel(rel);
          pending.push(stat(p).then((st) => ({ path: rel, size: st.size }), () => null));
        } catch {
          // a text file or something else
        }
      }
    }
    for (const item of await Promise.all(pending)) if (item) out.push(item);
  };
  for (const top of ['assets', 'fonts', 'ds', 'data']) await visit(join(dir, top));
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function removeAsset(name: string, rel: string): Promise<void> {
  await rm(join(projectDir(name), assetRel(rel)), { force: true });
}
