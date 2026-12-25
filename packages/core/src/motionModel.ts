/**
 * The motion piece resolved once (`.design/motion-stack.md` §4.1): every
 * scene's window on the timeline, its plan and a light description of each
 * element, in one format. Plain data, so agent tools can return it as JSON and
 * vector exports can read it; `samplePiece` plays it at any moment without a
 * browser, through the same plans the runtime plays.
 *
 * Times are authored time (before `speed`), like every time in the files.
 */
import { sceneGridOf } from './beatGrid';
import {
  hardCuts,
  easingTokenOf,
  formatAnim,
  formatKeys,
  parseAnim,
  parseMotion,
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
  perspectiveOf,
} from './motion';
import { NEUTRAL, sampleScene, type MotionValues, type SampleOptions } from './motionSample';
import {
  formatCamera,
  formatPath,
  formatSplit,
  formatStagger,
  formatTo,
  parseCamera,
  parsePath,
  parseSplit,
  parseStagger,
  parseTo,
  type Beat,
  type CameraShot,
  type PathSpec,
  type SplitSpec,
  type StaggerSpec,
  type ToStep,
} from './motionVocab';
import { planMagic, type MagicPair, type MagicSnapshot } from './motionMagic';
import { parseDc } from './parse';
import { parsePin, scrollSpan, type ScrollSpec } from './motionScroll';

function pinOf(v: string | undefined): { pin?: { from: number; to: number } } {
  const pin = parsePin(v);
  return pin && !('error' in pin) ? { pin } : {};
}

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
  /** `data-camera` (the section only): its shots, as written. */
  camera?: CameraShot[];
  /** `data-origin`: where sizes grow from and clips reveal from. */
  origin?: string;
  /** `data-screen`: a child of the section the camera does not move. */
  screen?: boolean;
  /** `data-depth`: a parallax layer (0 on screen … 1 with the world); `data-persp`: the viewing distance its children turn in 3D, px. */
  depth?: number;
  persp?: number;
  /** `data-pin` (a scrolled scene): the span of scene time it holds still on screen, ms. */
  pin?: { from: number; to: number };
  /** `data-play="once"`: plays on its own clock once reached. */
  play?: 'once';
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
  /** The scene's named beats (`data-beats`), resolved. */
  beats?: Beat[];
  /** `data-scroll`: the scene is read by scrolling; its time is the scroll position. */
  scroll?: ScrollSpec;
}

export interface MotionModel {
  format: string;
  size: [number, number];
  fps: number;
  speed: number;
  /** Authored length of the piece, ms. */
  duration: number;
  scenes: ModelScene[];
  /** More scene changes that carry nothing over than taste allows (`.design/motion-stack.md` §11.4). */
  cuts?: { count: number; message: string };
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

/** What a magic move reads of an element when its layout is known (the runtime measures it). */
export type MagicMeasure = (scene: string, side: 'out' | 'in', index: number) => MagicSnapshot;

/**
 * The model from scenes already read into elements (the section first, then its
 * descendants in source order with `parent` filled, the list `planScene` indexes).
 * The runtime hands its own lists here (a vector export measures the page it plays),
 * so the plans index exactly the elements it drew; `measure` then gives magic moves
 * the measured boxes instead of the inline styles that stand in for layout, and
 * `layout` the path offsets and line counts a scene's sampler needs, so a magic
 * move starts from where a path left its element.
 */
export function motionModelOf(
  motion: Pick<MotionJson, 'formats' | 'fps' | 'speed'> & { grid?: MotionJson['grid'] },
  format: string,
  input: { id: string; elements: SceneElement[] }[],
  measure?: MagicMeasure,
  layout?: (scene: string) => SampleOptions | undefined,
): MotionModel {
  const timeline = motionTimeline(input.map((s) => ({ id: s.id, duration: s.elements[0]?.attrs['data-duration'], transition: s.elements[0]?.attrs['data-transition'] })));
  const scenes: ModelScene[] = input.map((s, i) => {
    const win = timeline.scenes[i];
    const plan = planScene(s.elements, win.duration, sceneGridOf(motion.grid, win.start, speedOf(motion.speed)));
    return {
      id: s.id,
      start: win.start,
      duration: win.duration,
      transition: win.transition,
      plan,
      issues: plan.issues,
      ...(plan.beats ? { beats: plan.beats } : {}),
      ...(plan.scroll ? { scroll: plan.scroll } : {}),
      elements: s.elements.map((el, index) => {
        const vis = plan.visible[index];
        const inSpec = parseAnim(el.attrs['data-in'], 'in');
        const outSpec = parseAnim(el.attrs['data-out'], 'out');
        const keys = parseKeys(el.attrs['data-keys']);
        const stagger = parseStagger(el.attrs['data-stagger']);
        const split = parseSplit(el.attrs['data-split']);
        const to = parseTo(el.attrs['data-to']);
        const path = parsePath(el.attrs['data-path']);
        const camera = index === 0 ? parseCamera(el.attrs['data-camera']) : null;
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
          ...(camera && !('error' in camera) ? { camera } : {}),
          ...(el.attrs['data-origin']?.trim() ? { origin: el.attrs['data-origin'].trim() } : {}),
          ...(el.attrs['data-screen'] != null ? { screen: true } : {}),
          ...pinOf(el.attrs['data-pin']),
          ...(el.attrs['data-play']?.trim() === 'once' ? { play: 'once' as const } : {}),
          ...(Number.isFinite(Number(el.attrs['data-depth'])) && el.attrs['data-depth']?.trim() ? { depth: Number(el.attrs['data-depth']) } : {}),
          ...(perspectiveOf(el.attrs['data-persp']) != null ? { persp: perspectiveOf(el.attrs['data-persp'])! } : {}),
        };
      }),
    };
  });
  // a magic move adds its plans to both scenes; without `measure`, inline styles stand in for the layout the browser would measure
  scenes.forEach((s, i) => {
    const next = scenes[i + 1];
    if (s.transition.kind !== 'magic' || !next) return;
    const snap = measure ? (side: 'out' | 'in', index: number) => measure(side === 'out' ? s.id : next.id, side, index) : undefined;
    // the move starts from what each scene's own plans leave on screen (sampled with the layout the caller knows)
    const m = planMagic(input[i].elements, input[i + 1].elements, s.duration, s.transition, snap, {
      out: { plan: { plans: [...s.plan.plans] }, opts: layout?.(s.id) },
      in: { plan: { plans: [...next.plan.plans] }, opts: layout?.(next.id) },
    });
    s.magic = m.pairs;
    s.plan.plans.push(...m.out);
    next.plan.plans.push(...m.in);
    for (const { scene, ...issue } of m.issues) (scene === 'out' ? s : next).issues.push(issue);
  });
  const cuts = hardCuts(timeline.scenes);
  return {
    ...(cuts ? { cuts } : {}),
    format,
    size: motion.formats[format]?.size ?? [1920, 1080],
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

// ------------------------------------------------------------------ for agents

/** The scene sources of a project's files, by scene id. */
function sourcesOf(files: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [path, text] of Object.entries(files)) {
    const m = /^scenes\/([a-z0-9][a-z0-9-]{0,63})\.html$/.exec(path);
    if (m) out[m[1]] = text;
  }
  return out;
}

export interface OutlineElement {
  index: number;
  tag: string;
  id?: string;
  text?: string;
  /** On screen, ms from the scene's start. */
  from: number;
  to: number;
  /** The timing as an attribute would write it (`rise 600ms @0.4s snappy`): what an edit op takes back. */
  in?: string;
  out?: string;
  keys?: string;
  /** Index of the parent element when it is listed too (a staggered group's children name it). */
  parent?: number;
  /** `data-stagger`, `data-split`, `data-to` (as `states`) and `data-path` as written back by the ops. */
  stagger?: string;
  split?: string;
  /** `data-to`. */
  states?: string;
  path?: string;
  /** `data-camera` on the section. */
  camera?: string;
  origin?: string;
  /** `data-screen`: stays on screen while the camera moves the world. */
  screen?: boolean;
  /** `data-depth`: a parallax layer (0 on screen … 1 with the world); `data-persp`: the viewing distance its children turn in 3D, px. */
  depth?: number;
  persp?: number;
  /** `data-pin` as a span of scene time, ms. */
  pin?: { from: number; to: number };
  play?: 'once';
}

/** A magic move's pair as the outline lists it: the element index in the leaving and the arriving scene. */
export interface OutlineMagicPair {
  key: string;
  by: 'match' | 'id';
  from: number;
  to: number;
}

export interface MotionOutline {
  format: string;
  formats: string[];
  size: [number, number];
  fps: number;
  speed: number;
  duration: number;
  scenes: {
    id: string;
    start: number;
    duration: number;
    transition: SceneWindow['transition'];
    elements: OutlineElement[];
    /** When this scene leaves by magic move: which of its elements become which of the next scene's. */
    magic?: OutlineMagicPair[];
    /** `data-beats` as written back (`hook 0s, turn 2.4s`), and each beat's time. */
    beats?: { name: string; at: number }[];
    /** `data-scroll` (scrolled scenes): the layout and frame heights, px, scroll px per second, and the scroll length, px. */
    scroll?: { world: number; view: number; pps: number; span: number };
    issues: (MotionIssue & { element: string })[];
  }[];
  /** The piece reads as a slideshow: how many scene changes carry nothing over, and what to do. */
  cuts?: { count: number; message: string };
}

const TEXT_MAX = 80;

/**
 * `motion outline`: the piece resolved in one format, as an agent reads it. The model without its
 * compiled plans (a spring is 48 numbers), each timing written back as its attribute, and the
 * leaves' text cut short; the element index is the one edit ops and `motion sample` take.
 */
export function outlineMotion(files: Record<string, string | undefined>, format?: string): MotionOutline {
  const motion = parseMotion(files['motion.json']);
  const model = buildMotionModel(motion, sourcesOf(files), format);
  return {
    ...(model.cuts ? { cuts: model.cuts } : {}),
    format: model.format,
    formats: Object.keys(motion.formats),
    size: model.size,
    fps: model.fps,
    speed: model.speed,
    duration: model.duration,
    scenes: model.scenes.map((s) => {
      const name = (i: number) => {
        const el = s.elements[i];
        return el?.id ? `#${el.id}` : `<${el?.tag ?? '?'}> ${i}`;
      };
      const said = (el: ModelElement) => el.index === 0 || !!(el.id || el.text || el.in || el.out || el.keys.length || el.stagger || el.split || el.states || el.path || el.origin || el.screen || el.depth != null || el.persp != null);
      const listed = new Set(s.elements.filter(said).map((el) => el.index));
      // a staggered parent stays listed: its children's start comes from it
      for (const el of s.elements) if (el.stagger) listed.add(el.index);
      return {
        id: s.id,
        start: s.start,
        duration: s.duration,
        transition: s.transition,
        ...(s.magic ? { magic: s.magic.map((p) => ({ key: p.key, by: p.by, from: p.from, to: p.to })) } : {}),
        ...(s.beats ? { beats: s.beats.map((b) => ({ name: b.name, at: b.at })) } : {}),
        ...(s.scroll ? { scroll: { ...s.scroll, span: scrollSpan(s.scroll) } } : {}),
        elements: s.elements
          .filter((el) => listed.has(el.index))
          .map((el) => ({
            index: el.index,
            tag: el.tag,
            ...(el.id ? { id: el.id } : {}),
            ...(el.text ? { text: el.text.length > TEXT_MAX ? `${el.text.slice(0, TEXT_MAX - 1)}…` : el.text } : {}),
            from: el.from,
            to: el.to,
            ...(el.in ? { in: formatAnim(el.in, 'in') } : {}),
            ...(el.out ? { out: formatAnim(el.out, 'out') } : {}),
            ...(el.keys.length ? { keys: formatKeys(el.keys) } : {}),
            ...(el.parent != null && el.parent > 0 && listed.has(el.parent) ? { parent: el.parent } : {}),
            ...(el.stagger ? { stagger: formatStagger(el.stagger, easingTokenOf) } : {}),
            ...(el.split ? { split: formatSplit(el.split) } : {}),
            ...(el.states ? { states: formatTo(el.states, easingTokenOf) } : {}),
            ...(el.path ? { path: formatPath(el.path, easingTokenOf) } : {}),
            ...(el.camera ? { camera: formatCamera(el.camera, easingTokenOf) } : {}),
            ...(el.origin ? { origin: el.origin } : {}),
            ...(el.screen ? { screen: true } : {}),
            ...(el.depth != null ? { depth: el.depth } : {}),
            ...(el.persp != null ? { persp: el.persp } : {}),
            ...(el.pin ? { pin: el.pin } : {}),
            ...(el.play ? { play: el.play } : {}),
          })),
        issues: s.issues.map((i) => ({ ...i, element: name(i.index) })),
      };
    }),
  };
}

export interface SampledElement extends Partial<Omit<MotionValues, 'parts'>> {
  index: number;
  id?: string;
  /** A split element: how many of its pieces are visible, of how many (lines need layout, so they are left out). */
  pieces?: { shown: number; of: number };
  /** Inside its on-screen window, not fully transparent and not wholly clipped. */
  visible: boolean;
}

export interface MotionSampleFrame {
  /** Authored ms asked for, clamped to the piece. */
  t: number;
  scenes: { id: string; local: number; leaving?: SampledScene['leaving']; elements: SampledElement[] }[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * `motion sample`: what is on screen at each authored time, without a browser. Values that are
 * neutral (opacity 1, no move, scale 1, no blur, no clip) are left out, so what is left is what is
 * animating or held off its rest; `only` keeps the elements named by id or index.
 */
export function sampleMotion(files: Record<string, string | undefined>, times: number[], o: { format?: string; only?: (string | number)[] } = {}): MotionSampleFrame[] {
  const model = buildMotionModel(parseMotion(files['motion.json']), sourcesOf(files), o.format);
  const only = o.only?.length ? new Set(o.only.map((x) => String(x).replace(/^#/, ''))) : null;
  return times.map((t) => {
    const at = samplePiece(model, t);
    return {
      t: at.t,
      scenes: at.scenes.map((sc) => {
        const scene = model.scenes.find((s) => s.id === sc.id)!;
        const elements: SampledElement[] = [];
        sc.values.forEach((v, i) => {
          const el = scene.elements[i];
          if (only && !only.has(String(i)) && !(el.id && only.has(el.id))) return;
          if (!only && i !== 0 && !el.id && !el.text && !el.in && !el.out && !el.keys.length) return;
          const out: SampledElement = { index: i, ...(el.id ? { id: el.id } : {}), visible: sc.local >= el.from && sc.local <= el.to && v.opacity > 0.001 && v.clip < 99.999 };
          for (const k of ['opacity', 'x', 'y', 'scale', 'rotate', 'blur', 'clip'] as const) if (Math.abs(v[k] - NEUTRAL[k]) > 1e-4) out[k] = r3(v[k]);
          if (v.count !== undefined) out.count = r3(v.count);
          for (const k of ['scaleY', 'radius', 'radiusY', 'width', 'height', 'circle', 'draw', 'clipTop', 'clipBottom', 'clipLeft'] as const) if (v[k] !== undefined) out[k] = r3(v[k]!);
          for (const k of ['color', 'background', 'text'] as const) if (v[k] !== undefined) out[k] = v[k];
          if (v.parts) out.pieces = { shown: v.parts.filter((q) => q.opacity > 0.001 && q.clip < 99.999).length, of: v.parts.length };
          if (v.caret) out.caret = v.caret;
          elements.push(out);
        });
        return { id: sc.id, local: Math.round(sc.local), ...(sc.leaving ? { leaving: { kind: sc.leaving.kind, p: r3(sc.leaving.p) } } : {}), elements };
      }),
    };
  });
}
