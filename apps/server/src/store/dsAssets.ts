import { rm, readdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { hasLookDescription, type TFunction } from '@dc/i18n';
import { lookOf } from '@dc/core';
import { assetRel } from './paths';
import { projectDir } from './state';

/**
 * A design system's assets: the words a look starts from and the binary files its project keeps.
 * The generated tokens.css / README appendix (`regenTokensCss`) stays in `store.ts` until the
 * read/write core (`readOne` / `writeAtomic`) is split in its own confirmed step, so this module
 * does not import `store.ts` and no cycle is made. `store.ts` re-exports it, so callers are unchanged.
 */

/** A look's own description (its words, in the person's language), when it has one; the html-ppt looks have none and carry its credit line instead. */
export function lookDescription(look: NonNullable<ReturnType<typeof lookOf>>, title: string, t: TFunction): string | undefined {
  return hasLookDescription(look.id) ? t(`starter.lookDescription.${look.id}`, { title }) : undefined;
}

/** The README a design system started from a look begins with. */
export function lookReadme(look: NonNullable<ReturnType<typeof lookOf>>, title: string, t: TFunction): string {
  return lookDescription(look, title, t) ?? t('starter.dsLookReadme', { title, look: t(`ds.look.${look.id}`, { defaultValue: look.id }), id: look.id });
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
