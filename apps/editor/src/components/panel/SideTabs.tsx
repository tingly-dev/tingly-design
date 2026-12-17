import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { IconButton, Tab, Tabs, Tooltip } from '@mui/material';
import type { ProjectKind } from '@dc/core';
import { columnPanes, type PaneId } from '../../panes';
import { openPane, useStore } from '../../store';
import { Close } from '../icons';
import { ChatBadge, paneLabel } from '../panes';

export interface SideTab {
  id: string;
  label: ReactNode;
}

/**
 * The tab strip at the top of a right column (.design/right-panel.md): MUI's scrollable `Tabs`
 * with the theme's colours, and the column's close button. The inspector's tabs, a doc's Comments,
 * a dashboard's Sources and Code and the conversation's Agent tab all go through it.
 */
export function SideTabs({ tabs, value, onChange, label, closeLabel }: { tabs: SideTab[]; value: string; onChange: (id: string) => void; label: string; closeLabel?: string }) {
  const { t } = useTranslation();
  return (
    <div className="tabs side-tabs">
      <Tabs
        value={value}
        onChange={(_, v) => onChange(v as string)}
        variant="scrollable"
        scrollButtons={false}
        textColor="primary"
        indicatorColor="primary"
        aria-label={label}
        sx={{ flex: 1, minWidth: 0, minHeight: 40, '& .MuiTab-root': { minHeight: 40, minWidth: 0, px: 1.25 } }}
      >
        {tabs.map((x) => (
          <Tab key={x.id} value={x.id} label={x.label} data-tab={x.id} />
        ))}
      </Tabs>
      <Tooltip title={t('panel.closeTitle')}>
        <IconButton size="small" className="x" aria-label={closeLabel ?? t('panel.closeLabel')} onClick={() => useStore.setState({ pane: null })}>
          <Close />
        </IconButton>
      </Tooltip>
    </div>
  );
}

/** The conversation's tab: its name and, while it is not showing, what it is doing. */
export function chatTab(t: TFunction): SideTab {
  return {
    id: 'chat',
    label: (
      <span className="tab-label">
        {paneLabel('chat', t)}
        <ChatBadge />
      </span>
    ),
  };
}

/**
 * The tabs of a right column that is not the inspector: a doc's Comments, a dashboard's Sources and
 * Code, and the Agent tab in every kind while the built-in agent is there. With one tab only (no
 * agent) the column keeps its own header instead and nothing is drawn here.
 */
/** Whether a kind's right column wears tabs (the Agent tab is there), so its own title header steps aside. */
export function columnTabbed(kind: ProjectKind): boolean {
  return columnPanes(kind).includes('chat');
}

export function ColumnTabs({ kind, pane }: { kind: ProjectKind; pane: PaneId }) {
  const { t } = useTranslation();
  const ids = columnPanes(kind);
  if (!ids.includes('chat')) return null;
  const tabs = ids.map((id) => (id === 'chat' ? chatTab(t) : { id, label: paneLabel(id, t) }));
  return <SideTabs tabs={tabs} value={pane} onChange={(id) => openPane(id as PaneId)} label={t('common.pane.column')} closeLabel={t(pane === 'chat' ? 'prompt.chat.close' : 'common.pane.closeColumn')} />;
}
