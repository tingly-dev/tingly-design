/**
 * The motion path drawn on the editor stage (`.design/motion-stack.md` §6):
 * for the one selected element, the way its `x` / `y` key tracks and its
 * `data-path` moves carry it through the scene, sampled with the same pure
 * player the checker uses (core `sampleScene`) over the plans `planScene`
 * makes, so the line is exactly what plays. Key dots sit where the element is
 * at each `x` / `y` key and drag (when editable) to write that key; a path's
 * stops are rings on their targets; the playhead is a filled dot.
 */
import { parseKeys, planScene, sampleScene, type AnimPlan, type KeyTrack } from '@dc/core';
import { layoutBox, pathOffset, sceneElementsOf } from '../sceneAnim';

export interface PathDraw {
  /** The element's anchor (its layout centre) in stage px. */
  anchor: { x: number; y: number };
  /** The travelled line in stage px, sampled over the scene. */
  line: { x: number; y: number }[];
  /** One per `x` / `y` key time: where the element is then. */
  keys: { t: number; x: number; y: number }[];
  /** A `data-path` stop: where the element arrives. */
  stops: { x: number; y: number }[];
  /** Where it is at the playhead. */
  now: { x: number; y: number };
}

const SAMPLES = 96;

/** What to draw for `el` in the scene `els` (the section first) at scene time `t`, or null when it has no path. */
export function pathOf(els: Element[], el: Element, duration: number, t: number): PathDraw | null {
  const section = els[0];
  const index = els.indexOf(el);
  if (index <= 0 || !section) return null;
  const plan = planScene(sceneElementsOf(els), duration);
  const moves = (p: AnimPlan) => p.index === index && (p.kind === 'path' || (p.kind === 'keys' && p.keyframes.some((k) => 'translate' in k)));
  if (!plan.plans.some(moves)) return null;
  // the element's own tracks and moves only: an entrance's rise is how it arrives, not where it goes
  const own = { plans: plan.plans.filter((p) => p.index !== index || p.kind === 'keys' || p.kind === 'path') };
  const box = layoutBox(el, section);
  if (!box) return null;
  const anchor = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const opts = { path: (i: number, target: string, a: 'center' | 'tip') => pathOffset(els[i], section, target, a) };
  const at = (ms: number) => {
    const v = sampleScene(own, els.length, ms, undefined, opts)[index];
    return { x: anchor.x + v.x, y: anchor.y + v.y };
  };
  const line = Array.from({ length: SAMPLES + 1 }, (_, i) => at((duration * i) / SAMPLES));
  const tracks = parseKeys(el.getAttribute('data-keys') ?? undefined);
  const times = new Set<number>();
  if (!('error' in tracks)) for (const tr of tracks as KeyTrack[]) if (tr.prop === 'x' || tr.prop === 'y') for (const k of tr.keys) times.add(k.t);
  const keys = [...times].sort((a, b) => a - b).map((kt) => ({ t: kt, ...at(kt) }));
  const stops = plan.plans.filter((p) => p.index === index && p.kind === 'path').flatMap((p) => (p.path?.stops ?? []).map((s) => at(s.delay + s.duration)));
  return { anchor, line, keys, stops, now: at(t) };
}

/** The path as SVG in viewport px: `k` stage px → viewport px, `ox`/`oy` the section's corner, `unit` keeps marks a screen size. */
export function pathSvg(d: PathDraw, k: number, ox: number, oy: number, unit: number, editable: boolean, colour: string): string {
  const X = (x: number) => (ox + x * k).toFixed(1);
  const Y = (y: number) => (oy + y * k).toFixed(1);
  const u = unit;
  const pts = d.line.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ');
  const out: string[] = [
    `<polyline points="${pts}" fill="none" stroke="#fff" stroke-width="${4 * u}" stroke-linejoin="round" opacity=".8"/>`,
    `<polyline points="${pts}" fill="none" stroke="${colour}" stroke-width="${1.5 * u}" stroke-dasharray="${5 * u} ${3 * u}" stroke-linejoin="round"/>`,
  ];
  for (const s of d.stops) out.push(`<circle cx="${X(s.x)}" cy="${Y(s.y)}" r="${6 * u}" fill="none" stroke="${colour}" stroke-width="${1.5 * u}"/>`);
  out.push(`<circle cx="${X(d.now.x)}" cy="${Y(d.now.y)}" r="${3 * u}" fill="${colour}"/>`);
  d.keys.forEach((p, i) => {
    const r = 5 * u;
    out.push(
      `<rect data-dc-pathkey="${i}" x="${(Number(X(p.x)) - r).toFixed(1)}" y="${(Number(Y(p.y)) - r).toFixed(1)}" width="${2 * r}" height="${2 * r}" transform="rotate(45 ${X(p.x)} ${Y(p.y)})" fill="#fff" stroke="${colour}" stroke-width="${1.5 * u}" style="pointer-events:${editable ? 'auto' : 'none'};cursor:${editable ? 'move' : 'default'}"/>`,
    );
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" style="position:fixed;inset:0;overflow:visible">${out.join('')}</svg>`;
}
