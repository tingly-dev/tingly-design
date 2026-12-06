import type { NoteEntry, PageUnit } from '@dc/core';

/**
 * The in-app clipboard: an element's HTML, canvas items, or a whole page, mirrored to the system
 * clipboard as text. A page is kept in `sessionStorage` too: opening another project reloads the
 * page, and the point of copying a page is pasting it into another kind.
 */

export type Clip =
  | { kind: 'el'; html: string }
  | { kind: 'els'; htmls: string[] }
  | { kind: 'items'; items: NoteEntry[] }
  /** a page copied from another kind (or this one), ready to paste as a new page/scene/artboard */
  | { kind: 'page'; unit: PageUnit; project: string };

const PAGE_KEY = 'dc.pageClip';

function readPage(): Clip | null {
  try {
    const raw = sessionStorage.getItem(PAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { unit?: PageUnit; project?: string };
    return v?.unit && v.project ? { kind: 'page', unit: v.unit, project: v.project } : null;
  } catch {
    return null;
  }
}

let clip: Clip | null = readPage();

export function setClip(c: Clip): void {
  clip = c;
  try {
    if (c.kind === 'page') sessionStorage.setItem(PAGE_KEY, JSON.stringify({ unit: c.unit, project: c.project }));
    else sessionStorage.removeItem(PAGE_KEY);
  } catch {
    // private mode: the in-app clipboard still works until the page reloads
  }
  try {
    navigator.clipboard?.writeText(clipText()).catch(() => {});
  } catch {
    // clipboard permission is optional: the in-app clipboard still works
  }
}

export function getClip(): Clip | null {
  return clip ?? (clip = readPage());
}

/** The text the in-app clipboard put on the system clipboard: pasting it back is a paste, not an import. */
export function clipText(): string {
  if (!clip) return '';
  if (clip.kind === 'el') return clip.html;
  if (clip.kind === 'els') return clip.htmls.join('\n');
  if (clip.kind === 'page') return `${clip.unit.kind} page ${clip.unit.id} (from ${clip.project})`;
  return JSON.stringify(clip.items, null, 2);
}
