/**
 * What goes wrong on a scrolled page (`.design/scroll-long-page.md`), read without a browser: the layout
 * is the elements' own styles (children of the section placed with left / top / width / height), the
 * moments are `sampleScene` at a regular step, so a pinned heading or a parallax layer is where the page
 * really puts it at each scroll position. Reported, per format (a phone's layout is its own): text that
 * covers other text, an element that runs past the frame's edge, a stretch with nothing to read, a
 * chapter far too long or too short. Warnings: they say where, so the author can look.
 */
import { formatTime, parseTime, planScene, sceneElements, type SceneElement } from './motion';
import { parseScroll, scrollDurationMs } from './motionScroll';
import { sampleScene, type Box } from './motionSample';
import { parseBeats } from './motionVocab';
import type { DcDoc, DcElement } from './parse';
import { parseStyle } from './style';
import type { SlideIssue } from './slides';

const px = (v: string | undefined): number | null => (v != null && /^-?\d+(?:\.\d+)?(?:px)?$/.test(v.trim()) ? parseFloat(v) : null);

/** The words an element shows, a line break as a newline. */
function textOf(el: DcElement): string {
  return el.children.map((c) => (c.kind === 'text' ? c.text : c.kind === 'el' ? (c.tag === 'br' ? '\n' : textOf(c)) : '')).join('');
}

function holdsText(el: DcElement): boolean {
  return el.children.some((c) => (c.kind === 'text' ? !!c.text.trim() : c.kind === 'el' && holdsText(c)));
}

/** A child of the section placed with plain pixel numbers, else null (flow layout cannot be read without a browser). */
function boxOf(attrs: Record<string, string>, text: string): Box | null {
  const d = Object.fromEntries(parseStyle(attrs.style ?? '').map((s) => [s.prop, s.value]));
  if (d.position !== 'absolute') return null;
  const [x, y, w] = [px(d.left), px(d.top), px(d.width)];
  if (x == null || y == null || w == null) return null;
  let h = px(d.height);
  if (h == null) {
    // text with no height of its own: its lines at the font size, a character taken as 0.55 em wide
    const fs = px(d['font-size']) ?? 16;
    const lh = /^[\d.]+$/.test(d['line-height'] ?? '') ? parseFloat(d['line-height']) * fs : (px(d['line-height']) ?? fs * 1.25);
    const pad = px(d.padding) ?? 0;
    const lines = text.split('\n').reduce((n, s) => n + Math.max(1, Math.ceil((s.length * fs * 0.55) / Math.max(1, w - 2 * pad))), 0);
    h = lines * lh + 2 * pad;
  }
  return { x, y, w, h };
}

const MAX_PER_KIND = 5;

export function checkScrollScene(doc: DcDoc, formats: Record<string, { size: [number, number] }>): SlideIssue[] {
  const names = Object.keys(formats);
  const out: SlideIssue[] = [];
  names.forEach((format, formatIndex) => {
    const list = sceneElements(doc, format, names);
    const section = list[0]?.element;
    const spec = parseScroll(section?.attrs['data-scroll']);
    if (!section || !spec || 'error' in spec) return;
    const [W, H] = formats[format].size;
    const where = names.length > 1 ? ` in the ${format} layout` : '';
    const elements: SceneElement[] = list.map((x) => x.element);
    const duration = parseTime(section.attrs['data-duration']) ?? scrollDurationMs(spec);
    const plan = planScene(elements, duration);
    const name = (i: number) => {
      const e = list[i];
      return e.element.attrs.id ? `#${e.element.attrs.id}` : `<${e.el.tag}>`;
    };
    const boxes = list.map((x, i) => (i === 0 ? { x: 0, y: 0, w: W, h: H } : x.element.parent === 0 ? boxOf(x.element.attrs, textOf(x.el)) : null));
    const content = list.map((x, i) => i > 0 && x.element.parent === 0 && !!boxes[i] && holdsText(x.el));
    const tid = (i: number) => list[i].el.tid;

    // an element that runs past the frame's edge (the phone layout left as the desktop one)
    let n = 0;
    list.forEach((x, i) => {
      const b = boxes[i];
      if (!i || !b || !content[i] || n >= MAX_PER_KIND) return;
      if (b.x + b.w > W + 1 || b.x < -1) {
        n++;
        out.push({ tid: tid(i), level: 'warning', message: `${name(i)} runs past the edge of the ${W}px frame${where} (left ${b.x}, width ${b.w}): give this layout its own position, e.g. data-${format}="left:24px;width:${Math.max(120, W - 48)}px"` });
      }
    });

    // sample the page: who is on screen, where, and who covers whom
    const step = Math.max(200, Math.round(duration / 90));
    const seen = new Set<string>();
    let overlaps = 0;
    let emptyFrom: number | null = null;
    const emptyRuns: [number, number][] = [];
    const minRun = ((H / spec.pps) * 1000) | 0;
    for (let t = 0; t <= duration; t += step) {
      const v = sampleScene(plan, elements.length, t, undefined, { box: (i) => boxes[i] });
      const shown: { i: number; r: Box; pinned: boolean }[] = [];
      list.forEach((_, i) => {
        const b = boxes[i];
        if (!i || !b || !content[i] || v[i].opacity < 0.6) return;
        const r = { x: b.x + v[i].x, y: b.y + v[i].y + v[0].y, w: b.w * v[i].scale, h: b.h * (v[i].scaleY ?? v[i].scale) };
        if (r.y + r.h < 0 || r.y > H || r.x + r.w < 0 || r.x > W) return;
        shown.push({ i, r, pinned: plan.plans.some((p) => p.index === i && p.pin) });
      });
      if (!shown.length) emptyFrom ??= t;
      else if (emptyFrom != null) {
        if (t - emptyFrom >= minRun) emptyRuns.push([emptyFrom, t]);
        emptyFrom = null;
      }
      for (let a = 0; a < shown.length; a++)
        for (let c = a + 1; c < shown.length; c++) {
          const [p, q] = [shown[a], shown[c]];
          const w = Math.min(p.r.x + p.r.w, q.r.x + q.r.w) - Math.max(p.r.x, q.r.x);
          const h = Math.min(p.r.y + p.r.h, q.r.y + q.r.h) - Math.max(p.r.y, q.r.y);
          if (w <= 0 || h <= 0) continue;
          if ((w * h) / Math.min(p.r.w * p.r.h, q.r.w * q.r.h) < 0.25) continue;
          const key = `${Math.min(p.i, q.i)}:${Math.max(p.i, q.i)}`;
          if (seen.has(key) || overlaps >= MAX_PER_KIND) continue;
          seen.add(key);
          overlaps++;
          const pin = p.pinned || q.pinned ? ' (one of them is pinned, so they meet as the page scrolls)' : '';
          out.push({ tid: tid(p.i), level: 'warning', message: `${name(p.i)} and ${name(q.i)} cover each other at ${formatTime(t)} (${Math.round((t / 1000) * spec.pps)}px of scroll)${where}${pin}: move one, or let one leave before the other arrives` });
        }
    }
    if (emptyFrom != null && duration - emptyFrom >= minRun) emptyRuns.push([emptyFrom, duration]);
    if (formatIndex === 0)
      for (const [a, b] of emptyRuns.slice(0, 3)) out.push({ tid: section ? list[0].el.tid : null, level: 'warning', message: `nothing is on screen from ${formatTime(a)} to ${formatTime(b)} (${Math.round(((b - a) / 1000) * spec.pps)}px of scroll): fill the stretch or shorten the page` });

    // a chapter's length in screens of scroll
    const beats = parseBeats(section.attrs['data-beats']);
    if (!('error' in beats) && formatIndex === 0)
      beats.forEach((b, i) => {
        const end = i + 1 < beats.length ? beats[i + 1].at : duration;
        const screens = (((end - b.at) / 1000) * spec.pps) / H;
        if (screens > 3) out.push({ tid: list[0].el.tid, level: 'warning', message: `chapter “${b.name}” is ${screens.toFixed(1)} screens of scroll: split it, or give the stretch something that moves` });
        else if (screens < 0.5 && i + 1 < beats.length) out.push({ tid: list[0].el.tid, level: 'warning', message: `chapter “${b.name}” is only ${screens.toFixed(1)} of a screen: it will fly past; give it room or merge it with the next` });
      });
  });
  return out;
}
