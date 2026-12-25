/**
 * One scene's timing, applied to elements already on the page: its timing
 * attributes become paused Web Animations, so setting a time shows exactly
 * that frame. The player (motion.ts, all scenes on one clock) and the editor
 * stage (runtime.tsx, the scene under the playhead) both use this, so what
 * you edit and what you export are drawn by the same rules.
 */
import {
  cameraPlans,
  caretAt,
  countText,
  easeProgress,
  fillOf,
  graphemes,
  morphPlans,
  pathPlans,
  perspectiveOf,
  pieceDelays,
  planScene,
  sampleScene,
  screenCounter,
  viewSection,
  splitWords,
  textAt,
  type AnimPlan,
  type MagicElement,
  type SceneElement,
  type SplitBy,
  type SceneGrid,
} from '@dc/core';
import { syncGifs } from './gifSync';

interface Counter {
  el: Element;
  text: string;
  start: number;
  duration: number;
  easing: string;
}

interface Placed {
  el: Element;
  anim: Animation;
  kind: AnimPlan['kind'];
}

/** A leaf whose text was split into pieces for this scene (`data-split`, `type caret`, `erase`). */
interface Split {
  /** Piece i: the spans that play it (one, or every word on a line). */
  pieces: HTMLElement[][];
  caret?: HTMLElement;
  plans: AnimPlan[];
  undo(): void;
}

export interface SceneAnim {
  issues: { index: number; level: string; message: string }[];
  /** When each element is on screen, relative to the scene start. */
  visible: { el: Element; from: number; to: number }[];
  /**
   * Show time `t` (from the start of the whole timeline the scene sits on).
   * Elements in `rest` are drawn landed: entrance done, exit not begun,
   * the final number of a count; keyframe tracks still follow `t`.
   */
  setTime(t: number, rest?: ReadonlySet<Element>, at?: (el: Element) => number | undefined): void;
  /** Cancel every animation and put split and counted text back, so the page is as written. */
  clear(): void;
  /** Cancel the animations and put counted text back, GIFs left as they are: the next `setTime` brings them back. */
  pause(): void;
  /** The scene's GIFs are decoded; until then they play on their own. Notes about those that could not be are in `late` by then. */
  ready: Promise<void>;
  late: { index: number; level: string; message: string }[];
  /** The pictures the last `setTime` chose are decoded, so a copy of the page draws them. */
  settled(): Promise<void>;
}

/** Inline style of a piece: transforms need a box, and a split word must not break inside. */
const PIECE_CSS = 'display:inline-block';
const WORD_CSS = 'display:inline-block;white-space:nowrap';
/**
 * A caret that takes no room at all (so where it stands never moves the text): an empty
 * inline holding a bar the height of the text, placed absolutely after the last piece shown.
 */
const CARET_CSS = 'position:relative;pointer-events:none';
const CARET_BAR_CSS = 'position:absolute;left:0;bottom:-0.12em;height:1em;border-left:0.07em solid currentColor';

/**
 * Plan and attach a scene's animations. `els` is the section and then its
 * descendants in source order, the list `planScene` indexes into; `start` is
 * where the scene begins on the timeline.
 */
/** Scene elements as `planScene` reads them, each with its parent's index (core `SceneElement.parent`). */
export function sceneElementsOf(els: Element[]): SceneElement[] {
  const indexOf = new Map(els.map((el, i) => [el, i]));
  return els.map((el) => {
    const parent = el.parentElement ? indexOf.get(el.parentElement) : undefined;
    return {
      tag: el.tagName.toLowerCase(),
      attrs: Object.fromEntries(Array.from(el.attributes).map((a) => [a.name, a.value])),
      text: el.children.length ? undefined : (el.textContent ?? ''),
      ...(parent != null ? { parent } : {}),
    };
  });
}

/** The same list as a magic move matches it (core `matchMagic`): the parent indexes are already there. */
export function magicElementsOf(els: Element[]): MagicElement[] {
  return sceneElementsOf(els);
}

export function animateScene(els: Element[], start: number, duration: number, grid?: SceneGrid): SceneAnim {
  const elements = sceneElementsOf(els);
  const plan = planScene(elements, duration, grid);
  const placed: Placed[] = [];
  const counters: Counter[] = [];
  const splits = new Map<number, Split>();
  const states = new Map<number, AnimPlan[]>();
  // a `draw` track moves the gap of a dash as long as the shape: every SVG shape in the element is told its length is 100
  const stroked: { el: Element; length: string | null; dash: string }[] = [];
  const prepStroke = (el: Element) => {
    if (stroked.some((x) => x.el === el)) return;
    const shapes = [el, ...Array.from(el.querySelectorAll('path, line, polyline, polygon, circle, ellipse, rect'))].filter((x) => x instanceof SVGGeometryElement);
    for (const sh of shapes) {
      stroked.push({ el: sh, length: sh.getAttribute('pathLength'), dash: (sh as SVGElement).style.strokeDasharray });
      sh.setAttribute('pathLength', '100');
      (sh as SVGElement).style.strokeDasharray = '100';
    }
    if (!shapes.length) stroked.push({ el, length: null, dash: '' });
  };
  const place = (el: Element, p: AnimPlan) => {
    if (!p.keyframes.length) return;
    if (p.keyframes.some((k) => 'strokeDashoffset' in k)) prepStroke(el);
    const anim = el.animate(p.keyframes as Keyframe[], {
      delay: start + p.delay,
      duration: p.duration,
      easing: p.easing,
      // an exit must not hold its first frame over the entrance before it (the pure sampler reads the same rule)
      fill: fillOf(p),
      composite: p.composite,
    });
    anim.pause();
    placed.push({ el, anim, kind: p.kind });
  };
  // the boxes the camera and morphs aim at, read before any animation changes a size
  const boxes = new Map<number, ReturnType<typeof layoutBox>>();
  for (const p of plan.plans) {
    const need = p.kind === 'camera' ? [0, ...(p.camera?.shots ?? []).map((s) => s.index)] : p.morph ? [p.index, p.morph.target] : p.kind === 'screen' ? [0, p.index] : [];
    for (const i of need) if (i != null && !boxes.has(i) && els[i]) boxes.set(i, layoutBox(els[i], els[0]));
  }
  const boxOf = (i: number) => boxes.get(i) ?? null;
  // flat 3D: `data-persp` is CSS `perspective` on that element, so what its children turn in 3D has a viewing distance
  const persp = els.flatMap((el) => {
    const d = perspectiveOf(el.getAttribute('data-persp') ?? undefined);
    return d == null ? [] : [{ el: el as HTMLElement, before: (el as HTMLElement).style.perspective }];
  });
  for (const x of persp) x.el.style.perspective = `${perspectiveOf(x.el.getAttribute('data-persp') ?? undefined)}px`;
  for (const p of plan.plans) {
    const el = els[p.index];
    if (p.kind === 'count') {
      counters.push({ el, text: el.textContent ?? '', start: start + p.delay, duration: p.duration, easing: p.easing });
      continue;
    }
    if (p.kind === 'to' && p.text != null) states.set(p.index, [...(states.get(p.index) ?? []), p]);
    if (p.kind === 'path') {
      for (const q of pathPlans(p, (target) => pathOffset(el, els[0], target, p.path!.anchor))) place(el, q);
      continue;
    }
    if (p.kind === 'camera' || p.morph) {
      for (const q of p.kind === 'camera' ? cameraPlans(p, boxOf) : morphPlans(p, boxOf)) place(el, q);
      continue;
    }
    if (p.kind === 'screen') continue;
    if (p.pieces) {
      let split = splits.get(p.index);
      if (!split) {
        split = splitText(el as HTMLElement, p.pieces.by);
        splits.set(p.index, split);
      }
      split.plans.push(p);
      if (p.pieces.caret && !split.caret) split.caret = addCaret(el as HTMLElement);
      pieceDelays(p, split.pieces.length).forEach((delay, i) => {
        for (const span of split!.pieces[i]) place(span, { ...p, delay });
      });
      continue;
    }
    place(el, p);
  }
  // the screen layer (motion-stack.md §11.7): one additive animation per screen element, created last so it
  // composes on top of everything else it does, its keyframe the counter of the section's transform at each moment
  const screenIdx = plan.plans.filter((p) => p.kind === 'screen').map((p) => p.index);
  const screenPlans = new Map(plan.plans.filter((p) => p.kind === 'screen').map((p) => [p.index, p]));
  const sectionPlans = { plans: plan.plans.filter((p) => p.index === 0 && p.kind !== 'screen') };
  const screens = screenIdx.map((index) => {
    const still = { translate: '0px 0px', scale: '1', rotate: '0deg' };
    const anim = els[index].animate([still, still], { duration: 1, fill: 'both', composite: 'add' });
    anim.pause();
    return { index, anim };
  });
  // what the counter reads: the section's plans and the screen elements' own, sampled as Chrome plays them (agreement tests)
  const screenOwn = { plans: plan.plans.filter((p) => p.kind !== 'screen' && (p.index === 0 || screenIdx.includes(p.index))) };
  const screenOpts = { box: boxOf, path: (i: number, target: string, anchor: 'center' | 'tip') => pathOffset(els[i], els[0], target, anchor) };
  const placeScreens = (t: number, rest: ReadonlySet<Element> | undefined) => {
    if (!screens.length) return;
    const restIdx = new Set<number>();
    if (rest) els.forEach((el, i) => rest.has(el) && restIdx.add(i));
    const v = sampleScene(screenOwn, els.length, t - start, restIdx, screenOpts);
    const frame = boxOf(0);
    for (const { index, anim } of screens) {
      const b = boxOf(index);
      const sp = screenPlans.get(index);
      const sec = sp && (sp.pin || sp.anchor != null) ? viewSection(v[0], (at) => sampleScene(sectionPlans, 1, at, undefined, screenOpts)[0], sp, t - start) : v[0];
      const c = frame && b ? screenCounter(sec, v[index], frame, b, sp?.depth ?? 0) : { x: 0, y: 0, scale: 1, rotate: 0 };
      const kf = { translate: `${c.x}px ${c.y}px`, scale: c.scaleY != null ? `${c.scale} ${c.scaleY}` : String(c.scale), rotate: `${c.rotate}deg` };
      (anim.effect as KeyframeEffect).setKeyframes([kf, kf]);
      anim.currentTime = 0;
    }
  };
  // a camera travels over a surface larger than the frame: the host paints the section's colour round it (motion-stack.md §11.3)
  const host = plan.plans.some((p) => p.kind === 'camera') || plan.scroll ? (els[0] as HTMLElement).parentElement : null;
  const hostBg = host?.style.backgroundColor ?? '';
  if (host) host.style.backgroundColor = getComputedStyle(els[0]).backgroundColor;
  const visible = plan.visible.map((v) => ({ el: els[v.index], from: v.from, to: v.to }));
  // a GIF is a clip: it starts when its element comes on screen
  const gifs = syncGifs(els, start, (el) => visible.find((v) => v.el === el)?.from ?? 0);
  const written = new Map<Element, string>();
  for (const el of [...counters.map((c) => c.el), ...[...states.keys()].map((i) => els[i])]) written.set(el, el.textContent ?? '');
  return {
    issues: plan.issues,
    visible,
    ready: gifs.ready,
    late: gifs.issues,
    settled: () => gifs.pending(),
    setTime(t, rest, at) {
      gifs.setTime(t);
      for (const { el, anim, kind } of placed) {
        const landed = rest?.has(el) || restOf(el, rest);
        if (landed && (kind === 'in' || kind === 'out')) {
          const timing = anim.effect?.getComputedTiming();
          // landed: after the entrance's end, before the exit's delay
          anim.currentTime = kind === 'in' ? Number(timing?.endTime ?? 0) : 0;
        } else anim.currentTime = at?.(el) ?? t;
      }
      placeScreens(t, rest);
      for (const c of counters) setText(c.el, rest?.has(c.el) ? c.text : countText(c.text, easeProgress(c.easing, (t - c.start) / c.duration)));
      for (const [index, list] of states) {
        const el = els[index];
        const text = textAt(list, t - start);
        if (text != null) setText(el, text);
        else if (!counters.some((c) => c.el === el)) setText(el, written.get(el) ?? '');
      }
      for (const [index, split] of splits) {
        if (!split.caret) continue;
        const c = caretAt(split.plans, t - start, rest?.has(els[index]) ?? false, split.pieces.length);
        moveCaret(split, c);
      }
    },
    pause() {
      for (const { anim } of [...placed, ...screens]) anim.cancel();
      for (const c of counters) setText(c.el, c.text);
      // the text as written (a state change puts its own back on the next setTime); splits and the caret stay
      for (const [el, text] of written) setText(el, text);
    },
    clear() {
      gifs.clear();
      for (const { anim } of [...placed, ...screens]) anim.cancel();
      for (const c of counters) setText(c.el, c.text);
      for (const [el, text] of written) setText(el, text);
      for (const split of splits.values()) split.undo();
      if (host) host.style.backgroundColor = hostBg;
      for (const x of persp) x.el.style.perspective = x.before;
      for (const x of stroked) {
        if (x.length == null) x.el.removeAttribute('pathLength');
        else x.el.setAttribute('pathLength', x.length);
        (x.el as SVGElement).style.strokeDasharray = x.dash;
      }
    },
  };
}

/** A piece span is landed when the element it was split from is. */
function restOf(span: Element, rest: ReadonlySet<Element> | undefined): boolean {
  const host = span.closest('[data-dc-split]');
  return !!host && !!rest?.has(host);
}

/**
 * Split a leaf's text into spans, one per piece, built from core's
 * `splitWords` / `graphemes` so the count is the planner's. The text node the
 * page's renderer owns is kept (emptied), so a later render still finds it; `undo`
 * puts it back unless that renderer has written new text meanwhile.
 * Lines are words grouped by where layout put them.
 */
function splitText(el: HTMLElement, by: SplitBy): Split {
  const node = el.firstChild && el.firstChild.nodeType === Node.TEXT_NODE && el.childNodes.length === 1 ? (el.firstChild as Text) : null;
  const text = node?.nodeValue ?? el.textContent ?? '';
  const doc = el.ownerDocument;
  const added: Node[] = [];
  const pieces: HTMLElement[][] = [];
  const span = (css: string, content: string) => {
    const s = doc.createElement('span');
    s.setAttribute('data-dc-piece', '');
    s.setAttribute('style', css);
    s.textContent = content;
    return s;
  };
  for (const w of splitWords(text)) {
    let n: Node;
    if (w.space) n = doc.createTextNode(w.text);
    else if (by === 'chars') {
      const word = doc.createElement('span');
      word.setAttribute('data-dc-word', '');
      word.setAttribute('style', WORD_CSS);
      for (const g of graphemes(w.text)) {
        const s = span(PIECE_CSS, g);
        word.appendChild(s);
        pieces.push([s]);
      }
      n = word;
    } else {
      const s = span(PIECE_CSS, w.text);
      pieces.push([s]);
      n = s;
    }
    added.push(n);
  }
  if (node) node.nodeValue = '';
  else el.textContent = '';
  for (const n of added) el.appendChild(n);
  el.setAttribute('data-dc-split', '');
  let grouped = pieces;
  if (by === 'lines') {
    const lines: HTMLElement[][] = [];
    let top: number | null = null;
    for (const [s] of pieces) {
      if (top == null || Math.abs(s.offsetTop - top) > 1) {
        lines.push([]);
        top = s.offsetTop;
      }
      lines[lines.length - 1].push(s);
    }
    grouped = lines;
  }
  const split: Split = {
    pieces: grouped,
    plans: [],
    undo() {
      for (const n of added) n.parentNode?.removeChild(n);
      split.caret?.remove();
      el.removeAttribute('data-dc-split');
      if (node) {
        if (node.nodeValue === '') node.nodeValue = text;
      } else el.textContent = text;
    },
  };
  return split;
}

function addCaret(el: HTMLElement): HTMLElement {
  const c = el.ownerDocument.createElement('span');
  c.setAttribute('data-dc-caret', '');
  c.setAttribute('aria-hidden', 'true');
  c.setAttribute('style', CARET_CSS);
  c.style.opacity = '0';
  const bar = el.ownerDocument.createElement('span');
  bar.setAttribute('style', CARET_BAR_CSS);
  c.appendChild(bar);
  el.appendChild(c);
  return c;
}

/**
 * Put the caret after the `at`-th piece (before the first when none shows, and there too when
 * it is off screen, so a frame never depends on the one before) and light it or not.
 */
function moveCaret(split: Split, c: { at: number; on: boolean } | null) {
  const caret = split.caret!;
  caret.style.opacity = c?.on ? '1' : '0';
  const pieces = split.pieces;
  if (!pieces.length) return;
  if (!c || c.at === 0) {
    const first = pieces[0][0];
    if (first.previousSibling !== caret) first.before(caret);
  } else {
    const last = pieces[Math.min(c!.at, pieces.length) - 1];
    const after = last[last.length - 1];
    if (after.nextSibling !== caret) after.after(caret);
  }
}

/** An element's layout box in the scene, transforms left out (offsets ignore them). */
export function layoutBox(el: Element, section: Element): { x: number; y: number; w: number; h: number } | null {
  if (!(section instanceof HTMLElement)) return null;
  if (!(el instanceof HTMLElement)) return foreignBox(el, section);
  const origin = (e: HTMLElement) => {
    let x = 0;
    let y = 0;
    for (let p: HTMLElement | null = e; p; p = p.offsetParent as HTMLElement | null) {
      x += p.offsetLeft + (p === e ? 0 : p.clientLeft);
      y += p.offsetTop + (p === e ? 0 : p.clientTop);
    }
    return { x, y };
  };
  const a = origin(el);
  const s = origin(section);
  return { x: a.x - s.x, y: a.y - s.y, w: el.offsetWidth, h: el.offsetHeight };
}

/**
 * An element with no offsets (an `<svg>` or a shape in one): its nearest HTML ancestor's layout box,
 * plus where its client rect sits in that ancestor's, divided by the scale the transforms on the way
 * put on the ancestor (so a camera already moving reads the same box as one at rest).
 */
function foreignBox(el: Element, section: HTMLElement): { x: number; y: number; w: number; h: number } | null {
  // parentElement is typed HTMLElement but is an SVGElement inside an <svg>
  let up: Element | null = el.parentElement;
  while (up && !(up instanceof HTMLElement)) up = up.parentElement as Element | null;
  const anchor = up;
  if (!anchor) return null;
  const base = anchor === section ? { x: 0, y: 0 } : layoutBox(anchor, section);
  if (!base) return null;
  const a = anchor.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const sx = anchor.offsetWidth && a.width ? a.width / anchor.offsetWidth : 1;
  const sy = anchor.offsetHeight && a.height ? a.height / anchor.offsetHeight : 1;
  return {
    x: base.x + (r.left - a.left) / sx,
    y: base.y + (r.top - a.top) / sy,
    w: r.width / sx,
    h: r.height / sy,
  };
}

/** How far `el`'s anchor (centre, or top-left for `tip`) must move to land on the centre of the element with id `target`. */
export function pathOffset(el: Element, section: Element, target: string, anchor: 'center' | 'tip'): { dx: number; dy: number } | null {
  const t = Array.from(section.querySelectorAll('[id]')).find((e) => e.id === target);
  const a = layoutBox(el, section);
  const b = t ? layoutBox(t, section) : null;
  if (!a || !b) return null;
  const ax = anchor === 'tip' ? a.x : a.x + a.w / 2;
  const ay = anchor === 'tip' ? a.y : a.y + a.h / 2;
  return { dx: b.x + b.w / 2 - ax, dy: b.y + b.h / 2 - ay };
}

/** Change a leaf's text in place: its one text node, so a renderer that owns the node keeps it. */
function setText(el: Element, text: string) {
  const node = el.firstChild;
  if (node && node.nodeType === Node.TEXT_NODE && el.childNodes.length === 1) {
    if (node.nodeValue !== text) node.nodeValue = text;
  } else if (el.textContent !== text) el.textContent = text;
}

/** Appended to a seekable embed: answers `seek` once the embed has drawn that time. */
export const SEEK_BRIDGE = `<script>
addEventListener('message', function (e) {
  var d = e.data;
  if (!d || d.dcMotion !== 'seek') return;
  var done = function () { requestAnimationFrame(function () { parent.postMessage({ dcMotion: 'seeked', n: d.n }, '*'); }); };
  try {
    var r;
    if (typeof window.seek === 'function') r = window.seek(d.t);
    else if (window.__timelines) for (var k in window.__timelines) window.__timelines[k].seek(d.t / 1000);
    Promise.resolve(r).then(done, done);
  } catch (err) { done(); }
});
parent.postMessage({ dcMotion: 'embed-ready' }, '*');
</script>`;
