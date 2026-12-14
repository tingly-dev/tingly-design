/**
 * What a magic move reads of an element in the page (core motionMagic.ts): shared by the
 * player, which plans its magic moves from it, and the vector capture, which hands the
 * same snapshots to the Lottie and SVG writers so they plan the same moves.
 */
import { alignOf, type MagicSnapshot } from '@dc/core';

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
