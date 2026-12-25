/**
 * Typed motion edits for agents (`.design/motion-stack.md` §7): each op names a scene and an element
 * and comes back as attribute writes on that element's start tag, so the result is the same
 * editable timing a person drags (`data-in`, `data-out`, `data-keys`, `data-duration`,
 * `data-transition`), never a new syntax. Pure over source text: the files in, the changed files
 * out, all or nothing. Errors are codes with params; the caller words them (`cli.motionEdit.<code>`).
 *
 * Times in ops are milliseconds when they are numbers, and the attributes' own units when they are
 * strings (`"600ms"`, `"1.2s"`). An element is named by its `id` (`"title"` or `"#title"`) or by its
 * index in the scene as `motion outline` lists it (0 is the section, whose `data-keys` is the camera).
 */
import {
  attrsForFormat,
  AUTO_START_MS,
  COLOR_KEY_PROPS,
  easingTokenOf,
  formatAnim,
  formatKeys,
  formatTime,
  KEY_PROPS,
  MAX_SCENE_MS,
  MIN_SCENE_MS,
  MOTION_FILE,
  motionTimeline,
  sceneTiming,
  speedOf,
  MOTION_PRESETS,
  ORIGINS,
  parseAnim,
  parseKeys,
  parseMotion,
  planScene,
  resolveRefs,
  sceneElements,
  sceneFile,
  TRANSITION_KINDS,
  type AnimSpec,
  type KeyProp,
  type KeyTrack,
  type MotionIssue,
  perspectiveOf,
} from './motion';
import { easingOf } from './motionEase';
import { LOOP_MODES, loopKeys, scrambleSteps, type LoopMode } from './motionLoop';
import { STYLES, STYLE_KEEPS, expandRecipe, styleOf } from './motionRecipe';
import { parseTime } from './motionTime';
import { formatScroll, parsePin, parseScroll, scrollDurationMs } from './motionScroll';
import {
  formatPath,
  formatSplit,
  formatStagger,
  formatTo,
  parsePath,
  parseSplit,
  parseStagger,
  parseTo,
  SPLIT_BY,
  SPLIT_EACH,
  STAGGER_FROM,
  TO_PROPS,
  type PathSpec,
  type SplitBy,
  type SplitSpec,
  type StaggerFrom,
  type StaggerSpec,
  type ToStep,
  parseColor,
  formatBeats,
  formatCamera,
  formatRef,
  parseAt,
  parseBeats,
  parseCamera,
  parseRef,
  type Beat,
  type CameraShot,
} from './motionVocab';
import { withTransition } from './motionEditor';
import { attr, parseDc, type DcElement } from './parse';
import { projectRecipes } from './recipeFile';
import { formatGridRef, gridLines, parseBeatTable, sceneGridOf, type MotionGrid, type SceneGrid } from './beatGrid';
import { isScorePath, parseScore, scoreBeatTable } from './score';
import { applyTagEdits, editTag } from './tagEdit';

export type MotionTarget = string | number;
export type MotionTime = number | string;

interface AnimFields {
  scene: string;
  target: MotionTarget;
  preset?: string;
  duration?: MotionTime;
  /** `null` goes back to the automatic start (entrances staggered in source order, exits at the scene's end). */
  start?: MotionTime | null;
  easing?: string;
  /** `type caret` / `erase caret`: a caret follows the text as it is typed or erased; `false` takes it away. */
  caret?: boolean;
  /** When a typed caret goes out (`caret@…`): ms or a reference; `null` = it blinks until the element leaves. */
  caretUntil?: MotionTime | null;
  /** Take the entrance or exit away. */
  remove?: boolean;
  /** Write the format's own override (`data-in-<format>`) instead of the shared value. */
  format?: string;
}

export type MotionEditOp =
  | ({ op: 'setEntrance' } & AnimFields)
  | ({ op: 'setExit' } & AnimFields)
  | {
      op: 'setKeys';
      scene: string;
      target: MotionTarget;
      /** One track: its keys, or `null` to drop that track. */
      prop?: KeyProp;
      /** A colour track's `v` is a colour (`"#16a34a"`). */
      keys?: { t: MotionTime; v: number | string; easing?: string }[] | null;
      /** The whole attribute as written (`"x: 0@0 120@2s; scale: 1@2s 1.2@3s"`), or `null` to drop every track. */
      value?: string | null;
      format?: string;
    }
  | {
      op: 'retime';
      scene: string;
      /** Leave out to retime the whole scene (its duration too, when scaling). */
      targets?: MotionTarget[];
      /** Added to every time, after scaling. */
      shift?: MotionTime;
      /** Times (around `anchor`) and durations multiplied by this. */
      scale?: number;
      anchor?: MotionTime;
    }
  | {
      op: 'stagger';
      scene: string;
      targets: MotionTarget[];
      /** The gap between two entrances. */
      each: MotionTime;
      /** When the first one enters (default: the earliest entrance among them). */
      start?: MotionTime;
      from?: StaggerFrom;
      /** The entrance given to a target that has none (otherwise such a target is an error). */
      preset?: string;
      /** Write explicit `@start`s even when the targets could share their parent's `data-stagger`. */
      explicit?: boolean;
    }
  | {
      op: 'setStagger';
      scene: string;
      /** The parent whose children's automatic entrances are spaced. */
      target: MotionTarget;
      each?: MotionTime;
      from?: StaggerFrom;
      /** When the first child starts; `null` = with the parent's entrance (or the next automatic slot). */
      start?: MotionTime | null;
      /** Spreads the starts along a curve; `null` = evenly. */
      easing?: string | null;
      remove?: boolean;
      format?: string;
    }
  | {
      op: 'setSplit';
      scene: string;
      target: MotionTarget;
      by?: SplitBy;
      /** Between two pieces; `null` = the default for `by` (30 / 80 / 150 ms). */
      each?: MotionTime | null;
      from?: StaggerFrom;
      remove?: boolean;
      format?: string;
    }
  | {
      op: 'setStates';
      scene: string;
      target: MotionTarget;
      /** The changes of state, in time order, or `null` to drop them all. */
      steps?: { at: MotionTime; duration?: MotionTime; easing?: string; text?: string; /** Take on this element's place, size, corner and colours. */ morph?: string; set?: Record<string, number | string> }[] | null;
      /** The whole attribute as written (`"@2s 300ms; text:Done | @3s; background:#16a34a"`), or `null`. */
      value?: string | null;
      format?: string;
    }
  | {
      op: 'setPath';
      scene: string;
      target: MotionTarget;
      /** Which point lands on each stop: the element's centre, or its top-left corner (a pointer's tip). */
      anchor?: 'center' | 'tip';
      /** The moves in order, each onto another element's centre (its id), or `null` to drop the path. */
      stops?: { target: string; duration?: MotionTime; start?: MotionTime | null; easing?: string }[] | null;
      /** The whole attribute as written (`"tip #btn @1.4s, #cta 800ms"`), or `null`. */
      value?: string | null;
      format?: string;
    }
  | { op: 'setEasing'; scene: string; target?: MotionTarget; targets?: MotionTarget[]; easing: string; on?: EaseOn }
  | { op: 'setTransition'; scene: string; kind: string; duration?: MotionTime; easing?: string | null; format?: string }
  | { op: 'setSceneDuration'; scene: string; duration?: MotionTime; /** With a beat grid: `bar` or `beat` puts the end on the nearest grid line to `duration` (or to the present length). */ snap?: 'bar' | 'beat'; format?: string }
  | {
      op: 'setBeats';
      scene: string;
      /** The scene's named moments, or `null` to drop them. */
      beats?: { name: string; at: MotionTime }[] | null;
      /** The whole attribute as written (`"hook 0, turn 2.4s"`), or `null`. */
      value?: string | null;
      format?: string;
    }
  | {
      op: 'setCamera';
      scene: string;
      /** Shots in order: `target` an element id or `"all"`; `zoom` a factor or `"fit"`; or `null` to drop the camera. */
      shots?: { target: string; zoom?: number | 'fit'; duration?: MotionTime; start?: MotionTime | null; easing?: string }[] | null;
      /** The whole attribute as written (`"all, #chart fit 1.2s @turn gentle"`), or `null`. */
      value?: string | null;
      format?: string;
    }
  | { op: 'setOrigin'; scene: string; target: MotionTarget; /** `null` = the top-left (sizes) and the left (clips). */ origin: string | null; format?: string }
  | { op: 'setScreen'; scene: string; /** A child of the section. */ target: MotionTarget; /** `true` keeps it on screen while the camera moves the world (`data-screen`); `false` puts it back in the world. */ screen: boolean }
  | { op: 'setScroll'; scene: string; /** The layout's height and the frame's, px, and scroll px per second (`data-scroll`); `null` makes it an ordinary scene. The scene's length is set to match. */ world: number | null; view?: number; pps?: number }
  | { op: 'setPin'; scene: string; /** A child of the section. */ target: MotionTarget; /** The span of the scroll it holds still on screen, times or `@beat` references (`data-pin`); `null` takes it away. */ from: MotionTime | null; to?: MotionTime }
  | { op: 'setPlay'; scene: string; /** A child of the section with an entrance or keys. */ target: MotionTarget; /** `"once"`: it plays on a clock of its own from the moment the reader reaches it (`data-play`), the way the first screen can come in; `null` scrubs it with the scroll again. */ play: 'once' | null }
  | { op: 'setDepth'; scene: string; /** A child of the section. */ target: MotionTarget; /** 0 (stays on screen) to 4 (moves faster than the world); 1 moves with it; `null` takes it away (`data-depth`). */ depth: number | null }
  | {
      op: 'setLoop';
      scene: string;
      target: MotionTarget;
      /** The track whose keys are one cycle (they stay as the first pass). */
      prop: KeyProp;
      /** `loop` runs the cycle again from its start, `pingpong` back and forth. */
      mode: LoopMode;
      /** Run whole cycles until this time (ms or `"4s"`); default the scene's end. */
      until?: MotionTime;
      /** Or this many cycles in all (the first pass counts). */
      cycles?: number;
      format?: string;
    }
  | {
      op: 'setScramble';
      scene: string;
      /** An element holding only text. */
      target: MotionTarget;
      /** The text it settles on; default what the element holds. */
      text?: string;
      start?: MotionTime;
      duration?: MotionTime;
      /** Ms between two frames of glyphs (default 60). */
      step?: number;
      /** Another seed gives another (still fixed) scramble. */
      seed?: number;
      /** The glyphs it draws from; default capitals, digits and a few symbols. */
      chars?: string;
      /** `null` takes the scramble away (the element's `data-to` steps inside its span). */
      remove?: boolean;
    }
  | { op: 'setPersp'; scene: string; /** The element whose children turn in 3D (often the section). */ target: MotionTarget; /** The viewing distance in px, 100 to 10000; `null` takes it away (`data-persp`). */ persp: number | null }
  | {
      op: 'applyRecipe';
      scene: string;
      /** `card-flip`, `stagger-rise`, `pop-bounce`, `title-split`, `parallax-layers`, `push-in`, and for a scrolled page `hero`, `pinned-steps`, `stat-row`, `parallax-stack`, `cta` (see `RECIPES`). */
      recipe: string;
      /** Each role of the recipe to the element id (or the ordered list of ids, for a role that takes several). */
      targets: Record<string, string | string[]>;
      /** Values for the recipe's parameters; left out = its defaults. Times in ms or as `"600ms"` / `"0.6s"`. */
      params?: Record<string, number | string>;
    }
  | {
      op: 'setGrid';
      /** The music's beat table: `audio/<name>.beats.json`, or a score file (`scores/<id>.score.json`, read through `scoreBeatTable`). `null` removes the grid. */
      src: string | null;
      /** The audio clip (index in `motion.json`'s `audio`) the music plays from, for its `start` and `offset`; default: the clip of the same name. */
      clip?: number;
    }
  | {
      op: 'snapToBeats';
      scene: string;
      /** Elements whose entrance start is moved onto the grid (ids or indexes); default: every element with a start of its own. */
      targets?: MotionTarget[];
      /** `beat` (default), `half` (also between beats) or `bar`. */
      grid?: 'beat' | 'half' | 'bar';
      /** The most an entrance may move, ms (default 120). One further away stays where it is. */
      tolerance?: number;
    }
  | { op: 'markRecipe'; scene: string; target: MotionTarget; /** What `data-recipe` says; filled in by `applyRecipe`. */ value?: string }
  | { op: 'setStyle'; scene: string; /** `calm`, `punchy`, `playful` or `cinematic` (see `STYLES`): durations, easings, stagger and the way into the next scene, for the whole scene. */ style: string };

export const MOTION_EDIT_OPS = ['setEntrance', 'setExit', 'setKeys', 'retime', 'stagger', 'setStagger', 'setSplit', 'setStates', 'setPath', 'setEasing', 'setTransition', 'setSceneDuration', 'setBeats', 'setCamera', 'setOrigin', 'setScreen', 'setScroll', 'setPin', 'setPlay', 'setDepth', 'setPersp', 'setLoop', 'setScramble', 'applyRecipe', 'setStyle', 'setGrid', 'snapToBeats'] as const;

/** What `setEasing` reaches: entrance, exit, key tracks, state changes, path moves; `all` is every one of them. */
const EASE_ON = ['in', 'out', 'keys', 'to', 'path', 'all'] as const;
type EaseOn = (typeof EASE_ON)[number];

export interface MotionEditChange {
  /** Index of the op in the list. */
  op: number;
  scene: string;
  file: string;
  /** The element's tid in the file (tids do not move: only attributes change). */
  tid: number;
  /** How the element reads: `#id`, or `<tag>` with its scene index. */
  element: string;
  attr: string;
  before: string | null;
  after: string | null;
}

export interface MotionEditError {
  op: number;
  code: string;
  params: Record<string, string | number>;
}

export type MotionEditResult =
  | {
      ok: true;
      /** Only the files that changed, with their new text. */
      files: Record<string, string>;
      changes: MotionEditChange[];
      /** What the planner now says about each changed scene (errors and taste warnings). */
      issues: (MotionIssue & { scene: string; element: string })[];
    }
  | { ok: false; error: MotionEditError };

class EditFail extends Error {
  constructor(
    public code: string,
    public params: Record<string, string | number> = {},
  ) {
    super(code);
  }
}

const fail = (code: string, params: Record<string, string | number> = {}): never => {
  throw new EditFail(code, params);
};

/** A time in an op: a number of ms, or a string in the attributes' units. */
function timeOf(v: unknown, field: string): number {
  const ms = typeof v === 'number' ? v : typeof v === 'string' ? parseTime(v) : null;
  if (ms == null || !Number.isFinite(ms)) fail('badTime', { field, value: String(v) });
  return Math.round(ms!);
}

const round10 = (ms: number) => Math.round(ms / 10) * 10;

/**
 * A start in an op: ms (a number, or a string with units), or a reference kept as written
 * (`"turn+200ms"`, `"@#title.end"`, motion-stack.md §11.3).
 */
function whenOf(v: unknown, field: string): { t: number } | { ref: string } {
  if (typeof v === 'string') {
    const raw = v.trim().replace(/^@/, '');
    const at = parseAt(raw);
    if (at) return at;
    const t = parseTime(raw);
    if (t != null && t < 0) fail('negativeTime', { field, value: v });
    fail('badTime', { field, value: v });
  }
  const t = timeOf(v, field);
  if (t < 0) fail('negativeTime', { field, value: String(v) });
  return { t };
}

function easingFor(token: unknown): string {
  const css = typeof token === 'string' ? easingOf(token.trim()) : null;
  if (!css) fail('badEasing', { easing: String(token) });
  return css!;
}

interface SceneCtx {
  id: string;
  file: string;
  source: string;
  formats: string[];
  primary: string;
  /** The piece's beat grid in this scene's own time (`setGrid`), for `@beat:N` and `snapToBeats`. */
  grid?: SceneGrid;
}

function label(el: DcElement, index: number): string {
  const id = attr(el, 'id');
  return id ? `#${id}` : `<${el.tag}> ${index}`;
}

/** The scene's elements as a format shows them, the list `motion outline` indexes. */
function shownIn(s: SceneCtx, format?: string) {
  return sceneElements(parseDc(s.source), format ?? s.primary, s.formats);
}

function resolveTarget(s: SceneCtx, target: unknown, format?: string): { el: DcElement; index: number } {
  const shown = shownIn(s, format);
  if (typeof target === 'number' || (typeof target === 'string' && /^\d+$/.test(target.trim()))) {
    const i = Number(target);
    const hit = shown[i];
    if (!hit) fail('noTarget', { target: String(target), scene: s.id });
    return { el: hit!.el, index: i };
  }
  if (typeof target !== 'string' || !target.trim()) fail('noTarget', { target: String(target), scene: s.id });
  const t = (target as string).trim();
  if (t === 'section') return { el: shown[0]?.el ?? fail('noTarget', { target: t, scene: s.id }), index: 0 };
  const id = t.replace(/^#/, '');
  const hits = shown.map((x, index) => ({ el: x.el, index })).filter((x) => attr(x.el, 'id') === id);
  if (hits.length > 1) fail('ambiguousTarget', { target: t, scene: s.id, count: hits.length });
  if (!hits.length) fail('noTarget', { target: t, scene: s.id });
  return hits[0];
}

function checkFormat(s: SceneCtx, format: unknown): string | undefined {
  if (format === undefined || format === null || format === '') return undefined;
  if (typeof format !== 'string' || !s.formats.includes(format)) fail('badFormat', { format: String(format), formats: s.formats.join(', ') });
  return format as string;
}

/** The attribute an op writes: the shared one, or the format's override. */
const attrName = (base: string, format?: string) => (format ? `${base}-${format}` : base);

/** What the element reads for `data-<base>` in a format (its override when it has one). */
function readIn(el: DcElement, base: string, s: SceneCtx, format?: string): string | undefined {
  const all = Object.fromEntries(el.attrs.map((a) => [a.name, a.value]));
  if (!format) return all[base];
  return attrsForFormat(all, format, s.formats)?.[base] ?? all[base];
}

function parseSpec(v: string | undefined, dir: 'in' | 'out', name: string): AnimSpec | null {
  const spec = parseAnim(v, dir);
  if (spec && 'error' in spec) fail('badValue', { attr: name, detail: spec.error });
  return spec as AnimSpec | null;
}

function parseTracks(v: string | undefined, name: string): KeyTrack[] {
  const tracks = parseKeys(v);
  if ('error' in tracks) fail('badValue', { attr: name, detail: tracks.error });
  return tracks as KeyTrack[];
}

function readTo(v: string | undefined, name: string): ToStep[] {
  const steps = parseTo(v);
  if ('error' in steps) fail('badValue', { attr: name, detail: steps.error });
  return steps as ToStep[];
}

function readPath(v: string | undefined, name: string): PathSpec | null {
  const p = parsePath(v);
  if (p && 'error' in p) fail('badValue', { attr: name, detail: p.error });
  return p as PathSpec | null;
}

function readSplit(v: string | undefined, name: string): SplitSpec | null {
  const p = parseSplit(v);
  if (p && 'error' in p) fail('badValue', { attr: name, detail: p.error });
  return p as SplitSpec | null;
}

function readStagger(v: string | undefined, name: string): StaggerSpec | null {
  const p = parseStagger(v);
  if (p && 'error' in p) fail('badValue', { attr: name, detail: p.error });
  return p as StaggerSpec | null;
}

function checkFrom(from: unknown): StaggerFrom {
  if (from === undefined) return 'start';
  if (!(STAGGER_FROM as readonly string[]).includes(from as string)) fail('badFrom', { from: String(from) });
  return from as StaggerFrom;
}

/** The resolved start of every entrance in a scene (automatic ones included), by index, as the planner places them. */
function entranceStarts(s: SceneCtx, format?: string): Map<number, { start: number; duration: number }> {
  const shown = shownIn(s, format);
  const dur = parseTime(shown[0]?.element.attrs['data-duration']) ?? 4000;
  const out = new Map<number, { start: number; duration: number }>();
  for (const p of planScene(
    shown.map((x) => x.element),
    dur,
    s.grid,
  ).plans)
    if (p.kind === 'in' || p.kind === 'count') out.set(p.index, { start: p.delay, duration: p.duration });
  return out;
}

type Writes = Map<number, { el: DcElement; index: number; set: Record<string, string | null> }>;

function write(writes: Writes, el: DcElement, index: number, name: string, value: string | null): void {
  const w = writes.get(el.tid) ?? { el, index, set: {} };
  w.set[name] = value;
  writes.set(el.tid, w);
}

// ------------------------------------------------------------------ the ops

/** The presets a caret goes with. */
const TYPING: ReadonlySet<string> = new Set(['type', 'erase']);

function setAnim(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setEntrance' | 'setExit' }>, writes: Writes): void {
  const dir = op.op === 'setEntrance' ? 'in' : 'out';
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName(`data-${dir}`, format);
  if (op.remove) return write(writes, el, index, name, null);
  const before = parseSpec(readIn(el, `data-${dir}`, s, format), dir, name);
  let spec: AnimSpec;
  // a preset may carry its caret as the attribute writes it (`type caret`)
  const words = op.preset === undefined ? [] : String(op.preset).trim().split(/\s+/);
  const presetCaret = words.length > 1 && words.slice(1).every((w) => w === 'caret') ? true : undefined;
  const caret = op.caret !== undefined ? op.caret : presetCaret;
  if (op.preset !== undefined) {
    const presets = MOTION_PRESETS.filter((p) => !(dir === 'in' && p === 'erase'));
    const preset = words[0] ?? '';
    if (!(presets as readonly string[]).includes(preset) || (words.length > 1 && !presetCaret)) fail('badPreset', { preset: String(op.preset), presets: presets.join(', ') });
    const fresh = parseAnim(preset, dir) as AnimSpec;
    // a new preset keeps the timing already written, but not a default that belonged to the old preset
    const old = before && (parseAnim(before.preset, dir) as AnimSpec);
    spec = {
      ...fresh,
      start: before?.start ?? null,
      ...(before?.at ? { at: before.at } : {}),
      ...(before && old && before.duration !== old.duration ? { duration: before.duration } : {}),
      ...(before && old && before.easing !== old.easing ? { easing: before.easing } : {}),
      // a caret stays with a preset that types
      ...(before?.caret && TYPING.has(fresh.preset) ? { caret: true } : {}),
    };
  } else if (before) spec = { ...before };
  else return fail(dir === 'in' ? 'needPreset' : 'needPresetOut', { element: label(el, index) });
  if (caret === true) {
    if (!TYPING.has(spec.preset)) fail('badCaret', { preset: spec.preset });
    if (el.children.some((c) => c.kind === 'el')) fail('notLeaf', { element: label(el, index), attr: `data-${dir} caret` });
    spec.caret = true;
  } else if (caret === false) delete spec.caret;
  if (op.duration !== undefined) {
    const d = timeOf(op.duration, 'duration');
    if (d <= 0) fail('badDuration', { value: String(op.duration) });
    spec.duration = d;
  }
  if (op.start !== undefined) {
    delete spec.at;
    spec.start = null;
    if (op.start !== null) {
      const w = whenOf(op.start, 'start');
      if ('ref' in w) spec.at = w.ref;
      else spec.start = w.t;
    }
  }
  if (op.caretUntil !== undefined) {
    delete spec.caretUntil;
    delete spec.caretRef;
    if (op.caretUntil !== null) {
      if (!spec.caret || dir !== 'in') fail('badCaret', { preset: spec.preset });
      const w = whenOf(op.caretUntil, 'caretUntil');
      if ('ref' in w) spec.caretRef = w.ref;
      else spec.caretUntil = w.t;
    }
  }
  if (!spec.caret) {
    delete spec.caretUntil;
    delete spec.caretRef;
  }
  if (op.easing !== undefined) spec.easing = easingFor(op.easing);
  write(writes, el, index, name, formatAnim(spec, dir));
}

function setKeys(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setKeys' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName('data-keys', format);
  if (op.value !== undefined) {
    if (op.value === null || !String(op.value).trim()) return write(writes, el, index, name, null);
    const tracks = parseKeys(String(op.value));
    if ('error' in tracks) fail('badKeys', { detail: tracks.error });
    return write(writes, el, index, name, formatKeys(tracks as KeyTrack[]));
  }
  if (!op.prop || !(KEY_PROPS as readonly string[]).includes(op.prop)) fail('badProp', { prop: String(op.prop), props: KEY_PROPS.join(', ') });
  const tracks = parseTracks(readIn(el, 'data-keys', s, format), name).filter((t) => t.prop !== op.prop);
  if (op.keys !== null) {
    if (!Array.isArray(op.keys) || op.keys.length < 2) fail('badKeys', { detail: `track "${op.prop}" needs at least two keys` });
    const colour = (COLOR_KEY_PROPS as readonly string[]).includes(op.prop!);
    const keys = op.keys!.map((k, i) => {
      const w = whenOf(k?.t, `keys[${i}].t`);
      const t = 't' in w ? w.t : 0;
      const ref = 'ref' in w ? { ref: w.ref } : {};
      const easing = k.easing !== undefined ? { easing: easingFor(k.easing) } : {};
      if (colour) {
        if (typeof k.v !== 'string' || !parseColor(k.v)) fail('badKeys', { detail: `keys[${i}].v is not a colour` });
        return { t, v: 0, c: (k.v as string).trim(), ...easing, ...ref };
      }
      if (typeof k.v !== 'number' || !Number.isFinite(k.v)) fail('badKeys', { detail: `keys[${i}].v is not a number` });
      return { t, v: k.v as number, ...easing, ...ref };
    });
    for (let i = 1; i < keys.length; i++) if (!('ref' in keys[i]) && !('ref' in keys[i - 1]) && keys[i].t < keys[i - 1].t) fail('badKeys', { detail: `track "${op.prop}" goes back in time` });
    // the order of tracks is the order they were written, a new track goes last
    const all = parseTracks(readIn(el, 'data-keys', s, format), name);
    const at = all.findIndex((t) => t.prop === op.prop);
    const next = { prop: op.prop!, keys };
    if (at >= 0) all[at] = next;
    else all.push(next);
    return write(writes, el, index, name, formatKeys(all));
  }
  write(writes, el, index, name, tracks.length ? formatKeys(tracks) : null);
}

function retime(s: SceneCtx, op: Extract<MotionEditOp, { op: 'retime' }>, writes: Writes): void {
  const shift = op.shift === undefined ? 0 : timeOf(op.shift, 'shift');
  const scale = op.scale === undefined ? 1 : op.scale;
  if (typeof scale !== 'number' || !(scale > 0) || !Number.isFinite(scale)) fail('badScale', { value: String(op.scale) });
  const anchor = op.anchor === undefined ? 0 : timeOf(op.anchor, 'anchor');
  if (!shift && scale === 1) fail('nothingToRetime');
  const map = (t: number, field: string, who: string) => {
    const out = round10(anchor + (t - anchor) * scale + shift);
    if (out < 0) fail('negativeTime', { field: `${who} ${field}`, value: formatTime(Math.round(anchor + (t - anchor) * scale + shift)) });
    return out;
  };
  const len = (d: number) => Math.max(10, round10(d * scale));
  const gap = (d: number) => Math.max(0, round10(d * scale));
  const shown = shownIn(s);
  const whole = op.targets === undefined;
  if (!whole && (!Array.isArray(op.targets) || !op.targets.length)) fail('needTargets', { op: 'retime' });
  const picked = whole ? shown.map((x, index) => ({ el: x.el, index })) : op.targets!.map((t) => resolveTarget(s, t));
  const starts = entranceStarts(s);
  const pickedTids = new Set(picked.map((p) => p.el.tid));
  // a reference keeps its anchor: its offset takes the change (scaled with a whole scene, whose beats move too)
  const resolved = resolveRefs(
    shown.map((x) => x.element),
    parseTime(shown[0]?.element.attrs['data-duration']) ?? 4000,
    s.grid,
  ).elements;
  const moveRef = (ref: string, at: number, field: string, who: string): string => {
    const r = parseRef(ref)!;
    r.offset = whole ? round10(r.offset * scale) : r.offset + map(at, field, who) - at;
    return formatRef(r);
  };
  const resolvedOf = <T>(index: number, name: string, parse: (v: string | undefined) => T | { error: string } | null): T | null => {
    const v = parse(resolved[index]?.attrs[name]);
    return v && !('error' in (v as object)) ? (v as T) : null;
  };
  const indexOf = new Map(shown.map((x, i) => [x.el.tid, i]));
  /** A parent's stagger, when it spaces this element's automatic entrance. */
  const staggerOf = (el: DcElement): StaggerSpec | null => {
    if (!el.parent) return null;
    const st = parseStagger(attr(el.parent, 'data-stagger'));
    return st && !('error' in st) ? st : null;
  };
  // by tid: each target was resolved from its own parse of the file
  const groups = new Map<number, DcElement>();
  for (const { el, index } of picked) {
    const who = label(el, index);
    const inSpec = parseSpec(attr(el, 'data-in'), 'in', 'data-in');
    if (inSpec?.at) {
      write(writes, el, index, 'data-in', formatAnim({ ...inSpec, at: moveRef(inSpec.at, starts.get(index)?.start ?? 0, 'data-in', who), duration: len(inSpec.duration) }, 'in'));
    } else if (inSpec) {
      if (inSpec.start == null && staggerOf(el)) {
        // a staggered child keeps its automatic start: its group (the parent's data-stagger) moves instead
        groups.set(el.parent!.tid, el.parent!);
        write(writes, el, index, 'data-in', formatAnim({ ...inSpec, duration: len(inSpec.duration) }, 'in'));
      } else {
        // an automatic start depends on the elements before it, so a retimed entrance gets its start written out
        const start = inSpec.start ?? starts.get(index)?.start ?? AUTO_START_MS;
        write(writes, el, index, 'data-in', formatAnim({ ...inSpec, start: map(start, 'data-in', who), duration: len(inSpec.duration) }, 'in'));
      }
    }
    const outSpec = parseSpec(attr(el, 'data-out'), 'out', 'data-out');
    if (outSpec) {
      // an exit with no start stays tied to the scene's end
      const rOut = outSpec.at ? resolvedOf(index, 'data-out', (v) => parseAnim(v, 'out')) : null;
      const at = outSpec.at ? { at: moveRef(outSpec.at, rOut?.start ?? 0, 'data-out', who) } : {};
      write(writes, el, index, 'data-out', formatAnim({ ...outSpec, ...at, start: outSpec.start == null ? null : map(outSpec.start, 'data-out', who), duration: len(outSpec.duration) }, 'out'));
    }
    const tracks = parseTracks(attr(el, 'data-keys'), 'data-keys');
    const rTracks = resolvedOf(index, 'data-keys', parseKeys);
    if (tracks.length)
      write(
        writes,
        el,
        index,
        'data-keys',
        formatKeys(tracks.map((tr, ti) => ({ ...tr, keys: tr.keys.map((k, ki) => (k.ref ? { ...k, ref: moveRef(k.ref, rTracks?.[ti]?.keys[ki]?.t ?? 0, 'data-keys', who) } : { ...k, t: map(k.t, 'data-keys', who) })) }))),
      );
    const steps = readTo(attr(el, 'data-to'), 'data-to');
    const rSteps = resolvedOf(index, 'data-to', parseTo);
    if (steps.length)
      write(
        writes,
        el,
        index,
        'data-to',
        formatTo(
          steps.map((st, i) => ({ ...st, ...(st.atRef ? { atRef: moveRef(st.atRef, rSteps?.[i]?.at ?? 0, 'data-to', who) } : { at: map(st.at, 'data-to', who) }), duration: st.duration ? len(st.duration) : 0 })),
          easingTokenOf,
        ),
      );
    const path = readPath(attr(el, 'data-path'), 'data-path');
    const rPath = resolvedOf(index, 'data-path', parsePath);
    if (path)
      write(
        writes,
        el,
        index,
        'data-path',
        formatPath(
          {
            ...path,
            stops: path.stops.map((st, i) => ({
              ...st,
              ...(st.startRef ? { startRef: moveRef(st.startRef, rPath?.stops[i]?.start ?? 0, 'data-path', who) } : {}),
              start: st.start == null ? null : map(st.start, 'data-path', who),
              duration: len(st.duration),
            })),
          },
          easingTokenOf,
        ),
      );
    if (whole && index === 0) {
      const beats = parseBeats(attr(el, 'data-beats'));
      if (!('error' in beats) && beats.length) write(writes, el, index, 'data-beats', formatBeats(beats.map((b) => ({ ...b, at: map(b.at, 'data-beats', who) }))));
    }
    if (index === 0) {
      const cam = parseCamera(attr(el, 'data-camera'));
      const rCam = resolvedOf(index, 'data-camera', parseCamera);
      if (cam && !('error' in cam))
        write(
          writes,
          el,
          index,
          'data-camera',
          formatCamera(
            cam.map((sh, i) => ({
              ...sh,
              ...(sh.startRef ? { startRef: moveRef(sh.startRef, rCam?.[i]?.start ?? 0, 'data-camera', who) } : {}),
              start: sh.start == null ? null : map(sh.start, 'data-camera', who),
              duration: sh.duration == null ? null : len(sh.duration),
            })),
            easingTokenOf,
          ),
        );
    }
    const split = readSplit(attr(el, 'data-split'), 'data-split');
    if (split && scale !== 1) write(writes, el, index, 'data-split', formatSplit({ ...split, each: gap(split.each ?? SPLIT_EACH[split.by]) }));
    if (attr(el, 'data-stagger')) groups.set(el.tid, el);
    if (whole && index === 0 && scale !== 1) {
      const d = parseTime(attr(el, 'data-duration')) ?? 4000;
      write(writes, el, index, 'data-duration', formatTime(Math.min(MAX_SCENE_MS, Math.max(MIN_SCENE_MS, round10(d * scale)))));
    }
  }
  // each stagger group once: its gap scaled, and its start moved (written out when it was the parent's entrance or the next slot and the parent stays put)
  for (const parent of groups.values()) {
    const st = parseStagger(attr(parent, 'data-stagger'));
    if (!st || 'error' in st) continue;
    const pIndex = indexOf.get(parent.tid) ?? 0;
    const who = label(parent, pIndex);
    const parentMoves = pickedTids.has(parent.tid) && !!parseSpec(attr(parent, 'data-in'), 'in', 'data-in');
    let start = st.start;
    if (st.startRef) {
      const rSt = resolvedOf(pIndex, 'data-stagger', parseStagger);
      write(writes, parent, pIndex, 'data-stagger', formatStagger({ ...st, each: gap(st.each), startRef: moveRef(st.startRef, rSt?.start ?? 0, 'data-stagger', who) }, easingTokenOf));
      continue;
    }
    if (start != null) start = map(start, 'data-stagger', who);
    else if (!parentMoves) {
      const kids = shown.map((x, i) => ({ x, i })).filter(({ x, i }) => x.el.parent?.tid === parent.tid && starts.has(i));
      const first = Math.min(...kids.map(({ i }) => starts.get(i)!.start));
      if (Number.isFinite(first)) start = map(first, 'data-stagger', who);
    }
    write(writes, parent, pIndex, 'data-stagger', formatStagger({ ...st, each: gap(st.each), start }, easingTokenOf));
  }
}

function stagger(s: SceneCtx, op: Extract<MotionEditOp, { op: 'stagger' }>, writes: Writes): void {
  if (!Array.isArray(op.targets) || op.targets.length < 2) fail('needTargets', { op: 'stagger' });
  const each = timeOf(op.each, 'each');
  if (each < 0) fail('negativeTime', { field: 'each', value: String(op.each) });
  const from = checkFrom(op.from);
  if (op.preset !== undefined && !(MOTION_PRESETS as readonly string[]).includes(op.preset)) fail('badPreset', { preset: String(op.preset), presets: MOTION_PRESETS.join(', ') });
  const picked = op.targets.map((t) => resolveTarget(s, t));
  const seen = new Set<number>();
  for (const p of picked) {
    if (seen.has(p.el.tid)) fail('duplicateTarget', { element: label(p.el, p.index) });
    seen.add(p.el.tid);
  }
  const starts = entranceStarts(s);
  const specs = picked.map(({ el, index }) => {
    const spec = parseSpec(attr(el, 'data-in'), 'in', 'data-in');
    if (spec) return spec;
    if (op.preset) return parseAnim(op.preset, 'in') as AnimSpec;
    return fail('needPreset', { element: label(el, index) });
  });
  const first =
    op.start !== undefined ? timeOf(op.start, 'start') : Math.min(...picked.map(({ index }, i) => specs[i].start ?? starts.get(index)?.start ?? AUTO_START_MS));
  if (first < 0) fail('negativeTime', { field: 'start', value: String(op.start) });
  // all the entering children of one parent, listed in source order: the parent's data-stagger says it once
  const parent = picked[0].el.parent;
  const inSource = picked.every((p, i) => i === 0 || p.el.tid > picked[i - 1].el.tid);
  // (each target was resolved from its own parse of the file, so elements are compared by tid)
  if (!op.explicit && parent && inSource && picked.every((p) => p.el.parent?.tid === parent.tid)) {
    const shown = shownIn(s);
    const pIndex = shown.findIndex((x) => x.el.tid === parent.tid);
    const entering = shown.filter((x) => x.el.parent?.tid === parent.tid && attr(x.el, 'data-in')?.trim());
    if (pIndex >= 0 && entering.every((x) => seen.has(x.el.tid))) {
      const prev = readStagger(attr(parent, 'data-stagger'), 'data-stagger');
      const parentStart = parseSpec(attr(parent, 'data-in'), 'in', 'data-in') ? starts.get(pIndex)?.start : undefined;
      // a parent that enters at the group's first start carries the group, so moving it moves them
      const start = parentStart === first ? null : first;
      write(writes, parent, pIndex, 'data-stagger', formatStagger({ each, from, start, easing: prev?.easing ?? null }, easingTokenOf));
      picked.forEach(({ el, index }, i) => write(writes, el, index, 'data-in', formatAnim({ ...specs[i], start: null }, 'in')));
      return;
    }
  }
  const n = picked.length;
  const mid = (n - 1) / 2;
  const rank = (i: number) => (from === 'end' ? n - 1 - i : from === 'center' ? Math.abs(i - mid) : from === 'edges' ? mid - Math.abs(i - mid) : i);
  picked.forEach(({ el, index }, i) => write(writes, el, index, 'data-in', formatAnim({ ...specs[i], start: Math.round(first + rank(i) * each) }, 'in')));
}

function setStagger(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setStagger' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName('data-stagger', format);
  if (op.remove) return write(writes, el, index, name, null);
  const before = readStagger(readIn(el, 'data-stagger', s, format), name);
  const spec: StaggerSpec = before ? { ...before } : { each: 100, from: 'start', start: null, easing: null };
  if (op.each !== undefined) {
    spec.each = timeOf(op.each, 'each');
    if (spec.each < 0) fail('negativeTime', { field: 'each', value: String(op.each) });
  } else if (!before) fail('needEach');
  if (op.from !== undefined) spec.from = checkFrom(op.from);
  if (op.start !== undefined) {
    spec.start = null;
    delete spec.startRef;
    if (op.start !== null) {
      const w = whenOf(op.start, 'start');
      if ('ref' in w) spec.startRef = w.ref;
      else spec.start = w.t;
    }
  }
  if (op.easing !== undefined) spec.easing = op.easing === null ? null : easingFor(op.easing);
  write(writes, el, index, name, formatStagger(spec, easingTokenOf));
}

function setSplit(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setSplit' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName('data-split', format);
  if (op.remove) return write(writes, el, index, name, null);
  if (el.children.some((c) => c.kind === 'el')) fail('notLeaf', { element: label(el, index), attr: 'data-split' });
  const before = readSplit(readIn(el, 'data-split', s, format), name);
  if (op.by !== undefined && !(SPLIT_BY as readonly string[]).includes(op.by)) fail('badSplit', { by: String(op.by), kinds: SPLIT_BY.join(', ') });
  const by = (op.by ?? before?.by) as SplitBy | undefined;
  if (!by) fail('badSplit', { by: '', kinds: SPLIT_BY.join(', ') });
  const spec: SplitSpec = { by: by!, each: before?.each ?? null, from: before?.from ?? 'start' };
  if (op.each !== undefined) {
    spec.each = op.each === null ? null : timeOf(op.each, 'each');
    if (spec.each != null && spec.each < 0) fail('negativeTime', { field: 'each', value: String(op.each) });
  }
  if (op.from !== undefined) spec.from = checkFrom(op.from);
  write(writes, el, index, name, formatSplit(spec));
}

/** The ids of the scene's elements, as the format shows them. */
const sceneIds = (s: SceneCtx, format?: string) => new Set(shownIn(s, format).map((x) => attr(x.el, 'id')).filter(Boolean) as string[]);

function setStates(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setStates' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName('data-to', format);
  let steps: ToStep[];
  if (op.value !== undefined) {
    if (op.value === null || !String(op.value).trim()) return write(writes, el, index, name, null);
    const parsed = parseTo(String(op.value));
    if ('error' in parsed) return fail('badStates', { detail: parsed.error });
    steps = parsed;
  } else {
    if (op.steps === null) return write(writes, el, index, name, null);
    if (!Array.isArray(op.steps) || !op.steps.length) fail('badStates', { detail: 'give “steps”, a list of changes, or “value”' });
    steps = op.steps!.map((st, i) => {
      const w = whenOf(st?.at, `steps[${i}].at`);
      const at = 't' in w ? w.t : 0;
      const duration = st.duration === undefined ? 0 : timeOf(st.duration, `steps[${i}].duration`);
      if (duration < 0) fail('negativeTime', { field: `steps[${i}].duration`, value: String(st.duration) });
      const set: ToStep['set'] = {};
      for (const [k, v] of Object.entries(st.set ?? {})) {
        if (k === 'text' || k === 'morph' || !(TO_PROPS as readonly string[]).includes(k)) fail('badStates', { detail: `“${k}” cannot change; properties: ${TO_PROPS.filter((p) => p !== 'text' && p !== 'morph').join(', ')}` });
        set[k as keyof ToStep['set']] = v;
      }
      const morph = st.morph == null ? {} : { morph: String(st.morph).replace(/^#/, '') };
      return { at, ...('ref' in w ? { atRef: w.ref } : {}), duration, easing: st.easing === undefined ? 'ease-in-out' : easingFor(st.easing), ...(st.text != null ? { text: String(st.text) } : {}), ...morph, set };
    });
    // what is written must read back: the parser checks colours, numbers and the order
    const again = parseTo(formatTo(steps, easingTokenOf));
    if ('error' in again) fail('badStates', { detail: again.error });
  }
  if (steps.some((st) => st.text != null) && el.children.some((c) => c.kind === 'el')) fail('notLeaf', { element: label(el, index), attr: 'data-to text' });
  const ids = sceneIds(s, format);
  for (const st of steps) if (st.morph != null && !ids.has(st.morph)) fail('noTarget', { target: `#${st.morph}`, scene: s.id });
  write(writes, el, index, name, formatTo(steps, easingTokenOf));
}

function setPath(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setPath' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName('data-path', format);
  let spec: PathSpec;
  if (op.value !== undefined) {
    if (op.value === null || !String(op.value).trim()) return write(writes, el, index, name, null);
    const parsed = parsePath(String(op.value));
    if (!parsed || 'error' in parsed) return fail('badPath', { detail: parsed && 'error' in parsed ? parsed.error : 'empty' });
    spec = parsed;
  } else {
    if (op.stops === null) return write(writes, el, index, name, null);
    if (!Array.isArray(op.stops) || !op.stops.length) fail('badPath', { detail: 'give “stops”, a list of moves, or “value”' });
    if (op.anchor !== undefined && op.anchor !== 'center' && op.anchor !== 'tip') fail('badPath', { detail: `anchor is center or tip, not “${op.anchor}”` });
    spec = {
      anchor: op.anchor ?? 'center',
      stops: op.stops!.map((st, i) => {
        const target = String(st?.target ?? '').replace(/^#/, '');
        if (!/^[A-Za-z][\w-]*$/.test(target)) fail('badPath', { detail: `stops[${i}].target is an element id, not “${st?.target}”` });
        const duration = st.duration === undefined ? 600 : timeOf(st.duration, `stops[${i}].duration`);
        if (duration <= 0) fail('badDuration', { value: String(st.duration) });
        const w = st.start == null ? null : whenOf(st.start, `stops[${i}].start`);
        return { target, duration, start: w && 't' in w ? w.t : null, ...(w && 'ref' in w ? { startRef: w.ref } : {}), easing: st.easing === undefined ? 'ease-in-out' : easingFor(st.easing) };
      }),
    };
  }
  const ids = sceneIds(s, format);
  for (const st of spec.stops) if (!ids.has(st.target)) fail('noTarget', { target: `#${st.target}`, scene: s.id });
  write(writes, el, index, name, formatPath(spec, easingTokenOf));
}

function setEasing(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setEasing' }>, writes: Writes): void {
  const css = easingFor(op.easing);
  const on = op.on ?? 'all';
  if (!(EASE_ON as readonly string[]).includes(on)) fail('badOn', { on: String(op.on) });
  const list = op.targets ?? (op.target !== undefined ? [op.target] : []);
  if (!Array.isArray(list) || !list.length) fail('needTargets', { op: 'setEasing' });
  const reaches = (part: EaseOn) => on === 'all' || on === part;
  for (const t of list) {
    const { el, index } = resolveTarget(s, t);
    let any = false;
    for (const dir of ['in', 'out'] as const) {
      if (!reaches(dir)) continue;
      const spec = parseSpec(attr(el, `data-${dir}`), dir, `data-${dir}`);
      if (!spec) continue;
      any = true;
      write(writes, el, index, `data-${dir}`, formatAnim({ ...spec, easing: css }, dir));
    }
    if (reaches('keys')) {
      const tracks = parseTracks(attr(el, 'data-keys'), 'data-keys');
      if (tracks.length) {
        any = true;
        write(writes, el, index, 'data-keys', formatKeys(tracks.map((tr) => ({ ...tr, keys: tr.keys.map((k, i) => (i ? { ...k, easing: css } : k)) }))));
      }
    }
    if (reaches('to')) {
      const steps = readTo(attr(el, 'data-to'), 'data-to');
      if (steps.length) {
        any = true;
        write(writes, el, index, 'data-to', formatTo(steps.map((st) => ({ ...st, easing: css })), easingTokenOf));
      }
    }
    if (reaches('path')) {
      const path = readPath(attr(el, 'data-path'), 'data-path');
      if (path) {
        any = true;
        write(writes, el, index, 'data-path', formatPath({ ...path, stops: path.stops.map((st) => ({ ...st, easing: css })) }, easingTokenOf));
      }
    }
    if (!any) fail('nothingToEase', { element: label(el, index), on });
  }
}

function setTransition(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setTransition' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  if (!(TRANSITION_KINDS as readonly string[]).includes(op.kind)) fail('badTransition', { kind: String(op.kind), kinds: TRANSITION_KINDS.join(', ') });
  const { el } = resolveTarget(s, 0, format);
  const name = attrName('data-transition', format);
  if (op.kind === 'cut') return write(writes, el, 0, name, format ? 'cut' : null);
  let duration: number | undefined;
  if (op.duration !== undefined) {
    duration = timeOf(op.duration, 'duration');
    if (duration <= 0) fail('badDuration', { value: String(op.duration) });
  }
  let easing: string | null | undefined;
  if (op.easing !== undefined) easing = op.easing === null ? null : (easingFor(op.easing), String(op.easing).trim());
  // a kind change keeps the easing already written (and the duration, unless one is given)
  write(writes, el, 0, name, withTransition(readIn(el, 'data-transition', s, format), op.kind, duration, easing));
}

function setSceneDuration(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setSceneDuration' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  let d = op.duration === undefined && op.snap ? parseTime(shownIn(s, format)[0]?.element.attrs['data-duration']) ?? 4000 : timeOf(op.duration, 'duration');
  if (op.snap) {
    // "to the bar": the nearest grid line, counted from the scene's start
    if (op.snap !== 'bar' && op.snap !== 'beat') fail('badValue', { attr: 'snap', detail: 'bar or beat' });
    if (!s.grid) fail('noGrid');
    const lines = gridLines(s.grid!, op.snap, MAX_SCENE_MS).filter((l) => l.at >= MIN_SCENE_MS);
    if (!lines.length) fail('nothingToSnap');
    d = lines.reduce((best, l) => (Math.abs(l.at - d) < Math.abs(best.at - d) ? l : best)).at;
  }
  if (d < MIN_SCENE_MS || d > MAX_SCENE_MS) fail('badSceneDuration', { value: formatTime(Math.max(0, d)), min: formatTime(MIN_SCENE_MS), max: formatTime(MAX_SCENE_MS) });
  const { el } = resolveTarget(s, 0, format);
  write(writes, el, 0, attrName('data-duration', format), formatTime(d));
}

/** The grid a `setGrid` op writes: the table in `src` (a beats file or a score) with the start and offset of the clip it plays from. */
function gridFromSource(motion: ReturnType<typeof parseMotion>, files: Record<string, string | undefined>, src: unknown, clip: unknown): MotionGrid {
  if (typeof src !== 'string' || !src) fail('badGridSrc', { src: String(src) });
  const text = files[src as string];
  if (text === undefined) fail('badGridSrc', { src: src as string });
  let table;
  if (isScorePath(src as string)) {
    const score = parseScore(text);
    if (!score) fail('badGridSrc', { src: src as string });
    table = scoreBeatTable(score!);
  } else {
    table = parseBeatTable(text);
    if ('error' in table) fail('badGrid', { src: src as string, detail: table.error });
  }
  const stem = (src as string).replace(/\.beats\.json$/, '.');
  const at = clip === undefined ? motion.audio.findIndex((a) => a.src === src || (/\.beats\.json$/.test(src as string) && a.src.startsWith(stem))) : Number(clip);
  if (clip !== undefined && !motion.audio[at]) fail('badValue', { attr: 'clip', detail: `an index below ${motion.audio.length}` });
  const c = motion.audio[at];
  return { ...(table as object), src: src as string, ...(c?.start ? { start: c.start } : {}), ...(c?.offset ? { offset: c.offset } : {}) } as MotionGrid;
}

/** `snapToBeats`: entrance starts moved onto the beat grid and kept as references (`@beat:N`, `@bar:N`, with an offset for a half beat). */
function snapToBeats(s: SceneCtx, op: Extract<MotionEditOp, { op: 'snapToBeats' }>, writes: Writes): void {
  if (!s.grid) fail('noGrid');
  const density = op.grid ?? 'beat';
  if (density !== 'beat' && density !== 'half' && density !== 'bar') fail('badValue', { attr: 'grid', detail: 'beat, half or bar' });
  const tolerance = op.tolerance === undefined ? 120 : Number(op.tolerance);
  if (!Number.isFinite(tolerance) || tolerance < 0) fail('badValue', { attr: 'tolerance', detail: 'a number of ms' });
  const shown = shownIn(s);
  const dur = parseTime(shown[0]?.element.attrs['data-duration']) ?? 4000;
  const lines = gridLines(s.grid!, density, dur);
  if (!lines.length) fail('nothingToSnap');
  const starts = entranceStarts(s);
  const whole = op.targets === undefined;
  if (!whole && (!Array.isArray(op.targets) || !op.targets!.length)) fail('needTargets', { op: 'snapToBeats' });
  const picked = whole ? shown.map((x, index) => ({ el: x.el, index })) : op.targets!.map((t) => resolveTarget(s, t));
  let moved = 0;
  for (const { el, index } of picked) {
    const spec = parseSpec(attr(el, 'data-in'), 'in', 'data-in');
    if (!spec) continue;
    // an entrance the parent's stagger places, or one that follows the grid already, is left alone
    if (spec.start == null && !spec.at && el.parent && parseStagger(attr(el.parent, 'data-stagger'))) continue;
    if (spec.at && parseRef(spec.at)?.grid) continue;
    const now = starts.get(index)?.start;
    if (now == null) continue;
    const near = lines.reduce((best, l) => (Math.abs(l.at - now) < Math.abs(best.at - now) ? l : best));
    if (Math.abs(near.at - now) > tolerance) continue;
    const g = parseRef(near.ref)!;
    g.offset = near.off;
    write(writes, el, index, 'data-in', formatAnim({ ...spec, start: null, at: formatRef(g) }, 'in'));
    moved++;
  }
  if (!moved) fail('nothingToSnap');
}

function setBeats(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setBeats' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el } = resolveTarget(s, 0, format);
  const name = attrName('data-beats', format);
  let beats: Beat[];
  if (op.value !== undefined) {
    if (op.value === null || !String(op.value).trim()) return write(writes, el, 0, name, null);
    const parsed = parseBeats(String(op.value));
    if ('error' in parsed) return fail('badBeats', { detail: parsed.error });
    beats = parsed;
  } else {
    if (op.beats === null) return write(writes, el, 0, name, null);
    if (!Array.isArray(op.beats) || !op.beats.length) fail('badBeats', { detail: 'give “beats”, a list of {name, at}, or “value”' });
    beats = op.beats!.map((b, i) => {
      const at = timeOf(b?.at, `beats[${i}].at`);
      if (at < 0) fail('negativeTime', { field: `beats[${i}].at`, value: String(b.at) });
      return { name: String(b?.name ?? ''), at };
    });
  }
  beats.sort((a, b) => a.at - b.at);
  const text = formatBeats(beats);
  const again = parseBeats(text);
  if ('error' in again) fail('badBeats', { detail: again.error });
  write(writes, el, 0, name, text);
}

function setCamera(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setCamera' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el } = resolveTarget(s, 0, format);
  const name = attrName('data-camera', format);
  let shots: CameraShot[];
  if (op.value !== undefined) {
    if (op.value === null || !String(op.value).trim()) return write(writes, el, 0, name, null);
    const parsed = parseCamera(String(op.value));
    if (!parsed || 'error' in parsed) return fail('badCamera', { detail: parsed && 'error' in parsed ? parsed.error : 'empty' });
    shots = parsed;
  } else {
    if (op.shots === null) return write(writes, el, 0, name, null);
    if (!Array.isArray(op.shots) || !op.shots.length) fail('badCamera', { detail: 'give “shots”, a list of {target, zoom?, duration?, start?, easing?}, or “value”' });
    shots = op.shots!.map((sh, i) => {
      const t = String(sh?.target ?? '').trim().replace(/^#/, '');
      if (t !== 'all' && !/^[A-Za-z][\w-]*$/.test(t)) fail('badCamera', { detail: `shots[${i}].target is an element id or “all”, not “${sh?.target}”` });
      const zoom = sh.zoom === undefined ? 1 : sh.zoom;
      if (zoom !== 'fit' && !(typeof zoom === 'number' && zoom > 0 && zoom <= 20)) fail('badCamera', { detail: `shots[${i}].zoom is a factor (0–20) or “fit”, not “${sh.zoom}”` });
      if (zoom === 'fit' && t === 'all') fail('badCamera', { detail: '“fit” frames an element, not “all”' });
      const duration = sh.duration === undefined ? null : timeOf(sh.duration, `shots[${i}].duration`);
      if (duration != null && duration < 0) fail('negativeTime', { field: `shots[${i}].duration`, value: String(sh.duration) });
      const w = sh.start == null ? null : whenOf(sh.start, `shots[${i}].start`);
      return {
        target: t === 'all' ? null : t,
        zoom,
        start: w && 't' in w ? w.t : null,
        ...(w && 'ref' in w ? { startRef: w.ref } : {}),
        duration,
        easing: sh.easing === undefined ? null : easingFor(sh.easing),
      };
    });
  }
  const ids = sceneIds(s, format);
  for (const sh of shots) if (sh.target != null && !ids.has(sh.target)) fail('noTarget', { target: `#${sh.target}`, scene: s.id });
  write(writes, el, 0, name, formatCamera(shots, easingTokenOf));
}

function setOrigin(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setOrigin' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  if (op.origin != null && !(ORIGINS as readonly string[]).includes(op.origin)) fail('badOrigin', { origin: String(op.origin), origins: ORIGINS.join(', ') });
  write(writes, el, index, attrName('data-origin', format), op.origin ?? null);
}

function setScreen(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setScreen' }>, writes: Writes): void {
  const { el, index } = resolveTarget(s, op.target, undefined);
  if (typeof op.screen !== 'boolean') fail('badScreen', { detail: 'give “screen”: true or false' });
  // only a child of the section: deeper elements move with their parents, which the camera moves
  if (index === 0 || shownIn(s, undefined)[index]?.element.parent !== 0) fail('badScreen', { detail: 'data-screen goes on a child of the section' });
  write(writes, el, index, 'data-screen', op.screen ? '' : null);
}

/** A scene's mood (`STYLES`): every entrance and exit but the typing ones takes the style's duration and easing, staggers its gap, the scene its way into the next. */
function setStyle(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setStyle' }>, writes: Writes): void {
  const style = styleOf(op.style);
  if (!style) fail('badStyle', { style: String(op.style), styles: STYLES.map((x) => x.id).join(', ') });
  const st = style!;
  shownIn(s, undefined).forEach(({ el }, index) => {
    for (const dir of ['in', 'out'] as const) {
      const spec = parseSpec(attr(el, `data-${dir}`), dir, `data-${dir}`);
      if (!spec || STYLE_KEEPS.has(spec.preset)) continue;
      write(writes, el, index, `data-${dir}`, formatAnim({ ...spec, duration: dir === 'in' ? st.inMs : st.outMs, easing: easingFor(dir === 'in' ? st.inEase : st.outEase) }, dir));
    }
    const grp = attr(el, 'data-stagger');
    if (grp?.trim()) write(writes, el, index, 'data-stagger', grp.replace(/^\s*\d+(?:\.\d+)?\s*(?:ms|s)?/, `${st.stagger}ms`));
  });
  setTransition(s, { op: 'setTransition', scene: s.id, kind: st.transition.kind, duration: st.transition.ms }, writes);
}

function setScroll(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setScroll' }>, writes: Writes): void {
  const { el } = resolveTarget(s, 0, undefined);
  if (op.world == null) return write(writes, el, 0, 'data-scroll', null);
  const spec = parseScroll(`${op.world}px ${op.view ?? 900}px ${op.pps ?? 200}`);
  if (!spec || 'error' in spec) return fail('badScroll', { detail: spec ? `data-scroll ${spec.error}` : 'give “world”' });
  write(writes, el, 0, 'data-scroll', formatScroll(spec));
  write(writes, el, 0, 'data-duration', formatTime(scrollDurationMs(spec)));
}

function setPin(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setPin' }>, writes: Writes): void {
  const { el, index } = resolveTarget(s, op.target, undefined);
  if (op.from == null) return write(writes, el, index, 'data-pin', null);
  if (index === 0 || shownIn(s, undefined)[index]?.element.parent !== 0) fail('badScroll', { detail: 'data-pin goes on a child of the section' });
  const ref = (v: MotionTime | undefined) => (typeof v === 'string' && v.trim().startsWith('@') ? v.trim() : formatTime(timeOf(v as MotionTime, 'pin')));
  if (op.to == null) fail('badScroll', { detail: 'give “from” and “to”' });
  const value = `${ref(op.from)} ${ref(op.to)}`;
  if (!/@/.test(value)) {
    const pin = parsePin(value);
    if (!pin || 'error' in pin) fail('badScroll', { detail: `data-pin ${pin ? pin.error : 'needs a span'}` });
  }
  write(writes, el, index, 'data-pin', value);
}

function setPlay(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setPlay' }>, writes: Writes): void {
  const { el, index } = resolveTarget(s, op.target, undefined);
  if (op.play == null) return write(writes, el, index, 'data-play', null);
  if (op.play !== 'once') fail('badScroll', { detail: '“play” is "once", or null' });
  if (index === 0 || shownIn(s, undefined)[index]?.element.parent !== 0) fail('badScroll', { detail: 'data-play goes on a child of the section' });
  write(writes, el, index, 'data-play', 'once');
}

function setDepth(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setDepth' }>, writes: Writes): void {
  const { el, index } = resolveTarget(s, op.target, undefined);
  if (op.depth != null && !(typeof op.depth === 'number' && op.depth >= 0 && op.depth <= 4)) fail('bad3d', { detail: '“depth” is a number from 0 to 4, or null' });
  if (op.depth != null && (index === 0 || shownIn(s, undefined)[index]?.element.parent !== 0)) fail('bad3d', { detail: 'data-depth goes on a child of the section' });
  write(writes, el, index, 'data-depth', op.depth == null ? null : String(op.depth));
}

function setPersp(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setPersp' }>, writes: Writes): void {
  const { el, index } = resolveTarget(s, op.target, undefined);
  if (op.persp != null && perspectiveOf(String(op.persp)) == null) fail('bad3d', { detail: '“persp” is a length from 100 to 10000 (px), or null' });
  write(writes, el, index, 'data-persp', op.persp == null ? null : `${op.persp}px`);
}

function setLoop(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setLoop' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName('data-keys', format);
  if (!(LOOP_MODES as readonly string[]).includes(op.mode)) fail('badLoop', { detail: `“mode” is ${LOOP_MODES.join(' or ')}` });
  const all = parseTracks(readIn(el, 'data-keys', s, format), name);
  const at = all.findIndex((t) => t.prop === op.prop);
  if (at < 0) fail('badLoop', { detail: `${label(el, index)} has no “${String(op.prop)}” track to repeat; write one cycle with setKeys first` });
  const until = op.until === undefined ? (parseTime(shownIn(s, format)[0]?.element.attrs['data-duration']) ?? 4000) : timeOf(op.until, 'until');
  const r = loopKeys(all[at].keys, op.mode, op.cycles != null ? { cycles: op.cycles } : { until });
  if (!r.ok) return fail('badLoop', { detail: r.detail });
  all[at] = { prop: op.prop, keys: r.keys };
  write(writes, el, index, name, formatKeys(all));
}

function setScramble(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setScramble' }>, writes: Writes): void {
  const { el, index } = resolveTarget(s, op.target, undefined);
  const shown = shownIn(s, undefined)[index];
  const start = op.start === undefined ? 0 : timeOf(op.start, 'start');
  const duration = op.duration === undefined ? 900 : timeOf(op.duration, 'duration');
  const prior = readTo(attr(el, 'data-to'), 'data-to');
  const window = (st: ToStep) => st.text != null && !st.atRef && st.at >= start && st.at <= start + duration;
  if (op.remove) {
    const keep = prior.filter((st) => !window(st));
    return write(writes, el, index, 'data-to', keep.length ? formatTo(keep) : null);
  }
  const text = op.text ?? shown?.element.text;
  if (!text) fail('notLeaf', { element: label(el, index), attr: 'data-to text' });
  const r = scrambleSteps(text!, { start, duration, step: op.step ?? 60, seed: op.seed ?? 1, ...(op.chars ? { chars: op.chars } : {}) });
  if (!r.ok) return fail('badScramble', { detail: r.detail });
  const merged = [...prior.filter((st) => !window(st)), ...r.steps].sort((a, b) => a.at - b.at);
  write(writes, el, index, 'data-to', formatTo(merged));
}

// ------------------------------------------------------------------ the run

/** Whether two values of a timing attribute say the same (`@0.4s` and `@400ms`), so a no-op rewrites nothing. */
function sameValue(name: string, a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  const base = /^data-(in|out|keys|duration|stagger|split|to|path|beats|camera)(?:-[a-z][a-z0-9]*)?$/.exec(name)?.[1];
  if (base === 'in' || base === 'out') {
    const x = parseAnim(a, base);
    const y = parseAnim(b, base);
    return !!x && !!y && !('error' in x) && !('error' in y) && formatAnim(x, base) === formatAnim(y, base);
  }
  if (base === 'keys') {
    const x = parseKeys(a);
    const y = parseKeys(b);
    return !('error' in x) && !('error' in y) && formatKeys(x) === formatKeys(y);
  }
  if (base === 'duration') return parseTime(a) != null && parseTime(a) === parseTime(b);
  const same = <T>(parse: (v: string) => T | { error: string } | null, format: (v: T) => string) => {
    const x = parse(a);
    const y = parse(b);
    return !!x && !!y && !('error' in (x as object)) && !('error' in (y as object)) && format(x as T) === format(y as T);
  };
  if (base === 'stagger') return same(parseStagger, (v) => formatStagger(v, easingTokenOf));
  if (base === 'split') return same(parseSplit, formatSplit);
  if (base === 'to') return same(parseTo, (v) => formatTo(v, easingTokenOf));
  if (base === 'path') return same(parsePath, (v) => formatPath(v, easingTokenOf));
  if (base === 'beats') return same(parseBeats, formatBeats);
  if (base === 'camera') return same(parseCamera, (v) => formatCamera(v, easingTokenOf));
  return false;
}

/**
 * Apply `ops` in order to a motion piece's files (`motion.json` and `scenes/<id>.html` by path).
 * Each op sees what the ones before it wrote. One failing op fails the whole list, and nothing changes.
 */
export function editMotion(files: Record<string, string | undefined>, ops: unknown): MotionEditResult {
  let motion = parseMotion(files[MOTION_FILE]);
  const formats = Object.keys(motion.formats);
  const texts: Record<string, string> = {};
  const changes: MotionEditChange[] = [];
  const touched = new Set<string>();
  let at = 0;
  // the beat grid in a scene's own time: where the scene starts is read from the files as the ops before have left them
  const gridOf = (id: string): SceneGrid | undefined => {
    if (!motion.grid) return undefined;
    const line = motionTimeline(motion.order.filter((x) => (texts[sceneFile(x)] ?? files[sceneFile(x)]) != null).map((x) => ({ id: x, ...sceneTiming((texts[sceneFile(x)] ?? files[sceneFile(x)])!) })));
    const w = line.scenes.find((x) => x.id === id);
    return w ? sceneGridOf(motion.grid, w.start, speedOf(motion.speed)) : undefined;
  };
  try {
    if (!Array.isArray(ops) || !ops.length) fail('badOps');
    const mine = projectRecipes(files).defs;
    // a recipe is expanded into the ordinary ops it stands for, each reported under the op that asked for it
    const queue: { op: MotionEditOp; at: number; expanded?: boolean }[] = [];
    (ops as unknown[]).forEach((raw, i) => {
      const op = raw as MotionEditOp;
      if (op && typeof op === 'object' && op.op === 'applyRecipe') {
        const x = expandRecipe(op.recipe, op.targets, op.params, mine);
        at = i;
        if (!x.ok) fail('badRecipe', { detail: x.detail });
        const mark = (x as Extract<typeof x, { ok: true }>).mark;
        for (const e of (x as Extract<typeof x, { ok: true }>).ops) queue.push({ op: { ...(e as object), scene: op.scene, ...((e as { op: string }).op === 'markRecipe' ? { value: mark } : {}) } as MotionEditOp, at: i, expanded: true });
      } else queue.push({ op, at: i });
    });
    for (const item of queue) {
      at = item.at;
      const op = item.op;
      if (op && typeof op === 'object' && op.op === 'setGrid') {
        const before = JSON.stringify(motion.grid ? { src: motion.grid.src, beats: motion.grid.beats.length } : null);
        const grid = op.src === null ? undefined : gridFromSource(motion, files, op.src, op.clip);
        motion = { ...motion, grid };
        const raw = JSON.parse(texts[MOTION_FILE] ?? files[MOTION_FILE] ?? '{}') as Record<string, unknown>;
        if (grid) raw.grid = grid;
        else delete raw.grid;
        texts[MOTION_FILE] = JSON.stringify(raw, null, 2) + '\n';
        touched.add(MOTION_FILE);
        changes.push({ op: at, scene: '', file: MOTION_FILE, tid: 0, element: 'motion.json', attr: 'grid', before: before === 'null' ? null : before, after: grid ? `${grid.src ?? 'table'}: ${grid.beats.length} beats, ${grid.downbeats.length} bars` : null });
        continue;
      }
      if (!op || typeof op !== 'object' || !((MOTION_EDIT_OPS as readonly string[]).includes(op.op) || (item.expanded && op.op === 'markRecipe'))) fail('unknownOp', { name: String((op as { op?: unknown })?.op), ops: MOTION_EDIT_OPS.join(', ') });
      if (typeof op.scene !== 'string' || !op.scene) fail('needScene');
      const file = sceneFile(op.scene);
      const source = texts[file] ?? files[file];
      if (source == null) fail('noScene', { scene: op.scene, scenes: motion.order.join(', ') });
      const s: SceneCtx = { id: op.scene, file, source: source!, formats, primary: formats[0], grid: gridOf(op.scene) };
      const writes: Writes = new Map();
      switch (op.op) {
        case 'setEntrance':
        case 'setExit':
          setAnim(s, op, writes);
          break;
        case 'setKeys':
          setKeys(s, op, writes);
          break;
        case 'retime':
          retime(s, op, writes);
          break;
        case 'stagger':
          stagger(s, op, writes);
          break;
        case 'setStagger':
          setStagger(s, op, writes);
          break;
        case 'setSplit':
          setSplit(s, op, writes);
          break;
        case 'setStates':
          setStates(s, op, writes);
          break;
        case 'setPath':
          setPath(s, op, writes);
          break;
        case 'setEasing':
          setEasing(s, op, writes);
          break;
        case 'setTransition':
          setTransition(s, op, writes);
          break;
        case 'setSceneDuration':
          setSceneDuration(s, op, writes);
          break;
        case 'setBeats':
          setBeats(s, op, writes);
          break;
        case 'snapToBeats':
          snapToBeats(s, op, writes);
          break;
        case 'setCamera':
          setCamera(s, op, writes);
          break;
        case 'setOrigin':
          setOrigin(s, op, writes);
          break;
        case 'setScreen':
          setScreen(s, op, writes);
          break;
        case 'setScroll':
          setScroll(s, op, writes);
          break;
        case 'setPin':
          setPin(s, op, writes);
          break;
        case 'setPlay':
          setPlay(s, op, writes);
          break;
        case 'setDepth':
          setDepth(s, op, writes);
          break;
        case 'setPersp':
          setPersp(s, op, writes);
          break;
        case 'setLoop':
          setLoop(s, op, writes);
          break;
        case 'setScramble':
          setScramble(s, op, writes);
          break;
        case 'markRecipe': {
          const { el, index } = resolveTarget(s, op.target, undefined);
          write(writes, el, index, 'data-recipe', op.value ?? null);
          break;
        }
        case 'setStyle':
          setStyle(s, op, writes);
          break;
        case 'applyRecipe':
          break;
      }
      const edits: { start: number; end: number; text: string }[] = [];
      for (const { el, index, set } of writes.values()) {
        const real: Record<string, string | null> = {};
        for (const [name, value] of Object.entries(set)) {
          const before = attr(el, name) ?? null;
          if (sameValue(name, before, value)) continue;
          real[name] = value;
          changes.push({ op: at, scene: s.id, file, tid: el.tid, element: label(el, index), attr: name, before, after: value });
        }
        if (Object.keys(real).length) edits.push({ start: el.startTag.start, end: el.startTag.end, text: editTag(s.source.slice(el.startTag.start, el.startTag.end), real) });
      }
      if (edits.length) {
        texts[file] = applyTagEdits(s.source, edits);
        touched.add(file);
      }
    }
  } catch (e) {
    if (e instanceof EditFail) return { ok: false, error: { op: at, code: e.code, params: e.params } };
    throw e;
  }
  const changed: Record<string, string> = {};
  const issues: (MotionIssue & { scene: string; element: string })[] = [];
  for (const file of touched) {
    if (texts[file] === files[file]) continue;
    changed[file] = texts[file];
    const id = file.replace(/^scenes\/|\.html$/g, '');
    const shown = sceneElements(parseDc(texts[file]), formats[0], formats);
    const plan = planScene(
      shown.map((x) => x.element),
      parseTime(shown[0]?.element.attrs['data-duration']) ?? 4000,
      gridOf(id),
    );
    for (const i of plan.issues) issues.push({ ...i, scene: id, element: label(shown[i.index].el, i.index) });
  }
  return { ok: true, files: changed, changes, issues };
}
