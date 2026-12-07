/**
 * Page-level copy and paste across kinds (.design/cross-kind-pages.md).
 *
 * A selected slide, motion scene or canvas artboard is copied whole (its
 * source, size and faces) with the name of the project it came from. Pasting
 * into an open project converts it for that kind (through core's
 * `convertPage`), copies the files it references, and adds it as one new
 * page/scene/artboard. Same-kind pasting is a copy under a new id.
 */
import {
  convertPage,
  deckSize,
  nextBoardPosition,
  primaryFormat,
  sceneFile,
  sceneIdOf,
  slideFile,
  slideIdOf,
  uniquePageId,
  type PageKind,
  type PageUnit,
} from '@dc/core';
import { api } from './api';
import { getClip, setClip } from './clipboard';
import { t } from './i18n';
import { canvasOf, deckOf, display, toast, useStore } from './store';
import { edit, editCanvas, editDeck } from './editEngine';
import { removeFileNow } from './editEngine';
import { editMotion, motionOf } from './components/motion/motion';

const PAGE_KINDS = new Set<string>(['design', 'slides', 'motion']);

const KIND_TITLE: Record<PageKind, 'crossKind.kind.design' | 'crossKind.kind.slides' | 'crossKind.kind.motion'> = {
  design: 'crossKind.kind.design',
  slides: 'crossKind.kind.slides',
  motion: 'crossKind.kind.motion',
};

function sceneIds(): string[] {
  const s = useStore.getState();
  const out = motionOf(s).order.slice();
  for (const f of Object.keys(s.files)) {
    const id = sceneIdOf(f);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

function pageUnitFor(s: ReturnType<typeof useStore.getState>, wanted?: string): PageUnit | null {
  if (!s.project || !s.kind || !PAGE_KINDS.has(s.kind)) return null;
  const file = s.selection?.kind === 'board' ? s.selection.file : null;
  if (s.kind === 'slides') {
    const id = wanted || (file && slideIdOf(file)) || s.slide;
    if (!id) return null;
    const source = display(s, slideFile(id));
    if (source === undefined) return null;
    const deck = deckOf(s);
    return { kind: 'slides', id, source, size: deckSize(deck), faces: deck.faces, title: deck.title };
  }
  if (s.kind === 'motion') {
    const id = wanted || (file && sceneIdOf(file)) || s.motionView?.scene;
    if (!id) return null;
    const source = display(s, sceneFile(id));
    if (source === undefined) return null;
    const m = motionOf(s);
    return { kind: 'motion', id, source, size: m.formats[primaryFormat(m)]?.size ?? [1920, 1080], faces: m.faces, title: m.title };
  }
  const target = wanted || file;
  if (!target) return null;
  const entry = canvasOf(s).boards[target];
  const source = display(s, target);
  if (!entry || source === undefined) return null;
  return { kind: 'design', id: target, source, size: [entry.w, entry.h], title: entry.title };
}

/** Copy the selected page, scene or artboard. Returns false when the selection is not one. */
export function copyPage(): boolean {
  const s = useStore.getState();
  const unit = pageUnitFor(s);
  if (!unit || !s.project) return false;
  setClip({ kind: 'page', unit, project: s.project });
  toast(t('crossKind.copyDone'));
  return true;
}

/** Copy one named page/scene/artboard of the open project (a list row's menu, where the selection may be another one). */
export function copyPageById(id: string): boolean {
  const s = useStore.getState();
  const unit = pageUnitFor(s, id);
  if (!unit || !s.project) return false;
  setClip({ kind: 'page', unit, project: s.project });
  toast(t('crossKind.copyDone'));
  return true;
}

/** A pasted slide: the file lands, then the index carries it with a batch undo that removes both. */
async function addSlide(source: string, id: string): Promise<void> {
  const s = useStore.getState();
  if (!s.project) return;
  const at = s.slide;
  try {
    await api.put(s.project, slideFile(id), { content: source, baseVersion: null, actor: 'human', summary: t('slides.journal.slideCreated') });
  } catch (e) {
    await removeFileNow(id).catch(() => {});
    throw e;
  }
  try {
    editDeck((d) => {
      const order = d.order.filter((x) => x !== id);
      const at2 = at ? order.indexOf(at) + 1 : order.length;
      order.splice(at2 > 0 ? at2 : order.length, 0, id);
      d.order = order;
      if (!d.cover) d.cover = id;
    }, t('slides.journal.slideAdded', { id }), true, { ids: [id], sources: { [id]: source } });
  } catch (e) {
    await removeFileNow(id).catch(() => {});
    throw e;
  }
  useStore.setState({ slide: id, selection: { kind: 'board', file: slideFile(id) } });
  const url = new URL(location.href);
  url.searchParams.set('s', id);
  history.replaceState(history.state, '', url);
}

function addScene(source: string, id: string): void {
  const s = useStore.getState();
  const order = motionOf(s).order.slice();
  edit(sceneFile(id), () => source, { actor: 'human', summary: t('motion.journal.sceneCreated'), undoable: false });
  editMotion((raw) => {
    const cur = Array.isArray(raw.order) ? (raw.order as string[]) : [];
    const at = s.motionView?.scene ? cur.indexOf(s.motionView.scene) + 1 : cur.length;
    const next = cur.filter((x) => x !== id);
    next.splice(at > 0 ? at : next.length, 0, id);
    raw.order = next;
  }, t('motion.journal.sceneAdded', { id }));
  useStore.setState({
    selection: { kind: 'board', file: sceneFile(id) },
    motionView: s.motionView ? { ...s.motionView, scene: id, at: 0, landed: false } : s.motionView,
  });
}

function addBoard(source: string, id: string, size: [number, number], title: string, note?: string): void {
  const s = useStore.getState();
  const canvas = canvasOf(s);
  const page = s.page || canvas.pages[0]?.id;
  const here = {
    ...canvas,
    boards: Object.fromEntries(Object.entries(canvas.boards).filter(([, b]) => !page || !canvas.pages.length || (b.page ?? canvas.pages[0]?.id) === page)),
  };
  const pos = nextBoardPosition(here, size[0]);
  edit(id, () => source, { actor: 'human', summary: 'artboard created', undoable: false });
  editCanvas((c) => {
    c.boards[id] = { ...pos, w: size[0], h: size[1], title, ...(s.page ? { page: s.page } : {}) };
    c.order.push(id);
    if (note) {
      let n = 1;
      while (c.notes[`n${n}`]) n++;
      c.notes[`n${n}`] = { x: pos.x + size[0] + 80, y: pos.y, text: note, ...(s.page ? { page: s.page } : {}) };
    }
  }, `artboard ${id} added`);
  useStore.setState({ selection: { kind: 'board', file: id } });
}

/** Paste a copied page into the open project, converting it for this kind. */
export async function pastePage(): Promise<boolean> {
  const clip = getClip();
  if (clip?.kind !== 'page') return false;
  const s = useStore.getState();
  if (!s.project || !s.kind || !PAGE_KINDS.has(s.kind)) return false;
  const target = s.kind as PageKind;
  const taken =
    target === 'slides' ? slideIdsOf(s) : target === 'motion' ? sceneIds() : Object.keys(canvasOf(s).boards);
  const id = uniquePageId(target, clip.unit.id, taken);
  const size: [number, number] | undefined =
    target === 'slides' ? deckSize(deckOf(s)) : target === 'motion' ? motionOf(s).formats[primaryFormat(motionOf(s))]?.size : undefined;

  let page: ReturnType<typeof convertPage>;
  try {
    page = convertPage(clip.unit, { to: target, id, ...(size ? { size } : {}) });
  } catch (e) {
    toast((e as Error).message || t('crossKind.pasteFailed'), 'error');
    return true;
  }

  if (clip.project !== s.project && page.assets.length) {
    try {
      await api.copyAssets(s.project, clip.project, page.assets);
    } catch (e) {
      toast(`${t('crossKind.pasteFailed')} ${(e as Error).message ?? ''}`.trim(), 'error');
      return true;
    }
  }

  if (target === 'slides') await addSlide(page.source, id);
  else if (target === 'motion') addScene(page.source, id);
  else addBoard(page.source, id, page.size, page.title, page.note);
  toast(page.losses.length ? t('crossKind.pasteLossy', { kind: t(KIND_TITLE[target]), count: page.losses.length }) : t('crossKind.pasteDone', { kind: t(KIND_TITLE[target]) }));
  return true;
}

function slideIdsOf(s: ReturnType<typeof useStore.getState>): string[] {
  const ids = s.slide ? [s.slide] : [];
  for (const f of Object.keys(s.files)) {
    const id = slideIdOf(f);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}
