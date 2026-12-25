/**
 * Motion projects (phase 0 spike, see .design/motion.md): `motion.json` plus
 * one `scenes/<id>.html` per scene, each a slide-subset `<section>` whose
 * timing lives in attributes:
 *
 *   data-duration="6s"                         on the section: the scene's length
 *   data-transition="fade 500ms"               on the section: how it leaves
 *   data-in="rise 500ms @0.2s ease-out"        on an element: how and when it enters
 *   data-out="fade 300ms @5.4s"                on an element: how and when it leaves
 *   data-keys="x: 0@0 120@2s ease-in-out; scale: 1@2s 1.2@3s"
 *   data-<format>="flex-direction:column"      declarations that differ in one format
 *   data-only="wide square"                    formats the element appears in
 *
 * Everything here is pure: it turns attributes into Web Animations plans the
 * sandbox runtime applies, so the editor, the HTML player and the renderer
 * share one interpretation of the source.
 */
import type { DeckFace } from './deck';
import type { HumanOp } from './ops';
import { attr, decodeEntities, type DcDoc, type DcElement } from './parse';
import { formatNameOf, KIND_SIZE, sizeName, validSize } from './boardSizes';
import { fxIssues } from './motionFx';
import { easeAt, EASING_CSS, easingOf, springBounceOf, springEasingOf, springTokenOf } from './motionEase';
import { checkSlide, type SlideIssue } from './slides';
import { parseStyle } from './style';
import { anchorMs, parsePin, parseScroll, scrollDurationMs, scrollSpan, type Pin, type ScrollSpec } from './motionScroll';
import { parseTime } from './motionTime';
import { gridAt, parseGrid, type MotionGrid, type SceneGrid } from './beatGrid';
import { isScorePath } from './score';
import {
  CAMERA_FIT,
  COLOR_PROPS,
  DEFAULT_CAMERA_EASING,
  DEFAULT_CAMERA_MS,
  parseAt,
  parseBeats,
  parseCamera,
  parseColor,
  parseRef,
  splitOutside,
  type Beat,
  type TimeRef,
  parsePath,
  parseSplit,
  parseStagger,
  parseTo,
  pieceCount,
  SPLIT_EACH,
  staggerOffsets,
  type SplitBy,
  type StaggerFrom,
} from './motionVocab';

export { parseTime } from './motionTime';

export const MOTION_FILE = 'motion.json';

export interface MotionFormat {
  size: [number, number];
}

export interface MotionAudio {
  src: string;
  /** Seconds on the finished video's timeline where the clip starts. */
  start?: number;
  /** Seconds to play from the source; omitted = to the file's end. */
  duration?: number;
  /** Seconds into the source file. */
  offset?: number;
  /** Linear amplitude, 0–1. The older `gain` (decibels) is read when this is absent. */
  volume?: number;
  /** Decibels; kept for older files. */
  gain?: number;
  /** Seconds of fade at the start and end of the clip. */
  fadeIn?: number;
  fadeOut?: number;
  muted?: boolean;
}

export interface MotionJson {
  v: 1;
  title: string;
  /** The first entry is the primary format. */
  formats: Record<string, MotionFormat>;
  fps: number;
  order: string[];
  audio: MotionAudio[];
  faces: Record<string, DeckFace>;
  loop?: boolean;
  background?: string;
  /**
   * Playback rate over the authored timing: 1.5 plays every scene, entrance and
   * pause 1.5× faster. Timing attributes stay at reading pace; this is the one knob.
   */
  speed?: number;
  /** The still that stands for the video: a frame of it, or a scene file outside `order` drawn with no timing. */
  cover?: MotionCover;
  /** A note on the whole piece: what it is for, who sees it, the tone. Context for people and for the agent; never drawn or rendered. */
  note?: string;
  /** Put the cover in the video's first frame too, for players and chat apps that thumbnail frame 0 and ignore the embedded cover picture. Off unless true; the export dialog's checkbox starts from it. */
  coverFirstFrame?: boolean;
  /** The music's beat table placed on the piece (`setGrid`), what `@beat:N` / `@bar:N` / `@section:name` count on (`.design/motion-beats.md`). */
  grid?: MotionGrid;
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

/** A usable speed, or 1. */
export function speedOf(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_SPEED, Math.max(MIN_SPEED, n)) : 1;
}

export type MotionCover = { at: number } | { scene: string };

const SCENE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** `"2.2s"` → a frame of the video; `"poster"` → `scenes/poster.html`. */
export function parseCover(v: unknown): MotionCover | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const t = parseTime(v);
  if (t != null) return t >= 0 ? { at: t } : undefined;
  return SCENE_ID_RE.test(v.trim()) ? { scene: v.trim() } : undefined;
}

export const FORMAT_NAME_RE = /^[a-z][a-z0-9]{0,15}$/;

/** motion.json, scenes/<id>.html and scores/<id>.score.json: the files a motion project is made of. */
export function isMotionFile(path: string): boolean {
  return path === MOTION_FILE || isScorePath(path) || /^scenes\/[a-z0-9][a-z0-9-]{0,63}\.html$/.test(path);
}

/** The page a new scene starts on: light and plain, so neither a person nor an agent reads it as a chosen style. */
const STARTER_BG = '#fbfbf8';
const STARTER_FG = '#1d1d1b';
const STARTER_MUTED = '#6b6a66';

/**
 * A new motion project: one title scene in the size asked for (16:9 when none), laid out to that size.
 * The scene is a light page holding the title; `hint`, when given, adds a line under it.
 */
export function newMotion(
  title: string,
  hint = '',
  opts: { format?: string; size?: [number, number] } = {},
): { motion: MotionJson; scenes: Record<string, string> } {
  const safe = title.replace(/[<&>]/g, '');
  const size = validSize(opts.size) ?? ([...KIND_SIZE.motion!] as [number, number]);
  const format = opts.format && FORMAT_NAME_RE.test(opts.format) ? opts.format : formatNameOf(size);
  // the starter's type and margins are drawn for a 1080 px short side
  const k = Math.min(size[0], size[1]) / 1080;
  const px = (v: number) => Math.round(v * k);
  return {
    motion: { v: 1, title, formats: { [format]: { size } }, fps: 30, order: ['title'], audio: [], faces: {} },
    scenes: {
      title:
        `<section id="title" data-duration="4s" style="background:${STARTER_BG};color:${STARTER_FG};font-family:'Noto Sans SC', Arial, sans-serif;padding:${px(128)}px;display:flex;flex-direction:column;justify-content:center;gap:${px(32)}px">\n` +
        `<h1 data-in="rise 700ms" style="font-size:${px(112)}px;font-weight:800;line-height:1.05">${safe}</h1>\n` +
        (hint
          ? `<p data-in="fade 600ms" style="font-size:${px(40)}px;color:${STARTER_MUTED}">${hint.replace(/[<&>]/g, '')}</p>\n`
          : '') +
        `</section>\n`,
    },
  };
}

/** A cover scene to start from: one still light page holding the title, with no timing (a cover is read standing still). */
export function newCoverScene(id: string, title: string, hint = ''): string {
  const safe = (v: string) => v.replace(/[<&>]/g, '');
  return (
    `<section id="${id}" style="background:${STARTER_BG};color:${STARTER_FG};font-family:'Noto Sans SC', Arial, sans-serif;padding:128px;display:flex;flex-direction:column;justify-content:center;gap:32px">\n` +
    `<h1 style="font-size:160px;font-weight:800;line-height:1.05">${safe(title)}</h1>\n` +
    (hint ? `<p style="font-size:48px;color:${STARTER_MUTED}">${safe(hint)}</p>\n` : '') +
    `</section>\n`
  );
}

export const MIN_SCENE_MS = 500;
export const MAX_SCENE_MS = 600_000;

/** A length dragged or typed, as a scene length: whole `step` ms, never below half a second. */
export function snapSceneMs(ms: number, step = 100): number {
  if (!Number.isFinite(ms)) return DEFAULT_SCENE_MS;
  return Math.min(MAX_SCENE_MS, Math.max(MIN_SCENE_MS, Math.round(ms / step) * step));
}

export function sceneFile(id: string): string {
  return `scenes/${id}.html`;
}

export function sceneIdOf(path: string): string | null {
  const m = /^scenes\/([A-Za-z0-9_-]{1,64})\.html$/.exec(path);
  return m ? m[1] : null;
}

export function parseMotion(text: string | undefined): MotionJson {
  let raw: Partial<MotionJson> = {};
  try {
    raw = text ? JSON.parse(text) : {};
  } catch {
    raw = {};
  }
  const formats: Record<string, MotionFormat> = {};
  for (const [name, f] of Object.entries(raw.formats ?? {})) {
    const size = (f as MotionFormat)?.size;
    if (!FORMAT_NAME_RE.test(name) || !Array.isArray(size)) continue;
    const ok = validSize(size);
    if (ok) formats[name] = { size: ok };
  }
  if (!Object.keys(formats).length) formats.wide = { size: [1920, 1080] };
  const fps = Number(raw.fps);
  return {
    v: 1,
    title: typeof raw.title === 'string' ? raw.title : 'Untitled',
    formats,
    fps: fps >= 1 && fps <= 120 ? fps : 30,
    order: Array.isArray(raw.order) ? raw.order.filter((s): s is string => typeof s === 'string') : [],
    audio: Array.isArray(raw.audio) ? raw.audio.filter((a) => a && typeof a.src === 'string') : [],
    faces: raw.faces && typeof raw.faces === 'object' ? raw.faces : {},
    loop: raw.loop === true || undefined,
    background: typeof raw.background === 'string' ? raw.background : undefined,
    speed: raw.speed == null || speedOf(raw.speed) === 1 ? undefined : speedOf(raw.speed),
    cover: parseCover(raw.cover),
    note: typeof raw.note === 'string' && raw.note.trim() ? raw.note : undefined,
    coverFirstFrame: raw.coverFirstFrame === true ? true : undefined,
    grid: parseGrid((raw as { grid?: unknown }).grid),
  };
}

export function primaryFormat(m: MotionJson): string {
  return Object.keys(m.formats)[0];
}

// ------------------------------------------------------------------ time

/** "500ms", "0.5s", "1.2" (seconds) → milliseconds; null when it isn't a time. */
export function formatTime(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000}s` : ms < 1000 ? `${ms}ms` : `${+(ms / 1000).toFixed(3)}s`;
}

const EASINGS = EASING_CSS;

// ------------------------------------------------------------------ presets

export const MOTION_PRESETS = ['fade', 'rise', 'drop', 'left', 'right', 'scale', 'pop', 'zoom', 'slam', 'spin', 'blur', 'wipe', 'type', 'erase', 'count'] as const;
export type MotionPreset = (typeof MOTION_PRESETS)[number];

export const DEFAULT_ANIM_MS = 500;
/** Elements entering with no `@start` are staggered in source order from here. */
export const AUTO_START_MS = 200;
export const AUTO_STAGGER_MS = 150;

export interface AnimSpec {
  preset: MotionPreset;
  duration: number;
  /** Relative to the scene; null = automatic. */
  start: number | null;
  easing: string;
  /** `type` / `erase` with a caret: the text is split into characters and a caret follows the last one shown. */
  caret?: boolean;
  /** `caret@<time>`: the caret goes out then (ms from the scene), instead of blinking until the element leaves. */
  caretUntil?: number;
  /** The same as a reference (`caret@#words.end+1s`), kept as written. */
  caretRef?: string;
  /** The start as a reference (`@turn+200ms`, `@#title.end`), kept as written; `start` is null until `resolveRefs`. */
  at?: string;
}

/** `<preset> [duration] [@start] [easing] [caret]`, in any order after the preset. */
export function parseAnim(v: string | undefined, dir: 'in' | 'out'): AnimSpec | { error: string } | null {
  if (v == null || !v.trim()) return null;
  const [preset, ...rest] = v.trim().split(/\s+/);
  if (!(MOTION_PRESETS as readonly string[]).includes(preset)) return { error: `unknown preset "${preset}"` };
  const spec: AnimSpec = {
    preset: preset as MotionPreset,
    duration: DEFAULT_ANIM_MS,
    start: null,
    easing: preset === 'pop' || preset === 'slam' || preset === 'spin' ? EASINGS.spring : dir === 'in' ? 'ease-out' : 'ease-in',
  };
  // a slam lands on the beat, so it is short by default
  if (preset === 'slam') spec.duration = 350;
  if (preset === 'type' || preset === 'erase' || preset === 'count') spec.duration = 1000;
  if (preset === 'erase' && dir === 'in') return { error: 'erase is an exit; enter with type' };
  for (const tok of rest) {
    if (tok === 'caret' || tok.startsWith('caret@')) {
      if (preset !== 'type' && preset !== 'erase') return { error: 'caret goes with type or erase' };
      spec.caret = true;
      if (tok !== 'caret') {
        if (dir === 'out') return { error: 'an erase caret goes out with the text; caret@ ends a typed caret' };
        const at = parseAt(tok.slice(6));
        if (!at) return { error: `bad caret end "${tok}"` };
        if ('ref' in at) spec.caretRef = at.ref;
        else spec.caretUntil = at.t;
      }
      continue;
    }
    if (tok.startsWith('@')) {
      const at = parseAt(tok.slice(1));
      if (!at) return { error: `bad start "${tok}"` };
      if ('ref' in at) spec.at = at.ref;
      else spec.start = at.t;
      continue;
    }
    const t = parseTime(tok);
    if (t != null) {
      if (t <= 0) return { error: `bad duration "${tok}"` };
      spec.duration = t;
      continue;
    }
    const e = easingOf(tok);
    if (e) spec.easing = e;
    else return { error: `unknown word "${tok}"` };
  }
  return spec;
}

/** The hidden state a preset animates from (in) or to (out). */
function presetHidden(preset: MotionPreset): Record<string, string> {
  switch (preset) {
    case 'rise':
      return { opacity: '0', translate: '0px 48px' };
    case 'drop':
      return { opacity: '0', translate: '0px -48px' };
    case 'left':
      return { opacity: '0', translate: '-96px 0px' };
    case 'right':
      return { opacity: '0', translate: '96px 0px' };
    case 'scale':
      return { opacity: '0', scale: '0.85' };
    case 'pop':
      return { opacity: '0', scale: '0.4' };
    case 'zoom':
      return { opacity: '0', scale: '1.3' };
    case 'slam':
      return { opacity: '0', scale: '2.4' };
    case 'spin':
      return { opacity: '0', scale: '0.5', rotate: '-20deg' };
    case 'blur':
      return { opacity: '0', filter: 'blur(24px)' };
    case 'wipe':
    case 'type':
    case 'erase':
      return { clipPath: 'inset(0px 100% 0px 0px)' };
    default:
      return { opacity: '0' };
  }
}

function presetShown(preset: MotionPreset): Record<string, string> {
  const hidden = presetHidden(preset);
  const shown: Record<string, string> = {};
  for (const k of Object.keys(hidden)) {
    shown[k] = k === 'opacity' ? '1' : k === 'translate' ? '0px 0px' : k === 'scale' ? '1' : k === 'rotate' ? '0deg' : k === 'filter' ? 'blur(0px)' : 'inset(0px 0% 0px 0px)';
  }
  return shown;
}

/** The duration and easing a bare preset parses to: what a written value may leave out. */
export function animDefaults(preset: MotionPreset, dir: 'in' | 'out'): { duration: number; easing: string } {
  const spec = parseAnim(preset, dir);
  if (spec === null || 'error' in spec) return { duration: DEFAULT_ANIM_MS, easing: EASINGS.linear };
  return { duration: spec.duration, easing: spec.easing };
}

/** The named curve for a CSS easing, or the easing itself (cubic-bezier(…) round-trips). */
export function easingTokenOf(easing: string): string {
  for (const [token, css] of Object.entries(EASINGS)) if (css === easing) return token;
  return springTokenOf(easing) ?? easing;
}

/** Back to the attribute: `rise 500ms @0.2s ease-out`, leaving out what the preset defaults to. */
export function formatAnim(spec: AnimSpec, dir: 'in' | 'out'): string {
  const d = animDefaults(spec.preset, dir);
  let out: string = spec.preset;
  if (spec.caret) out += spec.caretRef ? ` caret@${spec.caretRef}` : spec.caretUntil != null ? ` caret@${formatTime(spec.caretUntil)}` : ' caret';
  if (spec.duration !== d.duration) out += ` ${formatTime(spec.duration)}`;
  if (spec.at) out += ` @${spec.at}`;
  else if (spec.start != null) out += ` @${formatTime(spec.start)}`;
  if (spec.easing !== d.easing) out += ` ${easingTokenOf(spec.easing)}`;
  return out;
}

// ------------------------------------------------------------------ keyframes

export const KEY_PROPS = ['x', 'y', 'scale', 'rotate', 'rotateX', 'rotateY', 'z', 'opacity', 'blur', 'color', 'background', 'radius', 'width', 'height', 'clip', 'circle', 'draw'] as const;
export type KeyProp = (typeof KEY_PROPS)[number];
/** Tracks whose keys are colours (`Key.c`), not numbers. */
export const COLOR_KEY_PROPS: readonly KeyProp[] = COLOR_PROPS;
/** Tracks that add to what the element already does (an entrance, a state change); the rest replace it. */
export const ADDITIVE_KEY_PROPS: readonly KeyProp[] = ['x', 'y', 'scale', 'rotate', 'rotateX', 'rotateY', 'z'];
/** The flat-3D tracks (`.design/motion-enhancement-2026-12.md` §4): drawn with perspective (`data-persp`) in the stage, the player and the video, left flat by Lottie and SVG. */
export const FLAT3D_KEY_PROPS: readonly KeyProp[] = ['rotateX', 'rotateY', 'z'];

export interface Key {
  t: number;
  /** The value; 0 on a colour track, whose value is `c`. */
  v: number;
  /** A colour track's value, as written (`#16a34a`, `rgb(…)`). */
  c?: string;
  /** Easing of the segment that arrives at this key. */
  easing?: string;
  /** The time as a reference (`120@turn`), kept as written; `t` is 0 until `resolveRefs`. */
  ref?: string;
}

export interface KeyTrack {
  prop: KeyProp;
  keys: Key[];
}

/** `x: 0@0 120@2s ease-in-out; scale: 1@2s 1.2@3s` */
export function parseKeys(v: string | undefined): KeyTrack[] | { error: string } {
  const out: KeyTrack[] = [];
  if (!v?.trim()) return out;
  // `rgb(1, 2, 3)` and `cubic-bezier(.2, .8, .2, 1)` stay one word
  const text = v.replace(/\(([^)]*)\)/g, (_, inner: string) => `(${inner.replace(/\s+/g, '')})`);
  for (const part of text.split(';')) {
    if (!part.trim()) continue;
    const m = /^\s*([a-zA-Z]+)\s*:(.*)$/.exec(part);
    if (!m) return { error: `bad track "${part.trim()}"` };
    const prop = m[1] as KeyProp;
    if (!(KEY_PROPS as readonly string[]).includes(prop)) return { error: `unknown property "${m[1]}"` };
    const keys: Key[] = [];
    const colour = COLOR_KEY_PROPS.includes(prop);
    for (const tok of m[2].trim().split(/\s+/)) {
      const cm = colour ? /^(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|transparent|black|white)@(.+)$/.exec(tok) : null;
      if (cm) {
        const at = parseAt(cm[2]);
        if (!at || !parseColor(cm[1])) return { error: `bad key "${tok}"` };
        keys.push({ t: 't' in at ? at.t : 0, v: 0, c: cm[1], ...('ref' in at ? { ref: at.ref } : {}) });
        continue;
      }
      const km = colour ? null : /^(-?[\d.]+)(?:deg|px)?@(.+)$/.exec(tok);
      if (km) {
        const at = parseAt(km[2]);
        if (!at || Number.isNaN(Number(km[1]))) return { error: `bad key "${tok}"` };
        keys.push({ t: 't' in at ? at.t : 0, v: Number(km[1]), ...('ref' in at ? { ref: at.ref } : {}) });
        continue;
      }
      const e = easingOf(tok);
      if (e && keys.length) keys[keys.length - 1].easing = e;
      else return { error: `bad key "${tok}"` };
    }
    if (keys.length < 2) return { error: `track "${prop}" needs at least two keys` };
    // keys at references are checked once resolved (planScene)
    for (let i = 1; i < keys.length; i++) if (!keys[i].ref && !keys[i - 1].ref && keys[i].t < keys[i - 1].t) return { error: `track "${prop}" goes back in time` };
    out.push({ prop, keys });
  }
  return out;
}

/**
 * `data-origin`: the point a size change grows from and a clip reveals from (motion-stack.md §11.3).
 * `fx` / `fy` are its share of the width and height (0 left/top, 0.5 centre, 1 right/bottom).
 */
export const ORIGINS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const;
export type OriginName = (typeof ORIGINS)[number];

export function parseOrigin(v: string | undefined): { name: OriginName; fx: number; fy: number } | { error: string } | null {
  if (v == null || !v.trim()) return null;
  const name = v.trim() as OriginName;
  if (!(ORIGINS as readonly string[]).includes(name)) return { error: `unknown origin "${v.trim()}" (${ORIGINS.join(', ')})` };
  const fx = name.endsWith('left') ? 0 : name.endsWith('right') ? 1 : 0.5;
  const fy = name.startsWith('top') ? 0 : name.startsWith('bottom') ? 1 : 0.5;
  return { name, fx, fy };
}

/** A clip key's `inset()`: `v` % hidden, revealed from the origin (from the left when none is set). */
export function clipInset(v: number, origin: OriginName = 'left'): string {
  const h = `${v}%`;
  const half = `${v / 2}%`;
  const [t, r, b, l] =
    origin === 'center' ? [half, half, half, half]
    : origin === 'top' ? ['0%', '0%', h, '0%']
    : origin === 'bottom' ? [h, '0%', '0%', '0%']
    : origin === 'right' ? ['0%', '0%', '0%', h]
    : origin === 'top-left' ? ['0%', h, h, '0%']
    : origin === 'top-right' ? ['0%', '0%', h, h]
    : origin === 'bottom-left' ? [h, h, '0%', '0%']
    : origin === 'bottom-right' ? [h, '0%', '0%', h]
    : ['0%', h, '0%', '0%'];
  return `inset(${t} ${r} ${b} ${l})`;
}

/** A circle mask's radius for key value 100 (percent of the box's diagonal / √2: √2/2 reaches the corners from the centre). */
export const CIRCLE_K = 0.7072;
const ORIGIN_POINT: Record<string, string> = { center: '50% 50%', top: '50% 0%', bottom: '50% 100%', left: '0% 50%', right: '100% 50%', 'top-left': '0% 0%', 'top-right': '100% 0%', 'bottom-left': '0% 100%', 'bottom-right': '100% 100%' };
/** The key tracks drawn as a mask or a stroke: Lottie and SVG exports leave them out and say so. */
export const MASK_KEY_PROPS: readonly KeyProp[] = ['circle', 'draw'];

/** The Web Animations keyframe properties for one key (`origin` places a clip). */
export function keyValue(prop: KeyProp, v: number, c?: string, origin?: OriginName): Record<string, string> {
  switch (prop) {
    case 'clip':
      return { clipPath: clipInset(v, origin) };
    case 'circle':
      // 0 hides, 100 shows it all: the radius is a share of the box's diagonal / √2, so 100 reaches the corners from the centre
      return { clipPath: `circle(${Math.round(v * CIRCLE_K * 1000) / 1000}% at ${ORIGIN_POINT[origin ?? 'center'] ?? '50% 50%'})` };
    case 'draw':
      // a stroke drawn: the runtime gives the shape pathLength 100 and a dash of 100, this moves the gap
      return { strokeDashoffset: String(Math.round((100 - v) * 1000) / 1000) };
    case 'x':
      return { translate: `${v}px 0px` };
    case 'y':
      return { translate: `0px ${v}px` };
    case 'rotate':
      return { rotate: `${v}deg` };
    case 'rotateX':
      return { transform: `rotateX(${v}deg)` };
    case 'rotateY':
      return { transform: `rotateY(${v}deg)` };
    case 'z':
      return { transform: `translateZ(${v}px)` };
    case 'scale':
      return { scale: String(v) };
    case 'blur':
      return { filter: `blur(${v}px)` };
    case 'color':
      return { color: c ?? '' };
    case 'background':
      return { backgroundColor: c ?? '' };
    case 'radius':
      return { borderRadius: `${v}px` };
    case 'width':
      return { width: `${v}px` };
    case 'height':
      return { height: `${v}px` };
    default:
      return { opacity: String(v) };
  }
}

/** The value a track shows at `t`: the keys around it, interpolated (easing ignored; a drag preview, not the render). */
export function trackValueAt(keys: Key[], t: number): number {
  if (t <= keys[0].t) return keys[0].v;
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i].t) {
      const p = (t - keys[i - 1].t) / Math.max(1, keys[i].t - keys[i - 1].t);
      return keys[i - 1].v + (keys[i].v - keys[i - 1].v) * p;
    }
  }
  return keys[keys.length - 1].v;
}

/** Back to the attribute: `x: 0@0 120@2s ease-in-out; scale: 1@2s 1.2@3s`. */
export function formatKeys(tracks: KeyTrack[]): string {
  return tracks
    .map((tr) => {
      const keys = tr.keys.map((k, i) => {
        let tok = `${k.c ?? k.v}@${k.ref ?? formatTime(k.t)}`;
        if (i > 0 && k.easing && k.easing !== 'linear') tok += ` ${easingTokenOf(k.easing)}`;
        return tok;
      });
      return `${tr.prop}: ${keys.join(' ')}`;
    })
    .join('; ');
}

/** Half a frame: a playhead this close to a key writes that key, not a new one. */
export const halfFrameMs = (fps: number) => 500 / Math.max(1, fps);

/**
 * `tracks` with the key for `prop` set — replaced when one stands within `tol`
 * of `t`, inserted between its neighbours otherwise. Times round to 10 ms.
 */
export function withKeyAt(tracks: KeyTrack[], prop: KeyProp, t: number, v: number, tol: number, c?: string): KeyTrack[] {
  const at = Math.max(0, Math.round(t / 10) * 10);
  const track = tracks.find((x) => x.prop === prop);
  const keys = track ? track.keys.slice() : [];
  const near = keys.findIndex((k) => Math.abs(k.t - at) <= tol);
  if (near >= 0) keys[near] = { ...keys[near], v, ...(c != null ? { c } : {}) };
  else {
    keys.push({ t: at, v, ...(c != null ? { c } : {}) });
    keys.sort((a, b) => a.t - b.t);
  }
  const next: KeyTrack = { prop, keys };
  return track ? tracks.map((x) => (x === track ? next : x)) : [...tracks, next];
}

/** Key `i` of `prop`'s track moved to `t`, held between its neighbours. */
export function withKeyTime(tracks: KeyTrack[], prop: KeyProp, i: number, t: number): KeyTrack[] {
  const at = Math.max(0, Math.round(t / 10) * 10);
  return tracks.map((tr) => {
    if (tr.prop !== prop) return tr;
    const keys = tr.keys.slice();
    const lo = i > 0 ? keys[i - 1].t + 10 : 0;
    const hi = i < keys.length - 1 ? keys[i + 1].t - 10 : Infinity;
    keys[i] = { ...keys[i], t: Math.min(hi, Math.max(lo, at)) };
    return { ...tr, keys };
  });
}

/** A track to start at the playhead: the value the element has now, held from 0, then the played value at `t`. */
export function newTrack(prop: KeyProp, t: number, v0: number, v1: number): KeyTrack {
  return { prop, keys: [{ t: 0, v: v0 }, { t: Math.max(100, Math.round(t / 10) * 10), v: v1 }] };
}

/** The CSS property a style edit names → the key track it edits instead, when the element has one. */
const STYLE_KEY: Record<string, KeyProp> = {
  x: 'x',
  y: 'y',
  scale: 'scale',
  rotate: 'rotate',
  opacity: 'opacity',
  width: 'width',
  height: 'height',
  color: 'color',
  background: 'background',
  'background-color': 'background',
  'border-radius': 'radius',
};

/**
 * Style edits to a property that has a keyframe track are edits of the key at
 * the playhead, not of the style (`.design/motion-editing.md` §3.4): they come
 * back as one `data-keys` write per element. Untracked properties pass through.
 */
export function keysForEdits(ops: HumanOp[], doc: DcDoc, t: number, tol: number): HumanOp[] {
  const pending = new Map<number, KeyTrack[]>();
  const out: HumanOp[] = [];
  const hold = (tid: number, style: string, value: string): boolean => {
    const prop = STYLE_KEY[style];
    const el = doc.elements[tid];
    if (!el || !prop) return false;
    const parsed = parseKeys(attr(el, 'data-keys'));
    if ('error' in parsed || !parsed.some((tr) => tr.prop === prop)) return false;
    const colour = COLOR_KEY_PROPS.includes(prop);
    if (colour ? !parseColor(value) : !Number.isFinite(parseFloat(value))) return false;
    const tracks = withKeyAt(pending.get(tid) ?? parsed, prop, t, colour ? 0 : parseFloat(value), tol, colour ? value.trim() : undefined);
    pending.set(tid, tracks);
    return true;
  };
  for (const op of ops) {
    if (op.kind === 'style') {
      if (op.value != null && hold(op.tid, op.prop, op.value)) continue;
      out.push(op);
    } else if (op.kind === 'styles') {
      const set: Record<string, string | null> = {};
      let split = false;
      for (const [prop, value] of Object.entries(op.set)) {
        if (value != null && hold(op.tid, prop, value)) split = true;
        else set[prop] = value;
      }
      if (split) {
        if (Object.keys(set).length) out.push({ kind: 'styles', tid: op.tid, set });
      } else out.push(op);
    } else out.push(op);
  }
  for (const [tid, tracks] of pending) out.push({ kind: 'attr', tid, name: 'data-keys', value: formatKeys(tracks) });
  return out;
}

// ------------------------------------------------------------------ plans

/**
 * The pieces of an element's text a plan plays on (`data-split`, `type caret`,
 * `erase`): piece `i` starts `pieceDelays` later than the plan; each runs the
 * plan's keyframes, duration and easing. The source keeps the plain text.
 */
export interface PiecePlan {
  by: SplitBy;
  /** Ms between the starts of neighbouring pieces in the order `from` gives. */
  each: number;
  from: StaggerFrom;
  /** Pieces in the text; null for lines, which only layout counts. */
  count: number | null;
  /** A caret follows the last piece shown (`type caret`, `erase caret`). */
  caret?: boolean;
  /** When a typed caret goes out (`caret@…`), ms from the scene. */
  caretUntil?: number;
}

/** Moves to other elements' centres (`data-path`), resolved after layout. */
export interface PathPlan {
  /** Which point of the element lands on each target: its centre, or its top-left corner. */
  anchor: 'center' | 'tip';
  stops: { target: string; delay: number; duration: number; easing: string }[];
}

/** One Web Animations call: `el.animate(keyframes, {delay, duration, easing, fill: fillOf(plan), composite})`. */
export interface AnimPlan {
  /** Index into the elements passed in. */
  index: number;
  /**
   * `in` / `out` entrance and exit, `keys` a key track, `count` a counted
   * number (stepped by hand), `to` a state change (`data-to`), `path` moves to
   * other elements (`data-path`, keyframes made once positions are known),
   * `magic` carries a matched element across a magic transition (core
   * motionMagic.ts; no effect outside the transition), `camera` the section's
   * shots (`data-camera`), `screen` keeps a child of the section out of the
   * section's transform (`data-screen`: no keyframes of its own, the counter-
   * transform is made at each moment by `screenCounter`).
   */
  kind: 'in' | 'out' | 'keys' | 'count' | 'to' | 'path' | 'magic' | 'camera' | 'screen';
  keyframes: Record<string, string | number>[];
  /** Milliseconds from the start of the scene. */
  delay: number;
  duration: number;
  easing: string;
  composite: 'replace' | 'add';
  /** Set when the keyframes play on the pieces of the text, not on the element. */
  pieces?: PiecePlan;
  /** A `to` plan's new text, shown from half way through it (at once when it has no duration). */
  text?: string;
  path?: PathPlan;
  /** The section's camera shots (`data-camera`), keyframes made once the targets' boxes are known (`cameraPlans`). */
  camera?: CameraPlan;
  morph?: MorphPlan;
  /** A replacing key track that shows its first key before it starts (nothing else of the element animates that property). */
  hold?: boolean;
  /** A `screen` plan's depth (`data-depth`): 0 stays on screen, 1 moves with the world, in between a parallax layer. */
  depth?: number;
  /** A `screen` plan's pin (`data-pin`): the span of scene time it holds still on screen, whatever the scroll does. */
  pin?: Pin;
  /** A parallax layer's anchor in a scrolling scene: the scene time at which it sits in its own place. */
  anchor?: number;
}

/** Shots of the camera with their times resolved; `target` null frames the whole frame. */
export interface CameraPlan {
  /** `index` is the framed element's index in the scene (null: the whole frame). */
  shots: { target: string | null; index: number | null; zoom: number | 'fit'; delay: number; duration: number; easing: string }[];
}

/**
 * A `data-to` step that takes on another element's place, size and look (`morph:#id`): the
 * translate and size are made once both boxes are known (`morphPlans`); `from` is what the steps
 * before left (offsets from the layout box, factors), `look` the target's own radius and colours.
 */
export interface MorphPlan {
  target: number;
  from: { x: number; y: number; scale: number; rotate: number; width?: number; height?: number; radius?: number; color?: string; background?: string };
  look: { radius?: number; color?: string; background?: string };
}

export interface MotionIssue {
  index: number;
  level: 'error' | 'warning';
  message: string;
}

export interface SceneElement {
  attrs: Record<string, string>;
  /** Text content, for `type`, `count` and the reading-time check. Set only on an element holding nothing but text. */
  text?: string;
  tag?: string;
  /** Index of the parent in the same list (absent for the section): what `data-stagger` groups by. */
  parent?: number;
}

export interface ScenePlan {
  plans: AnimPlan[];
  issues: MotionIssue[];
  /** The scene's named beats (`data-beats`), when it has any. */
  beats?: Beat[];
  /** The scene is scrolled (`data-scroll`): its time is the scroll position. */
  scroll?: ScrollSpec;
  /** Elements that play on a clock of their own once reached (`data-play="once"`), and the scene time at which each starts. */
  play?: { index: number; delay: number }[];
  /** When each element is on screen, relative to the scene. */
  visible: { index: number; from: number; to: number }[];
}

/** Text shorter than this on screen is flagged: nobody can read it. */
export const MIN_READ_MS = 800;

/** How much later than its plan each of `count` pieces starts, in reading order. */
export function pieceDelays(plan: Pick<AnimPlan, 'delay' | 'pieces'>, count: number): number[] {
  if (!plan.pieces) return [plan.delay];
  return staggerOffsets(count, plan.pieces.each, plan.pieces.from).map((o) => plan.delay + o);
}

/** When a plan has finished playing, its last piece included (lines, uncounted here, as if one). */
export function planEnd(plan: Pick<AnimPlan, 'delay' | 'duration' | 'pieces'>): number {
  const n = plan.pieces?.count ?? 1;
  return Math.max(...pieceDelays(plan, Math.max(1, n))) + plan.duration;
}

/**
 * When each element enters: its own `@start`, its parent's `data-stagger`, or
 * the next automatic slot. A stagger group that takes the automatic slot pushes
 * the automatic entrances after it past its last child.
 */
function entranceStarts(elements: SceneElement[], specs: (AnimSpec | { error: string } | null)[], issues: MotionIssue[]): (number | null)[] {
  const starts: (number | null)[] = elements.map(() => null);
  const staggers = elements.map((e) => parseStagger(e.attrs['data-stagger']));
  const groups = new Map<number, Map<number, number>>();
  const auto = (i: number) => {
    const s = specs[i];
    return !!s && !('error' in s) && s.start == null;
  };
  let cursor = AUTO_START_MS;
  elements.forEach((el, i) => {
    const spec = specs[i];
    if (!spec || 'error' in spec) return;
    if (spec.start != null) {
      starts[i] = spec.start;
      return;
    }
    const par = el.parent;
    const st = par != null ? staggers[par] : null;
    if (par != null && st && !('error' in st)) {
      let group = groups.get(par);
      if (!group) {
        const members = elements.map((e, j) => j).filter((j) => j >= i && elements[j].parent === par && auto(j));
        const fromCursor = st.start == null && starts[par] == null;
        const base = st.start ?? starts[par] ?? cursor;
        const offs = staggerOffsets(members.length, st.each, st.from, st.easing);
        group = new Map(members.map((j, k) => [j, base + offs[k]]));
        groups.set(par, group);
        if (fromCursor) cursor = Math.max(...group.values()) + AUTO_STAGGER_MS;
      }
      starts[i] = group.get(i) ?? cursor;
      return;
    }
    starts[i] = cursor;
    cursor += AUTO_STAGGER_MS;
  });
  staggers.forEach((st, i) => {
    if (st && 'error' in st) issues.push({ index: i, level: 'error', message: `data-stagger: ${st.error}` });
    else if (st && !groups.has(i)) issues.push({ index: i, level: 'warning', message: 'data-stagger: no child enters without its own @start, so nothing is staggered' });
  });
  return starts;
}

/** The colour, background, radius and size an element's own style gives: where a `data-to` change moves from. */
function styleBase(style: string | undefined): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const d of parseStyle(style ?? '')) {
    const v = d.value.trim();
    if (d.prop === 'color' && parseColor(v)) out.color = v;
    else if ((d.prop === 'background-color' || d.prop === 'background') && parseColor(v)) out.background = v;
    else if (d.prop === 'border-radius' && /^-?[\d.]+px$/.test(v)) out.radius = parseFloat(v);
    else if ((d.prop === 'width' || d.prop === 'height') && /^-?[\d.]+px$/.test(v)) out[d.prop] = parseFloat(v);
  }
  return out;
}

const TO_NEUTRAL: Record<string, number> = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0 };

// ------------------------------------------------------------------ relative times (motion-stack.md §11.3)

/** The attributes that may hold `@` times, each read by `resolveRefs`. */
const TIMED_ATTRS = ['data-in', 'data-out', 'data-stagger', 'data-to', 'data-path', 'data-keys', 'data-camera', 'data-pin'] as const;
const REF_TOKEN = /(\s?)@([#A-Za-z][^\s,;|]*)/g;

/** Replace each `@<reference>` in a timing attribute by what `value` says (ms), or drop it (null). `data-to` only in its step heads. */
function substituteRefs(name: string, v: string, value: (ref: string) => number | null): string {
  const sub = (text: string) =>
    text.replace(REF_TOKEN, (all, space: string, ref: string) => {
      if (parseTime(ref) != null || !parseRef(ref)) return all;
      const ms = value(ref);
      return ms == null ? '' : `${space}@${Math.max(0, Math.round(ms))}ms`;
    });
  if (name !== 'data-to') return sub(v);
  return splitOutside(v, '|')
    .map((step) => {
      const decls = splitOutside(step, ';');
      decls[0] = decls[0].replace(/^(\s*)(@\S+)/, (_, sp: string, head: string) => sp + sub(head).trim());
      return decls.join(';');
    })
    .join('|');
}

/** Every reference in an element's timing attributes. */
function refsOf(attrs: Record<string, string>): string[] {
  const out: string[] = [];
  for (const name of TIMED_ATTRS) {
    const v = attrs[name];
    if (!v || !v.includes('@')) continue;
    substituteRefs(name, v, (ref) => (out.push(ref), 0));
  }
  return out;
}

/** How long an entrance or exit takes from its first piece's start to its last piece's end. */
function animSpan(spec: AnimSpec, el: SceneElement): number {
  if (spec.preset === 'count' || spec.preset === 'type' || spec.preset === 'erase' || el.text == null) return spec.duration;
  const split = parseSplit(el.attrs['data-split']);
  if (!split || 'error' in split || split.by === 'lines') return spec.duration;
  const n = pieceCount(el.text, split.by) ?? 1;
  return spec.duration + (n > 1 ? Math.max(...staggerOffsets(n, split.each ?? SPLIT_EACH[split.by], split.from)) : 0);
}

/**
 * A scene's elements with every relative time (`@turn+200ms`, `@#title.end`) replaced by ms, the
 * beats it names, and what could not be resolved. Entrances that wait for other entrances are
 * solved by iterating until nothing moves (automatic slots and staggers placed as `planScene`
 * places them); a reference that never settles waits on itself and is dropped.
 */
export function resolveRefs(elements: SceneElement[], sceneDuration: number, grid?: SceneGrid): { elements: SceneElement[]; beats: Beat[]; issues: MotionIssue[] } {
  const issues: MotionIssue[] = [];
  const parsedBeats = parseBeats(elements[0]?.attrs['data-beats']);
  if ('error' in parsedBeats) issues.push({ index: 0, level: 'error', message: `data-beats: ${parsedBeats.error}` });
  const beats = 'error' in parsedBeats ? [] : parsedBeats;
  for (const b of beats) if (b.at > sceneDuration) issues.push({ index: 0, level: 'warning', message: `beat "${b.name}" at ${formatTime(b.at)} is after the scene ends (${formatTime(sceneDuration)})` });
  const refs = elements.map((el) => refsOf(el.attrs));
  if (!refs.some((r) => r.length)) return { elements, beats, issues };
  const ids = new Map<string, number>();
  elements.forEach((el, i) => {
    if (el.attrs.id && !ids.has(el.attrs.id)) ids.set(el.attrs.id, i);
  });
  const beatAt = new Map(beats.map((b) => [b.name, b.at]));
  // names nobody declared: said once, then dropped wherever they are written
  const bad = new Set<string>();
  refs.forEach((list, index) => {
    for (const raw of list) {
      const r = parseRef(raw)!;
      if (r.grid) {
        const hit = gridAt(grid, r.grid);
        if ('error' in hit) {
          if (!bad.has(raw)) issues.push({ index, level: 'error', message: `@${raw}: ${hit.error}` });
          bad.add(raw);
        } else if (hit.at + r.offset < 0) {
          if (!bad.has(raw)) issues.push({ index, level: 'error', message: `@${raw}: that is before the scene starts (${formatTime(hit.at + r.offset)})` });
          bad.add(raw);
        }
      } else if (r.beat != null && r.beat !== 'end' && !beatAt.has(r.beat)) {
        if (!bad.has(raw)) issues.push({ index, level: 'error', message: `@${raw}: no beat "${r.beat}" in data-beats` });
        bad.add(raw);
      } else if (r.id != null && !ids.has(r.id)) {
        if (!bad.has(raw)) issues.push({ index, level: 'error', message: `@${raw}: no element #${r.id} in this scene` });
        bad.add(raw);
      }
    }
  });
  type Est = { start: (number | null)[]; end: (number | null)[]; out: (number | null)[] };
  const valueIn = (est: Est | null) => (raw: string): number | null => {
    if (bad.has(raw)) return null;
    const r: TimeRef = parseRef(raw)!;
    if (r.grid) return (gridAt(grid, r.grid) as { at: number }).at + r.offset;
    if (r.beat != null) return (r.beat === 'end' ? sceneDuration : beatAt.get(r.beat)!) + r.offset;
    if (!est) return null;
    const j = ids.get(r.id!)!;
    const base = r.edge === 'out' ? (est.out[j] ?? sceneDuration) : r.edge === 'end' ? (est.end[j] ?? 0) : (est.start[j] ?? 0);
    return base + r.offset;
  };
  const withTimes = (est: Est | null, names: readonly string[]) =>
    elements.map((el) => {
      let attrs = el.attrs;
      for (const name of names) {
        const v = el.attrs[name];
        if (!v || !v.includes('@')) continue;
        const next = substituteRefs(name, v, valueIn(est));
        if (next !== v) attrs = { ...attrs, [name]: next };
      }
      return attrs === el.attrs ? el : { ...el, attrs };
    });
  const estimate = (els: SceneElement[]): Est => {
    const specs = els.map((el) => parseAnim(el.attrs['data-in'], 'in'));
    const starts = entranceStarts(els, specs, []);
    const est: Est = { start: [], end: [], out: [] };
    els.forEach((el, i) => {
      const spec = specs[i];
      const ok = spec && !('error' in spec) ? spec : null;
      est.start[i] = ok ? (starts[i] ?? AUTO_START_MS) : null;
      est.end[i] = ok ? est.start[i]! + animSpan(ok, el) : null;
      const out = parseAnim(el.attrs['data-out'], 'out');
      est.out[i] = out && !('error' in out) ? (out.start ?? Math.max(0, sceneDuration - animSpan(out, el))) : null;
    });
    return est;
  };
  const same = (a: Est, b: Est) => (['start', 'end', 'out'] as const).every((k) => a[k].every((v, i) => v === b[k][i]));
  const ENTRY = ['data-in', 'data-out', 'data-stagger'] as const;
  let est = estimate(withTimes(null, ENTRY));
  let settled = false;
  for (let n = 0; n < elements.length + 2; n++) {
    const next = estimate(withTimes(est, ENTRY));
    if (same(next, est)) {
      settled = true;
      break;
    }
    est = next;
  }
  if (!settled) {
    // a loop: the references among entrances and exits are dropped (automatic again) and said once
    refs.forEach((list, index) => {
      for (const raw of list) {
        const r = parseRef(raw)!;
        if (r.id == null || bad.has(raw)) continue;
        const where = (['data-in', 'data-out', 'data-stagger'] as const).some((a) => elements[index].attrs[a]?.includes(`@${raw}`));
        if (!where) continue;
        bad.add(raw);
        issues.push({ index, level: 'error', message: `@${raw}: these times wait on each other in a loop` });
      }
    });
    est = estimate(withTimes(null, ENTRY));
    est = estimate(withTimes(est, ENTRY));
  }
  return { elements: withTimes(est, TIMED_ATTRS), beats, issues };
}

/**
 * The section's camera (`data-camera`) as one plan: each shot's start (as the shot before ends,
 * the first at 0) and length (the first holds at once unless it says) resolved; targets checked.
 */
function planCamera(el: SceneElement, ids: Map<string, number>, issues: MotionIssue[]): AnimPlan | null {
  const shots = parseCamera(el.attrs['data-camera']);
  if (shots && 'error' in shots) {
    issues.push({ index: 0, level: 'error', message: `data-camera: ${shots.error}` });
    return null;
  }
  if (!shots?.length) return null;
  const out: CameraPlan['shots'] = [];
  let prev = 0;
  shots.forEach((s, i) => {
    if (s.target != null && !ids.has(s.target)) {
      issues.push({ index: 0, level: 'error', message: `data-camera: no element #${s.target} in this scene` });
      return;
    }
    const delay = s.start ?? prev;
    const duration = s.duration ?? (i === 0 ? 0 : DEFAULT_CAMERA_MS);
    if (out.length && delay < prev) issues.push({ index: 0, level: 'error', message: `data-camera: the shot of ${s.target ? `#${s.target}` : 'all'} starts at ${formatTime(delay)}, before the shot before it ends` });
    out.push({ target: s.target, index: s.target == null ? null : ids.get(s.target)!, zoom: s.zoom, delay, duration, easing: s.easing ?? DEFAULT_CAMERA_EASING });
    prev = delay + duration;
  });
  if (!out.length) return null;
  return { index: 0, kind: 'camera', keyframes: [], delay: out[0].delay, duration: prev - out[0].delay, easing: 'linear', composite: 'add', camera: { shots: out } };
}

/**
 * Plan a scene's animations. `elements[0]` is the `<section>` (its
 * `data-keys` is the camera); the rest are its descendants in source order.
 */
export function planScene(written: SceneElement[], sceneDuration: number, grid?: SceneGrid): ScenePlan {
  const plans: AnimPlan[] = [];
  const resolved = resolveRefs(written, sceneDuration, grid);
  const elements = resolved.elements;
  const issues: MotionIssue[] = [...resolved.issues];
  const visible: ScenePlan['visible'] = [];
  const inSpecs = elements.map((el) => parseAnim(el.attrs['data-in'], 'in'));
  const starts = entranceStarts(elements, inSpecs, issues);
  const ids = new Set(elements.map((e) => e.attrs.id).filter(Boolean));
  const idIndex = new Map<string, number>();
  elements.forEach((e, i) => {
    if (e.attrs.id && !idIndex.has(e.attrs.id)) idIndex.set(e.attrs.id, i);
  });
  // a scene that is scrolled (`.design/scroll-long-page.md`): the camera is one move of the section, the time is the scroll
  const scrollRaw = parseScroll(elements[0]?.attrs['data-scroll']);
  const scroll = scrollRaw && !('error' in scrollRaw) ? scrollRaw : null;
  if (scrollRaw && 'error' in scrollRaw) issues.push({ index: 0, level: 'error', message: `data-scroll ${scrollRaw.error}` });
  if (scroll) {
    if (elements[0].attrs['data-camera'] != null) issues.push({ index: 0, level: 'error', message: 'data-scroll is the camera: a scene has data-scroll or data-camera, not both' });
    const want = scrollDurationMs(scroll);
    if (Math.abs(want - sceneDuration) > 50) issues.push({ index: 0, level: 'warning', message: `data-duration is ${formatTime(sceneDuration)} but the scroll takes ${formatTime(want)} (set data-duration="${formatTime(want)}")` });
    plans.push({ index: 0, kind: 'keys', keyframes: [{ translate: '0px 0px' }, { translate: `0px ${-scrollSpan(scroll)}px` }], delay: 0, duration: want, easing: 'linear', composite: 'add' });
  }
  elements.forEach((el, index) => {
    const a = el.attrs;
    const inSpec = inSpecs[index];
    const outSpec = parseAnim(a['data-out'], 'out');
    const leaf = el.text != null;
    const split = parseSplit(a['data-split']);
    if (split && 'error' in split) issues.push({ index, level: 'error', message: `data-split: ${split.error}` });
    else if (split && !leaf) issues.push({ index, level: 'error', message: 'data-split splits an element that holds only text' });
    const splitOk = split && !('error' in split) && leaf ? split : null;
    /** The pieces an entrance or exit plays on, if any. */
    const piecesOf = (spec: AnimSpec, dir: 'in' | 'out'): PiecePlan | undefined => {
      if (!splitOk && !spec.caret) return undefined;
      if (!leaf) {
        if (spec.caret) issues.push({ index, level: 'error', message: `data-${dir}: a caret types an element that holds only text` });
        return undefined;
      }
      const typing = spec.preset === 'type' || spec.preset === 'erase';
      const by: SplitBy = splitOk?.by ?? 'chars';
      if (typing && by === 'lines') {
        issues.push({ index, level: 'error', message: `data-${dir}: ${spec.preset} goes by characters or words, not lines` });
        return undefined;
      }
      const count = pieceCount(el.text ?? '', by);
      if (count === 0) return undefined;
      if (typing) return { by, each: spec.duration / count!, from: spec.preset === 'erase' ? 'end' : 'start', count, ...(spec.caret ? { caret: true } : {}), ...(spec.caretUntil != null ? { caretUntil: spec.caretUntil } : {}) };
      return { by, each: splitOk!.each ?? SPLIT_EACH[by], from: splitOk!.from, count };
    };
    let from = 0;
    let to = sceneDuration;
    let inEnd = 0;
    let hasPieces = false;
    if (inSpec && 'error' in inSpec) issues.push({ index, level: 'error', message: `data-in: ${inSpec.error}` });
    else if (inSpec) {
      const start = starts[index] ?? AUTO_START_MS;
      from = start;
      if (inSpec.preset === 'count') {
        plans.push({ index, kind: 'count', keyframes: [], delay: start, duration: inSpec.duration, easing: inSpec.easing, composite: 'replace' });
        inEnd = start + inSpec.duration;
      } else {
        const pieces = piecesOf(inSpec, 'in');
        let plan: AnimPlan;
        if (pieces && inSpec.preset === 'type') {
          // each character (or word) appears at the end of its step, as `steps(n, end)` reveals the clip
          plan = { index, kind: 'in', keyframes: [{ opacity: '0' }, { opacity: '1' }], delay: start, duration: pieces.each, easing: 'steps(1, end)', composite: 'replace', pieces };
        } else {
          const easing = inSpec.preset === 'type' ? `steps(${Math.max(1, (el.text ?? '').trim().length)}, end)` : inSpec.easing;
          plan = { index, kind: 'in', keyframes: [presetHidden(inSpec.preset), presetShown(inSpec.preset)], delay: start, duration: inSpec.duration, easing, composite: 'replace', ...(pieces ? { pieces } : {}) };
        }
        hasPieces ||= !!pieces;
        plans.push(plan);
        inEnd = planEnd(plan);
      }
    }
    if (outSpec && 'error' in outSpec) issues.push({ index, level: 'error', message: `data-out: ${outSpec.error}` });
    else if (outSpec) {
      const preset = outSpec.preset === 'count' || outSpec.preset === 'type' ? 'fade' : outSpec.preset;
      const pieces = piecesOf(outSpec, 'out');
      let plan: Omit<AnimPlan, 'delay'>;
      if (pieces && preset === 'erase') {
        plan = { index, kind: 'out', keyframes: [{ opacity: '1' }, { opacity: '0' }], duration: pieces.each, easing: 'steps(1, end)', composite: 'replace', pieces };
      } else {
        const easing = preset === 'erase' ? `steps(${Math.max(1, (el.text ?? '').trim().length)}, end)` : outSpec.easing;
        plan = { index, kind: 'out', keyframes: [presetShown(preset), presetHidden(preset)], duration: outSpec.duration, easing, composite: 'replace', ...(pieces ? { pieces } : {}) };
      }
      hasPieces ||= !!pieces;
      // what the exit takes from its first piece's start to its last piece's end
      const span = planEnd({ ...plan, delay: 0 });
      const start = outSpec.start ?? Math.max(0, sceneDuration - span);
      to = start + span;
      if (start < from) issues.push({ index, level: 'error', message: `leaves at ${formatTime(start)}, before it enters at ${formatTime(from)}` });
      plans.push({ ...plan, delay: start });
    }
    if (a['data-camera'] != null) {
      if (index !== 0) issues.push({ index, level: 'error', message: 'data-camera goes on the section' });
      else {
        const cam = planCamera(el, idIndex, issues);
        if (cam) plans.push(cam);
      }
    }
    // the screen layer (motion-stack.md §11.7): a child of the section that the camera does not move
    if (a['data-screen'] != null) {
      if (index === 0 || el.parent !== 0) issues.push({ index, level: 'error', message: 'data-screen goes on a child of the section' });
      else plans.push({ index, kind: 'screen', keyframes: [], delay: 0, duration: sceneDuration, easing: 'linear', composite: 'add' });
    }
    // parallax (`.design/motion-enhancement-2026-12.md` §4): data-depth generalises data-screen, 0 = stays on screen, 1 = moves with the world
    if (a['data-depth'] != null) {
      const depth = Number(a['data-depth'].trim());
      if (index === 0 || el.parent !== 0) issues.push({ index, level: 'error', message: 'data-depth goes on a child of the section' });
      else if (a['data-screen'] != null) issues.push({ index, level: 'error', message: 'data-depth and data-screen say the same thing; keep one (data-screen is depth 0)' });
      else if (!Number.isFinite(depth) || depth < 0 || depth > 4) issues.push({ index, level: 'error', message: `data-depth "${a['data-depth']}" is not a number from 0 to 4` });
      else plans.push({ index, kind: 'screen', keyframes: [], delay: 0, duration: sceneDuration, easing: 'linear', composite: 'add', depth, ...(scroll && depth > 0 && depth !== 1 ? { anchor: anchorMs(scroll, Number(parseStyle(a.style ?? '').find((d) => d.prop === 'top')?.value.replace('px', '')) || 0) } : {}) });
    }
    // a pin holds an element on screen over a span of the scroll (`data-pin`), the world carries it before and after
    if (a['data-pin'] != null) {
      const pin = parsePin(a['data-pin']);
      if (!scroll) issues.push({ index, level: 'error', message: 'data-pin goes in a scene with data-scroll' });
      else if (index === 0 || el.parent !== 0) issues.push({ index, level: 'error', message: 'data-pin goes on a child of the section' });
      else if (a['data-screen'] != null || a['data-depth'] != null) issues.push({ index, level: 'error', message: 'data-pin goes with neither data-screen nor data-depth' });
      else if (pin && 'error' in pin) issues.push({ index, level: 'error', message: `data-pin ${pin.error}` });
      else if (pin) plans.push({ index, kind: 'screen', keyframes: [], delay: 0, duration: sceneDuration, easing: 'linear', composite: 'add', depth: 0, pin });
    }
    if (a['data-persp'] != null && perspectiveOf(a['data-persp']) == null) issues.push({ index, level: 'error', message: `data-persp "${a['data-persp']}" is not a length such as 900px (100px to 10000px)` });
    const origin = parseOrigin(a['data-origin']);
    if (origin && 'error' in origin) issues.push({ index, level: 'error', message: `data-origin: ${origin.error}` });
    const originOk = origin && !('error' in origin) ? origin : null;
    // what the entrance and exit animate themselves: a key track on those starts at its first key, not before
    const shared = new Set<KeyProp>();
    for (const sp of [inSpec, outSpec]) {
      if (!sp || 'error' in sp) continue;
      // pieces animate their own spans, not the element
      const onPieces = !!splitOk || (!!sp.caret && leaf);
      const hid = sp.preset === 'count' || onPieces ? {} : presetHidden(sp.preset);
      if ('opacity' in hid) shared.add('opacity');
      if ('filter' in hid) shared.add('blur');
      if ('clipPath' in hid) shared.add('clip');
    }
    const tracks = parseKeys(a['data-keys']);
    if ('error' in tracks) issues.push({ index, level: 'error', message: `data-keys: ${tracks.error}` });
    else {
      const xs = tracks.find((t) => t.prop === 'x');
      const ys = tracks.find((t) => t.prop === 'y');
      for (const tr of tracks) {
        if (tr.prop === 'y' && xs) continue; // folded into the x track
        const both = tr.prop === 'x' && ys ? ys : null;
        const keys: (Key & { w?: number })[] = both ? mergeXY(tr.keys, both.keys) : tr.keys;
        const k0 = keys[0].t;
        const len = Math.max(1, keys[keys.length - 1].t - k0);
        plans.push({
          index,
          kind: 'keys',
          keyframes: keys.map((k, i) => ({
            ...(both ? { translate: `${k.v}px ${k.w ?? 0}px` } : keyValue(tr.prop, k.v, k.c, originOk?.name)),
            offset: (k.t - k0) / len,
            // WAAPI eases the segment leaving a keyframe; ours is written on the key it arrives at
            ...(keys[i + 1]?.easing ? { easing: keys[i + 1].easing! } : {}),
          })),
          delay: k0,
          duration: len,
          easing: 'linear',
          composite: ADDITIVE_KEY_PROPS.includes(tr.prop) ? 'add' : 'replace',
          ...(!ADDITIVE_KEY_PROPS.includes(tr.prop) && !shared.has(tr.prop) ? { hold: true } : {}),
        });
        // a size that grows round its origin: the layout grows from the top-left, so the element moves back by the share before it
        const f = tr.prop === 'width' ? originOk?.fx : tr.prop === 'height' ? originOk?.fy : 0;
        if (f) {
          // round the size the style writes (the layout box), else round the first key
          const written = styleBase(a.style)[tr.prop];
          const rest = typeof written === 'number' ? written : keys[0].v;
          plans.push({
            index,
            kind: 'keys',
            keyframes: keys.map((k, i) => {
              const d = -f * (k.v - rest);
              return {
                translate: tr.prop === 'width' ? `${d}px 0px` : `0px ${d}px`,
                offset: (k.t - k0) / len,
                ...(keys[i + 1]?.easing ? { easing: keys[i + 1].easing! } : {}),
              };
            }),
            delay: k0,
            duration: len,
            easing: 'linear',
            composite: 'add',
          });
        }
      }
    }
    planTo(plans, issues, index, el, leaf, hasPieces, { ids: idIndex, elements, origin: originOk });
    const path = parsePath(a['data-path']);
    if (path && 'error' in path) issues.push({ index, level: 'error', message: `data-path: ${path.error}` });
    else if (path) {
      // the first move waits for the entrance unless it says when; only moves may not overlap each other
      let prev = inEnd;
      let last = -Infinity;
      const stops: PathPlan['stops'] = [];
      for (const s of path.stops) {
        if (s.target === a.id) issues.push({ index, level: 'error', message: `data-path: #${s.target} is the element itself` });
        else if (!ids.has(s.target)) issues.push({ index, level: 'error', message: `data-path: no element #${s.target} in this scene` });
        else {
          const delay = s.start ?? prev;
          if (delay < last) issues.push({ index, level: 'error', message: `data-path: the move to #${s.target} starts at ${formatTime(delay)}, before the move before it ends` });
          stops.push({ target: s.target, delay, duration: s.duration, easing: s.easing });
          prev = delay + s.duration;
          last = prev;
        }
      }
      if (stops.length) {
        plans.push({ index, kind: 'path', keyframes: [], delay: stops[0].delay, duration: prev - stops[0].delay, easing: 'linear', composite: 'add', path: { anchor: path.anchor, stops } });
      }
    }
    if (el.text?.trim() && el.tag !== 'section' && (inSpec || outSpec) && to - from < MIN_READ_MS) {
      issues.push({ index, level: 'warning', message: `text is on screen for ${formatTime(Math.max(0, to - from))}, under ${formatTime(MIN_READ_MS)}` });
    }
    if (el.tag === 'x-embed' && !('data-seek' in a)) {
      issues.push({ index, level: 'warning', message: 'embed has no data-seek: it plays in preview but cannot be exported' });
    }
    tasteIssues(index, el, inSpec, outSpec, tracks, issues);
    visible.push({ index, from, to });
  });
  const crowd = crowdedAt(plans);
  if (crowd) issues.push({ index: crowd.index, level: 'warning', message: `${crowd.count} elements may be starting to enter at once around ${formatTime(crowd.at)}; let one lead and move the others later` });
  const relay = relayAt(plans);
  if (relay)
    issues.push({
      index: 0,
      level: 'warning',
      message: `${relay.out} elements leave and ${relay.in} enter around ${formatTime(relay.at)}: this may read as a slide change inside the scene; let one element carry across with data-to, or move the camera`,
    });
  // `data-play="once"`: the element plays on a clock of its own from the moment the reader reaches it (`.design/scroll-long-page.md`)
  const play: { index: number; delay: number }[] = [];
  elements.forEach((el, index) => {
    const v = el.attrs['data-play'];
    if (v == null) return;
    const mine = plans.filter((p) => p.index === index && p.kind !== 'screen');
    if (v.trim() !== 'once') issues.push({ index, level: 'error', message: `data-play "${v}" is not "once"` });
    else if (!scroll) issues.push({ index, level: 'error', message: 'data-play goes in a scene with data-scroll' });
    else if (index === 0) issues.push({ index, level: 'error', message: 'data-play goes on a child of the section' });
    else if (!mine.length) issues.push({ index, level: 'warning', message: 'data-play has nothing to play: give the element a data-in or data-keys' });
    else play.push({ index, delay: Math.min(...mine.map((p) => p.delay)) });
  });
  return { plans, issues, visible, ...(resolved.beats.length ? { beats: resolved.beats } : {}), ...(scroll ? { scroll } : {}), ...(play.length ? { play } : {}) };
}

/**
 * `data-to` as plans: a text change is a `to` plan carrying the text (with an
 * opacity dip when it crossfades); style changes are one plan of additive
 * transform deltas and one of replaced values per step, each moving from what
 * the step before left (or the element's own style).
 */
function planTo(
  plans: AnimPlan[],
  issues: MotionIssue[],
  index: number,
  el: SceneElement,
  leaf: boolean,
  hasPieces: boolean,
  ctx: { ids: Map<string, number>; elements: SceneElement[]; origin: { fx: number; fy: number } | null },
) {
  const steps = parseTo(el.attrs['data-to']);
  if ('error' in steps) {
    issues.push({ index, level: 'error', message: `data-to: ${steps.error}` });
    return;
  }
  const cur: Record<string, number | string | undefined> = { ...TO_NEUTRAL, ...styleBase(el.attrs.style) };
  let morphed = false;
  let last = -Infinity;
  for (const step of steps) {
    if (step.at < last) issues.push({ index, level: 'error', message: `data-to: the step at ${formatTime(step.at)} goes back in time` });
    last = step.at;
    if (step.text != null) {
      if (!leaf) issues.push({ index, level: 'error', message: 'data-to: text changes an element that holds only text' });
      else if (hasPieces) issues.push({ index, level: 'error', message: 'data-to: text cannot change on an element split into pieces' });
      else {
        plans.push({
          index,
          kind: 'to',
          text: step.text,
          // a crossfade: down to nothing half way (the text swaps there) and back to what it was
          keyframes: step.duration > 0 ? [{ opacity: '0', offset: 0.5 }] : [],
          delay: step.at,
          duration: step.duration,
          easing: step.easing,
          composite: 'replace',
        });
      }
    }
    const base = { index, kind: 'to' as const, delay: step.at, duration: step.duration, easing: step.easing };
    const set = { ...step.set };
    const placed = (['x', 'y', 'scale', 'rotate', 'width', 'height'] as const).filter((p) => set[p] != null);
    if (step.morph != null) {
      const j = ctx.ids.get(step.morph);
      if (j == null) issues.push({ index, level: 'error', message: `data-to: no element #${step.morph} to morph into in this scene` });
      else if (j === index) issues.push({ index, level: 'error', message: 'data-to: an element cannot morph into itself' });
      else if (placed.length) issues.push({ index, level: 'error', message: `data-to: a morph sets the place and size, so ${placed.join(', ')} cannot change in the same step` });
      else if (morphed) issues.push({ index, level: 'error', message: 'data-to: one morph per element; morph the target on instead' });
      else {
        const target = styleBase(ctx.elements[j].attrs.style);
        const look: MorphPlan['look'] = {};
        // a colour or corner written in the same step wins over the target's
        if (typeof target.radius === 'number' && set.radius == null) look.radius = target.radius;
        if (typeof target.background === 'string' && set.background == null) look.background = target.background;
        if (typeof target.color === 'string' && set.color == null) look.color = target.color;
        const num = (k: string) => (typeof cur[k] === 'number' ? (cur[k] as number) : undefined);
        const str = (k: string) => (typeof cur[k] === 'string' ? (cur[k] as string) : undefined);
        const from: MorphPlan['from'] = { x: num('x') ?? 0, y: num('y') ?? 0, scale: num('scale') ?? 1, rotate: num('rotate') ?? 0 };
        for (const k of ['width', 'height', 'radius'] as const) if (num(k) != null) from[k] = num(k);
        for (const k of ['color', 'background'] as const) if (str(k) != null) from[k] = str(k);
        plans.push({ ...base, keyframes: [], composite: 'replace', morph: { target: j, from, look } });
        morphed = true;
        // where it is now depends on layout; the look is the target's
        for (const k of ['x', 'y', 'width', 'height'] as const) cur[k] = undefined;
        cur.scale = 1;
        cur.rotate = 0;
        Object.assign(cur, look);
      }
    } else if (morphed && placed.length) {
      issues.push({ index, level: 'error', message: `data-to: after a morph, ${placed.join(', ')} cannot change (the place is the target's)` });
      continue;
    }
    const add: [Record<string, string>, Record<string, string>] = [{}, {}];
    const rep: [Record<string, string>, Record<string, string>] = [{}, {}];
    // a size that grows round the origin moves the element back by that share of the growth
    let dx = 0;
    let dy = 0;
    if (ctx.origin) {
      if (set.width != null && typeof cur.width === 'number') dx = -ctx.origin.fx * ((set.width as number) - cur.width);
      if (set.height != null && typeof cur.height === 'number') dy = -ctx.origin.fy * ((set.height as number) - cur.height);
    }
    if (set.x != null || set.y != null || dx || dy) {
      const nx = ((set.x as number | undefined) ?? (cur.x as number)) + dx;
      const ny = ((set.y as number | undefined) ?? (cur.y as number)) + dy;
      add[0].translate = '0px 0px';
      add[1].translate = `${nx - (cur.x as number)}px ${ny - (cur.y as number)}px`;
      cur.x = nx;
      cur.y = ny;
    }
    if (set.scale != null) {
      add[0].scale = '1';
      add[1].scale = String((cur.scale as number) === 0 ? 0 : (set.scale as number) / (cur.scale as number));
      cur.scale = set.scale;
    }
    if (set.rotate != null) {
      add[0].rotate = '0deg';
      add[1].rotate = `${(set.rotate as number) - (cur.rotate as number)}deg`;
      cur.rotate = set.rotate;
    }
    for (const prop of ['opacity', 'blur', 'color', 'background', 'radius', 'width', 'height'] as const) {
      const v = set[prop];
      if (v == null) continue;
      const css = (x: number | string) => keyValue(prop, typeof x === 'number' ? x : 0, typeof x === 'string' ? x : undefined);
      // an unknown starting value (no colour in the style) is left implicit: the browser moves from what is drawn
      if (cur[prop] != null) Object.assign(rep[0], css(cur[prop]!));
      Object.assign(rep[1], css(v));
      cur[prop] = v;
    }
    if (Object.keys(add[1]).length) plans.push({ ...base, keyframes: add, composite: 'add' });
    if (Object.keys(rep[1]).length) plans.push({ ...base, keyframes: Object.keys(rep[0]).length ? rep : [rep[1]], composite: 'replace' });
  }
}

/** Motion taste (`.design/motion-taste.md` §3.2): heuristics, so warnings worded as "may", never errors. */
export const TASTE = {
  /** An entrance shorter than this is hard to see (a `slam` is meant to be quick). */
  minEntranceMs: 100,
  /** An entrance longer than this drags (`type` and `count` go at reading pace and are left out). */
  maxEntranceMs: 2000,
  /** More entrances starting within one beat (`beatMs`) than this leave the eye nothing to follow. */
  maxEntering: 4,
  beatMs: 100,
  /** Up to a frame is an instant appearance on purpose (a cut, a typed character), not a quick entrance. */
  instantMs: 40,
  /** A spring with more bounce than this wobbles text that has to be read. */
  maxTextBounce: 0.5,
  /** More scene changes that carry nothing over (any transition but magic) than this read as a slideshow (piece level). */
  maxCuts: 2,
  /** This many exits ending within `relayMs`, then as many entrances within `relayGapMs`, is a slide change inside a scene. */
  relayCount: 3,
  relayMs: 400,
  relayGapMs: 800,
} as const;

type Parsed<T> = T | { error: string } | null;

function tasteIssues(index: number, el: SceneElement, inSpec: Parsed<AnimSpec>, outSpec: Parsed<AnimSpec>, tracks: KeyTrack[] | { error: string }, issues: MotionIssue[]): void {
  if (inSpec && !('error' in inSpec)) {
    if (inSpec.duration < TASTE.minEntranceMs && inSpec.duration > TASTE.instantMs && inSpec.preset !== 'slam') issues.push({ index, level: 'warning', message: `entrance of ${formatTime(inSpec.duration)} may be too quick to see (under ${formatTime(TASTE.minEntranceMs)})` });
    if (inSpec.duration > TASTE.maxEntranceMs && inSpec.preset !== 'type' && inSpec.preset !== 'count') issues.push({ index, level: 'warning', message: `entrance of ${formatTime(inSpec.duration)} may drag (over ${formatTime(TASTE.maxEntranceMs)})` });
  }
  if (!el.text?.trim() || el.tag === 'section') return;
  const easings: string[] = [];
  for (const s of [inSpec, outSpec]) if (s && !('error' in s)) easings.push(s.easing);
  if (!('error' in tracks)) for (const tr of tracks) for (const k of tr.keys) if (k.easing) easings.push(k.easing);
  const bounce = Math.max(-1, ...easings.map((e) => springBounceOf(e) ?? -1));
  if (bounce > TASTE.maxTextBounce) issues.push({ index, level: 'warning', message: `text on a spring with bounce ${+bounce.toFixed(2)} may be hard to read while it settles (keep it at ${TASTE.maxTextBounce} or less)` });
}

/**
 * The first beat in which more than `TASTE.maxEntering` entrances start: how many, when, and the
 * first element of them. Overlapping entrances are normal (the automatic stagger overlaps them);
 * starting together is what leaves no lead.
 */
function crowdedAt(plans: AnimPlan[]): { count: number; at: number; index: number } | null {
  const starts = plans.filter((p) => p.kind === 'in' || p.kind === 'count').sort((a, b) => a.delay - b.delay);
  for (const p of starts) {
    const count = starts.filter((q) => q.delay >= p.delay && q.delay < p.delay + TASTE.beatMs).length;
    if (count > TASTE.maxEntering) return { count, at: p.delay, index: p.index };
  }
  return null;
}

/**
 * The deck pattern inside one scene: `TASTE.relayCount` exits ending within one window and as many
 * entrances starting in the `relayGapMs` after it. Null when the scene carries something across.
 */
function relayAt(plans: AnimPlan[]): { out: number; in: number; at: number } | null {
  // an instant appearance is a typed character or a cut on purpose, not a slide changing
  const real = (p: AnimPlan) => p.duration > TASTE.instantMs && !p.pieces;
  const ends = plans.filter((p) => p.kind === 'out' && real(p)).map((p) => planEnd(p)).sort((a, b) => a - b);
  const starts = plans.filter((p) => (p.kind === 'in' || p.kind === 'count') && real(p)).map((p) => p.delay);
  for (const e of ends) {
    const leaving = ends.filter((x) => x >= e && x <= e + TASTE.relayMs);
    if (leaving.length < TASTE.relayCount) continue;
    const last = leaving[leaving.length - 1];
    const coming = starts.filter((x) => x >= e && x <= last + TASTE.relayGapMs);
    if (coming.length >= TASTE.relayCount) return { out: leaving.length, in: coming.length, at: e };
  }
  return null;
}

/**
 * Hard cuts in a piece (`.design/motion-stack.md` §11.4): scene changes that carry nothing over.
 * A warning past `TASTE.maxCuts`, null otherwise.
 */
export function hardCuts(windows: Pick<SceneWindow, 'transition'>[]): { count: number; message: string } | null {
  const count = windows.slice(0, -1).filter((w) => w.transition.kind !== 'magic').length;
  if (count <= TASTE.maxCuts) return null;
  return {
    count,
    message: `${count} scene changes carry nothing over: the piece may read as a slideshow; tell it as one scene with beats (data-beats), a camera (data-camera) and elements that change (data-to), or carry elements across with a magic transition`,
  };
}

/** x and y keys sampled on the union of their times, linearly in between. `v` = x, `w` = y. */
function mergeXY(xs: Key[], ys: Key[]): (Key & { w: number })[] {
  const times = [...new Set([...xs, ...ys].map((k) => k.t))].sort((a, b) => a - b);
  const at = (keys: Key[], t: number) => {
    if (t <= keys[0].t) return keys[0].v;
    for (let i = 1; i < keys.length; i++) {
      if (t <= keys[i].t) {
        const p = (t - keys[i - 1].t) / Math.max(1, keys[i].t - keys[i - 1].t);
        return keys[i - 1].v + (keys[i].v - keys[i - 1].v) * p;
      }
    }
    return keys[keys.length - 1].v;
  };
  return times.map((t) => ({ t, v: at(xs, t), w: at(ys, t), easing: xs.find((k) => k.t === t)?.easing ?? ys.find((k) => k.t === t)?.easing }));
}

// ------------------------------------------------------------------ count

/** "1,284", "$3.5M", "99.9%": the number in a text, with what surrounds it. */
export function countParts(text: string): { prefix: string; value: number; decimals: number; grouped: boolean; suffix: string } | null {
  const m = /^(.*?)(\d[\d,]*(?:\.\d+)?)(.*)$/s.exec(text);
  if (!m) return null;
  const digits = m[2];
  return {
    prefix: m[1],
    value: Number(digits.replace(/,/g, '')),
    decimals: digits.includes('.') ? digits.split('.')[1].length : 0,
    grouped: digits.includes(','),
    suffix: m[3],
  };
}

/** The text of a `count` element at progress `p` (0 to 1, already eased). */
export function countText(text: string, p: number): string {
  const parts = countParts(text);
  if (!parts) return text;
  const n = parts.value * Math.min(1, Math.max(0, p));
  let s = n.toFixed(parts.decimals);
  if (parts.grouped) {
    const [i, d] = s.split('.');
    s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? '.' + d : '');
  }
  return parts.prefix + s + parts.suffix;
}

/** Progress through an easing, for the few things the runtime steps by hand (`count`). */
export function easeProgress(easing: string, p: number): number {
  return easeAt(easing, p);
}

// ------------------------------------------------------------------ formats

/** The timing attributes a `data-<name>-<format>` attribute replaces in one format. */
export const FORMAT_TIMING = ['in', 'out', 'keys', 'duration', 'transition', 'fx', 'stagger', 'split', 'to', 'path', 'beats', 'camera', 'scroll', 'pin'] as const;

/**
 * The attributes an element has in one format: `style` with that format's
 * `data-<format>` declarations merged over it, and timing overrides such as
 * `data-in-<format>`. Null when `data-only` leaves the element out.
 */
export function attrsForFormat(attrs: Record<string, string>, format: string, formats: string[]): Record<string, string> | null {
  const only = attrs['data-only'];
  if (only != null && only.trim() && !only.trim().split(/\s+/).includes(format)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs)) {
    const m = /^data-(in|out|keys|duration|transition|fx|stagger|split|to|path|beats|camera|scroll|pin)-([a-z][a-z0-9]*)$/.exec(k);
    if (m && formats.includes(m[2])) continue;
    if (k.startsWith('data-') && formats.includes(k.slice(5))) continue;
    out[k] = v;
  }
  const over = attrs[`data-${format}`];
  if (over) out.style = mergeStyle(attrs.style ?? '', over);
  for (const p of FORMAT_TIMING) {
    const v = attrs[`data-${p}-${format}`];
    if (v != null) out[`data-${p}`] = v;
  }
  return out;
}

/**
 * `over` (a `data-<format>` value) with `set` applied: a value replaces or adds
 * a declaration, null drops it so the shared value shows again. Null when
 * nothing is left.
 */
export function setOverride(over: string, set: Record<string, string | null>): string | null {
  const decls = parseStyle(over)
    .filter((d) => d.prop)
    .map((d) => [d.prop, d.value] as [string, string]);
  for (const [prop, value] of Object.entries(set)) {
    const i = decls.findIndex(([p]) => p === prop);
    if (value === null) {
      if (i >= 0) decls.splice(i, 1);
    } else if (i >= 0) decls[i][1] = value;
    else decls.push([prop, value]);
  }
  return decls.length ? decls.map(([p, v]) => `${p}:${v}`).join(';') : null;
}

/**
 * Edits made while a scene is shown in a format other than the primary one:
 * style changes go to that format's override (`data-<format>`), everything
 * else (text, structure, timing) stays shared.
 */
export function editsForFormat(ops: HumanOp[], doc: DcDoc, format: string): HumanOp[] {
  const name = `data-${format}`;
  const pending = new Map<number, string | null>();
  const out: HumanOp[] = [];
  for (const op of ops) {
    if (op.kind !== 'styles' && op.kind !== 'style') {
      out.push(op);
      continue;
    }
    const el = doc.elements[op.tid];
    if (!el) continue;
    const set = op.kind === 'styles' ? op.set : { [op.prop]: op.value };
    const before = pending.has(op.tid) ? pending.get(op.tid)! : (attr(el, name) ?? null);
    const next = setOverride(before ?? '', set);
    pending.set(op.tid, next);
  }
  for (const [tid, value] of pending) out.push({ kind: 'attr', tid, name, value });
  return out;
}

/** The style an element shows in a format: `style` with its `data-<format>` merged over it. */
export function styleInFormat(attrs: { style?: string } & Record<string, string | undefined>, format: string | null): string {
  const base = attrs.style ?? '';
  const over = format ? attrs[`data-${format}`] : undefined;
  return over ? mergeStyle(base, over) : base;
}

/** `base` with every declaration in `over` replacing or added after it. */
export function mergeStyle(base: string, over: string): string {
  const extra = parseStyle(over).filter((d) => d.prop);
  const props = new Set(extra.map((d) => d.prop));
  const kept = parseStyle(base)
    .filter((d) => d.prop && !props.has(d.prop))
    .map((d) => `${d.prop}:${d.value}`);
  return [...kept, ...extra.map((d) => `${d.prop}:${d.value}`)].join(';');
}

// ------------------------------------------------------------------ timeline

export const TRANSITION_KINDS = ['cut', 'fade', 'push', 'magic', 'wipe', 'iris'] as const;
export const DEFAULT_SCENE_MS = 4000;
export const DEFAULT_TRANSITION_MS = 500;

export interface SceneWindow {
  id: string;
  /** Milliseconds from the start of the video. */
  start: number;
  duration: number;
  /** How this scene leaves, overlapping the next one by `transition.duration`. */
  transition: { kind: (typeof TRANSITION_KINDS)[number]; duration: number; /** CSS easing when the attribute names one (`magic 600ms snappy`). */ easing?: string };
}

/** `fade 500ms`, `magic 600ms snappy`: the kind, then a duration and an easing token in either order. */
export function parseTransition(v: string | undefined): SceneWindow['transition'] {
  const [kind, ...rest] = (v ?? '').trim().split(/\s+/);
  if (!kind || !(TRANSITION_KINDS as readonly string[]).includes(kind) || kind === 'cut') return { kind: 'cut', duration: 0 };
  let d: number | null = null;
  let easing: string | undefined;
  for (const tok of rest) {
    const t = parseTime(tok);
    if (t != null && d == null) d = t;
    else easing ??= easingOf(tok) ?? undefined;
  }
  return { kind: kind as SceneWindow['transition']['kind'], duration: d != null && d > 0 ? d : DEFAULT_TRANSITION_MS, ...(easing ? { easing } : {}) };
}

/** What in a `data-transition` value is not understood: an unknown kind or a word that is neither a duration nor an easing. */
export function transitionError(v: string): string | null {
  const [kind, ...rest] = v.trim().split(/\s+/);
  if (!(TRANSITION_KINDS as readonly string[]).includes(kind)) return `data-transition is cut, fade, push, wipe, iris or magic, not "${v}".`;
  let times = 0;
  let eases = 0;
  for (const tok of rest) {
    if (parseTime(tok) != null && !times) times++;
    else if (easingOf(tok) && !eases) eases++;
    else return `data-transition: "${tok}" is neither a duration nor an easing.`;
  }
  return null;
}

/** A scene file's own timing, read from its <section> tag without a DOM. */
export function sceneTiming(source: string): { duration?: string; transition?: string } {
  const tag = /<section\b[^>]*>/i.exec(source)?.[0] ?? '';
  const attr = (n: string) => new RegExp(`\\s${n}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1];
  return { duration: attr('data-duration'), transition: attr('data-transition') };
}

/** Lay the scenes end to end, each next one starting as the previous one's transition begins. */
export function motionTimeline(scenes: { id: string; duration?: string; transition?: string }[]): { scenes: SceneWindow[]; duration: number } {
  const out: SceneWindow[] = [];
  let t = 0;
  scenes.forEach((s, i) => {
    const d = parseTime(s.duration);
    const duration = d != null && d > 0 ? d : DEFAULT_SCENE_MS;
    const tr = i < scenes.length - 1 ? parseTransition(s.transition) : { kind: 'cut' as const, duration: 0 };
    tr.duration = Math.min(tr.duration, duration / 2);
    out.push({ id: s.id, start: t, duration, transition: tr });
    t += duration - tr.duration;
  });
  const last = out[out.length - 1];
  return { scenes: out, duration: last ? last.start + last.duration : 0 };
}

/** Base CSS for a scene of any size (the slide subset's rules, sized to the format). */
export function sceneBaseCss(w: number, h: number, css: string): string {
  return css.replace(/width:1920px;height:1080px/g, `width:${w}px;height:${h}px`);
}

/**
 * A scene file checked as the editor sees it: the slide subset
 * (motion transitions take a duration, so the slide rule for them is left
 * out) and the timing rules, each tied to the element it is about.
 */
export function checkScene(doc: DcDoc, id: string, duration?: number, grid?: SceneGrid): SlideIssue[] {
  const out = checkSlide(doc, id).filter((i) => !i.message.startsWith('data-transition is'));
  const section = doc.elements.find((e) => e.tag === 'section' && !e.parent);
  if (!section) return out;
  const tr = attr(section, 'data-transition');
  const trError = tr?.trim() ? transitionError(tr) : null;
  if (trError) out.push({ tid: section.tid, level: 'error', message: trError });
  const els = doc.elements.filter((e) => e === section || within(e, section));
  // `data-fx-tall` and the like replace the effect in one format, so they are read as data-fx is
  for (const e of els) for (const a of e.attrs) if (/^data-fx-[\w-]+$/.test(a.name)) for (const m of fxIssues(a.value)) out.push({ tid: e.tid, level: 'error', message: m.replace(/^data-fx/, a.name) });
  const at = new Map(els.map((e, i) => [e, i]));
  const plan = planScene(
    els.map((e) => ({ tag: e.tag, attrs: Object.fromEntries(e.attrs.map((a) => [a.name, a.value])), text: leafText(e), ...(e.parent && at.has(e.parent) ? { parent: at.get(e.parent)! } : {}) })),
    duration ?? parseTime(attr(section, 'data-duration')) ?? DEFAULT_SCENE_MS,
    grid,
  );
  for (const i of plan.issues) out.push({ tid: els[i.index].tid, level: i.level, message: `<${els[i.index].tag}> ${i.message}` });
  return out;
}

/** An element's text when it holds nothing but text (entities read as the browser reads them), else undefined. */
function leafText(e: DcElement): string | undefined {
  return e.children.some((c) => c.kind === 'el') ? undefined : decodeEntities(e.children.map((c) => (c.kind === 'text' ? c.text : '')).join(''));
}

export function within(el: DcElement, root: DcElement): boolean {
  for (let p = el.parent; p; p = p.parent) if (p === root) return true;
  return false;
}

/**
 * When each element of a scene file is on screen, in one format: tid → its
 * window relative to the scene. The section itself is always on screen.
 */
/**
 * A scene file's section and its descendants as one format shows them: what
 * `data-only` leaves out is dropped, overrides are merged. The list `planScene`
 * indexes into, with each entry's element in the parsed file.
 */
export function sceneElements(doc: DcDoc, format: string, formats: string[]): { el: DcElement; element: SceneElement }[] {
  const section = doc.elements.find((e) => e.tag === 'section' && !e.parent);
  if (!section) return [];
  const shown: { el: DcElement; element: SceneElement }[] = [];
  const at = new Map<DcElement, number>();
  for (const e of doc.elements) {
    if (e !== section && !within(e, section)) continue;
    let gone = false;
    for (let p: DcElement | null = e; p; p = p.parent) if (!attrsForFormat(Object.fromEntries(p.attrs.map((a) => [a.name, a.value])), format, formats)) gone = true;
    if (gone) continue;
    const attrs = attrsForFormat(Object.fromEntries(e.attrs.map((a) => [a.name, a.value])), format, formats)!;
    at.set(e, shown.length);
    shown.push({ el: e, element: { tag: e.tag, attrs, text: leafText(e), ...(e.parent && at.has(e.parent) ? { parent: at.get(e.parent)! } : {}) } });
  }
  return shown;
}

/**
 * When each element of a scene file is on screen, in one format: tid → its
 * window relative to the scene. The section itself is always on screen.
 */
export function sceneVisibility(
  doc: DcDoc,
  format: string,
  formats: string[],
): { duration: number; windows: Map<number, { from: number; to: number }>; settled: number } {
  const windows = new Map<number, { from: number; to: number }>();
  const shown = sceneElements(doc, format, formats);
  if (!shown.length) return { duration: DEFAULT_SCENE_MS, windows, settled: 0 };
  const duration = parseTime(shown[0].element.attrs['data-duration']) ?? DEFAULT_SCENE_MS;
  const plan = planScene(
    shown.map((x) => x.element),
    duration,
  );
  for (const v of plan.visible) windows.set(shown[v.index].el.tid, { from: v.from, to: v.to });
  // the moment everything has arrived and nothing has left yet: where an editor lands on a scene
  let arrived = 0;
  let leaving = duration;
  for (const p of plan.plans) {
    if (p.kind === 'in' || p.kind === 'count') arrived = Math.max(arrived, planEnd(p));
    if (p.kind === 'out') leaving = Math.min(leaving, p.delay);
  }
  const settled = Math.max(0, Math.min(arrived, leaving - 1, duration - 1));
  return { duration, windows, settled };
}

/** `data-persp="900px"`: the viewing distance for what an element's children turn in 3D (CSS `perspective`); null when it is not a length from 100px to 10000px. */
export function perspectiveOf(v: string | undefined): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/.exec(v ?? '');
  const n = m ? Number(m[1]) : NaN;
  return n >= 100 && n <= 10000 ? n : null;
}
