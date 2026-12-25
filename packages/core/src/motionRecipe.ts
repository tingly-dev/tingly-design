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
  // ---- loops and text effects (`.design/motion-loops-text.md`): expanded into plain data-keys / data-to
  {
    id: 'loop',
    summary: 'Elements that keep moving: one property goes from a value to another and round again (loop) or back and forth (pingpong), for the whole scene. Rotating a logo, a pulsing dot, a bobbing badge.',
    roles: [{ name: 'items', many: true, note: 'the elements that loop, each may start a little after the one before' }],
    params: {
      prop: { type: 'enum', default: 'scale', options: ['scale', 'rotate', 'x', 'y', 'opacity', 'blur'], note: 'what moves (rotate in degrees, x / y / blur in px)' },
      from: { type: 'number', default: 1, min: -10000, max: 10000, note: 'the value at the start of a cycle' },
      to: { type: 'number', default: 1.08, min: -10000, max: 10000, note: 'the value at the other end' },
      period: { type: 'ms', default: 1200, min: 100, max: 20000, note: 'how long one pass from → to takes' },
      mode: { type: 'enum', default: 'pingpong', options: ['pingpong', 'loop'], note: 'pingpong goes there and back; loop starts again from → (a full turn: rotate 0 → 360)' },
      start: { type: 'ms', default: 0, min: 0, max: 60000, note: 'when the first item starts' },
      each: { type: 'ms', default: 0, min: 0, max: 5000, note: 'how much later each next item starts' },
      easing: { type: 'enum', default: 'ease-in-out', options: ['linear', 'ease-in', 'ease-out', 'ease-in-out'], note: 'the easing of a pass (linear for a constant turn)' },
    },
    expand: (p, t) => loopOps(p, t.items),
  },
  {
    id: 'breathe',
    summary: 'A slow swell that never stops: the element grows a little and settles, again and again.',
    roles: [{ name: 'items', many: true, note: 'the elements that breathe' }],
    params: {
      amount: { type: 'number', default: 0.06, min: 0.01, max: 1, note: 'how much it grows (0.06 = 6 %)' },
      period: { type: 'ms', default: 1600, min: 300, max: 20000, note: 'how long one swell takes' },
      start: { type: 'ms', default: 0, min: 0, max: 60000, note: 'when it starts' },
    },
    expand: (p, t) => loopOps({ prop: 'scale', from: 1, to: 1 + Number(p.amount), period: p.period, mode: 'pingpong', start: p.start, each: 0, easing: 'ease-in-out' }, t.items),
  },
  {
    id: 'wave',
    summary: 'A wave runs along a row of elements (letters written as one span each, dots, bars): each bobs up and down a little after the one before.',
    roles: [{ name: 'items', many: true, note: 'the elements in the order the wave passes' }],
    params: {
      amplitude: { type: 'number', default: 14, min: 1, max: 400, note: 'how far each rises, px' },
      period: { type: 'ms', default: 1000, min: 200, max: 20000, note: 'how long one bob takes' },
      each: { type: 'ms', default: 80, min: 10, max: 2000, note: 'the delay between two neighbours' },
      start: { type: 'ms', default: 0, min: 0, max: 60000, note: 'when the first one starts' },
    },
    expand: (p, t) => loopOps({ prop: 'y', from: 0, to: -Number(p.amplitude), period: p.period, mode: 'pingpong', start: p.start, each: p.each, easing: 'ease-in-out' }, t.items),
  },
  {
    id: 'scramble',
    summary: 'Text decodes: random glyphs settle into the real text from left to right. The same text and seed always scramble the same way.',
    roles: [{ name: 'title', note: 'an element holding only text' }],
    params: {
      start: { type: 'ms', default: 300, min: 0, max: 120000, note: 'when the decoding starts' },
      duration: { type: 'ms', default: 1000, min: 200, max: 10000, note: 'how long until the text is settled' },
      step: { type: 'ms', default: 50, min: 20, max: 500, note: 'how often the glyphs change' },
      seed: { type: 'number', default: 1, min: 0, max: 99999, note: 'another number, another (still fixed) scramble' },
    },
    expand(p, t) {
      return [
        { op: 'setScramble', target: t.title[0], start: p.start, duration: p.duration, step: p.step, seed: p.seed },
        { op: 'markRecipe', target: t.title[0] },
      ];
    },
  },
  {
    id: 'typewriter',
    summary: 'Text is typed out one character after another, with a caret.',
    roles: [{ name: 'title', note: 'an element holding only text' }],
    params: {
      start: { type: 'ms', default: 300, min: 0, max: 120000, note: 'when typing starts' },
      duration: { type: 'ms', default: 1400, min: 200, max: 20000, note: 'how long the whole text takes to type' },
      caret: { type: 'enum', default: 'on', options: ['on', 'off'], note: 'a blinking caret that follows the last character' },
    },
    expand(p, t) {
      return [
        { op: 'setEntrance', target: t.title[0], preset: 'type', duration: p.duration, start: p.start, easing: 'linear', caret: p.caret === 'on' },
        { op: 'markRecipe', target: t.title[0] },
      ];
    },
  },
  {
    id: 'highlight-sweep',
    summary: 'A marker sweeps behind (or an underline draws under) a phrase: a coloured bar written in the same place as the text is revealed along its length.',
    roles: [{ name: 'bar', note: 'the bar: an element with a background colour behind the text (a wide one for a highlight, a thin one for an underline)' }],
    params: {
      start: { type: 'ms', default: 600, min: 0, max: 120000, note: 'when the sweep starts' },
      duration: { type: 'ms', default: 600, min: 100, max: 5000, note: 'how long the sweep takes' },
      from: { type: 'enum', default: 'left', options: ['left', 'right', 'top', 'bottom'], note: 'the side it is drawn from' },
    },
    expand(p, t) {
      const s = Number(p.start);
      return [
        { op: 'setOrigin', target: t.bar[0], origin: p.from },
        { op: 'setKeys', target: t.bar[0], prop: 'clip', keys: [{ t: s, v: 100 }, { t: s + Number(p.duration), v: 0, easing: 'ease-out' }] },
        { op: 'markRecipe', target: t.bar[0] },
      ];
    },
  },
  // ---- the scrolled long page (`.design/scroll-long-page.md` §5.3): times are scene time, which a scrolled scene reads as scroll (1 s = pps px)
  {
    id: 'hero',
    summary: 'The first screen of a scrolled page: it is there when the page opens and eases away as the reader scrolls on (the title lifts a little less than its lines, so the screen leaves in layers).',
    roles: [
      { name: 'title', note: 'the headline, a child of the section' },
      { name: 'lines', many: true, note: 'the other things on the first screen (kicker, sub-line, hint), top to bottom' },
    ],
    params: {
      leave: { type: 'ms', default: 3000, min: 500, max: 20000, note: 'scene time by which the first screen has gone (1 s is pps px of scroll)' },
      lift: { type: 'number', default: 90, min: 0, max: 600, note: 'how far the title rises while it leaves, px' },
    },
    expand(p, t) {
      const leave = Number(p.leave);
      const lift = Number(p.lift);
      const out: Op[] = [];
      [[t.title[0], lift], ...t.lines.map((id, i) => [id, lift * (1.25 + 0.25 * i)] as const)].forEach(([id, dy]) => {
        out.push({ op: 'setKeys', target: id, prop: 'y', keys: [{ t: 0, v: 0 }, { t: leave, v: -Number(dy), easing: 'ease-in' }] });
        out.push({ op: 'setKeys', target: id, prop: 'opacity', keys: [{ t: leave * 0.35, v: 1 }, { t: leave, v: 0 }] });
      });
      out.push({ op: 'markRecipe', target: t.title[0] });
      return out;
    },
  },
  {
    id: 'pinned-steps',
    summary: 'A pinned stage: one heading stays on screen while a set of cards take turns at the same place, one for each stretch of the scroll; the last card leaves at the end of the stretch too, so the next chapter arrives on a clear page. Needs data-scroll on the scene.',
    roles: [
      { name: 'stage', note: 'what stays on screen (a heading), a child of the section' },
      { name: 'steps', many: true, note: 'the cards, in the order they take their turn; all written at the same place' },
    ],
    params: {
      start: { type: 'ms', default: 0, min: 0, max: 120000, note: 'scene time at which the pin begins (when the stage reaches its place on screen)' },
      each: { type: 'ms', default: 2800, min: 800, max: 20000, note: 'how long each card holds the stage (2.8 s is 560 px at 200 px/s)' },
      fade: { type: 'ms', default: 800, min: 100, max: 5000, note: 'how long a card takes to arrive and to leave' },
    },
    expand(p, t) {
      const [s, each, fade] = [Number(p.start), Number(p.each), Number(p.fade)];
      const n = t.steps.length;
      const end = s + n * each;
      const out: Op[] = [{ op: 'setPin', target: t.stage[0], from: s, to: end }];
      t.steps.forEach((id, i) => {
        const a = s + i * each;
        const b = a + each;
        out.push({ op: 'setPin', target: id, from: s, to: end });
        const op = [...(i ? [{ t: a - fade, v: 0 }] : []), { t: a, v: 1 }, { t: b - fade, v: 1 }, { t: b, v: 0 }];
        out.push({ op: 'setKeys', target: id, prop: 'opacity', keys: i ? op : [{ t: Math.max(0, a - fade), v: 0 }, ...op] });
        out.push({ op: 'setKeys', target: id, prop: 'y', keys: [...(i ? [{ t: a - fade, v: 60 }] : []), { t: a, v: 0 }, { t: b - fade, v: 0 }, { t: b, v: -60 }] });
      });
      out.push({ op: 'markRecipe', target: t.stage[0] });
      return out;
    },
  },
  {
    id: 'stat-row',
    summary: 'Numbers that count up one after another as the reader arrives (each element holds only a number).',
    roles: [{ name: 'values', many: true, note: 'elements holding only a number, in the order they count' }],
    params: {
      each: { type: 'ms', default: 350, min: 20, max: 5000, note: 'the gap between two numbers' },
      start: { type: 'ms', default: 0, min: 0, max: 120000, note: 'scene time at which the first number starts counting' },
      duration: { type: 'ms', default: 1400, min: 300, max: 6000, note: 'how long each count takes' },
    },
    expand: (p, t) => staggerOps({ ...p, preset: 'count', easing: 'ease-out' }, t.values),
  },
  {
    id: 'parallax-stack',
    summary: 'Layers that drift at their own pace as the page scrolls: list them from the farthest to the nearest. Needs data-scroll on the scene (parallax-layers is the one for a camera).',
    roles: [{ name: 'layers', many: true, note: 'children of the section, farthest first' }],
    params: {
      far: { type: 'number', default: 0.3, min: 0, max: 4, note: 'depth of the farthest layer: 0 stays on screen, 1 moves with the page' },
      near: { type: 'number', default: 1.5, min: 0, max: 4, note: 'depth of the nearest layer: above 1 moves faster than the page' },
      until: { type: 'ms', default: 0, min: 0, max: 120000, note: 'scene time at which the layers start to fade out (0 keeps them), so they do not drift into the next chapter' },
    },
    expand(p, t) {
      const ids = t.layers;
      const out: Op[] = ids.map((id, i) => ({ op: 'setDepth', target: id, depth: Math.round((Number(p.far) + ((Number(p.near) - Number(p.far)) * i) / Math.max(1, ids.length - 1)) * 100) / 100 }));
      if (Number(p.until) > 0) for (const id of ids) out.push({ op: 'setKeys', target: id, prop: 'opacity', keys: [{ t: Number(p.until), v: 1 }, { t: Number(p.until) + 2000, v: 0 }] });
      out.push({ op: 'markRecipe', target: ids[0] });
      return out;
    },
  },
  {
    id: 'cta',
    summary: 'The closing call to action: the headline rises, then the button pops in.',
    roles: [
      { name: 'headline', note: 'an element holding only text' },
      { name: 'button', note: 'the button (any element)' },
    ],
    params: {
      start: { type: 'ms', default: 0, min: 0, max: 120000, note: 'scene time at which the headline starts' },
      gap: { type: 'ms', default: 400, min: 0, max: 5000, note: 'how long after the headline the button comes' },
    },
    expand(p, t) {
      return [
        { op: 'setEntrance', target: t.headline[0], preset: 'rise', duration: 800, start: p.start, easing: 'snappy' },
        { op: 'setEntrance', target: t.button[0], preset: 'pop', duration: 600, start: Number(p.start) + Number(p.gap), easing: 'bouncy' },
        { op: 'markRecipe', target: t.headline[0] },
      ];
    },
  },
];

/** One cycle of `prop` per item (from → to; `setLoop` repeats it), then `setLoop`. */
function loopOps(p: Record<string, number | string>, items: string[]): Op[] {
  const out: Op[] = [];
  const period = Number(p.period);
  items.forEach((target, i) => {
    const at = Number(p.start) + i * Number(p.each);
    const keys = [{ t: at, v: p.from }, { t: at + period, v: p.to, easing: p.easing }];
    out.push({ op: 'setKeys', target, prop: p.prop, keys });
    out.push({ op: 'setLoop', target, prop: p.prop, mode: p.mode });
  });
  out.push({ op: 'markRecipe', target: items[0] });
  return out;
}

function staggerOps(p: Record<string, number | string>, items: string[]): Op[] {
  const out: Op[] = items.map((target) => ({ op: 'setEntrance', target, preset: p.preset, duration: p.duration, easing: p.easing }));
  out.push({ op: 'stagger', targets: items, each: p.each, start: p.start });
  out.push({ op: 'markRecipe', target: items[0] });
  return out;
}

export function recipeOf(id: unknown, extra: readonly RecipeDef[] = []): RecipeDef | undefined {
  // a project's own recipe may not shadow a built-in one: the name would mean two things
  return RECIPES.find((r) => r.id === id) ?? extra.find((r) => r.id === id);
}

export type RecipeExpansion = { ok: true; ops: Op[]; mark: string } | { ok: false; detail: string };

/**
 * `applyRecipe`'s parameters and targets checked and expanded. `targets` maps each role to an id (or a
 * list of ids for a `many` role); `params` overrides defaults. `mark` is what `data-recipe` records.
 */
export function expandRecipe(id: unknown, targets: unknown, params: unknown, extra: readonly RecipeDef[] = []): RecipeExpansion {
  const def = recipeOf(id, extra);
  if (!def) return { ok: false, detail: `unknown recipe “${String(id)}”; recipes: ${[...RECIPES, ...extra].map((r) => r.id).join(', ')}` };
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
