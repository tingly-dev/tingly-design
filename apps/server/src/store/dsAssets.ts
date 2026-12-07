import { rm, readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { hasLookDescription, type TFunction } from '@dc/i18n';
import { DS_INDEX, DS_README, DS_TOKENS, DS_TOKENS_CSS, compileTokensCss, consumingGuide, lookOf, parseDsIndex, resolveTokens, withConsumingGuide } from '@dc/core';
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

/**
 * tokens.css is generated from tokens.json (never written by hand): rebuilt
 * whenever tokens.json changes, from the editor, Claude Code or a terminal.
 * Returns each generated file's new content when it changed.
 */
export async function regenTokensCss(name: string): Promise<{ css: Written | null; readme: Written | null } | null> {
  const tokens = await readOne(name, DS_TOKENS);
  if (!tokens) return null;
  const index = await readOne(name, DS_INDEX);
  const t = resolveTokens(tokens.content);
  const css = compileTokensCss(t, { title: index ? parseDsIndex(index.content).title : t.name });
  const cur = await readOne(name, DS_TOKENS_CSS);
  const wroteCss = cur?.content === css ? null : { content: css, version: await writeAtomic(name, DS_TOKENS_CSS, css) };
  // the README's "Consuming this system" appendix follows the tokens the same way (a system without a README gets none)
  const wroteReadme = await regenGuide(name, t);
  return { css: wroteCss, readme: wroteReadme };
}

/** The README's appendix for `t`; the file is read again just before it is written so a brand-book edit made meanwhile is kept. */
async function regenGuide(name: string, t: ReturnType<typeof resolveTokens>): Promise<Written | null> {
  const guide = consumingGuide(t);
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
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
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
