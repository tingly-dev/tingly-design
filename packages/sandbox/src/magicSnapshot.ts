/**
 * What a magic move reads of an element in the page (core motionMagic.ts): shared by the
 * player, which plans its magic moves from it, and the vector capture, which hands the
 * same snapshots to the Lottie and SVG writers so they plan the same moves.
 */
import { alignOf, fillOf, planMagic, planScene, type AnimPlan, type MagicElement, type MagicPlan, type MagicSnapshot, type SceneWindow } from '@dc/core';
import { layoutBox, pathOffset } from './sceneAnim';

/** What a magic move reads of an element: its layout box in scene px (centre as drawn), and its look as computed. */
export function snapshot(el: Element, sectionRect: DOMRect, k: number): MagicSnapshot {
  const r = el.getBoundingClientRect();
  const cx = (r.left + r.width / 2 - sectionRect.left) / k;
  const cy = (r.top + r.height / 2 - sectionRect.top) / k;
  const html = el instanceof HTMLElement;
  const w = html ? el.offsetWidth : r.width / k;
  const h = html ? el.offsetHeight : r.height / k;
  const cs = getComputedStyle(el);
  let rotate = parseFloat(cs.rotate) || 0;
  const m = /^matrix\(([^)]*)\)$/.exec(cs.transform);
  if (m) {
    const [a, b] = m[1].split(',').map(Number);
    rotate += (Math.atan2(b, a) * 180) / Math.PI;
  }
  const text = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
  return {
    box: { x: cx - w / 2, y: cy - h / 2, w, h },
    opacity: Number(cs.opacity),
    rotate,
    color: cs.color,
    background: cs.backgroundColor,
    radius: parseFloat(cs.borderTopLeftRadius) || 0,
    fontSize: parseFloat(cs.fontSize) || undefined,
    ...(text ? { text, align: alignOf(cs.textAlign) } : {}),
  };
}

/** A scene on the page as a magic move reads it. */
export interface MagicHost {
  win: Pick<SceneWindow, 'id' | 'start' | 'duration' | 'transition'>;
  /** The section, then its descendants in source order (the list the plans index). */
  els: Element[];
  /** The element list as read before any text was split (the one the planner and the vector capture read). */
  elements: MagicElement[];
}

/**
 * Plan the magic moves between each scene and the next (`jobs`, in timeline
 * order) the way core's `motionModelOf` does: snapshots measured in the page
 * (call with every animation set aside, so they are the elements as written), and
 * each scene's own plans, with the path offsets and layout boxes measured here, sampled at the
 * transition's start and end so a move starts from what keys, states and paths
 * left on screen. A scene that arrives by a magic move keeps those plans in its own.
 */
export function planMagicMoves(jobs: (readonly [MagicHost, MagicHost])[], width: number): { a: MagicHost; b: MagicHost; plan: MagicPlan }[] {
  const arrived = new Map<MagicHost, AnimPlan[]>();
  const measure = (h: MagicHost) => {
    const section = h.els[0] as HTMLElement;
    const sr = section.getBoundingClientRect();
    const k = sr.width / (section.offsetWidth || width) || 1;
    return (index: number): MagicSnapshot => snapshot(h.els[index], sr, k);
  };
  const sceneOf = (h: MagicHost) => ({
    plan: { plans: [...planScene(h.elements, h.win.duration).plans, ...(arrived.get(h) ?? [])] },
    opts: {
      path: (index: number, target: string, anchor: 'center' | 'tip') => pathOffset(h.els[index], h.els[0], target, anchor),
      // the camera and morphs aim at layout boxes, read here as `animateScene` reads them
      box: (index: number) => (h.els[index] ? layoutBox(h.els[index], h.els[0]) : null),
    },
  });
  return jobs.map(([a, b]) => {
    const mOut = measure(a);
    const mIn = measure(b);
    const plan = planMagic(a.elements, b.elements, a.win.duration, a.win.transition, (scene, index) => (scene === 'out' ? mOut : mIn)(index), { out: sceneOf(a), in: sceneOf(b) });
    arrived.set(b, [...(arrived.get(b) ?? []), ...plan.in]);
    return { a, b, plan };
  });
}

/** The planned magic moves as paused Web Animations on the scenes' elements, on the timeline's clock. */
export function playMagicMoves(planned: { a: MagicHost; b: MagicHost; plan: MagicPlan }[]): Animation[] {
  const out: Animation[] = [];
  for (const { a, b, plan } of planned) {
    for (const [h, plans] of [
      [a, plan.out],
      [b, plan.in],
    ] as const) {
      for (const p of plans) {
        const anim = h.els[p.index].animate(p.keyframes as Keyframe[], { delay: h.win.start + p.delay, duration: p.duration, easing: p.easing, fill: fillOf(p), composite: p.composite });
        anim.pause();
        out.push(anim);
      }
    }
  }
  return out;
}
