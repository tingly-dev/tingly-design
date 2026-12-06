/**
 * A deck converted into a motion piece (.design/deck-to-motion.md): each visible
 * slide becomes one scene, in deck order, inside a *new* project. The source
 * deck is only read.
 *
 * Slides and motion share one `<section>` subset, so the page markup, inline
 * styles, background, typefaces and speaker notes carry over verbatim. What is
 * translated is the timing:
 *
 *   deck.json slides      →  motions scenes
 *   ---------------------------------------------------------------
 *   <section id>          →  <section id data-duration data-transition>
 *   data-build-in="…"     →  data-in="<preset> @<start>"  (timed entrances)
 *   data-transition       →  data-transition="<kind> 500ms" (same words)
 *   <aside> notes         →  <aside> scene note (unchanged)
 *   hidden slide          →  skipped, listed in the report
 *   <x-embed>             →  same tag + data-seek (so the renderer can seek it)
 *
 * Everything here is pure: it reads sources and returns the files to write,
 * the assets to copy and a structured report. The server writes them into a new
 * project and rolls the folder back if a write fails.
 */
import { parseDc, attr, elementLabel, type DcElement } from './parse';
import { BUILDS } from './slides';
import { deckSize, type DeckJson } from './deck';
import { formatNameOf } from './boardSizes';
import {
  DEFAULT_TRANSITION_MS,
  formatTime,
  motionTimeline,
  type MotionJson,
} from './motion';

/** The default length of a scene with no builds. */
const CONVERT_SCENE_MS = 3000;
/** The default gap between build steps, and between two auto builds inside one step. */
const CONVERT_BUILD_STEP_MS = 1000;
const CONVERT_AUTO_STAGGER_MS = 150;

export interface DeckSlide {
  id: string;
  source: string;
}

export interface ConvertOptions {
  /** The new piece's title (localized by the caller). Defaults to the deck's title. */
  title?: string;
  /** Scene length with no builds. */
  sceneMs?: number;
  /** Gap between build steps. */
  buildStepMs?: number;
}

export interface BuildPlan {
  /** A short label of the element, for the report. */
  label: string;
  preset: string;
  /** Milliseconds from the start of the scene. */
  startMs: number;
  /** Played with the step before it (a slide's `auto`). */
  auto: boolean;
}

export interface ConvertedScene {
  /** The new scene id (lowercase, motion-safe). */
  id: string;
  /** The source slide id. */
  slide: string;
  durationMs: number;
  transition: 'cut' | 'fade' | 'push' | 'magic';
  builds: BuildPlan[];
  source: string;
}

export interface SkippedSlide {
  slide: string;
  code: 'hidden' | 'empty';
}

/** A thing carried over differently from the deck, with what to say about it (`code` is an i18n key). */
export interface ConvertNote {
  code: 'magic' | 'unknownTransition' | 'externalImage' | 'renamed' | 'embeddedSeek' | 'missingAsset' | 'unreadable';
  slide?: string;
  detail?: string;
}

export interface ConvertReport {
  deckTitle: string;
  size: [number, number];
  format: string;
  scenes: ConvertedScene[];
  skipped: SkippedSlide[];
  notes: ConvertNote[];
  /** Assets referenced by the scenes and faces, relative to the project (copied by the server). */
  assets: string[];
  /** The total length of the piece with transitions (a scene's `data-transition` overlaps the next). */
  durationMs: number;
}

export interface ConvertResult {
  motion: MotionJson & { imports?: unknown[] };
  scenes: Record<string, string>;
  report: ConvertReport;
}

const SLIDE_TRANSITIONS = ['fade', 'push', 'magic'] as const;
type SlideTransition = (typeof SLIDE_TRANSITIONS)[number];

/** Slide ids may hold uppercase or `_`; a motion scene id is lowercase alnum with `-`. */
function sceneIdFor(slideId: string, taken: Set<string>): string {
  let base = slideId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-]+|[-]+$/g, '')
    .slice(0, 56)
    .replace(/[-]+$/, '')
    .replace(/^[^a-z0-9]+/, '');
  if (!base) base = 'scene';
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  taken.add(id);
  return id;
}

/** `<preset> [order N] [auto]`, the same reading the player uses. */
function parseBuildSpec(v: string): { effect: string; order: number | null; auto: boolean } {
  const parts = v.trim().split(/\s+/).filter(Boolean);
  const effect = (BUILDS as readonly string[]).includes(parts[0]) ? parts[0] : 'fade';
  const oi = parts.indexOf('order');
  const order = oi >= 0 && parts[oi + 1] !== undefined && Number.isFinite(Number(parts[oi + 1])) ? Number(parts[oi + 1]) : null;
  return { effect, order, auto: parts.includes('auto') };
}

/** Set, replace or (with null) remove attributes on a start-tag string. Values are quote-free by construction. */
function editTag(tag: string, set: Record<string, string | null>): string {
  let out = tag;
  for (const [name, value] of Object.entries(set)) {
    const re = new RegExp(`(\\s)${name}(?=[\\s=/>])(\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+))?`, 'i');
    if (value === null) {
      out = out.replace(re, '');
      continue;
    }
    // an empty value is written bare (`data-seek`, `hidden`), the way the subset writes them
    const written = value === '' ? name : `${name}="${value.replace(/"/g, '&quot;')}"`;
    if (re.test(out)) out = out.replace(re, ` ${written}`);
    else {
      const close = /(\/?>)$/.exec(out);
      out = close ? `${out.slice(0, close.index)} ${written}${close[1]}` : `${out} ${written}`;
    }
  }
  return out;
}

/** Apply start-tag edits from the end of the source so earlier ranges stay valid. */
function applyTagEdits(source: string, edits: { start: number; end: number; text: string }[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = source;
  for (const e of sorted) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** A local file path a scene references, or null for a URL, data URI, fragment or empty. */
function localRef(src: string | undefined): string | null {
  if (!src) return null;
  const s = src.trim();
  if (!s || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(s)) return null;
  return s.replace(/^\.?\//, '');
}

/** Collect the asset files a source references; return the external URLs it also points at. */
function referencedAssets(source: string, out: Set<string>): string[] {
  const doc = parseDc(source);
  const external: string[] = [];
  const add = (src: string | undefined) => {
    const s = src?.trim();
    if (!s) return;
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(s)) {
      if (!s.startsWith('data:') && !external.includes(s)) external.push(s);
      return;
    }
    const rel = localRef(s);
    if (rel && /^(assets|uploads|fonts|ds)\//.test(rel) && !rel.includes('..')) out.add(rel);
  };
  for (const el of doc.elements) {
    const tag = el.tag;
    if (tag === 'img') add(attr(el, 'src'));
    if (tag === 'x-embed') add(attr(el, 'src'));
    add(attr(el, 'data-poster'));
    add(attr(el, 'poster'));
  }
  return external;
}

/**
 * One slide as a scene (the shared timing translation). Exported for the
 * page-level adapter (`crossKind.ts`), which converts a single slide.
 */
export function convertSlide(
  slide: DeckSlide,
  id: string,
  opts: Required<Pick<ConvertOptions, 'sceneMs' | 'buildStepMs'>>,
  notes: ConvertNote[],
  assets: Set<string>,
): ConvertedScene | { skipped: SkippedSlide } {
  const doc = parseDc(slide.source);
  const section = doc.children.find((n): n is DcElement => n.kind === 'el' && n.tag === 'section') ??
    doc.elements.find((e) => e.tag === 'section' && !e.parent);
  if (!section) return { skipped: { slide: slide.id, code: 'empty' } };
  if (attr(section, 'hidden') !== undefined) return { skipped: { slide: slide.id, code: 'hidden' } };

  // builds, grouped into steps the way the presenter groups them (an `auto` build joins the step before)
  const builds = doc.elements
    .filter((e) => e !== section && attr(e, 'data-build-in') !== undefined)
    .map((e, i) => ({ el: e, i, ...parseBuildSpec(attr(e, 'data-build-in') ?? '') }))
    .sort((a, b) => (a.order ?? 1e6 + a.i) - (b.order ?? 1e6 + b.i));
  const groups: { items: typeof builds }[] = [];
  for (const b of builds) {
    if (b.auto && groups.length) groups[groups.length - 1].items.push(b);
    else groups.push({ items: [b] });
  }

  const byTid = new Map<number, Record<string, string | null>>();
  const setFor = (tid: number) => {
    let s = byTid.get(tid);
    if (!s) byTid.set(tid, (s = {}));
    return s;
  };

  const plans: BuildPlan[] = [];
  groups.forEach((g, gi) => {
    const step = gi + 1;
    g.items.forEach((b, j) => {
      const startMs = step * opts.buildStepMs + j * CONVERT_AUTO_STAGGER_MS;
      // a build is an entrance: the same preset word, timed at its step
      setFor(b.el.tid)['data-build-in'] = null;
      setFor(b.el.tid)['data-in'] = `${b.effect} @${formatTime(startMs)}`;
      plans.push({ label: elementLabel(b.el) || b.el.tag, preset: b.effect, startMs, auto: b.auto });
    });
  });

  // transitions: the slide's word is "how it leaves", which is also the scene's
  const rawTransition = attr(section, 'data-transition')?.trim();
  let transition: ConvertedScene['transition'] = 'cut';
  if (rawTransition) {
    if ((SLIDE_TRANSITIONS as readonly string[]).includes(rawTransition)) {
      transition = rawTransition as SlideTransition;
      if (transition === 'magic') notes.push({ code: 'magic', slide: slide.id });
      setFor(section.tid)['data-transition'] = `${transition} ${DEFAULT_TRANSITION_MS}ms`;
    } else {
      notes.push({ code: 'unknownTransition', slide: slide.id, detail: rawTransition });
    }
  }

  // embeds gain data-seek so the renderer can seek them frame by frame
  for (const el of doc.elements) {
    if (el.tag !== 'x-embed' || attr(el, 'data-seek') !== undefined) continue;
    setFor(el.tid)['data-seek'] = '';
    notes.push({ code: 'embeddedSeek', slide: slide.id, detail: elementLabel(el) || 'x-embed' });
  }

  const durationMs = opts.sceneMs + groups.length * opts.buildStepMs;
  setFor(section.tid)['data-duration'] = formatTime(durationMs);
  if (id !== slide.id) {
    setFor(section.tid).id = id;
    notes.push({ code: 'renamed', slide: slide.id, detail: id });
  }

  const edits = doc.elements
    .filter((e) => byTid.has(e.tid))
    .map((e) => ({ start: e.startTag.start, end: e.startTag.end, text: editTag(slide.source.slice(e.startTag.start, e.startTag.end), byTid.get(e.tid)!) }));

  const external = referencedAssets(slide.source, assets);
  for (const url of external) notes.push({ code: 'externalImage', slide: slide.id, detail: url });

  return { id, slide: slide.id, durationMs, transition, builds: plans, source: applyTagEdits(slide.source, edits) };
}

/**
 * Convert a deck into a new motion piece. `slides` are the deck's slide files
 * by id, in any order; the deck's `order` decides the scene order.
 */
export function convertDeckToMotion(deck: DeckJson, slides: DeckSlide[], opts: ConvertOptions = {}): ConvertResult {
  const size = deckSize(deck);
  const format = formatNameOf(size);
  const sceneMs = opts.sceneMs ?? CONVERT_SCENE_MS;
  const buildStepMs = opts.buildStepMs ?? CONVERT_BUILD_STEP_MS;

  const byId = new Map(slides.map((s) => [s.id, s]));
  const ordered: DeckSlide[] = [];
  const seen = new Set<string>();
  for (const id of deck.order) {
    const s = byId.get(id);
    if (s && !seen.has(id)) {
      ordered.push(s);
      seen.add(id);
    }
  }
  for (const s of slides) if (!seen.has(s.id)) seen.add(s.id), ordered.push(s);

  const notes: ConvertNote[] = [];
  const assets = new Set<string>();
  const taken = new Set<string>();
  const scenes: Record<string, string> = {};
  const sceneReports: ConvertedScene[] = [];
  const skipped: SkippedSlide[] = [];

  for (const slide of ordered) {
    const id = sceneIdFor(slide.id, taken);
    const result = convertSlide(slide, id, { sceneMs, buildStepMs }, notes, assets);
    if ('skipped' in result) {
      skipped.push(result.skipped);
      continue;
    }
    scenes[id] = result.source;
    sceneReports.push(result);
  }

  // typefaces are files of the deck too
  for (const face of Object.values(deck.faces ?? {})) {
    const rel = localRef(face.src);
    if (rel && /^(assets|uploads|fonts|ds)\//.test(rel) && !rel.includes('..')) assets.add(rel);
  }
  // a linked page's copy and poster, even when no slide names them directly
  if (Array.isArray(deck.imports)) {
    const add = (v: unknown) => {
      if (typeof v !== 'string') return;
      const rel = localRef(v);
      if (rel && /^(assets|uploads|fonts|ds)\//.test(rel) && !rel.includes('..')) assets.add(rel);
    };
    for (const rec of deck.imports) {
      if (!rec || typeof rec !== 'object') continue;
      add((rec as { path?: unknown }).path);
      add((rec as { poster?: unknown }).poster);
    }
  }

  const timeline = motionTimeline(sceneReports.map((s) => ({ id: s.id, duration: formatTime(s.durationMs), transition: s.transition === 'cut' ? undefined : `${s.transition} ${DEFAULT_TRANSITION_MS}ms` })));

  const motion: ConvertResult['motion'] = {
    v: 1,
    title: opts.title ?? deck.title,
    formats: { [format]: { size } },
    fps: 30,
    order: sceneReports.map((s) => s.id),
    audio: [],
    faces: { ...(deck.faces ?? {}) },
  };
  // linked pages and imported artboards keep their records, so the copies in the new project stay checkable
  if (Array.isArray(deck.imports) && deck.imports.length) motion.imports = deck.imports;

  return {
    motion,
    scenes,
    report: {
      deckTitle: deck.title,
      size,
      format,
      scenes: sceneReports,
      skipped,
      notes,
      assets: [...assets].sort(),
      durationMs: timeline.duration,
    },
  };
}
