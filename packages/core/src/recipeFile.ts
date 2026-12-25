/**
 * Project recipes (`.design/motion-enhancement-2026-12.md` §3.5, §9): a recipe a project defines in
 * `effects/<name>.recipe.json` instead of core's table. It is data, not code: roles and parameters
 * declared like a built-in's, and a list of `motion_edit` op templates. `applyRecipe` expands it the
 * same way (at write time, into ordinary attributes), so the file stays diffable and exports never
 * need the recipe.
 *
 * ```json
 * { "id": "lift-in", "summary": "…", "roles": [{ "name": "items", "many": true, "note": "…" }],
 *   "params": { "each": { "type": "ms", "default": 90, "min": 20, "max": 1000, "note": "…" } },
 *   "ops": [
 *     { "$each": "items", "do": { "op": "setEntrance", "target": "$item", "preset": "rise", "duration": 500 } },
 *     { "op": "stagger", "targets": "$items", "each": "$each", "start": { "$add": ["$each", 200] } },
 *     { "op": "markRecipe", "target": { "$first": "items" } } ] }
 * ```
 * Templates: a string `"$name"` is the parameter or role of that name (a role's value is its ids; `many`
 * roles give the list); `{"$each": role, "do": op}` repeats `op` per id (`$item`, `$index`);
 * `{"$first": role}`; `{"$add"|"$sub"|"$mul"|"$div": [a, b]}`; `{"$mid": [a, b]}`.
 */
import type { RecipeDef, RecipeParam, RecipeRole } from './motionRecipe';

type Op = Record<string, unknown>;

const PATH = /^effects\/([a-z0-9][a-z0-9-]{0,63})\.recipe\.json$/;
export const isRecipePath = (p: string): boolean => PATH.test(p);

const NAME = /^[a-z][a-z0-9-]*$/;
const KEY = /^[A-Za-z][A-Za-z0-9]*$/;

export type RecipeFileResult = { ok: true; def: RecipeDef } | { ok: false; detail: string };

/** A recipe file read and checked; the id is the file's name (and `id`, when given, must agree). */
export function parseRecipeFile(path: string, text: string | undefined): RecipeFileResult {
  const m = PATH.exec(path);
  if (!m) return { ok: false, detail: `${path}: a recipe is effects/<name>.recipe.json` };
  const bad = (detail: string): RecipeFileResult => ({ ok: false, detail: `${path}: ${detail}` });
  let j: unknown;
  try {
    j = JSON.parse(text ?? '');
  } catch {
    return bad('not valid JSON');
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return bad('expected an object');
  const o = j as Record<string, unknown>;
  const id = m[1];
  if (o.id != null && o.id !== id) return bad(`"id" is "${String(o.id)}" but the file is named ${id}`);
  if (!NAME.test(id)) return bad('the name is lower-case letters, digits and -');
  if (typeof o.summary !== 'string' || !o.summary.trim()) return bad('"summary" is one line saying what it does');
  if (!Array.isArray(o.roles) || !o.roles.length) return bad('"roles" lists at least one role');
  const roles: RecipeRole[] = [];
  for (const r of o.roles as Record<string, unknown>[]) {
    if (!r || typeof r.name !== 'string' || !KEY.test(r.name)) return bad('each role has a "name" (letters and digits)');
    roles.push({ name: r.name, many: r.many === true, note: typeof r.note === 'string' ? r.note : '' });
  }
  const params: Record<string, RecipeParam> = {};
  const given = o.params && typeof o.params === 'object' ? (o.params as Record<string, Record<string, unknown>>) : {};
  for (const [k, p] of Object.entries(given)) {
    if (!KEY.test(k) || roles.some((r) => r.name === k)) return bad(`parameter "${k}" needs a plain name that no role uses`);
    if (!p || !['ms', 'number', 'enum'].includes(String(p.type))) return bad(`parameter "${k}": "type" is ms, number or enum`);
    if (p.type === 'enum') {
      if (!Array.isArray(p.options) || !p.options.length || !p.options.every((x) => typeof x === 'string')) return bad(`parameter "${k}": "options" lists the choices`);
      if (!p.options.includes(p.default as string)) return bad(`parameter "${k}": "default" is one of the options`);
    } else if (typeof p.default !== 'number' || !Number.isFinite(p.default)) return bad(`parameter "${k}": "default" is a number`);
    params[k] = {
      type: p.type as RecipeParam['type'],
      default: p.default as number | string,
      ...(typeof p.min === 'number' ? { min: p.min } : {}),
      ...(typeof p.max === 'number' ? { max: p.max } : {}),
      ...(Array.isArray(p.options) ? { options: p.options as string[] } : {}),
      note: typeof p.note === 'string' ? p.note : '',
    };
  }
  if (!Array.isArray(o.ops) || !o.ops.length) return bad('"ops" lists the edits it stands for');
  const names = new Set([...roles.map((r) => r.name), ...Object.keys(params)]);
  const problem = checkTemplate(o.ops, names, new Set(), roles);
  if (problem) return bad(problem);
  const ops = o.ops as unknown[];
  return {
    ok: true,
    def: {
      id,
      summary: o.summary.trim(),
      roles,
      params,
      expand: (p, t) => {
        const scope: Record<string, unknown> = { ...p };
        for (const r of roles) scope[r.name] = r.many ? t[r.name] : t[r.name][0];
        return ops.flatMap((op) => fill(op, scope, {})).flat() as Op[];
      },
    },
  };
}

const MATH = ['$add', '$sub', '$mul', '$div', '$mid'];

function checkTemplate(v: unknown, names: Set<string>, loop: Set<string>, roles: RecipeRole[]): string | null {
  if (typeof v === 'string') {
    if (!v.startsWith('$')) return null;
    const n = v.slice(1);
    return names.has(n) || loop.has(n) ? null : `"${v}" is neither a role nor a parameter`;
  }
  if (Array.isArray(v)) {
    for (const x of v) {
      const r = checkTemplate(x, names, loop, roles);
      if (r) return r;
    }
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if ('$each' in o) {
    if (typeof o.$each !== 'string' || !roles.some((r) => r.name === o.$each)) return `"$each" names a role`;
    if (!o.do || typeof o.do !== 'object') return `"$each" needs a "do" op`;
    return checkTemplate(o.do, names, new Set([...loop, 'item', 'index']), roles);
  }
  if ('$first' in o) return typeof o.$first === 'string' && roles.some((r) => r.name === o.$first) ? null : `"$first" names a role`;
  const m = MATH.find((k) => k in o);
  if (m) {
    const a = o[m];
    if (!Array.isArray(a) || a.length !== 2) return `"${m}" takes two values`;
    return checkTemplate(a, names, loop, roles);
  }
  for (const x of Object.values(o)) {
    const r = checkTemplate(x, names, loop, roles);
    if (r) return r;
  }
  return null;
}

function fill(v: unknown, scope: Record<string, unknown>, loop: Record<string, unknown>): unknown {
  if (typeof v === 'string') {
    if (!v.startsWith('$')) return v;
    const n = v.slice(1);
    const x = n in loop ? loop[n] : scope[n];
    return x;
  }
  if (Array.isArray(v)) return v.map((x) => fill(x, scope, loop));
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if ('$each' in o) {
    const got = scope[o.$each as string];
    const ids = Array.isArray(got) ? (got as string[]) : got == null ? [] : [got as string];
    return ids.map((id, index) => fill(o.do, scope, { ...loop, item: id, index }));
  }
  if ('$first' in o) {
    const got = scope[o.$first as string];
    return Array.isArray(got) ? got[0] : got;
  }
  const m = MATH.find((k) => k in o);
  if (m) {
    const [a, b] = (o[m] as unknown[]).map((x) => Number(fill(x, scope, loop)));
    return m === '$add' ? a + b : m === '$sub' ? a - b : m === '$mul' ? a * b : m === '$div' ? (b ? a / b : 0) : (a + b) / 2;
  }
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, fill(x, scope, loop)]));
}

/** Every well-formed recipe in the project's files, and what is wrong with the others. */
export function projectRecipes(files: Record<string, string | undefined>): { defs: RecipeDef[]; problems: string[] } {
  const defs: RecipeDef[] = [];
  const problems: string[] = [];
  for (const path of Object.keys(files).sort()) {
    if (!isRecipePath(path)) continue;
    const r = parseRecipeFile(path, files[path]);
    if (r.ok) defs.push(r.def);
    else problems.push(r.detail);
  }
  return { defs, problems };
}
