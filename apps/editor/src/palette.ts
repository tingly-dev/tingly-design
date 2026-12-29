import { actionSource, canListProjects, dispatchAction } from './sdk/actions';
import { builtinEnabled, showExports, supports } from './sdk/runtime';
import type { TFunction } from 'i18next';
import { commandsFor, type CommandRow, type ProjectCard, type ProjectKind } from '@dc/core';
import { addBoard, addPage } from './actions';
import { goTo } from './host';
import { addTab } from './components/docs/docs';
import { open } from './components/launcher/recent';
import { startPresent } from './components/slides/presentState';
import { addSlide } from './components/slides/slides';
import { offeredExportItems, type HeadlessItem } from './headless';
import { MAIN_PANE, type PaneId } from './panes';
import { saveProjectArchive } from './projectArchive';
import { toast, toggleChat, togglePane, useStore } from './store';

/**
 * The editor's half of the command palette (.design/command-palette.md): which command the open
 * kind can actually run now, the wording that changes with the state ("Show"/"Hide"), the export
 * items `FileMenu` is offering, the other projects to jump to, and what each command does. Core's
 * `palette.ts` holds the registry and the matching; this file only knows the editor.
 */

/** The export command each `FileMenu` item id answers to. Motion's PNG item is its frame (`frame`). */
const EXPORT_ITEM: Record<string, string[]> = {
  'export.pdf': ['pdf'],
  'export.pptx': ['pptx'],
  'export.png': ['png', 'frame'],
  'copy.markdown': ['copy-md'],
  'copy.markdownAll': ['copy-md-all'],
};

/** Commands named like the menu item they run: "Copy as Markdown", not "Export as Copy as Markdown". */
const AS_ITEM = new Set(['copy.markdown', 'copy.markdownAll']);

/** The words for a right pane, from the same keys the top bar uses. */
const PANE_KEY = {
  inspector: 'common.pane.inspector',
  review: 'review.pane.label',
  sources: 'dash.sources.label',
  files: 'panel.tabs.files',
  comments: 'docs.comments.title',
  chat: 'common.pane.chat',
} as const satisfies Record<PaneId, string>;

export interface CommandContext {
  kind: ProjectKind;
  pane: PaneId | null;
  /** the other projects, already ordered the way the launcher orders them */
  projects: ProjectCard[];
  /** the open project's name */
  current: string;
  t: TFunction;
}

function offered(ids: string[]): HeadlessItem | undefined {
  const items = offeredExportItems();
  return items.find((item) => ids.includes(item.id));
}

/**
 * Every command as a row for the open kind: the title in the current language, and whether it can
 * run now. "Show"/"Hide" follows the state; an export is enabled only when the kind's own
 * `FileMenu` is offering it (so the list is the same one the menu shows), and says why not when it
 * is not.
 */
export function commandRows(ctx: CommandContext): CommandRow[] {
  const { kind, pane, projects, current, t } = ctx;
  const rows = commandsFor(kind, (id) => t(`palette.cmd.${id}`)).map((row): CommandRow => {
    if (row.id === 'view.chat') {
      return { ...row, title: t(actionSource('chat') !== 'host' && pane === 'chat' ? 'palette.hideChat' : 'palette.showChat') };
    }
    if (row.id === 'view.pane') {
      const main = MAIN_PANE[kind];
      if (!main) return { ...row, enabled: false, reason: 'kind' };
      const name = t(PANE_KEY[main]);
      return { ...row, title: t(pane === main ? 'palette.hidePane' : 'palette.showPane', { pane: name }) };
    }
    if (EXPORT_ITEM[row.id]) {
      const item = offered(EXPORT_ITEM[row.id]);
      if (!item) return { ...row, enabled: false, reason: row.enabled ? 'no-target' : 'kind' };
      return {
        ...row,
        title: AS_ITEM.has(row.id) ? item.label : t('palette.exportAs', { format: item.label }),
        keywords: [...row.keywords, item.label],
        enabled: !item.disabled,
        ...(item.disabled ? { reason: 'no-target' as const } : {}),
      };
    }
    return row;
  });
  // the other projects, each one a way to switch; the list loads after the dialog opens
  if (actionSource('openFolder') === 'host') {
    rows.push({ id: 'project.folder', group: 'navigate', title: t('launcher.folder.menu'), keywords: ['open', 'folder'], enabled: true });
  }
  if (actionSource('git')) {
    rows.push({ id: 'project.git', group: 'navigate', title: t('canvas.journal.git'), keywords: ['git', 'stages'], enabled: true });
  }
  const others = (canListProjects() ? projects : []).filter((p) => p.name !== current).slice(0, 8);
  for (const p of others) {
    rows.push({
      id: `project:${p.name}`,
      group: 'navigate',
      title: t('palette.openProject', { project: p.title || p.name }),
      keywords: [p.name, p.kind, 'open', 'switch', 'project'],
      enabled: true,
    });
  }
  return rows.filter(({ id }) => commandAllowed(id));
}

// Check again when invoked: a command may outlive the row that offered it.
function commandAllowed(id: string): boolean {
  if (id === 'view.chat') return !!actionSource('chat');
  if (id === 'project.switch') return !!actionSource('switchProject');
  if (id.startsWith('new.')) return supports('write');
  if (id === 'app.settings') return builtinEnabled('agent');
  if (id.startsWith('export.')) return showExports() && (id !== 'export.project' || supports('archiveFull') || supports('archive'));
  if (id.startsWith('copy.')) return showExports();
  return true;
}

/** What a command publishes as soon as it runs; a thrown error (or a rejected promise) becomes a toast. */
export function executeCommand(id: string, t: TFunction): void | Promise<void> {
  if (!commandAllowed(id)) return;
  switch (id) {
    case 'new.tab':
      addTab(t('docs.tab.newTitle'));
      return;
    case 'new.slide':
      addSlide();
      return;
    case 'new.artboard':
      addBoard();
      return;
    case 'new.page':
      addPage();
      return;
    case 'view.chat':
      return dispatchAction('chat', toggleChat);
    case 'view.pane': {
      const kind = useStore.getState().kind;
      const main = kind ? MAIN_PANE[kind] : null;
      if (main) togglePane(main);
      return;
    }
    case 'present.start':
      startPresent(0);
      return;
    case 'export.project': {
      const project = useStore.getState().project;
      if (!project) throw new Error(t('palette.reason.noTarget'));
      return saveProjectArchive(project, supports('archiveFull'));
    }
    case 'app.settings':
      useStore.setState({ aiSettingsOpen: true });
      return;
    case 'app.shortcuts':
      useStore.setState({ shortcutsOpen: true });
      return;
    case 'project.home':
      return dispatchAction('home', () => goTo(null));
    case 'project.switch':
      return dispatchAction('switchProject', () => goTo(null));
    case 'project.folder':
      return dispatchAction('openFolder');
    case 'project.git':
      return dispatchAction('git', () => useStore.setState({ journalOpen: 'stages' }));
    default:
      break;
  }
  if (EXPORT_ITEM[id]) {
    const item = offered(EXPORT_ITEM[id]);
    if (!item || item.disabled) throw new Error(t('palette.reason.noTarget'));
    return item.run();
  }
  if (canListProjects() && id.startsWith('project:')) {
    open(id.slice('project:'.length));
    return;
  }
}

/** Whether the palette should hand focus back to the editor after a command (a dialog takes its own). */
export function commandReturnsToEditor(id: string): boolean {
  if (id === 'view.chat' && actionSource('chat') === 'host') return false;
  return id.startsWith('new.') || id.startsWith('view.');
}

/** Run a command after the dialog has closed; anything it throws reaches the screen as a toast. */
export function runCommand(id: string, t: TFunction): void {
  try {
    const result = executeCommand(id, t);
    if (result && typeof result.then === 'function') {
      void result.catch((e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error'));
    }
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), 'error');
  }
}
