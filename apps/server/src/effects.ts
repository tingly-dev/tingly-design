/**
 * The effects catalog's I/O (`.design/motion-effects-catalog.md`): a project's `effects/` folder and the
 * person's own, `~/.tingly-design/effects/` (`DC_EFFECTS_DIR` moves it). What an effect is, how it is
 * searched and what its index row says is core's `effects.ts`; this only reads and copies files.
 * Nothing enters the person's folder on its own: `saveEffect` is what a person (or an agent they
 * told to) asks for.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { EFFECTS_INDEX, effectsIndex, isEffectFile, searchEffects, withEffectMeta, type EffectEntry } from '@dc/core';

export const userEffectsDir = (): string => process.env.DC_EFFECTS_DIR || join(process.env.HOME || process.env.USERPROFILE || homedir(), '.tingly-design', 'effects');

/** `effects/<file>` → files keyed as a project keeps them, from a folder that holds the files bare. */
async function readEffects(dir: string, prefixed: boolean): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const base = prefixed ? join(dir, 'effects') : dir;
  if (!existsSync(base)) return out;
  for (const f of await readdir(base)) {
    const rel = `effects/${f}`;
    if (isEffectFile(rel)) out[rel] = await readFile(join(base, f), 'utf8');
  }
  return out;
}

export type Scope = 'project' | 'mine';
export interface ListedEffect extends EffectEntry {
  scope: Scope;
}

export async function listEffects(projectDir: string | null, o: { query?: string; scope?: 'project' | 'mine' | 'all' } = {}): Promise<ListedEffect[]> {
  const scope = o.scope ?? 'all';
  const out: ListedEffect[] = [];
  if (projectDir && scope !== 'mine') for (const e of searchEffects(effectsIndex(await readEffects(projectDir, true)), o.query)) out.push({ ...e, scope: 'project' });
  if (scope !== 'project') for (const e of searchEffects(effectsIndex(await readEffects(userEffectsDir(), false)), o.query)) out.push({ ...e, scope: 'mine' });
  return out;
}

const filesOf = (all: Record<string, string>, name: string) => Object.keys(all).filter((f) => f === `effects/${name}.dc.html` || f === `effects/${name}.recipe.json`);

async function copyEffect(from: Record<string, string>, name: string, to: { dir: string; prefixed: boolean }, meta: { source: string; version: number }): Promise<string[]> {
  const files = filesOf(from, name);
  if (!files.length) return [];
  const dir = to.prefixed ? join(to.dir, 'effects') : to.dir;
  await mkdir(dir, { recursive: true });
  const existing = await readEffects(to.dir, to.prefixed);
  const entry = effectsIndex(from).find((e) => e.name === name)!;
  for (const f of files) await writeFile(join(dir, f.slice('effects/'.length)), from[f]);
  const idx = withEffectMeta(existing[EFFECTS_INDEX], name, { description: entry.description, tags: entry.tags, ...meta });
  await writeFile(join(dir, 'index.json'), idx);
  return [...files, EFFECTS_INDEX];
}

export type EffectsResult = { ok: true; files: string[]; version: number } | { ok: false; reason: 'missing' | 'problems'; detail?: string };

/** "Save to my effects": copy one of the project's effects into the person's folder, one version higher than what is there. A file that reads the clock is not saved. */
export async function saveEffect(projectDir: string, name: string, source: string): Promise<EffectsResult> {
  const mine = await readEffects(userEffectsDir(), false);
  const mineEntry = effectsIndex(mine).find((e) => e.name === name);
  const project = await readEffects(projectDir, true);
  const entry = effectsIndex(project).find((e) => e.name === name);
  if (!entry) return { ok: false, reason: 'missing' };
  if (entry.problems.length) return { ok: false, reason: 'problems', detail: entry.problems.join('; ') };
  const version = (mineEntry?.version ?? 0) + 1;
  const files = await copyEffect(project, name, { dir: userEffectsDir(), prefixed: false }, { source, version });
  return { ok: true, files, version };
}

/** "Use": copy one of the person's effects into the project, with where it came from and which version, so the project stands alone. */
export async function useEffect(projectDir: string, name: string): Promise<EffectsResult> {
  const mine = await readEffects(userEffectsDir(), false);
  const entry = effectsIndex(mine).find((e) => e.name === name);
  if (!entry) return { ok: false, reason: 'missing' };
  const files = await copyEffect(mine, name, { dir: projectDir, prefixed: true }, { source: 'mine', version: entry.version ?? 1 });
  return { ok: true, files, version: entry.version ?? 1 };
}

/** Whether a project copy is behind the person's: `{name, have, latest}` for each. */
export async function effectUpdates(projectDir: string): Promise<{ name: string; have: number; latest: number }[]> {
  const mine = effectsIndex(await readEffects(userEffectsDir(), false));
  const here = effectsIndex(await readEffects(projectDir, true));
  return here.flatMap((e) => {
    const m = mine.find((x) => x.name === e.name);
    return e.source === 'mine' && m?.version != null && (e.version ?? 0) < m.version ? [{ name: e.name, have: e.version ?? 0, latest: m.version }] : [];
  });
}
