/**
 * Recipes and styles (`.design/motion-enhancement-2026-12.md` §3): a recipe is a named, parameterised
 * set of motion edits an agent applies with one word; it is expanded when it is written, into the
 * ordinary attributes the other ops write (`data-in`, `data-keys`, `data-stagger`, …), so the file
 * stays plain, diffable and exportable and nothing here is a new thing to play. Pure: roles and
 * parameters in, a list of `motion_edit` ops out (the scene is added by the caller).
 *
 * A style is a mood for a whole scene (`calm`, `punchy`, `playful`, `cinematic`): the entrance and
 * exit durations and easings, the stagger between children, and how the scene hands over to the next.
 */

export interface RecipeParam {
  type: 'ms' | 'number' | 'enum';
  default: number | string;
  min?: number;
  max?: number;
  options?: readonly string[];
  /** One line for the agent: what the value does. */
  note: string;
}

export interface RecipeRole {
  name: string;
  /** Takes a list of element ids (in order) instead of one. */
  many?: boolean;
  note: string;
}

type Op = Record<string, unknown>;

export interface RecipeDef {
  id: string;
  summary: string;
  roles: RecipeRole[];
  params: Record<string, RecipeParam>;
  expand(p: Record<string, number | string>, t: Record<string, string[]>): Op[];
}

const EASES = ['linear', 'ease-out', 'ease-in-out', 'smooth', 'gentle', 'snappy', 'bouncy'] as const;
const ENTRANCES = ['fade', 'rise', 'drop', 'left', 'right', 'scale', 'pop', 'zoom', 'blur'] as const;
const strip = (id: string) => id.replace(/^#/, '');

export const RECIPES: RecipeDef[] = [
  {
    id: 'card-flip',
    summary: 'A card turns over to show its other face (flat 3D). Two faces in one parent: the front turns away, the back arrives at the half-way point.',
    roles: [
      { name: 'front', note: 'the face that is shown first' },
      { name: 'back', note: 'the face shown after the turn (written in the same place as the front)' },
    ],
    params: {
      start: { type: 'ms', default: 1000, min: 0, max: 60000, note: 'when the turn starts, from the scene start' },
      duration: { type: 'ms', default: 900, min: 200, max: 5000, note: 'how long the turn takes' },
      axis: { type: 'enum', default: 'y', options: ['y', 'x'], note: 'y turns like a page, x like a flip board' },
      persp: { type: 'number', default: 1400, min: 100, max: 10000, note: 'viewing distance in px written as data-persp on the section; smaller is more dramatic' },
    },
    expand(p, t) {
      const [front, back] = [t.front[0], t.back[0]];
      const prop = p.axis === 'x' ? 'rotateX' : 'rotateY';
      const s = Number(p.start);
      const d = Number(p.duration);
      const mid = s + d / 2;
      return [
        { op: 'setPersp', target: 0, persp: p.persp },
        { op: 'setKeys', target: front, prop, keys: [{ t: s, v: 0 }, { t: s + d, v: 180, easing: 'ease-in-out' }] },
        { op: 'setKeys', target: front, prop: 'opacity', keys: [{ t: mid - 10, v: 1 }, { t: mid, v: 0 }] },
        { op: 'setKeys', target: back, prop, keys: [{ t: s, v: 180 }, { t: s + d, v: 360, easing: 'ease-in-out' }] },
        { op: 'setKeys', target: back, prop: 'opacity', keys: [{ t: mid - 10, v: 0 }, { t: mid, v: 1 }] },
        { op: 'markRecipe', target: front },
      ];
    },
  },
  {
    id: 'stagger-rise',
    summary: 'A row, list or grid of items enters one after another.',
    roles: [{ name: 'items', many: true, note: 'the items, in the order they should arrive' }],
    params: {
      each: { type: 'ms', default: 80, min: 20, max: 1000, note: 'the gap between two items' },
      start: { type: 'ms', default: 300, min: 0, max: 60000, note: 'when the first item starts' },
      preset: { type: 'enum', default: 'rise', options: ENTRANCES, note: 'how each item enters' },
      duration: { type: 'ms', default: 500, min: 100, max: 3000, note: 'each item’s entrance' },
      easing: { type: 'enum', default: 'snappy', options: EASES, note: 'the entrance’s easing' },
    },
    expand: (p, t) => staggerOps(p, t.items),
  },
  {
    id: 'pop-bounce',
    summary: 'Playful items pop in with a visible bounce, one after another.',
    roles: [{ name: 'items', many: true, note: 'the items, in the order they should arrive' }],
    params: {
      each: { type: 'ms', default: 90, min: 20, max: 1000, note: 'the gap between two items' },
      start: { type: 'ms', default: 300, min: 0, max: 60000, note: 'when the first item starts' },
      duration: { type: 'ms', default: 550, min: 100, max: 3000, note: 'each item’s entrance' },
    },
    expand: (p, t) => staggerOps({ ...p, preset: 'pop', easing: 'bouncy' }, t.items),
  },
  {
    id: 'title-split',
    summary: 'A headline arrives word by word (or character, or line).',
    roles: [{ name: 'title', note: 'an element holding only text' }],
    params: {
      by: { type: 'enum', default: 'words', options: ['words', 'chars', 'lines'], note: 'the unit that arrives' },
      each: { type: 'ms', default: 80, min: 10, max: 600, note: 'the gap between two pieces' },
      start: { type: 'ms', default: 300, min: 0, max: 60000, note: 'when the first piece starts' },
      duration: { type: 'ms', default: 600, min: 100, max: 3000, note: 'each piece’s entrance' },
      preset: { type: 'enum', default: 'rise', options: ENTRANCES, note: 'how each piece enters' },
    },
    expand(p, t) {
      const target = t.title[0];
      return [
        { op: 'setEntrance', target, preset: p.preset, duration: p.duration, start: p.start, easing: 'snappy' },
        { op: 'setSplit', target, by: p.by, each: p.each },
        { op: 'markRecipe', target },
      ];
    },
  },
  {
    id: 'parallax-layers',
    summary: 'Layers drift at different speeds under a slow push of the camera (2.5D). List them from the farthest to the nearest.',
    roles: [{ name: 'layers', many: true, note: 'children of the section, farthest first' }],
    params: {
      far: { type: 'number', default: 0.2, min: 0, max: 4, note: 'depth of the first (farthest) layer: 0 stays on screen, 1 moves with the world' },
      near: { type: 'number', default: 1.5, min: 0, max: 4, note: 'depth of the last (nearest) layer: above 1 moves more than the world' },
      push: { type: 'number', default: 1.2, min: 1, max: 3, note: 'zoom of the camera push (1 = none)' },
      start: { type: 'ms', default: 0, min: 0, max: 60000, note: 'when the push starts' },
      duration: { type: 'ms', default: 4000, min: 500, max: 20000, note: 'how long the push takes' },
    },
    expand(p, t) {
      const ids = t.layers;
      const out: Op[] = ids.map((id, i) => ({ op: 'setDepth', target: id, depth: Math.round((Number(p.far) + ((Number(p.near) - Number(p.far)) * i) / Math.max(1, ids.length - 1)) * 100) / 100 }));
      if (Number(p.push) > 1) out.push({ op: 'setCamera', shots: [{ target: 'all', zoom: p.push, duration: p.duration, start: p.start, easing: 'gentle' }] });
      out.push({ op: 'markRecipe', target: ids[0] });
      return out;
    },
  },
  {
    id: 'push-in',
    summary: 'The camera moves in on one element, holds, and (by default) pulls back out.',
    roles: [{ name: 'focus', note: 'the element to look at (an id)' }],
    params: {
      zoom: { type: 'number', default: 1.5, min: 1.05, max: 4, note: 'how close the camera gets' },
      start: { type: 'ms', default: 600, min: 0, max: 60000, note: 'when the move starts' },
      duration: { type: 'ms', default: 1600, min: 300, max: 10000, note: 'how long the move in takes' },
      hold: { type: 'ms', default: 1200, min: 0, max: 20000, note: 'how long it stays there' },
      back: { type: 'number', default: 1, min: 0, max: 1, note: '1 pulls back out afterwards, 0 stays' },
    },
    expand(p, t) {
      const focus = strip(t.focus[0]);
      const shots: Op[] = [{ target: focus, zoom: p.zoom, duration: p.duration, start: p.start, easing: 'gentle' }];
      if (Number(p.back) >= 0.5) shots.push({ target: 'all', zoom: 1, duration: 900, start: Number(p.start) + Number(p.duration) + Number(p.hold), easing: 'ease-in-out' });
      return [{ op: 'setCamera', shots }, { op: 'markRecipe', target: focus }];
    },
  },
];

function staggerOps(p: Record<string, number | string>, items: string[]): Op[] {
  const out: Op[] = items.map((target) => ({ op: 'setEntrance', target, preset: p.preset, duration: p.duration, easing: p.easing }));
  out.push({ op: 'stagger', targets: items, each: p.each, start: p.start });
  out.push({ op: 'markRecipe', target: items[0] });
  return out;
}

export function recipeOf(id: unknown): RecipeDef | undefined {
  return RECIPES.find((r) => r.id === id);
}

export type RecipeExpansion = { ok: true; ops: Op[]; mark: string } | { ok: false; detail: string };

/**
 * `applyRecipe`'s parameters and targets checked and expanded. `targets` maps each role to an id (or a
 * list of ids for a `many` role); `params` overrides defaults. `mark` is what `data-recipe` records.
 */
export function expandRecipe(id: unknown, targets: unknown, params: unknown): RecipeExpansion {
  const def = recipeOf(id);
  if (!def) return { ok: false, detail: `unknown recipe “${String(id)}”; recipes: ${RECIPES.map((r) => r.id).join(', ')}` };
  const given = targets && typeof targets === 'object' ? (targets as Record<string, unknown>) : {};
  const t: Record<string, string[]> = {};
  for (const role of def.roles) {
    const raw = given[role.name];
    const list = (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : ''));
    if (!list.length || list.some((x) => !x)) return { ok: false, detail: `${def.id} needs targets.${role.name} (${role.many ? 'a list of element ids' : 'an element id'}: ${role.note})` };
    if (!role.many && list.length > 1) return { ok: false, detail: `targets.${role.name} is one element` };
    t[role.name] = list;
  }
  for (const k of Object.keys(given)) if (!def.roles.some((r) => r.name === k)) return { ok: false, detail: `${def.id} has no role “${k}”; roles: ${def.roles.map((r) => r.name).join(', ')}` };
  const given2 = params && typeof params === 'object' ? (params as Record<string, unknown>) : {};
  const p: Record<string, number | string> = {};
  for (const [name, spec] of Object.entries(def.params)) {
    let v: unknown = name in given2 ? given2[name] : spec.default;
    if (spec.type === 'enum') {
      if (!spec.options!.includes(String(v))) return { ok: false, detail: `${name} is one of ${spec.options!.join(', ')}` };
      v = String(v);
    } else {
      if (typeof v === 'string' && /^-?[\d.]+(ms|s)?$/.test(v.trim())) v = v.trim().endsWith('ms') ? parseFloat(v) : v.trim().endsWith('s') ? parseFloat(v) * 1000 : parseFloat(v);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < (spec.min ?? -Infinity) || v > (spec.max ?? Infinity)) return { ok: false, detail: `${name} is a number from ${spec.min} to ${spec.max}${spec.type === 'ms' ? ' (ms)' : ''}` };
    }
    p[name] = v as number | string;
  }
  for (const k of Object.keys(given2)) if (!(k in def.params)) return { ok: false, detail: `${def.id} has no parameter “${k}”; parameters: ${Object.keys(def.params).join(', ')}` };
  const changed = Object.entries(p).filter(([k, v]) => v !== def.params[k].default);
  const mark = [def.id, ...changed.map(([k, v]) => `${k}:${v}`)].join('; ');
  return { ok: true, ops: def.expand(p, t), mark };
}

// ------------------------------------------------------------------ styles

export interface StyleDef {
  id: string;
  summary: string;
  /** Entrance duration and easing written on every entrance but the typing and counting ones. */
  inMs: number;
  inEase: string;
  outMs: number;
  outEase: string;
  /** The gap `data-stagger` groups are set to. */
  stagger: number;
  /** How the scene hands over to the next. */
  transition: { kind: string; ms: number };
}

export const STYLES: StyleDef[] = [
  { id: 'calm', summary: 'unhurried and soft: long gentle moves, wide gaps, slow fades between scenes', inMs: 700, inEase: 'gentle', outMs: 450, outEase: 'ease-in', stagger: 130, transition: { kind: 'fade', ms: 700 } },
  { id: 'punchy', summary: 'quick and crisp: short snappy entrances, tight gaps, fast cuts between scenes', inMs: 320, inEase: 'snappy', outMs: 200, outEase: 'ease-in', stagger: 55, transition: { kind: 'push', ms: 300 } },
  { id: 'playful', summary: 'bouncy and warm: visible overshoot, medium gaps', inMs: 520, inEase: 'bouncy', outMs: 300, outEase: 'ease-in', stagger: 90, transition: { kind: 'fade', ms: 400 } },
  { id: 'cinematic', summary: 'slow and deliberate: long eased moves, big gaps, long dissolves', inMs: 1000, inEase: 'gentle', outMs: 650, outEase: 'ease-in-out', stagger: 200, transition: { kind: 'fade', ms: 1000 } },
];

export function styleOf(id: unknown): StyleDef | undefined {
  return STYLES.find((s) => s.id === id);
}

/** Entrances whose own timing is part of what they say: left as written. */
export const STYLE_KEEPS: ReadonlySet<string> = new Set(['type', 'erase', 'count', 'slam']);
