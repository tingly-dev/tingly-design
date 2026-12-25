/**
 * Vector exports of a motion piece (`.design/motion-vector-export.md`): Lottie
 * JSON, dotLottie and one animated SVG, written from the `MotionModel` and a
 * capture of the page the runtime plays.
 *
 * The runtime knows where things are (layout) and what they look like; the
 * model knows how they move. So the export is two halves: the sandbox measures
 * every animated element at rest (its box, written opacity, and either a plain
 * box's fill and border or a picture of what it paints itself, its animated
 * descendants left out) into a `VectorCapture`; the writers here sample the
 * scene plans with `sampleScene` at every frame of the file, keep only the keys
 * a straight line cannot stand for, and write them as Lottie keyframes or CSS
 * keyframes. Springs, `steps()` and every other curve are therefore baked to
 * the frames the file plays at, and the result agrees with the video frame by frame.
 *
 * Everything here is pure: tests parse the output, the CLI and the editor share it.
 */
import { strToU8, zipSync } from 'fflate';
import { FLAT3D_KEY_PROPS, MASK_KEY_PROPS, parseAnim, parseKeys, sceneElements, primaryFormat, type MotionJson, type SceneElement, type ScenePlan } from './motion';
import { easeAt } from './motionEase';
import { snapshotOf, TRANSITION_EASING, type MagicSnapshot } from './motionMagic';
import { motionModelOf, type MotionModel, type ModelScene } from './motionModel';
import { NEUTRAL, sampleScene, type Box, type MotionValues, type SampleOptions } from './motionSample';
import { parseTo } from './motionVocab';
import { parseDc } from './parse';

// ------------------------------------------------------------------ capture

/** A plain box drawn as a vector shape: one fill, one uniform border, one radius. */
export interface VectorShape {
  /** CSS colour of the background (`rgb()` / `rgba()` / hex). */
  fill?: string;
  radius: number;
  stroke?: { color: string; width: number };
}

/** One animated element (or the section) as the runtime measured it, at rest, in scene px. */
export interface VectorLayer {
  /** Index into the scene's elements (0 is the section). */
  index: number;
  /** Index of the nearest ancestor that is a layer too; -1 for the section. */
  parent: number;
  /** Layout box: x, y, width, height. Transforms turn round its centre. */
  box: [number, number, number, number];
  /** Opacity as written (an animation of opacity replaces it). */
  opacity: number;
  /** What the element paints itself, as a picture: where it lies and a PNG data URL. */
  image?: { x: number; y: number; w: number; h: number; src: string };
  shape?: VectorShape;
  /** One piece of a split element (`data-split`): the layer is that piece, moved by `MotionValues.parts[piece]`, under the element's own layer. */
  piece?: number;
  /** A picture of the element showing this text (null: the text as written), drawn only while its `data-to` text is that one. */
  state?: string | null;
}

/** A `data-path` target's offset as the runtime measured it (`pathOffset`). */
export interface VectorPathOffset {
  index: number;
  target: string;
  anchor: 'center' | 'tip';
  dx: number;
  dy: number;
}

export interface VectorScene {
  id: string;
  /** The runtime's element list for the scene, the one its plans index. */
  elements: SceneElement[];
  layers: VectorLayer[];
  /** What only layout knows, measured by the runtime so the writers plan and sample as the page played. */
  paths?: VectorPathOffset[];
  /** Line count of each element split by lines, by element index. */
  lines?: Record<number, number>;
  /** What a magic move read of each element it pairs, by element index. */
  magic?: Record<number, MagicSnapshot>;
  /** Layout boxes the camera and morphs need (the section's is the frame), by element index. */
  boxes?: Record<number, Box>;
}

export interface VectorCapture {
  format: string;
  size: [number, number];
  /** Device pixels per px of the pictures. */
  scale: number;
  scenes: VectorScene[];
}

/** The elements that become layers: the section and every element something animates (magic moves included). */
export function vectorLayerIndexes(plan: Pick<ScenePlan, 'plans'>, count: number): number[] {
  return [...new Set([0, ...plan.plans.map((p) => p.index)])].filter((i) => i < count).sort((a, b) => a - b);
}

/**
 * The model of what was captured: the same plans the runtime played, magic
 * moves planned from the snapshots the runtime measured (`measure` lets the
 * runtime record them while it builds the capture).
 */
export function vectorModel(
  motion: Pick<MotionJson, 'formats' | 'fps' | 'speed'>,
  capture: Pick<VectorCapture, 'format' | 'scenes'>,
  measure?: (scene: string, side: 'out' | 'in', index: number) => MagicSnapshot,
): MotionModel {
  const scenes = capture.scenes;
  const read =
    measure ??
    ((scene: string, _side: 'out' | 'in', index: number): MagicSnapshot => {
      const s = scenes.find((x) => x.id === scene);
      return s?.magic?.[index] ?? snapshotOf(s?.elements[index] ?? { tag: 'div', attrs: {} });
    });
  return motionModelOf(
    motion,
    capture.format,
    scenes.map((s) => ({ id: s.id, elements: s.elements })),
    read,
    (id) => {
      const s = scenes.find((x) => x.id === id);
      return s ? vectorSampleOptions(s) : undefined;
    },
  );
}

/** What the sampler needs from layout for a captured scene: its measured path offsets, line counts and boxes. */
export function vectorSampleOptions(scene: Pick<VectorScene, 'paths' | 'lines' | 'boxes'>): SampleOptions {
  return {
    path: (index, target, anchor) => scene.paths?.find((p) => p.index === index && p.target === target && p.anchor === anchor) ?? null,
    lines: (index) => scene.lines?.[index] ?? null,
    box: (index) => scene.boxes?.[index] ?? null,
  };
}

// ------------------------------------------------------------------ the check

export type VectorIssueCode = 'embed' | 'video' | 'blend' | 'count' | 'blur' | 'caret' | 'look' | 'gif' | 'audio' | 'background' | 'camera' | 'clip' | 'flat3d' | 'mask';

/** Properties a picture cannot change: a plain box follows them as a vector shape, anything else keeps its look. */
const LOOK_PROPS = new Set(['color', 'background', 'radius', 'width', 'height']);

export interface VectorIssue {
  level: 'error' | 'warning';
  code: VectorIssueCode;
  scene?: string;
  /** The element's tag, for the wording. */
  tag?: string;
  id?: string;
}

/**
 * What cannot go into a Lottie file or an animated SVG as it plays in the
 * video, read from the files (no browser): the "Lottie-safe" check. An error is
 * left out of the file; a warning goes in changed.
 */
export function vectorCheck(motion: MotionJson, sources: Record<string, string | undefined>, format?: string): VectorIssue[] {
  const formats = Object.keys(motion.formats);
  const fmt = format && formats.includes(format) ? format : primaryFormat(motion);
  const out: VectorIssue[] = [];
  const once = new Set<string>();
  const add = (i: VectorIssue) => {
    const k = `${i.code}|${i.scene}|${i.tag}|${i.id}`;
    if (!once.has(k)) once.add(k), out.push(i);
  };
  for (const id of motion.order) {
    const src = sources[id];
    if (src == null) continue;
    const shown = sceneElements(parseDc(src), fmt, formats).map((x) => x.element);
    for (const el of shown) {
      const a = el.attrs;
      const tag = el.tag ?? '';
      const who = { scene: id, tag, ...(a.id ? { id: a.id } : {}) };
      if (tag === 'x-embed' || tag === 'iframe' || tag === 'canvas') add({ level: 'error', code: 'embed', ...who });
      if (tag === 'video') add({ level: 'error', code: 'video', ...who });
      if (/mix-blend-mode\s*:\s*(?!normal)/i.test(a.style ?? '')) add({ level: 'warning', code: 'blend', ...who });
      if (tag === 'img' && /\.gif(\?|#|$)/i.test(a.src ?? '')) add({ level: 'warning', code: 'gif', ...who });
      for (const [spec, dir] of [[a['data-in'], 'in'], [a['data-out'], 'out']] as const) {
        const parsed = parseAnim(spec, dir);
        if (!parsed || 'error' in parsed) continue;
        if (parsed.preset === 'count') add({ level: 'warning', code: 'count', ...who });
        if (parsed.preset === 'blur') add({ level: 'warning', code: 'blur', ...who });
        if (parsed.caret) add({ level: 'warning', code: 'caret', ...who });
      }
      // a colour, corner or size that changes: a vector rectangle follows it, a picture cannot
      const keys = parseKeys(a['data-keys']);
      const steps = parseTo(a['data-to']);
      const looks = [...('error' in keys ? [] : keys.map((k) => k.prop)), ...('error' in steps ? [] : steps.flatMap((st) => [...Object.keys(st.set), ...(st.morph ? ['width'] : [])]))];
      // flat 3D (rotateX / rotateY / z, data-persp, data-depth) has no Lottie or SVG form: it plays flat there
      if (a['data-persp'] != null || (!('error' in keys) && keys.some((k) => FLAT3D_KEY_PROPS.includes(k.prop)))) add({ level: 'warning', code: 'flat3d', ...who });
      if ((a['data-camera']?.trim() || a['data-scroll']?.trim()) && tag === 'section') add({ level: 'warning', code: 'camera', ...who });
      if (!('error' in keys) && keys.some((k) => MASK_KEY_PROPS.includes(k.prop))) add({ level: 'warning', code: 'mask', ...who });
      if (!('error' in keys) && keys.some((k) => k.prop === 'clip') && a['data-origin'] && !/^left$/.test(a['data-origin'].trim())) add({ level: 'warning', code: 'clip', ...who });
      if (looks.some((p) => LOOK_PROPS.has(p))) add({ level: 'warning', code: 'look', ...who });
    }
  }
  if (motion.audio.length) add({ level: 'warning', code: 'audio' });
  if (motion.background && !cssColor(motion.background)) add({ level: 'warning', code: 'background' });
  return out;
}

// ------------------------------------------------------------------ colours

/** A CSS colour as r, g, b in 0…1 and alpha 0…1, or null when it is not a plain colour. */
export function cssColor(v: string): [number, number, number, number] | null {
  const s = v.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/.exec(s)?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16) / 255;
    return [n(0), n(2), n(4), full.length === 8 ? n(6) : 1];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!m) return null;
  const parts = m[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const ch = (p: string) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p) / 255);
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
  const rgba = [ch(parts[0]), ch(parts[1]), ch(parts[2]), alpha];
  return rgba.some((x) => !Number.isFinite(x)) ? null : (rgba.map((x) => Math.min(1, Math.max(0, x))) as [number, number, number, number]);
}

const hex2 = (x: number) => Math.round(x * 255).toString(16).padStart(2, '0');
const hexOf = (c: [number, number, number, number]) => `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;

// ------------------------------------------------------------------ baking

const round = (v: number, d = 3) => {
  const k = 10 ** d;
  const r = Math.round(v * k) / k;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * The frames a straight line between kept frames cannot stand for, within
 * `eps` on every dimension: the first and last always, and each frame where the
 * motion turns. Linear interpolation between the kept frames redraws every
 * sampled frame to within `eps`.
 */
export function keepFrames(values: number[][], eps = 0.01): number[] {
  const n = values.length;
  if (n <= 2) return values.map((_, i) => i);
  const kept = [0];
  let anchor = 0;
  for (let j = 2; j < n; j++) {
    // can the line from the anchor to j stand for every frame between?
    let fits = true;
    for (let k = anchor + 1; k < j && fits; k++) {
      const f = (k - anchor) / (j - anchor);
      for (let d = 0; d < values[k].length; d++) {
        const line = values[anchor][d] + (values[j][d] - values[anchor][d]) * f;
        if (Math.abs(line - values[k][d]) > eps) {
          fits = false;
          break;
        }
      }
    }
    if (!fits) {
      anchor = j - 1;
      kept.push(anchor);
    }
  }
  kept.push(n - 1);
  return kept;
}

/** Per frame, per layer: what the file draws. */
interface LayerFrame {
  x: number;
  y: number;
  scale: number;
  /** vertical scale (a magic move between boxes of another shape); equal to `scale` otherwise */
  scaleY: number;
  rotate: number;
  /** own opacity (the SVG nests groups, so a parent's fades its children) */
  opacity: number;
  /** opacity times every ancestor layer's (Lottie parents carry transforms only) */
  opacityAll: number;
  blur: number;
  blurAll: number;
  clip: number;
  /** a plain box's look when something changes it (key tracks, state changes, magic move); absent = as captured */
  fill?: string;
  radius?: number;
  width?: number;
  height?: number;
}

interface BakedScene {
  scene: ModelScene;
  capture: VectorScene;
  /** first and one-past-last frame of the file the scene is on screen */
  startFrame: number;
  endFrame: number;
  /** the transition into the next scene, in frames of the file */
  transitionFrames: number;
  /** frames[f][layer] for f in 0…endFrame-startFrame */
  frames: LayerFrame[][];
}

/** Indexes whose plans write opacity (they replace the written value). */
function opacityAnimated(plan: Pick<ScenePlan, 'plans'>): Set<number> {
  return new Set(plan.plans.filter((p) => p.keyframes.some((k) => 'opacity' in k)).map((p) => p.index));
}

/** The layer an element's children hang from: its own (not a piece, not a picture of another text). */
const ownLayer = (l: VectorLayer) => l.piece == null && !l.state;

function bake(model: MotionModel, capture: VectorCapture): BakedScene[] {
  const fps = model.fps;
  const frameOf = (authored: number) => Math.round((authored / model.speed / 1000) * fps);
  return model.scenes.map((scene, si) => {
    const cap = capture.scenes[si];
    const startFrame = frameOf(scene.start);
    const last = si === model.scenes.length - 1;
    const endFrame = Math.max(startFrame + 1, frameOf(scene.start + scene.duration) + (last ? 1 : 0));
    const byIndex = new Map<number, number>();
    cap.layers.forEach((l, i) => ownLayer(l) && !byIndex.has(l.index) && byIndex.set(l.index, i));
    const animatedOpacity = opacityAnimated(scene.plan);
    const opts = vectorSampleOptions(cap);
    const frames: LayerFrame[][] = [];
    for (let f = 0; f < endFrame - startFrame; f++) {
      const local = Math.min(scene.duration, ((f * 1000) / fps) * model.speed);
      const values = sampleScene(scene.plan, scene.elements.length, local, undefined, opts);
      const row: LayerFrame[] = [];
      cap.layers.forEach((layer) => {
        const own: MotionValues = values[layer.index] ?? { ...NEUTRAL };
        // a piece moves by its own values, under the element's layer (which carries the element's own moves)
        const v = layer.piece != null ? { ...NEUTRAL, ...(own.parts?.[layer.piece] ?? {}) } : own;
        let opacity = layer.piece != null ? v.opacity : animatedOpacity.has(layer.index) ? v.opacity : layer.opacity;
        // a picture of one text shows while the element says that text (a state change swaps it half way)
        if (layer.state !== undefined) opacity *= (own.text ?? null) === layer.state ? 1 : 0;
        const parentAt = layer.piece != null ? byIndex.get(layer.index) : layer.parent >= 0 ? byIndex.get(layer.parent) : undefined;
        const up = parentAt != null ? row[parentAt] : undefined;
        const frame: LayerFrame = {
          x: v.x,
          y: v.y,
          scale: v.scale,
          scaleY: layer.piece == null && own.scaleY != null ? own.scaleY : v.scale,
          rotate: v.rotate,
          opacity,
          opacityAll: opacity * (up?.opacityAll ?? 1),
          blur: v.blur,
          blurAll: v.blur + (up?.blurAll ?? 0),
          clip: v.clip,
        };
        if (layer.shape && layer.piece == null) {
          if (own.background !== undefined) frame.fill = own.background;
          if (own.radius !== undefined) frame.radius = own.radius;
          if (own.width !== undefined) frame.width = own.width;
          if (own.height !== undefined) frame.height = own.height;
        }
        row.push(frame);
      });
      frames.push(row);
    }
    return { scene, capture: cap, startFrame, endFrame, transitionFrames: last ? 0 : frameOf(scene.start + scene.duration) - frameOf(scene.start + scene.duration - scene.transition.duration), frames };
  });
}

/** A transition's progress at each of `n + 1` frames, eased as the runtime eases it. */
function transitionCurve(b: BakedScene, n: number): number[] {
  const easing = b.scene.transition.easing ?? TRANSITION_EASING;
  return Array.from({ length: n + 1 }, (_, k) => easeAt(easing, n ? k / n : 1));
}

const totalFrames = (model: MotionModel) => Math.max(1, Math.round((model.duration / model.speed / 1000) * model.fps));

/** A layer's own coordinate origin: its picture's top-left, or its box's when it has no picture. */
const originOf = (l: VectorLayer): [number, number] => (l.image ? [l.image.x, l.image.y] : [l.box[0], l.box[1]]);
const centreOf = (l: VectorLayer): [number, number] => [l.box[0] + l.box[2] / 2, l.box[1] + l.box[3] / 2];

// ------------------------------------------------------------------ Lottie

export interface VectorOptions {
  title?: string;
  /** motion.json's background: painted under every scene when set to a plain colour. */
  background?: string;
  loop?: boolean;
  /** Largest gap a straight line may leave from a sampled frame, in px / degrees / percent. */
  eps?: number;
}

type LottieValue = { a: 0; k: number | number[] } | { a: 1; k: { t: number; s: number[]; i?: { x: number[]; y: number[] }; o?: { x: number[]; y: number[] }; h?: 1 }[] };

const LINEAR = { i: { x: [1], y: [1] }, o: { x: [0], y: [0] } };

/**
 * How far a kept scale may stray from a sampled one (a factor): a scale error moves the layer's
 * edge by the error times its distance from the centre, so a large layer (a full-frame screen
 * layer counter-scaled under the camera) gets keys until its edge is within `eps` px; a small one
 * keeps the older 0.1·eps.
 */
function scaleEps(l: VectorLayer, eps: number): number {
  return Math.min(eps / 10, eps / Math.max(1, Math.hypot(l.box[2], l.box[3]) / 2));
}

/** A Lottie property from per-frame values: static when it never changes, else the kept frames as linear keys. */
function lottieProp(values: number[][], eps: number, scalar: boolean): LottieValue {
  const first = values[0];
  if (values.every((v) => v.every((x, d) => Math.abs(x - first[d]) <= eps / 10))) return { a: 0, k: scalar ? round(first[0]) : first.map((x) => round(x)) };
  const kept = keepFrames(values, eps);
  return {
    a: 1,
    k: kept.map((f, j) => ({ t: f, s: values[f].map((x) => round(x)), ...(j < kept.length - 1 ? LINEAR : {}) })),
  };
}

/** A rectangle path (the vertices of a closed shape) for a mask. */
function rectPath(x0: number, y0: number, x1: number, y1: number) {
  return { i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]], v: [[round(x0), round(y0)], [round(x1), round(y0)], [round(x1), round(y1)], [round(x0), round(y1)]], c: true };
}

/** A colour as Lottie's 0…1 channels plus alpha in percent. */
const lottieColour = (c: string | undefined): { rgb: number[]; a: number } | null => {
  const v = c ? cssColor(c) : null;
  return v ? { rgb: [round(v[0]), round(v[1]), round(v[2]), 1], a: round(v[3] * 100) } : null;
};

/**
 * A plain box as Lottie shape groups: a border and a fill rectangle in the layer's own space
 * (its box's top-left at 0, 0). What a key track, a state change or a magic move does to its
 * fill, corner or size becomes keys on the rectangle (the box grows from its top-left, as layout does).
 */
function lottieShapes(l: VectorLayer, column: LayerFrame[], eps: number) {
  const [, , w0, h0] = l.box;
  const shape = l.shape!;
  const groups: unknown[] = [];
  const tr = { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 }, sk: { a: 0, k: 0 }, sa: { a: 0, k: 0 } };
  const ws = column.map((v) => v.width ?? w0);
  const hs = column.map((v) => v.height ?? h0);
  const rs = column.map((v, f) => Math.min(v.radius ?? shape.radius, ws[f] / 2, hs[f] / 2));
  const stroke = shape.stroke && cssColor(shape.stroke.color);
  if (stroke && stroke[3] > 0 && shape.stroke!.width > 0) {
    const bw = shape.stroke!.width;
    groups.push({
      ty: 'gr',
      nm: 'border',
      it: [
        {
          ty: 'rc',
          d: 1,
          s: lottieProp(column.map((_, f) => [ws[f] - bw, hs[f] - bw]), eps, false),
          p: lottieProp(column.map((_, f) => [ws[f] / 2, hs[f] / 2]), eps, false),
          r: lottieProp(column.map((_, f) => [Math.max(0, rs[f] - bw / 2)]), eps, true),
        },
        { ty: 'st', c: { a: 0, k: [round(stroke[0]), round(stroke[1]), round(stroke[2]), 1] }, o: { a: 0, k: round(stroke[3] * 100) }, w: { a: 0, k: round(bw) }, lc: 2, lj: 1, ml: 4 },
        tr,
      ],
    });
  }
  const fills = column.map((v) => lottieColour(v.fill ?? shape.fill) ?? { rgb: [0, 0, 0, 1], a: 0 });
  if (fills.some((c) => c.a > 0)) {
    groups.push({
      ty: 'gr',
      nm: 'fill',
      it: [
        {
          ty: 'rc',
          d: 1,
          s: lottieProp(column.map((_, f) => [ws[f], hs[f]]), eps, false),
          p: lottieProp(column.map((_, f) => [ws[f] / 2, hs[f] / 2]), eps, false),
          r: lottieProp(rs.map((r) => [r]), eps, true),
        },
        { ty: 'fl', c: lottieProp(fills.map((c) => c.rgb), 0.002, false), o: lottieProp(fills.map((c) => [c.a]), eps * 10, true), r: 1 },
        tr,
      ],
    });
  }
  return groups;
}

/** The Lottie document (bodymovin 5.7 schema) for a captured piece. */
export function motionLottie(model: MotionModel, capture: VectorCapture, o: VectorOptions = {}): Record<string, unknown> {
  const eps = o.eps ?? 0.05;
  const [W, H] = model.size;
  const op = totalFrames(model);
  const baked = bake(model, capture);
  const assets: Record<string, unknown>[] = [];
  const rootLayers: Record<string, unknown>[] = [];
  baked.forEach((b, si) => {
    const sceneFrames = b.endFrame - b.startFrame;
    const inds = new Map(b.capture.layers.map((l, i) => [l, i + 1]));
    const own = new Map<number, VectorLayer>();
    for (const l of b.capture.layers) if (ownLayer(l) && !own.has(l.index)) own.set(l.index, l);
    const layers = b.capture.layers.map((l, li) => {
      const column = b.frames.map((row) => row[li]);
      const parent = l.piece != null ? own.get(l.index) : l.parent >= 0 ? own.get(l.parent) : undefined;
      const [px, py] = parent ? originOf(parent) : [0, 0];
      const [cx, cy] = centreOf(l);
      const [ox, oy] = originOf(l);
      const layer: Record<string, unknown> = {
        ddd: 0,
        ind: li + 1,
        nm: `${b.scene.elements[l.index]?.id ?? `${b.scene.elements[l.index]?.tag ?? 'el'} ${l.index}`}${l.piece != null ? ` piece ${l.piece + 1}` : ''}${l.state ? ` “${l.state}”` : ''}`,
        sr: 1,
        ks: {
          o: lottieProp(column.map((v) => [v.opacityAll * 100]), eps * 10, true),
          r: lottieProp(column.map((v) => [v.rotate]), eps, true),
          p: lottieProp(column.map((v) => [cx - px + v.x, cy - py + v.y, 0]), eps, false),
          a: { a: 0, k: [round(cx - ox), round(cy - oy), 0] },
          s: lottieProp(column.map((v) => [v.scale * 100, v.scaleY * 100, 100]), scaleEps(l, eps) * 100, false),
        },
        ao: 0,
        ip: 0,
        op: sceneFrames,
        st: 0,
        bm: 0,
      };
      if (parent) layer.parent = inds.get(parent);
      if (l.image) {
        const id = `img_${si}_${li}`;
        assets.push({ id, w: round(l.image.w, 2), h: round(l.image.h, 2), u: '', p: l.image.src, e: 1 });
        Object.assign(layer, { ty: 2, refId: id });
      } else if (l.shape) Object.assign(layer, { ty: 4, shapes: lottieShapes(l, column, eps) });
      else layer.ty = 3;
      if (column.some((v) => v.clip > 0)) {
        // the wipe / type reveal: a rectangle mask over the box, its right edge moving in
        const [bx, by, bw, bh] = l.box;
        const k = keepFrames(column.map((v) => [v.clip]), eps * 10);
        layer.hasMask = true;
        layer.masksProperties = [
          {
            inv: false,
            mode: 'a',
            pt: { a: 1, k: k.map((f, j) => ({ t: f, s: [rectPath(bx - ox, by - oy, bx - ox + bw * (1 - column[f].clip / 100), by - oy + bh)], ...(j < k.length - 1 ? LINEAR : {}) })) },
            o: { a: 0, k: 100 },
            x: { a: 0, k: 0 },
            nm: 'reveal',
          },
        ];
      }
      if (column.some((v) => v.blurAll > 0)) {
        // CSS blur(r) is a Gaussian of deviation r; Lottie's blurriness is about 1/0.3 of the deviation
        layer.ef = [
          {
            ty: 29,
            nm: 'Gaussian Blur',
            mn: 'ADBE Gaussian Blur 2',
            ix: 1,
            en: 1,
            np: 5,
            ef: [
              { ty: 0, nm: 'Blurriness', mn: 'ADBE Gaussian Blur 2-0001', ix: 1, v: lottieProp(column.map((v) => [v.blurAll / 0.3]), eps * 10, true) },
              { ty: 7, nm: 'Blur Dimensions', mn: 'ADBE Gaussian Blur 2-0002', ix: 2, v: { a: 0, k: 1 } },
              { ty: 7, nm: 'Repeat Edge Pixels', mn: 'ADBE Gaussian Blur 2-0003', ix: 3, v: { a: 0, k: 0 } },
            ],
          },
        ];
      }
      return layer;
    });
    // later in the source paints on top; Lottie draws its first layer on top
    assets.push({ id: `scene_${si}`, nm: b.scene.id, layers: layers.reverse() });
    // the scene on the piece's timeline, and how the next one comes in over it
    const prev = baked[si - 1];
    const ks: Record<string, unknown> = { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, a: { a: 0, k: [W / 2, H / 2, 0] }, s: { a: 0, k: [100, 100, 100] }, p: { a: 0, k: [W / 2, H / 2, 0] } };
    // the transition's own easing (a spring as much as a bezier), baked like every other move
    const ramp = (owner: BakedScene, a: number[], z: number[], from: number, len: number): LottieValue => {
      const curve = transitionCurve(owner, len);
      const vals = curve.map((p) => a.map((x, d) => x + (z[d] - x) * p));
      const kept = keepFrames(vals, eps);
      return { a: 1, k: kept.map((f, j) => ({ t: from + f, s: vals[f].map((x) => round(x)), ...(j < kept.length - 1 ? LINEAR : {}) })) };
    };
    if (prev && prev.transitionFrames > 0) {
      const kind = prev.scene.transition.kind;
      if (kind === 'push') ks.p = ramp(prev, [W * 1.5, H / 2, 0], [W / 2, H / 2, 0], b.startFrame, prev.transitionFrames);
      // fade, and the crossfade a magic move plays under the elements it carries
      else ks.o = ramp(prev, [0], [100], b.startFrame, prev.transitionFrames);
    }
    if (b.transitionFrames > 0 && b.scene.transition.kind === 'push') ks.p = ramp(b, [W / 2, H / 2, 0], [-W / 2, H / 2, 0], b.endFrame - b.transitionFrames, b.transitionFrames);
    rootLayers.push({ ddd: 0, ind: si + 1, ty: 0, nm: b.scene.id, refId: `scene_${si}`, sr: 1, ks, ao: 0, w: W, h: H, ip: b.startFrame, op: b.endFrame, st: b.startFrame, bm: 0 });
  });
  rootLayers.reverse();
  const bg = o.background ? cssColor(o.background) : null;
  if (bg && bg[3] > 0) {
    rootLayers.push({ ddd: 0, ind: baked.length + 1, ty: 1, nm: 'background', sc: hexOf(bg), sw: W, sh: H, sr: 1, ks: { o: { a: 0, k: round(bg[3] * 100) }, r: { a: 0, k: 0 }, p: { a: 0, k: [W / 2, H / 2, 0] }, a: { a: 0, k: [W / 2, H / 2, 0] }, s: { a: 0, k: [100, 100, 100] } }, ao: 0, ip: 0, op, st: 0, bm: 0 });
  }
  return {
    v: '5.7.4',
    fr: model.fps,
    ip: 0,
    op,
    w: W,
    h: H,
    nm: o.title ?? 'motion',
    ddd: 0,
    assets,
    layers: rootLayers,
    markers: baked.map((b) => ({ tm: b.startFrame, cm: b.scene.id, dr: b.endFrame - b.startFrame })),
    meta: { g: 'Tingly Design' },
  };
}

/** A dotLottie archive (manifest version 2) holding one animation. */
export function motionDotLottie(lottie: Record<string, unknown>, id = 'main'): Uint8Array {
  const manifest = { version: '2', generator: 'Tingly Design', animations: [{ id }] };
  return zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), [`a/${id}.json`]: strToU8(JSON.stringify(lottie)) }, { level: 6 });
}

// ------------------------------------------------------------------ animated SVG

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pct = (ms: number, total: number) => `${round(total > 0 ? (ms / total) * 100 : 0, 4)}%`;

/** One `@keyframes` from properties that each keep their own frames: CSS interpolates a property between the stops that name it. */
function keyframesCss(name: string, props: { stops: [string, string][] }[]): string {
  const at = new Map<string, string[]>();
  for (const p of props) for (const [stop, decl] of p.stops) at.set(stop, [...(at.get(stop) ?? []), decl]);
  const ordered = [...at.entries()].sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]));
  return `@keyframes ${name}{${ordered.map(([s, d]) => `${s}{${d.join(';')}}`).join('')}}`;
}

/**
 * One SVG that plays the piece with CSS animations, no script and no runtime:
 * a group per scene (shown in its window, faded or pushed in), a nested group
 * per layer (so a parent's motion carries its children, as in the page), and the
 * baked frames as keyframes over the whole piece with linear timing.
 */
export function motionSvg(model: MotionModel, capture: VectorCapture, o: VectorOptions = {}): string {
  const eps = o.eps ?? 0.05;
  const [W, H] = model.size;
  const total = (model.duration / model.speed) || 1;
  const fps = model.fps;
  const frameMs = 1000 / fps;
  const baked = bake(model, capture);
  const css: string[] = [`svg *{transform-box:view-box}`, `.a{animation-duration:${round(total, 1)}ms;animation-timing-function:linear;animation-fill-mode:both;animation-iteration-count:${o.loop ? 'infinite' : '1'}}`];
  const body: string[] = [];
  const bg = o.background ? cssColor(o.background) : null;
  if (bg && bg[3] > 0) body.push(`<rect width="${W}" height="${H}" fill="${hexOf(bg)}"${bg[3] < 1 ? ` fill-opacity="${round(bg[3])}"` : ''}/>`);
  let n = 0;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  baked.forEach((b, si) => {
    const start = b.startFrame * frameMs;
    const end = b.endFrame * frameMs;
    // the scene's window: hidden before and after, faded or pushed in by the previous scene's transition, pushed out by its own
    const prev = baked[si - 1];
    const sceneName = `s${si}`;
    const op: [string, string][] = [];
    const tx: [string, string][] = [];
    // a transition eased as the runtime eases it (its own easing, else the default curve), one stop per frame
    const eased = (owner: BakedScene, from: number, len: number, a: number, z: number, decl: (v: number) => string, into: [string, string][]) => {
      const steps = Math.max(1, Math.round(len / frameMs));
      const curve = transitionCurve(owner, steps);
      for (let k = 0; k <= steps; k++) into.push([pct(from + (len * k) / steps, total), decl(a + (z - a) * curve[k])]);
    };
    // a jump is two stops a hair apart: far enough to stay two stops at the percentages' precision
    const gap = total * 1e-5;
    const opacity = (v: number) => `opacity:${round(v)}`;
    const translate = (v: number) => `translate:${round(v)}px 0px`;
    if (start > 0) op.push(['0%', opacity(0)], [pct(start - gap, total), opacity(0)]);
    const trIn = prev && prev.transitionFrames > 0 ? prev.transitionFrames * frameMs : 0;
    if (trIn && prev!.scene.transition.kind !== 'push') eased(prev!, start, trIn, 0, 1, opacity, op);
    else op.push([pct(start, total), opacity(1)]);
    if (trIn && prev!.scene.transition.kind === 'push') eased(prev!, start, trIn, W, 0, translate, tx);
    if (b.transitionFrames > 0 && b.scene.transition.kind === 'push') eased(b, end - b.transitionFrames * frameMs, b.transitionFrames * frameMs, 0, -W, translate, tx);
    if (end < total && !near(end, total)) op.push([pct(end - gap, total), opacity(1)], [pct(end, total), opacity(0)], ['100%', opacity(0)]);
    css.push(keyframesCss(sceneName, [{ stops: op }, { stops: tx }]), `.${sceneName}{animation-name:${sceneName}}`);
    // an element's own layer carries its children and its pieces; a picture of another text stands beside it
    const byIndex = new Map<number, number>();
    b.capture.layers.forEach((l, i) => ownLayer(l) && !byIndex.has(l.index) && byIndex.set(l.index, i));
    const hangsFrom = (l: VectorLayer) => (l.piece != null ? l.index : l.parent);
    const children = new Map<number, number[]>();
    b.capture.layers.forEach((l, i) => {
      const p = hangsFrom(l);
      if (p >= 0 && byIndex.has(p) && byIndex.get(p) !== i) children.set(p, [...(children.get(p) ?? []), i]);
    });
    const at = (f: number) => pct(start + f * frameMs, total);
    const drawLayer = (li: number): string => {
      const l = b.capture.layers[li];
      const column = b.frames.map((row) => row[li]);
      const name = `l${n++}`;
      const [cx, cy] = centreOf(l);
      const props: { stops: [string, string][] }[] = [];
      const track = (vals: number[][], e: number, decl: (v: number[]) => string, still: (v: number[]) => boolean) => {
        if (vals.every((v) => v.every((x, d) => Math.abs(x - vals[0][d]) <= e / 10))) return still(vals[0]) ? '' : decl(vals[0]);
        props.push({ stops: keepFrames(vals, e).map((f) => [at(f), decl(vals[f])] as [string, string]) });
        return '';
      };
      const statics = [
        track(column.map((v) => [v.x, v.y]), eps, (v) => `translate:${round(v[0])}px ${round(v[1])}px`, (v) => !v[0] && !v[1]),
        track(column.map((v) => [v.rotate]), eps, (v) => `rotate:${round(v[0])}deg`, (v) => !v[0]),
        track(column.map((v) => [v.scale, v.scaleY]), scaleEps(l, eps), (v) => (v[0] === v[1] ? `scale:${round(v[0], 4)}` : `scale:${round(v[0], 4)} ${round(v[1], 4)}`), (v) => v[0] === 1 && v[1] === 1),
        track(column.map((v) => [v.opacity]), eps / 10, (v) => `opacity:${round(v[0])}`, (v) => v[0] === 1),
        track(column.map((v) => [v.blur]), eps, (v) => `filter:blur(${round(v[0])}px)`, (v) => !v[0]),
      ].filter(Boolean);
      const animated = props.length > 0;
      if (animated) css.push(keyframesCss(name, props), `.${name}{animation-name:${name}}`);
      // the reveal of wipe and type: the content's right edge, against its own box
      let content = '';
      const area = l.image ? { x: l.image.x, y: l.image.y, w: l.image.w, h: l.image.h } : { x: l.box[0], y: l.box[1], w: l.box[2], h: l.box[3] };
      let clipClass = '';
      if (column.some((v) => v.clip > 0)) {
        const [bx, by, bw, bh] = l.box;
        const inset = (c: number) => `clip-path:inset(${round(by - area.y)}px ${round(area.x + area.w - (bx + bw * (1 - c / 100)))}px ${round(area.y + area.h - (by + bh))}px ${round(bx - area.x)}px)`;
        const cname = `c${name}`;
        css.push(keyframesCss(cname, [{ stops: keepFrames(column.map((v) => [v.clip]), eps * 10).map((f) => [at(f), inset(column[f].clip)] as [string, string]) }]), `.${cname}{animation-name:${cname}}`);
        clipClass = ` class="a ${cname}"`;
      }
      if (l.image) content = `<image${clipClass} x="${round(l.image.x, 2)}" y="${round(l.image.y, 2)}" width="${round(l.image.w, 2)}" height="${round(l.image.h, 2)}" preserveAspectRatio="none" href="${esc(l.image.src)}"/>`;
      else if (l.shape) {
        const [x, y, w, h] = l.box;
        const r = Math.min(l.shape.radius, w / 2, h / 2);
        const fill = l.shape.fill ? cssColor(l.shape.fill) : null;
        const stroke = l.shape.stroke ? cssColor(l.shape.stroke.color) : null;
        const parts: string[] = [];
        // what changes the box's look (fill, corner, size) moves the fill rectangle's own CSS (SVG 2 geometry properties)
        const looks = column.some((v) => v.fill !== undefined || v.radius !== undefined || v.width !== undefined || v.height !== undefined);
        let lookClass = '';
        if (looks) {
          const lname = `f${name}`;
          const ws = column.map((v) => v.width ?? w);
          const hs = column.map((v) => v.height ?? h);
          const fills = column.map((v): [number, number, number, number] => cssColor(v.fill ?? l.shape!.fill ?? 'transparent') ?? [0, 0, 0, 0]);
          const rs = column.map((v, f) => Math.min(v.radius ?? l.shape!.radius, ws[f] / 2, hs[f] / 2));
          const kept = keepFrames(column.map((_, f) => [ws[f], hs[f], rs[f], ...fills[f].map((c) => c * 100)]), eps);
          css.push(keyframesCss(lname, [{ stops: kept.map((f) => [at(f), `width:${round(ws[f])}px;height:${round(hs[f])}px;rx:${round(rs[f])}px;ry:${round(rs[f])}px;fill:${hexOf(fills[f])};fill-opacity:${round(fills[f][3])}`] as [string, string]) }]), `.${lname}{animation-name:${lname}}`);
          lookClass = ` class="a ${lname}"`;
        }
        if ((fill && fill[3] > 0) || looks) parts.push(`<rect${lookClass} x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}"${r ? ` rx="${round(r)}"` : ''} fill="${fill ? hexOf(fill) : '#000000'}"${fill && fill[3] < 1 ? ` fill-opacity="${round(fill[3])}"` : !fill ? ' fill-opacity="0"' : ''}/>`);
        if (stroke && stroke[3] > 0 && l.shape.stroke!.width > 0) {
          const bw = l.shape.stroke!.width;
          parts.push(`<rect x="${round(x + bw / 2)}" y="${round(y + bw / 2)}" width="${round(w - bw)}" height="${round(h - bw)}"${r ? ` rx="${round(Math.max(0, r - bw / 2))}"` : ''} fill="none" stroke="${hexOf(stroke)}"${stroke[3] < 1 ? ` stroke-opacity="${round(stroke[3])}"` : ''} stroke-width="${round(bw)}"/>`);
        }
        content = parts.length ? (clipClass ? `<g${clipClass}>${parts.join('')}</g>` : parts.join('')) : '';
      }
      const inner = (byIndex.get(l.index) === li ? (children.get(l.index) ?? []) : []).map(drawLayer).join('');
      const style = [`transform-origin:${round(cx)}px ${round(cy)}px`, ...statics].join(';');
      const id = b.scene.elements[l.index]?.id;
      return `<g${id ? ` id="${esc(`${b.scene.id}-${id}`)}"` : ''}${animated ? ` class="a ${name}"` : ''} style="${style}">${content}${inner}</g>`;
    };
    const roots = b.capture.layers.map((l, i) => (hangsFrom(l) < 0 || !byIndex.has(hangsFrom(l)) ? i : -1)).filter((i) => i >= 0);
    body.push(`<g class="a ${sceneName}" data-scene="${esc(b.scene.id)}">${roots.map(drawLayer).join('')}</g>`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" data-duration="${round(total, 1)}" data-fps="${fps}"><title>${esc(o.title ?? 'motion')}</title><style>${css.join('\n')}</style>${body.join('')}</svg>`;
}
