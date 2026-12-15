/**
 * Picture slots: a box in an artboard that stands where a real photo or logo goes
 * (`<div data-picture-slot style="width:100%;aspect-ratio:4/3;…">Team photo</div>`), and that a picture
 * dropped on it fills. Same attribute as the original editor, so a canvas carries slots both ways.
 * The fill keeps the box and its inline style (its place and size) and puts the picture in it in place
 * of the label; `data-picture-slot` stays, so the next picture dropped there replaces this one. Pure:
 * the runtime finds the slot under the pointer, the editor writes what this returns. See
 * .design/picture-slots.md.
 */
import { attr, parseDc, type DcDoc, type DcElement } from './parse';

export const PICTURE_SLOT = 'data-picture-slot';

/** Why a slot cannot take a picture: a list row, an imported component, a lock, or not a plain box. */
export type SlotRefusal = 'not-slot' | 'not-box' | 'in-loop' | 'in-import' | 'locked';

const LOCKS = ['data-lock', 'data-locked'];

/** Whether the element at `tid` is a slot a dropped picture may fill, or why not. */
export function slotRefusal(doc: DcDoc, tid: number): SlotRefusal | null {
  const el = doc.elements[tid];
  if (!el || attr(el, PICTURE_SLOT) === undefined) return 'not-slot';
  if (!/^(div|span)$/i.test(el.tag)) return 'not-box';
  for (let p: DcElement | null = el; p; p = p.parent) {
    if (p !== el && /^sc-for$/i.test(p.tag)) return 'in-loop';
    if (/^dc-import$/i.test(p.tag)) return 'in-import';
    if (LOCKS.some((l) => attr(p!, l) !== undefined)) return 'locked';
  }
  return null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/**
 * Fill the slot at `tid` with a picture: its label and anything else inside give way to one `<img>`
 * that covers the box (`data-picture-slot="contain"`: shown whole, for a logo or a screenshot).
 * Returns the new source, or null when the element is no slot that may take one.
 */
export function fillPictureSlot(source: string, tid: number, src: string, alt = ''): string | null {
  const doc = parseDc(source);
  if (slotRefusal(doc, tid)) return null;
  const el = doc.elements[tid];
  if (!el.inner) return null;
  const fit = attr(el, PICTURE_SLOT) === 'contain' ? 'contain' : 'cover';
  const img = `<img src="${esc(src)}" alt="${esc(alt)}" style="display:block;width:100%;height:100%;object-fit:${fit}">`;
  return source.slice(0, el.inner.start) + img + source.slice(el.inner.end);
}

/** Every slot in an artboard, for the checker and the outline: the tid and its label. */
export function pictureSlots(doc: DcDoc): { tid: number; label: string; refusal: SlotRefusal | null }[] {
  return doc.elements
    .filter((el) => attr(el, PICTURE_SLOT) !== undefined)
    .map((el) => ({ tid: el.tid, label: doc.source.slice(el.inner?.start ?? 0, el.inner?.end ?? 0).replace(/<[^>]*>/g, '').trim(), refusal: slotRefusal(doc, el.tid) }));
}
