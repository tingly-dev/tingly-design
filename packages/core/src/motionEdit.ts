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
  formatAnim,
  formatKeys,
  formatTime,
  KEY_PROPS,
  MAX_SCENE_MS,
  MIN_SCENE_MS,
  MOTION_FILE,
  MOTION_PRESETS,
  parseAnim,
  parseKeys,
  parseMotion,
  planScene,
  sceneElements,
  sceneFile,
  TRANSITION_KINDS,
  type AnimSpec,
  type KeyProp,
  type KeyTrack,
  type MotionIssue,
} from './motion';
import { easingOf } from './motionEase';
import { parseTime } from './motionTime';
import type { StaggerFrom } from './motionVocab';
import { attr, parseDc, type DcElement } from './parse';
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
      keys?: { t: MotionTime; v: number; easing?: string }[] | null;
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
    }
  | { op: 'setEasing'; scene: string; target?: MotionTarget; targets?: MotionTarget[]; easing: string; on?: 'in' | 'out' | 'keys' | 'all' }
  | { op: 'setTransition'; scene: string; kind: string; duration?: MotionTime; format?: string }
  | { op: 'setSceneDuration'; scene: string; duration: MotionTime; format?: string };

export const MOTION_EDIT_OPS = ['setEntrance', 'setExit', 'setKeys', 'retime', 'stagger', 'setEasing', 'setTransition', 'setSceneDuration'] as const;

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

/** The resolved start of every entrance in a scene (automatic ones included), by index, as the planner places them. */
function entranceStarts(s: SceneCtx, format?: string): Map<number, { start: number; duration: number }> {
  const shown = shownIn(s, format);
  const dur = parseTime(shown[0]?.element.attrs['data-duration']) ?? 4000;
  const out = new Map<number, { start: number; duration: number }>();
  for (const p of planScene(
    shown.map((x) => x.element),
    dur,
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

function setAnim(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setEntrance' | 'setExit' }>, writes: Writes): void {
  const dir = op.op === 'setEntrance' ? 'in' : 'out';
  const format = checkFormat(s, op.format);
  const { el, index } = resolveTarget(s, op.target, format);
  const name = attrName(`data-${dir}`, format);
  if (op.remove) return write(writes, el, index, name, null);
  const before = parseSpec(readIn(el, `data-${dir}`, s, format), dir, name);
  let spec: AnimSpec;
  if (op.preset !== undefined) {
    if (!(MOTION_PRESETS as readonly string[]).includes(op.preset)) fail('badPreset', { preset: String(op.preset), presets: MOTION_PRESETS.join(', ') });
    const fresh = parseAnim(op.preset, dir) as AnimSpec;
    // a new preset keeps the timing already written, but not a default that belonged to the old preset
    const old = before && (parseAnim(before.preset, dir) as AnimSpec);
    spec = {
      ...fresh,
      start: before?.start ?? null,
      ...(before && old && before.duration !== old.duration ? { duration: before.duration } : {}),
      ...(before && old && before.easing !== old.easing ? { easing: before.easing } : {}),
    };
  } else if (before) spec = { ...before };
  else return fail(dir === 'in' ? 'needPreset' : 'needPresetOut', { element: label(el, index) });
  if (op.duration !== undefined) {
    const d = timeOf(op.duration, 'duration');
    if (d <= 0) fail('badDuration', { value: String(op.duration) });
    spec.duration = d;
  }
  if (op.start !== undefined) {
    spec.start = op.start === null ? null : timeOf(op.start, 'start');
    if (spec.start != null && spec.start < 0) fail('negativeTime', { field: 'start', value: String(op.start) });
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
    const keys = op.keys!.map((k, i) => {
      const t = timeOf(k?.t, `keys[${i}].t`);
      if (t < 0) fail('negativeTime', { field: `keys[${i}].t`, value: String(k.t) });
      if (typeof k.v !== 'number' || !Number.isFinite(k.v)) fail('badKeys', { detail: `keys[${i}].v is not a number` });
      return { t, v: k.v, ...(k.easing !== undefined ? { easing: easingFor(k.easing) } : {}) };
    });
    for (let i = 1; i < keys.length; i++) if (keys[i].t < keys[i - 1].t) fail('badKeys', { detail: `track "${op.prop}" goes back in time` });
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
  const shown = shownIn(s);
  const whole = op.targets === undefined;
  if (!whole && (!Array.isArray(op.targets) || !op.targets.length)) fail('needTargets', { op: 'retime' });
  const picked = whole ? shown.map((x, index) => ({ el: x.el, index })) : op.targets!.map((t) => resolveTarget(s, t));
  const starts = entranceStarts(s);
  for (const { el, index } of picked) {
    const who = label(el, index);
    const inSpec = parseSpec(attr(el, 'data-in'), 'in', 'data-in');
    if (inSpec) {
      // an automatic start depends on the elements before it, so a retimed entrance gets its start written out
      const start = inSpec.start ?? starts.get(index)?.start ?? AUTO_START_MS;
      write(writes, el, index, 'data-in', formatAnim({ ...inSpec, start: map(start, 'data-in', who), duration: len(inSpec.duration) }, 'in'));
    }
    const outSpec = parseSpec(attr(el, 'data-out'), 'out', 'data-out');
    if (outSpec) {
      // an exit with no start stays tied to the scene's end
      write(writes, el, index, 'data-out', formatAnim({ ...outSpec, start: outSpec.start == null ? null : map(outSpec.start, 'data-out', who), duration: len(outSpec.duration) }, 'out'));
    }
    const tracks = parseTracks(attr(el, 'data-keys'), 'data-keys');
    if (tracks.length) write(writes, el, index, 'data-keys', formatKeys(tracks.map((tr) => ({ ...tr, keys: tr.keys.map((k) => ({ ...k, t: map(k.t, 'data-keys', who) })) }))));
    if (whole && index === 0 && scale !== 1) {
      const d = parseTime(attr(el, 'data-duration')) ?? 4000;
      write(writes, el, index, 'data-duration', formatTime(Math.min(MAX_SCENE_MS, Math.max(MIN_SCENE_MS, round10(d * scale)))));
    }
  }
}

function stagger(s: SceneCtx, op: Extract<MotionEditOp, { op: 'stagger' }>, writes: Writes): void {
  if (!Array.isArray(op.targets) || op.targets.length < 2) fail('needTargets', { op: 'stagger' });
  const each = timeOf(op.each, 'each');
  if (each < 0) fail('negativeTime', { field: 'each', value: String(op.each) });
  const from: StaggerFrom = op.from ?? 'start';
  if (!['start', 'end', 'center', 'edges'].includes(from)) fail('badFrom', { from: String(op.from) });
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
  const n = picked.length;
  const mid = (n - 1) / 2;
  const rank = (i: number) => (from === 'end' ? n - 1 - i : from === 'center' ? Math.abs(i - mid) : from === 'edges' ? mid - Math.abs(i - mid) : i);
  picked.forEach(({ el, index }, i) => write(writes, el, index, 'data-in', formatAnim({ ...specs[i], start: Math.round(first + rank(i) * each) }, 'in')));
}

function setEasing(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setEasing' }>, writes: Writes): void {
  const css = easingFor(op.easing);
  const on = op.on ?? 'all';
  if (!['in', 'out', 'keys', 'all'].includes(on)) fail('badOn', { on: String(op.on) });
  const list = op.targets ?? (op.target !== undefined ? [op.target] : []);
  if (!Array.isArray(list) || !list.length) fail('needTargets', { op: 'setEasing' });
  for (const t of list) {
    const { el, index } = resolveTarget(s, t);
    let any = false;
    for (const dir of ['in', 'out'] as const) {
      if (on !== 'all' && on !== dir) continue;
      const spec = parseSpec(attr(el, `data-${dir}`), dir, `data-${dir}`);
      if (!spec) continue;
      any = true;
      write(writes, el, index, `data-${dir}`, formatAnim({ ...spec, easing: css }, dir));
    }
    if (on === 'all' || on === 'keys') {
      const tracks = parseTracks(attr(el, 'data-keys'), 'data-keys');
      if (tracks.length) {
        any = true;
        write(writes, el, index, 'data-keys', formatKeys(tracks.map((tr) => ({ ...tr, keys: tr.keys.map((k, i) => (i ? { ...k, easing: css } : k)) }))));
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
  let value = op.kind;
  if (op.duration !== undefined) {
    const d = timeOf(op.duration, 'duration');
    if (d <= 0) fail('badDuration', { value: String(op.duration) });
    value += ` ${formatTime(d)}`;
  }
  write(writes, el, 0, name, value);
}

function setSceneDuration(s: SceneCtx, op: Extract<MotionEditOp, { op: 'setSceneDuration' }>, writes: Writes): void {
  const format = checkFormat(s, op.format);
  const d = timeOf(op.duration, 'duration');
  if (d < MIN_SCENE_MS || d > MAX_SCENE_MS) fail('badSceneDuration', { value: formatTime(Math.max(0, d)), min: formatTime(MIN_SCENE_MS), max: formatTime(MAX_SCENE_MS) });
  const { el } = resolveTarget(s, 0, format);
  write(writes, el, 0, attrName('data-duration', format), formatTime(d));
}

// ------------------------------------------------------------------ the run

/** Whether two values of a timing attribute say the same (`@0.4s` and `@400ms`), so a no-op rewrites nothing. */
function sameValue(name: string, a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  const base = /^data-(in|out|keys|duration)(?:-[a-z][a-z0-9]*)?$/.exec(name)?.[1];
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
  return false;
}

/**
 * Apply `ops` in order to a motion piece's files (`motion.json` and `scenes/<id>.html` by path).
 * Each op sees what the ones before it wrote. One failing op fails the whole list, and nothing changes.
 */
export function editMotion(files: Record<string, string | undefined>, ops: unknown): MotionEditResult {
  const motion = parseMotion(files[MOTION_FILE]);
  const formats = Object.keys(motion.formats);
  const texts: Record<string, string> = {};
  const changes: MotionEditChange[] = [];
  const touched = new Set<string>();
  let at = 0;
  try {
    if (!Array.isArray(ops) || !ops.length) fail('badOps');
    for (; at < (ops as unknown[]).length; at++) {
      const op = (ops as unknown[])[at] as MotionEditOp;
      if (!op || typeof op !== 'object' || !(MOTION_EDIT_OPS as readonly string[]).includes(op.op)) fail('unknownOp', { name: String((op as { op?: unknown })?.op), ops: MOTION_EDIT_OPS.join(', ') });
      if (typeof op.scene !== 'string' || !op.scene) fail('needScene');
      const file = sceneFile(op.scene);
      const source = texts[file] ?? files[file];
      if (source == null) fail('noScene', { scene: op.scene, scenes: motion.order.join(', ') });
      const s: SceneCtx = { id: op.scene, file, source: source!, formats, primary: formats[0] };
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
        case 'setEasing':
          setEasing(s, op, writes);
          break;
        case 'setTransition':
          setTransition(s, op, writes);
          break;
        case 'setSceneDuration':
          setSceneDuration(s, op, writes);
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
    );
    for (const i of plan.issues) issues.push({ ...i, scene: id, element: label(shown[i.index].el, i.index) });
  }
  return { ok: true, files: changed, changes, issues };
}
