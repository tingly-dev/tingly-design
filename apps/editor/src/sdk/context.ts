import { resolveEditability, keepsChanges, DASH_PAGE, DOC_INDEX, DS_TOKENS, parseDoc, tabFile, tabOrder, type ProjectKind } from '@dc/core';
import { pointedInfo } from '../claude';
import { promptBoard } from '../components/canvas/boardRead';
import { useDocs } from '../components/docs/docs';
import { canvasOf, display, useStore, type State } from '../store';
import { supports } from './runtime';

const target: Record<ProjectKind, (s: State) => string | undefined> = {
  design: s => promptBoard(canvasOf(s), s.page),
  slides: s => s.slide ? `slides/${s.slide}.html` : undefined,
  motion: s => s.motionView?.scene ? `scenes/${s.motionView.scene}.html` : undefined,
  docs: s => {
    const tabs = tabOrder(parseDoc(display(s, DOC_INDEX)));
    const current = useDocs.getState().tab;
    const tab = tabs.find(t => t.id === current) ?? tabs[0];
    return tab && tabFile(tab.id);
  },
  dashboard: () => DASH_PAGE,
  'design-system': () => DS_TOKENS,
};

/** Pull only: no subscriptions, file reads, conversation or execution requests. */
export function readContext(project: string) {
  const s = useStore.getState();
  if (!s.loaded || !s.kind || s.project !== project) return null;
  const sel = s.selection;
  const path = sel && 'file' in sel ? sel.file : target[s.kind](s);
  const file = path && Object.hasOwn(s.files, path) ? path : undefined;
  const server = file && s.files[file].server;
  return {
    project, kind: s.kind, readOnly: !keepsChanges(resolveEditability({ canWrite: supports('write') })), file,
    version: file && server && server.content === display(s, file) ? server.version : null,
    pointed: file && sel?.kind === 'el' ? pointedInfo(file, sel.tid) : null,
  };
}
