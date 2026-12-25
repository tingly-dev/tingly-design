/**
 * "Apply" in the Effects tab: a recipe (built in, or a project's `effects/<name>.recipe.json`) put on the
 * selected elements. The roles are filled from the selection in order, core's `editMotion` expands the
 * recipe into the ordinary attributes (the same code the command line and the agent run), and every file it
 * changed is written as one undo group.
 */
import { MOTION_FILE, attr, isBeatsPath, isMotionFile, isRecipePath, editMotion, parseDc, projectRecipes, recipeOf, type RecipeDef } from '@dc/core';
import { display, toast, useStore } from '../../store';
import { edit, newUndoGroup } from '../../editEngine';
import { t } from '../../i18n';

export type ApplyResult = { ok: true; files: number } | { ok: false; message: string };

/** The files `editMotion` reads: the piece, its scenes, beat tables and the project's recipes, as the editor shows them. */
function motionFiles(): Record<string, string> {
  const s = useStore.getState();
  const out: Record<string, string> = {};
  for (const path of Object.keys(s.files)) {
    if (!(isMotionFile(path) || isRecipePath(path) || isBeatsPath(path))) continue;
    const text = display(s, path);
    if (text !== undefined) out[path] = text;
  }
  return out;
}

/** The recipes the open piece can apply: the built-in ones and its own files. */
export function projectRecipeDefs(): RecipeDef[] {
  return projectRecipes(motionFiles()).defs;
}

/** Which selected element fills which role: in order, the last role taking every one left when it takes several. */
export function assignRoles(def: RecipeDef, ids: string[]): { targets: Record<string, string | string[]> } | { need: number } {
  const targets: Record<string, string | string[]> = {};
  const roles = def.roles;
  if (ids.length < roles.length) return { need: roles.length };
  let at = 0;
  roles.forEach((role, i) => {
    const last = i === roles.length - 1;
    if (role.many) {
      targets[role.name] = last ? ids.slice(at) : ids.slice(at, at + 1);
      at = last ? ids.length : at + 1;
    } else targets[role.name] = ids[at++];
  });
  if (at < ids.length && !roles.at(-1)?.many) return { need: roles.length };
  return { targets };
}

/** Put recipe `id` with `params` on what is selected (elements of one scene). */
export function applyRecipeToSelection(id: string, params: Record<string, number | string>): ApplyResult {
  const sel = useStore.getState().selected.filter((x) => x.kind === 'el');
  const file = sel[0]?.kind === 'el' ? sel[0].file : '';
  if (!sel.length || !/^scenes\/[^/]+\.html$/.test(file) || sel.some((x) => x.kind !== 'el' || x.file !== file)) return { ok: false, message: t('motion.effects.selectIn') };
  const files = motionFiles();
  const def = recipeOf(id, projectRecipes(files).defs);
  if (!def) return { ok: false, message: t('motion.effects.gone', { name: id }) };
  const doc = parseDc(files[file] ?? '');
  const ids: string[] = [];
  for (const x of sel) {
    if (x.kind !== 'el') continue;
    const name = doc.elements[x.tid] ? attr(doc.elements[x.tid], 'id') : undefined;
    if (!name) return { ok: false, message: t('motion.effects.needId') };
    ids.push(name);
  }
  const roles = assignRoles(def, ids);
  if ('need' in roles) return { ok: false, message: t('motion.effects.needRoles', { count: def.roles.length, roles: def.roles.map((r) => r.name).join(', ') }) };
  const scene = file.replace(/^scenes\/|\.html$/g, '');
  const r = editMotion(files, [{ op: 'applyRecipe', scene, recipe: id, targets: roles.targets, params }]);
  if (!r.ok) {
    const e = r.error;
    const detail = (t as unknown as (k: string, p?: Record<string, string | number>) => string)(`cli.motionEdit.${e.code}`, e.params);
    return { ok: false, message: e.code === 'badRecipe' ? String(e.params.detail ?? detail) : detail };
  }
  const group = newUndoGroup();
  let n = 0;
  for (const [path, text] of Object.entries(r.files)) {
    if (path === MOTION_FILE && text === files[path]) continue;
    if (edit(path, () => text, { summary: `effect ${id}`, actor: 'human', group })) n++;
  }
  return { ok: true, files: n };
}

export const toastApply = (id: string, res: ApplyResult): void =>
  void (res.ok ? toast(t('motion.effects.applied', { name: id })) : toast(res.message, 'error'));
