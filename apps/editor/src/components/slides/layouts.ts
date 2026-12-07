import {
  applyLayoutToSlide,
  attr,
  deckSize,
  isLayoutId,
  layoutFile,
  layoutFromSlide,
  markSlideForLayout,
  newSlideSource,
  reflowSlide,
  rootElement,
  slideFile,
  slideFromLayout,
  slideLayout,
  starterLayoutSource,
  STARTER_LAYOUTS,
  uniqueSlideId,
  withSlideId,
  type DeckJson,
  type StarterLayout,
} from '@dc/core';
import { askConfirm } from '../ConfirmDialog';
import { deckOf, display, parsed, slideIds, toast, useStore, type State } from '../../store';
import { deleteFile, dropGroup, edit, editDeck, editElement, newUndoGroup } from '../../editEngine';
import { replaceUrl } from '../../host';
import { t } from '../../i18n';
import { goToSlide, renumberSlides } from './slides';

const get = useStore.getState;
const set = useStore.setState;

export interface LayoutEntry {
  id: string;
  name: string;
  /** one of the six starting points, not yet a file of this deck */
  starter: boolean;
}

/** The deck's own layouts, then the starting points it has not used yet. */
export function layoutEntries(deck: DeckJson): LayoutEntry[] {
  const own = Object.entries(deck.layouts ?? {}).map(([id, x]) => ({ id, name: x.name, starter: false }));
  const used = new Set(own.map((x) => x.id));
  const starters = STARTER_LAYOUTS.filter((id) => !used.has(id)).map((id) => {
    const key = starterKey(id);
    return { id, name: key ? t(key) : id, starter: true };
  });
  return [...own, ...starters];
}

/** How many pages each layout has. */
export function layoutUsage(s: State): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of slideIds(s)) {
    const src = display(s, slideFile(id));
    const layout = src ? slideLayout(src) : null;
    if (layout) out[layout] = (out[layout] ?? 0) + 1;
  }
  return out;
}

/** The six starting points' names; the key is a literal so the translation is type-checked. */
type StarterKey =
  | 'slides.layout.starter.cover'
  | 'slides.layout.starter.title-body'
  | 'slides.layout.starter.two-column'
  | 'slides.layout.starter.image-text'
  | 'slides.layout.starter.quote'
  | 'slides.layout.starter.data';

const STARTER_KEY: Record<StarterLayout, StarterKey> = {
  cover: 'slides.layout.starter.cover',
  'title-body': 'slides.layout.starter.title-body',
  'two-column': 'slides.layout.starter.two-column',
  'image-text': 'slides.layout.starter.image-text',
  quote: 'slides.layout.starter.quote',
  data: 'slides.layout.starter.data',
};

function starterKey(id: string): StarterKey | null {
  return (STARTER_LAYOUTS as readonly string[]).includes(id) ? STARTER_KEY[id as StarterLayout] : null;
}

export function layoutName(deck: DeckJson, id: string): string {
  const key = starterKey(id);
  return deck.layouts?.[id]?.name ?? (key ? t(key) : id);
}

/** A layout's source: its file, or a starting point before it has been used. */
export function layoutSourceOf(s: State, id: string): string | undefined {
  return display(s, layoutFile(id)) ?? (STARTER_LAYOUTS.includes(id as StarterLayout) ? starterLayoutSource(id as StarterLayout) : undefined);
}

function pageNumber(s: State, slideId: string): number {
  const i = slideIds(s).indexOf(slideId);
  return i < 0 ? 1 : i + 1;
}

function uniqueLayoutId(deck: DeckJson, stem: string): string {
  const base = stem.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'layout';
  const taken = new Set([...Object.keys(deck.layouts ?? {}), ...STARTER_LAYOUTS]);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** A starting point becomes a file of this deck the first time it is used. */
function ensureLayout(id: string, group: number): string | null {
  if (!isLayoutId(id)) return null;
  const s = get();
  const deck = deckOf(s);
  if (display(s, layoutFile(id)) !== undefined && deck.layouts?.[id]) return id;
  if (!STARTER_LAYOUTS.includes(id as StarterLayout)) return null;
  if (display(s, layoutFile(id)) === undefined) {
    edit(layoutFile(id), () => starterLayoutSource(id as StarterLayout), { actor: 'human', summary: t('slides.journal.layoutAdded', { name: layoutName(deck, id) }), group });
  }
  editDeck(
    (d) => {
      d.layouts ??= {};
      d.layouts[id] = { name: layoutName(deck, id) };
    },
    t('slides.journal.layoutAdded', { name: layoutName(deck, id) }),
    true,
    undefined,
    group,
  );
  return id;
}

/** Open a layout on the stage to change it; every page using it follows each edit in the same undo step. */
export function openLayout(id: string): void {
  set({ layout: id, selection: { kind: 'board', file: layoutFile(id) }, menu: null });
  const url = new URL(location.href);
  url.searchParams.set('l', id);
  url.searchParams.delete('s');
  replaceUrl(url);
}

/** Back to the page (or the first one) that was on the stage. */
export function closeLayout(): void {
  const id = get().slide ?? slideIds(get())[0] ?? null;
  set({ layout: null });
  const url = new URL(location.href);
  url.searchParams.delete('l');
  if (id) goToSlide(id);
  else replaceUrl(url);
}

/** The layout is open: its name, and which pages it has. */
export function useOpenLayout(): { id: string; name: string; used: number } | null {
  const id = useStore((s) => s.layout);
  const name = useStore((s) => (s.layout ? layoutName(deckOf(s), s.layout) : ''));
  const used = useStore((s) => (s.layout ? usageOf(s, s.layout) : 0));
  return id ? { id, name, used } : null;
}

function usageOf(s: State, id: string): number {
  let n = 0;
  for (const sid of slideIds(s)) {
    const src = display(s, slideFile(sid));
    if (src && slideLayout(src) === id) n++;
  }
  return n;
}

/** A new page from a layout (or blank), after `after`, in the deck's order. One undo. */
export function addSlideFromLayout(after: string | null, layoutId: string | null): string {
  const s = get();
  const ids = slideIds(s);
  const id = uniqueSlideId(ids, 'slide-' + (ids.length + 1));
  const group = newUndoGroup();
  let source: string;
  if (!layoutId) {
    source = newSlideSource(id, { size: deckSize(deckOf(s)), title: t('starter.slideTitle'), body: t('starter.slideHint') });
  } else {
    const lid = ensureLayout(layoutId, group);
    if (!lid) {
      dropGroup(group);
      toast(t('slides.layout.missing'), 'error');
      return id;
    }
    const layout = layoutSourceOf(get(), lid);
    if (!layout) {
      dropGroup(group);
      toast(t('slides.layout.missing'), 'error');
      return id;
    }
    source = slideFromLayout(layout, lid, id, { title: t('starter.slideTitle'), subtitle: '', body: t('starter.slideHint'), quote: t('starter.slideTitle') }, ids.length + 1);
  }
  edit(slideFile(id), () => source, { actor: 'human', summary: t('slides.journal.slideCreated'), undoable: false, group });
  editDeck(
    (d) => {
      const order = d.order.filter((x) => ids.includes(x));
      for (const x of ids) if (!order.includes(x)) order.push(x);
      const at = after ? order.indexOf(after) + 1 : order.length;
      order.splice(at > 0 ? at : order.length, 0, id);
      d.order = order;
    },
    t('slides.journal.slideAdded', { id }),
    true,
    { ids: [id], sources: { [id]: source } },
    group,
  );
  renumberSlides(group);
  goToSlide(id);
  return id;
}

/** Rebuild an existing page on `layoutId`, mapping what it has into the layout's slots; nothing is dropped. */
export function applyLayoutToSlideId(slideId: string, layoutId: string): void {
  const s = get();
  const group = newUndoGroup();
  const lid = ensureLayout(layoutId, group);
  const source = lid ? layoutSourceOf(get(), lid) : undefined;
  const slide = display(s, slideFile(slideId));
  if (!lid || !source || slide === undefined) {
    dropGroup(group);
    toast(t('slides.layout.missing'), 'error');
    return;
  }
  const name = layoutName(deckOf(get()), lid);
  const { source: next, plan } = applyLayoutToSlide(source, lid, slide, slideId, pageNumber(s, slideId));
  edit(slideFile(slideId), () => next, { actor: 'human', summary: t('slides.journal.layoutApplied', { name }), group });
  set({ layout: null });
  goToSlide(slideId);
  toast(plan.kept ? t('slides.layout.appliedKept', { name, count: plan.kept }) : t('slides.layout.applied', { name }));
}

/** Save the current page's look as a layout of this deck, and point the page at it. One undo. */
export function saveSlideAsLayout(slideId: string, name: string): string | null {
  const s = get();
  const slide = display(s, slideFile(slideId));
  if (slide === undefined) return null;
  const deck = deckOf(s);
  const id = uniqueLayoutId(deck, name || slideId);
  const layout = layoutFromSlide(slide, id);
  const marked = markSlideForLayout(slide, layout, id);
  const group = newUndoGroup();
  const clean = name.trim().slice(0, 200) || t('slides.layout.untitled');
  edit(layoutFile(id), () => layout, { actor: 'human', summary: t('slides.journal.layoutAdded', { name: clean }), group });
  editDeck(
    (d) => {
      d.layouts ??= {};
      d.layouts[id] = { name: clean };
    },
    t('slides.journal.layoutSaved', { name: clean }),
    true,
    undefined,
    group,
  );
  edit(slideFile(slideId), () => marked, { actor: 'human', summary: t('slides.journal.layoutApplied', { name: clean }), group });
  toast(t('slides.layout.saved', { name: clean }));
  return id;
}

export function renameLayout(id: string, name: string): void {
  const clean = name.trim().slice(0, 200);
  if (!clean) return;
  editDeck((d) => {
    if (d.layouts?.[id]) d.layouts[id].name = clean;
  }, t('slides.journal.layoutRenamed', { name: clean }));
}

export function duplicateLayout(id: string): string | null {
  const s = get();
  const source = display(s, layoutFile(id));
  if (source === undefined) return null;
  const deck = deckOf(s);
  const copy = uniqueLayoutId(deck, `${deck.layouts?.[id]?.name ?? id}-copy`);
  const name = t('slides.layout.copyName', { name: layoutName(deck, id) });
  const group = newUndoGroup();
  edit(layoutFile(copy), () => withSlideId(source, copy), { actor: 'human', summary: t('slides.journal.layoutAdded', { name }), group });
  editDeck(
    (d) => {
      d.layouts ??= {};
      d.layouts[copy] = { name };
    },
    t('slides.journal.layoutAdded', { name }),
    true,
    undefined,
    group,
  );
  return copy;
}

/** Delete a layout; a page using it keeps its content and loses the link. Asked first, since it cannot be undone. */
export async function deleteLayout(id: string): Promise<void> {
  const s = get();
  const name = layoutName(deckOf(s), id);
  const used = slideIds(s).filter((sid) => {
    const src = display(s, slideFile(sid));
    return !!src && slideLayout(src) === id;
  });
  const ask = used.length ? t('slides.layout.deleteUsedAsk', { name, count: used.length }) : t('slides.layout.deleteAsk', { name });
  if (!(await askConfirm(ask, t('slides.layout.delete')))) return;
  const group = newUndoGroup();
  for (const sid of used) {
    const src = display(get(), slideFile(sid));
    const root = src ? rootElement(parsed(src)) : undefined;
    if (root) editElement(slideFile(sid), [{ kind: 'attr', tid: root.tid, name: 'data-layout', value: null }], 'human', group);
  }
  editDeck(
    (d) => {
      delete d.layouts?.[id];
      if (d.defaultLayout === id) delete d.defaultLayout;
    },
    t('slides.journal.layoutRemoved', { name }),
    true,
    undefined,
    group,
  );
  await deleteFile(layoutFile(id));
  // the file cannot come back with Undo: forget the steps that only made sense with it
  dropGroup(group);
  if (get().layout === id) set({ layout: null });
  toast(t('slides.layout.deleted', { name }));
}

export function setDefaultLayout(id: string | null): void {
  editDeck((d) => {
    if (id && d.layouts?.[id]) d.defaultLayout = id;
    else delete d.defaultLayout;
  }, t('slides.journal.layoutDefault', { name: id ? layoutName(deckOf(get()), id) : t('slides.layout.none') }));
}

/** Apply the layout's current skeleton to every page using it (for edits made outside this editor). One undo. */
export function updateSlidesUsingLayout(id: string): void {
  const s = get();
  const source = display(s, layoutFile(id));
  if (source === undefined) return;
  const name = layoutName(deckOf(s), id);
  const group = newUndoGroup();
  let changed = 0;
  slideIds(s).forEach((sid, i) => {
    const src = display(get(), slideFile(sid));
    if (!src || slideLayout(src) !== id) return;
    const next = reflowSlide(source, id, src, i + 1);
    if (next !== src) {
      edit(slideFile(sid), () => next, { actor: 'human', summary: t('slides.journal.layoutApplied', { name }), group });
      changed++;
    }
  });
  if (!changed) dropGroup(group);
  toast(changed ? t('slides.layout.updated', { name, count: changed }) : t('slides.layout.upToDate', { name }));
}

/**
 * Take a page's layout overrides off and let the layout's look back in.
 * With `tid`, only that element (or the page's own `<section>`).
 */
export function resetSlideToLayout(slideId: string, tid?: number): void {
  const s = get();
  const file = slideFile(slideId);
  const src = display(s, file);
  if (src === undefined) return;
  const layoutId = slideLayout(src);
  if (!layoutId) return;
  const layout = layoutSourceOf(s, layoutId);
  if (!layout) return;
  const doc = parsed(src);
  const root = rootElement(doc);
  if (!root) return;
  const targets = tid === undefined ? undefined : [tid];
  const strip = (source: string): string => {
    const edits = parsed(source).elements
      .filter((el) => (!targets || targets.includes(el.tid) || el.tid === root.tid) && attr(el, 'data-ov') !== undefined)
      .map((el) => ({
        start: el.startTag.start,
        end: el.startTag.end,
        text: source.slice(el.startTag.start, el.startTag.end).replace(/\sdata-ov\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, ''),
      }))
      .sort((a, b) => b.start - a.start);
    let next = source;
    for (const e of edits) next = next.slice(0, e.start) + e.text + next.slice(e.end);
    return next;
  };
  const next = reflowSlide(layout, layoutId, strip(src), pageNumber(s, slideId));
  const name = layoutName(deckOf(s), layoutId);
  edit(file, () => next, { actor: 'human', summary: t('slides.journal.layoutReset', { name }) });
}
