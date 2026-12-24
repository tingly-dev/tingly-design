/**
 * Scroll as the clock (`.design/scroll-long-page.md`): a motion scene whose layout is taller than
 * its frame, read by scrolling it. The scene says `data-scroll="<world> <view> <pps>"` on its
 * section (the whole layout's height, the frame's height, how many px of scroll make one second),
 * so a scene's time is the scroll position and everything the motion stack already says (`data-in`,
 * `data-keys`, `data-depth`, `data-screen`, `data-beats`) plays unchanged, forwards and backwards.
 * The camera is one section move (`scrollAt`); what the scroll adds is a pin over a span of it
 * (`data-pin`) and an anchor for parallax layers (a layer sits in its own place when the scroll is
 * where the layer is, not at the top of the page). Pure: no layout, no DOM.
 */
import { parseTime } from './motionTime';

export interface ScrollSpec {
  /** The layout's height, px. */
  world: number;
  /** The frame's height (what one screen shows), px. */
  view: number;
  /** Scroll px per second of scene time. */
  pps: number;
}

export const MIN_PPS = 20;
export const MAX_PPS = 4000;

const px = (v: string): number | null => (/^\d+(?:\.\d+)?(?:px)?$/.test(v) ? parseFloat(v) : null);

/** `7200px 900px 200`: world height, frame height, scroll px per second. */
export function parseScroll(v: string | undefined): ScrollSpec | { error: string } | null {
  if (v == null) return null;
  const t = v.trim().split(/\s+/).filter(Boolean);
  if (t.length !== 3) return { error: 'says three values: the layout height, the frame height and the scroll px per second, as "7200px 900px 200"' };
  const [world, view, pps] = [px(t[0]), px(t[1]), px(t[2].replace(/px(\/s)?$/, ''))];
  if (world == null || view == null || pps == null) return { error: `"${v.trim()}" is not "7200px 900px 200"` };
  if (view <= 0 || world <= view) return { error: 'the layout must be taller than the frame' };
  if (pps < MIN_PPS || pps > MAX_PPS) return { error: `${pps} px/s is outside ${MIN_PPS} to ${MAX_PPS}` };
  return { world, view, pps };
}

export function formatScroll(s: ScrollSpec): string {
  return `${s.world}px ${s.view}px ${s.pps}`;
}

/** How far the layout travels, px. */
export function scrollSpan(s: ScrollSpec): number {
  return s.world - s.view;
}

/** The scene's length: from the top to the end of the layout, ms. */
export function scrollDurationMs(s: ScrollSpec): number {
  return Math.round((scrollSpan(s) / s.pps) * 1000);
}

/** Scroll position (px from the top) at scene time `t` (ms), held at both ends. */
export function scrollAt(s: ScrollSpec, t: number): number {
  return Math.min(scrollSpan(s), Math.max(0, (t / 1000) * s.pps));
}

/** Scene time (ms) at which a scroll position (px) is reached. */
export function timeAtScroll(s: ScrollSpec, y: number): number {
  return Math.round((y / s.pps) * 1000);
}

export interface Pin {
  from: number;
  to: number;
}

/** `data-pin="@features @numbers"` (references already ms by then) or `"5s 15s"`: the span of scene time an element stays on screen. */
export function parsePin(v: string | undefined): Pin | { error: string } | null {
  if (v == null) return null;
  const t = v.trim().split(/\s+/).filter(Boolean).map((x) => parseTime(x.replace(/^@/, '')));
  if (t.length !== 2 || t.some((x) => x == null)) return { error: 'needs two times, from and to, as "5s 15s" or "@features @numbers"' };
  const [from, to] = t as number[];
  if (to <= from) return { error: 'ends before it starts' };
  return { from, to };
}

/** Where a parallax layer meets the page: when the scroll has brought the layer's top to the middle of the frame. */
export function anchorMs(s: ScrollSpec, top: number): number {
  return timeAtScroll(s, Math.max(0, Math.min(scrollSpan(s), top - s.view / 2)));
}

/**
 * The section as a screen element sees it: a pin freezes the scroll it counters at its span (the
 * element rides with the world before it and after it, holds still on screen between); a layer
 * with an anchor counters only the scroll since its anchor. `secAt` samples the section at any
 * time. Plans with neither read the section as it is.
 */
export function viewSection<V extends { y: number }>(section: V, secAt: (t: number) => V, plan: { pin?: Pin; anchor?: number }, t: number): V {
  if (plan.pin) {
    const y0 = secAt(plan.pin.from).y;
    return { ...section, y: secAt(Math.min(plan.pin.to, Math.max(plan.pin.from, t))).y - y0 };
  }
  if (plan.anchor != null) return { ...section, y: section.y - secAt(plan.anchor).y };
  return section;
}
