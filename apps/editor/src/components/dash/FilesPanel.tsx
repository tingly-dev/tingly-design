import { ColumnTabs, columnTabbed } from '../panel/SideTabs';
import { SideResizer } from '../SideResizer';
import { SidebarHeader } from '../../ui/sidebar';
import { useTranslation } from 'react-i18next';
import { DASH_INDEX, DASH_PAGE, datasetIdOf } from '@dc/core';
import { useStore } from '../../store';
import { FilesTab, type SourceTarget } from '../panel/panes/FilesTab';

/** The dashboard's own files: the page, its index and its datasets. */
const dashFile = (p: string) => p.startsWith('files/') || p === DASH_INDEX || !!datasetIdOf(p);
const PAGE: SourceTarget = { path: DASH_PAGE };

/**
 * The dashboard's Files tab (.design/side-tabs.md §3.1): the folder's tree, opening on the page. The
 * original lets only Claude write the page; here a person can edit the dashboard's own files too
 * (they are files in a repository), with the same view the other kinds read through.
 */
export function FilesPanel() {
  const { t } = useTranslation();
  const held = (p: string) => dashFile(p) && useStore.getState().files[p] !== undefined;
  return (
    <aside className="dashside files" aria-label={t('panel.tabs.files')}>
      <SideResizer id="dashside" edge="start" name={t('panel.tabs.files')} />
      {columnTabbed('dashboard') ? <ColumnTabs kind="dashboard" pane="files" /> : <SidebarHeader title={t('panel.tabs.files')} />}
      <FilesTab target={PAGE} place={false} editable={held} />
    </aside>
  );
}
