import { adaptSize, deckSize, DECK_FILE, slideFile } from '@dc/core';
import type { PptxDiagnostic } from '@dc/core';
import { api, type PptxAppendPlan } from '../../api';
import { legacyBackend } from '../../sdk/runtime';
import { removeFileNow, savedUpTo } from '../../editEngine';
import { t } from '../../i18n';
import { deckOf, useStore } from '../../store';
import { editDeck } from '../../editEngine';

// Keep bytes as bytes locally; only the legacy HTTP plan uses base64.
type AppendPlan = Omit<PptxAppendPlan, 'files'> & { files: Record<string, string | Uint8Array> };

async function localPlan(bytes: Uint8Array, name: string): Promise<AppendPlan> {
  const { importPptx } = await import('@dc/core/pptx');
  const id = 'pptx-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  const result = importPptx(bytes, { id, title: name.replace(/\.[^.]+$/, '') || 'deck' });
  if (!result.ok) throw new Error(t('slides.append.refused', { name, count: result.diagnostics.length }));
  const decoder = new TextDecoder();
  return {
    ok: true, id, size: result.report.size, diagnostics: result.diagnostics,
    slides: result.report.slides.map(({ id }) => ({ id, source: decoder.decode(result.files[slideFile(id)]) })),
    files: Object.fromEntries(Object.entries(result.files).filter(([path]) => path.startsWith(`uploads/${id}/`))),
  };
}

/** Appending a PowerPoint to the deck that is open: convert first (nothing written),
 * then this transaction brings the batch in — uploads first (invisible), the deck order
 * second (so every page appears in its place as its file lands), then the page files, and
 * one undo that removes exactly this batch. A failure rolls the batch back. */
export async function appendPptx(name: string, bytes: Uint8Array): Promise<string> {
  const project = useStore.getState().project;
  if (!project) throw new Error(t('slides.append.failed', { name }));
  let plan: AppendPlan;
  try {
    plan = legacyBackend() ? await api.pptxSlides(project, bytes, name) : await localPlan(bytes, name);
  } catch (error) {
    const diagnostics = (error as { body?: { diagnostics?: PptxDiagnostic[] } }).body?.diagnostics;
    if (diagnostics) throw new Error(t('slides.append.refused', { name, count: diagnostics.length }));
    throw error;
  }
  const size = deckSize(deckOf(useStore.getState()));
  const sources: Record<string, string> = {};
  for (const slide of plan.slides) {
    // content follows the deck's page shape, the way a deck resize scales its slides
    sources[slide.id] = plan.size[0] === size[0] && plan.size[1] === size[1] ? slide.source : adaptSize(slide.source, plan.size, size, { root: false });
  }
  const ids = plan.slides.map((s) => s.id);
  // media and provenance are invisible files: they land first, and an abort leaves only orphans
  for (const [path, data] of Object.entries(plan.files)) await api.keepUpload(project, path, typeof data === 'string' ? base64Bytes(data) : data);
  const landed: string[] = [];
  try {
    editDeck((d) => {
      d.order = [...d.order.filter((id) => !ids.includes(id)), ...ids];
      if (!d.cover) d.cover = ids[0];
    }, t('slides.append.journal', { count: ids.length, name }), true, { ids, sources });
    await savedUpTo(DECK_FILE);
    for (const slide of plan.slides) {
      // undone while the batch was still landing: stop and take back what landed
      if (!deckOf(useStore.getState()).order.includes(ids[0])) {
        for (const id of landed) await removeFileNow(id);
        return t('slides.append.undone');
      }
      await api.put(project, slideFile(slide.id), { content: sources[slide.id], baseVersion: null, actor: 'human', summary: t('slides.append.journalOne', { id: slide.id, name }) });
      landed.push(slide.id);
    }
  } catch (error) {
    // nothing half-appended stays: the pages that landed go away, then the ids leave the order
    try {
      for (const id of landed) await removeFileNow(id);
      editDeck((d) => {
        d.order = d.order.filter((id) => !ids.includes(id));
      }, t('slides.append.undone'), false);
    } catch { /* the failure to report is the original one */ }
    throw error;
  }
  const skipped = plan.diagnostics.filter((d) => d.code === 'slide_skipped').length;
  return skipped ? t('slides.append.addedSkipped', { name, count: ids.length, skipped, report: `uploads/${plan.id}/report.json` }) : t('slides.append.added', { name, count: ids.length });
}

function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
