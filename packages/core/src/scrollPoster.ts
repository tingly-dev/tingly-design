/**
 * The static long picture of a scrolled page (`.design/scroll-long-page.md` §5.4): the layout as one
 * tall picture, with no scroll, so no pin and no parallax; each element is drawn at the moment it
 * looks its best (the latest moment it is fully shown, before it leaves), which makes entrances landed
 * and keeps the last state of a pinned stage whose pieces take turns. Pure.
 */
import { planScene, type SceneElement } from './motion';
import { sampleScene } from './motionSample';

/** The scene's markup without the words that only make sense while scrolling (`data-scroll…`, `data-pin…`, `data-depth…`), so it can be drawn whole. */
export function posterHtml(html: string): string {
  return html.replace(/\s+data-(?:scroll|pin|depth)(?:-[a-z][a-z0-9]*)?(?:="[^"]*")?/g, '');
}

/** The same for parsed elements. */
export function posterElements(elements: SceneElement[]): SceneElement[] {
  return elements.map((el) => ({ ...el, attrs: Object.fromEntries(Object.entries(el.attrs).filter(([k]) => !/^data-(?:scroll|pin|depth)(?:-[a-z][a-z0-9]*)?$/.test(k))) }));
}

/** For each element (the section first), the scene time (ms) at which the long picture draws it. */
export function posterTimes(written: SceneElement[], duration: number): number[] {
  const elements = posterElements(written);
  const plan = planScene(elements, duration);
  const times = new Set<number>([0, duration]);
  for (const p of plan.plans) {
    times.add(Math.min(duration, p.delay));
    times.add(Math.min(duration, p.delay + p.duration));
    for (const k of p.keyframes) {
      const o = (k as { offset?: number }).offset;
      if (typeof o === 'number') times.add(Math.min(duration, Math.round(p.delay + o * p.duration)));
    }
  }
  const all = new Set(elements.map((_, i) => i));
  const best = elements.map(() => ({ op: -1, t: 0 }));
  for (const t of [...times].sort((a, b) => a - b)) {
    const v = sampleScene(plan, elements.length, t, all);
    v.forEach((x, i) => {
      // the latest moment that is as fully shown as it ever gets
      if (x.opacity >= best[i].op - 0.001) best[i] = { op: Math.max(best[i].op, x.opacity), t };
    });
  }
  return best.map((b) => b.t);
}
