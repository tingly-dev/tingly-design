/**
 * Sections and link cards: the two canvas items that stand for something else. A section is a named
 * area drawn behind the artboards it holds, and what lies in it moves, copies and deletes with it; a
 * link card is a 640×112 card that opens another work. Both are `notes` entries, field for field the
 * original editor's, so a canvas carries them both ways. Pure: the editor draws and moves them, the
 * checker and the command line read them. See .design/canvas-sections.md.
 */
import { LINK_CARD, noteBox, type CanvasJson, type LinkCardKind, type NoteEntry } from './canvas';

export const LINK_KINDS: LinkCardKind[] = ['slides', 'motion', 'doc', 'design', 'dashboard', 'whiteboard'];

/** Room a new section leaves round what it holds, and above it for its name. */
export const SECTION_PAD = 80;
export const SECTION_NAME_ROOM = 120;
/** The original's bounds on a section's sides. */
export const SECTION_MIN = 40;
export const SECTION_MAX = 200000;

export const isSection = (n: NoteEntry | undefined): boolean => n?.kind === 'section';
export const isLinkCard = (n: NoteEntry | undefined): boolean => n?.kind === 'link';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The page an entry is on: none means the first page. */
function pageOf(c: CanvasJson, page: string | undefined): string {
  return page || c.pages[0]?.id || '';
}

function overlap(a: Box, b: Box): { w: number; h: number } {
  return { w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) };
}

/**
 * Whether a box lies in a section: half its width and half its height inside, but never a box the
 * section would fit inside (a big frame does not belong to a small section drawn on it).
 */
function holds(section: Box, box: Box): boolean {
  if (box.w >= section.w && box.h >= section.h) return false;
  // half along each axis; a line has no height (or width) and counts when it lies in that range
  const axis = (a0: number, aw: number, b0: number, bw: number) => {
    if (bw <= 0) return b0 >= a0 && b0 <= a0 + aw;
    const o = Math.min(a0 + aw, b0 + bw) - Math.max(a0, b0);
    return o > 0 && o * 2 >= bw;
  };
  return axis(section.x, section.w, box.x, box.w) && axis(section.y, section.h, box.y, box.h);
}

const whollyIn = (outer: Box, inner: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h && (inner.w < outer.w || inner.h < outer.h);

export interface SectionMembers {
  boards: string[];
  notes: string[];
}

/**
 * What lies in a section on its page: artboards and items by the half rule, other sections only when
 * wholly inside. Hidden entries count (they move with it too); locked ones are left where they are,
 * as the original's index rule says ("move each unlocked entry inside it").
 */
export function sectionMembers(c: CanvasJson, id: string, opts: { includeLocked?: boolean } = {}): SectionMembers {
  const s = c.notes[id];
  const out: SectionMembers = { boards: [], notes: [] };
  if (!s || !isSection(s)) return out;
  const box = noteBox(s);
  const page = pageOf(c, s.page);
  for (const [f, b] of Object.entries(c.boards)) {
    if (pageOf(c, b.page) !== page || (b.locked && !opts.includeLocked)) continue;
    if (holds(box, b)) out.boards.push(f);
  }
  for (const [nid, n] of Object.entries(c.notes)) {
    if (nid === id || pageOf(c, n.page) !== page || (n.locked && !opts.includeLocked)) continue;
    const nb = noteBox(n);
    if (isSection(n) ? whollyIn(box, nb) : holds(box, nb)) out.notes.push(nid);
  }
  return out;
}

/** Move a section by dx, dy and everything unlocked in it, in place: the one write a drag commits. */
export function moveSection(c: CanvasJson, id: string, dx: number, dy: number, members = sectionMembers(c, id)): void {
  const s = c.notes[id];
  if (!s || (!dx && !dy)) return;
  s.x += dx;
  s.y += dy;
  for (const f of members.boards) {
    const b = c.boards[f];
    if (b) Object.assign(b, { x: b.x + dx, y: b.y + dy });
  }
  for (const nid of members.notes) {
    const n = c.notes[nid];
    if (!n) continue;
    n.x += dx;
    n.y += dy;
    if (typeof n.x2 === 'number') n.x2 += dx;
    if (typeof n.y2 === 'number') n.y2 += dy;
  }
}

/** A section round some boxes: `SECTION_PAD` on every side, as one the person or Claude draws. */
export function sectionAround(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0 - SECTION_PAD, y: y0 - SECTION_PAD, w: x1 - x0 + SECTION_PAD * 2, h: y1 - y0 + SECTION_PAD * 2 };
}

export type LinkCardTarget = { type: 'project'; name: string } | { type: 'url'; url: string };

/**
 * Where a link card goes. Ours point at a project of this editor by `?p=<name>` (a relative address,
 * so it holds under any base path and host); a card from the original keeps its claude.ai address.
 * Anything else (javascript:, data:, a bare path) opens nothing.
 */
export function linkTarget(href: string | undefined): LinkCardTarget | null {
  if (!href) return null;
  const p = /^\?p=([^&#]+)/.exec(href.trim());
  if (p) {
    try {
      const name = decodeURIComponent(p[1]);
      return name ? { type: 'project', name } : null;
    } catch {
      return null;
    }
  }
  try {
    const u = new URL(href.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? { type: 'url', url: u.href } : null;
  } catch {
    return null;
  }
}

export const projectHref = (name: string): string => `?p=${encodeURIComponent(name)}`;

/**
 * Where a link card for a work made from some artboards goes: 120 px under the first of them, left
 * edges level; if something stands there, down that column to the first bare ground. Never to the right
 * of the rightmost artboard (that is where the next artboard goes) and never over anything.
 */
export function linkCardSpot(c: CanvasJson, under: string[], page?: string): { x: number; y: number } {
  const pg = pageOf(c, page);
  const onPage = (p: string | undefined) => pageOf(c, p) === pg;
  const from = under.map((f) => c.boards[f]).filter(Boolean);
  const base = from.length ? from.reduce((a, b) => (b.y + b.h > a.y + a.h ? b : a)) : undefined;
  const x = from.length ? Math.min(...from.map((b) => b.x)) : 0;
  const taken: Box[] = [
    ...Object.values(c.boards).filter((b) => onPage(b.page) && !b.hidden),
    ...Object.values(c.notes).filter((n) => onPage(n.page) && !n.hidden && !isSection(n)).map((n) => noteBox(n)),
  ];
  let y = base ? base.y + base.h + 120 : 0;
  // the card keeps 40 px clear round it, and an artboard's name strip (32 px over it) counts as taken
  const blockers = (yy: number) => {
    const area = { x: x - 40, y: yy - 40, w: LINK_CARD.w + 80, h: LINK_CARD.h + 80 };
    return taken.filter((t) => {
      const o = overlap(area, { x: t.x, y: t.y - 32, w: t.w, h: t.h + 32 });
      return o.w > 0 && o.h > 0;
    });
  };
  for (let i = 0; i < 200; i++) {
    const hit = blockers(y);
    if (!hit.length) break;
    y = Math.max(...hit.map((t) => t.y + t.h)) + 120;
  }
  return { x, y };
}
