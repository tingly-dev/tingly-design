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
  type SceneElement,
  type ScenePlan,
  type SceneWindow,
  motionTimeline,
  speedOf,
} from './motion';
import { sampleScene, type MotionValues } from './motionSample';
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
  const scenes = motion.order
    .filter((id) => sources[id] != null)
    .map((id) => ({ id, elements: sceneElements(parseDc(sources[id]!), fmt, formats).map((x) => x.element) }));
  return motionModelOf(motion, fmt, scenes);
}

/**
 * The model from scenes already read into elements (the section first, then its
 * descendants in source order, the list `planScene` indexes). The runtime hands
 * its own lists here (a vector export measures the page it plays), so the plans
 * index exactly the elements it drew.
 */
export function motionModelOf(motion: Pick<MotionJson, 'formats' | 'fps' | 'speed'>, format: string, scenes: { id: string; elements: SceneElement[] }[]): MotionModel {
  const timeline = motionTimeline(scenes.map((s) => ({ id: s.id, duration: s.elements[0]?.attrs['data-duration'], transition: s.elements[0]?.attrs['data-transition'] })));
  return {
    format,
    size: motion.formats[format]?.size ?? [1920, 1080],
    fps: motion.fps,
    speed: speedOf(motion.speed),
    duration: timeline.duration,
    scenes: scenes.map((s, i) => {
      const win = timeline.scenes[i];
      const plan = planScene(s.elements, win.duration);
      return {
        id: s.id,
        start: win.start,
        duration: win.duration,
        transition: win.transition,
        plan,
        issues: plan.issues,
        elements: s.elements.map((el, index) => {
          const vis = plan.visible[index];
          const inSpec = parseAnim(el.attrs['data-in'], 'in');
          const outSpec = parseAnim(el.attrs['data-out'], 'out');
          const keys = parseKeys(el.attrs['data-keys']);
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
          };
        }),
      };
    }),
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
 * last frame holds after its end.
 */
export function samplePiece(model: MotionModel, t: number): { t: number; scenes: SampledScene[] } {
  const at = Math.min(Math.max(0, t), model.duration);
  const out: SampledScene[] = [];
  model.scenes.forEach((s, i) => {
    const end = s.start + s.duration;
    const last = i === model.scenes.length - 1;
    if (at < s.start || at > end || (at === end && !last)) return;
    const local = at - s.start;
    const scene: SampledScene = { id: s.id, local, values: sampleScene(s.plan, s.elements.length, local) };
    const trStart = end - s.transition.duration;
    if (s.transition.duration > 0 && at >= trStart) scene.leaving = { kind: s.transition.kind, p: (at - trStart) / s.transition.duration };
    out.push(scene);
  });
  return { t: at, scenes: out };
}
