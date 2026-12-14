/**
 * The motion piece resolved once (`.design/motion-stack.md` §4.1): every
 * scene's window on the timeline, its plan and a light description of each
 * element, in one format. Plain data, so agent tools can return it as JSON and
 * vector exports can read it; `samplePiece` plays it at any moment without a
 * browser, through the same plans the runtime plays.
 *
 * Times are authored time (before `speed`), like every time in the files.
 */
import {
  parseAnim,
  parseKeys,
  planScene,
  primaryFormat,
  sceneElements,
  type AnimSpec,
  type KeyTrack,
  type MotionIssue,
  type MotionJson,
  type ScenePlan,
  type SceneWindow,
  motionTimeline,
  speedOf,
} from './motion';
import { sampleScene, type MotionValues, type SampleOptions } from './motionSample';
import { parsePath, parseSplit, parseStagger, parseTo, type PathSpec, type SplitSpec, type StaggerSpec, type ToStep } from './motionVocab';
import { planMagic, type MagicElement, type MagicPair } from './motionMagic';
import { parseDc } from './parse';

export interface ModelElement {
  /** Index into the scene's plan (0 is the section: its keys are the camera). */
  index: number;
  tag: string;
  id?: string;
  /** Leaf text, for reading and for `count`. */
  text?: string;
  /** On screen from / to, ms from the scene's start. */
  from: number;
  to: number;
  in?: AnimSpec;
  out?: AnimSpec;
  keys: KeyTrack[];
  /** Index of the parent element (absent for the section). */
  parent?: number;
  /** `data-stagger` on this element: how its children's automatic entrances are spaced. */
  stagger?: StaggerSpec;
  /** `data-split`: the pieces its entrance and exit play on. */
  split?: SplitSpec;
  /** `data-to`: its changes of state. */
  states?: ToStep[];
  /** `data-path`: the elements it moves to. */
  path?: PathSpec;
}

export interface ModelScene {
  id: string;
  /** Ms from the start of the piece. */
  start: number;
  duration: number;
  transition: SceneWindow['transition'];
  plan: ScenePlan;
  elements: ModelElement[];
  issues: MotionIssue[];
  /** When this scene leaves by magic move: which of its elements (`from`) become which of the next scene's (`to`). */
  magic?: MagicPair[];
}

export interface MotionModel {
  format: string;
  size: [number, number];
  fps: number;
  speed: number;
  /** Authored length of the piece, ms. */
  duration: number;
  scenes: ModelScene[];
}

/**
 * Resolve a piece in one format (the primary when none is named). `sources`
 * maps a scene id to its file's text; a scene in `order` with no source is skipped.
 */
export function buildMotionModel(motion: MotionJson, sources: Record<string, string | undefined>, format?: string): MotionModel {
  const formats = Object.keys(motion.formats);
  const fmt = format && formats.includes(format) ? format : primaryFormat(motion);
  const parsed = motion.order
    .filter((id) => sources[id] != null)
    .map((id) => {
      const shown = sceneElements(parseDc(sources[id]!), fmt, formats);
      const section = shown[0]?.element.attrs ?? {};
      return { id, shown, duration: section['data-duration'], transition: section['data-transition'] };
    });
  const timeline = motionTimeline(parsed);
  const scenes: ModelScene[] = parsed.map((s, i) => {
    const win = timeline.scenes[i];
    const elements = s.shown.map((x) => x.element);
    const plan = planScene(elements, win.duration);
    return {
      id: s.id,
      start: win.start,
      duration: win.duration,
      transition: win.transition,
      plan,
      issues: plan.issues,
      elements: elements.map((el, index) => {
        const vis = plan.visible[index];
        const inSpec = parseAnim(el.attrs['data-in'], 'in');
        const outSpec = parseAnim(el.attrs['data-out'], 'out');
        const keys = parseKeys(el.attrs['data-keys']);
        const stagger = parseStagger(el.attrs['data-stagger']);
        const split = parseSplit(el.attrs['data-split']);
        const to = parseTo(el.attrs['data-to']);
        const path = parsePath(el.attrs['data-path']);
        return {
          index,
          tag: el.tag ?? '',
          ...(el.attrs.id ? { id: el.attrs.id } : {}),
          ...(el.text?.trim() ? { text: el.text.trim() } : {}),
          from: vis?.from ?? 0,
          to: vis?.to ?? win.duration,
          ...(inSpec && !('error' in inSpec) ? { in: inSpec } : {}),
          ...(outSpec && !('error' in outSpec) ? { out: outSpec } : {}),
          keys: 'error' in keys ? [] : keys,
          ...(el.parent != null ? { parent: el.parent } : {}),
          ...(stagger && !('error' in stagger) ? { stagger } : {}),
          ...(split && !('error' in split) ? { split } : {}),
          ...(!('error' in to) && to.length ? { states: to } : {}),
          ...(path && !('error' in path) ? { path } : {}),
        };
      }),
    };
  });
  // a magic move adds its plans to both scenes; inline styles stand in for the layout the browser would measure
  scenes.forEach((s, i) => {
    const next = scenes[i + 1];
    if (s.transition.kind !== 'magic' || !next) return;
    const els = (k: number): MagicElement[] => {
      const shown = parsed[k].shown;
      return shown.map((x) => {
        const parent = x.el.parent ? shown.findIndex((y) => y.el === x.el.parent) : -1;
        return parent >= 0 ? { ...x.element, parent } : x.element;
      });
    };
    const m = planMagic(els(i), els(i + 1), s.duration, s.transition);
    s.magic = m.pairs;
    s.plan.plans.push(...m.out);
    next.plan.plans.push(...m.in);
    for (const { scene, ...issue } of m.issues) (scene === 'out' ? s : next).issues.push(issue);
  });
  return {
    format: fmt,
    size: motion.formats[fmt]?.size ?? [1920, 1080],
    fps: motion.fps,
    speed: speedOf(motion.speed),
    duration: timeline.duration,
    scenes,
  };
}

export interface SampledScene {
  id: string;
  /** Ms from the scene's start. */
  local: number;
  /** Set while this scene is leaving through its transition: the transition and its progress 0…1. */
  leaving?: { kind: SceneWindow['transition']['kind']; p: number };
  /** One entry per model element, in the same order. */
  values: MotionValues[];
}

/** Authored time for a moment of the played video (`speed` applied). */
export function authoredAt(model: Pick<MotionModel, 'speed'>, videoMs: number): number {
  return videoMs * model.speed;
}

/**
 * What is on screen at authored time `t`: the scene under it (two during a
 * transition, the leaving one first) with every element's values. The piece's
 * last frame holds after its end. `opts` hands a scene (by id) what only
 * layout knows: path offsets and line counts.
 */
export function samplePiece(model: MotionModel, t: number, opts: Record<string, SampleOptions> = {}): { t: number; scenes: SampledScene[] } {
  const at = Math.min(Math.max(0, t), model.duration);
  const out: SampledScene[] = [];
  model.scenes.forEach((s, i) => {
    const end = s.start + s.duration;
    const last = i === model.scenes.length - 1;
    if (at < s.start || at > end || (at === end && !last)) return;
    const local = at - s.start;
    const scene: SampledScene = { id: s.id, local, values: sampleScene(s.plan, s.elements.length, local, undefined, opts[s.id]) };
    const trStart = end - s.transition.duration;
    if (s.transition.duration > 0 && at >= trStart) scene.leaving = { kind: s.transition.kind, p: (at - trStart) / s.transition.duration };
    out.push(scene);
  });
  return { t: at, scenes: out };
}
