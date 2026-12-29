import { actionSource } from '../sdk/actions';
import { runCommand } from '../palette';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { ProjectKind } from '@dc/core';
import { paneIds, type PaneId } from '../panes';
import { togglePane, useStore } from '../store';
import { isRunning } from '../store/agent';
import { useDash } from './dash/dash';
import { useComments, useCurrentTab } from './docs/docs';
import { Conversation, FilesI, Database, Message, Panel, ReviewI, Spinner } from './icons';
import { BarButton } from './BarButton';

/** How a pane is offered in the top bar: its icon, its names and the count it wears. */
interface PaneDef {
  icon: ReactNode;
  label: (t: TFunction) => string;
  hint?: (t: TFunction) => string;
  Badge?: () => ReactNode;
}

/** Things in the data that need a look: flagged rows, failed or disconnected sources. */
function SourcesBadge() {
  const report = useDash((s) => s.report);
  const states = useDash((s) => s.states);
  const problems = (report?.flagged ?? 0) + (report?.errors.length ?? 0) + Object.values(states).filter((s) => s.status === 'error' || s.status === 'connect').length;
  return problems ? <span className="badge">{problems}</span> : null;
}

/** Comment threads still open on the tab being read. */
function CommentsBadge() {
  const tab = useCurrentTab();
  const comments = useComments();
  const open = comments.threads.filter((x) => x.tab === tab && !x.resolved).length;
  return open ? <span className="badge blue">{open}</span> : null;
}

/** Remarks written and not sent yet, so a person who left the review still sees there are some. */
function ReviewBadge() {
  const count = useStore((s) => s.remarks.length);
  return count ? <span className="badge blue">{count}</span> : null;
}

/** What the conversation is doing while its tab is not showing: working, a new result or a failure. Showing it reads it. */
export function ChatBadge() {
  const { t } = useTranslation();
  const running = useStore((s) => s.jq.status === 'running' || s.delegates.some(isRunning));
  const note = useStore((s) => s.chatNote);
  if (!running && !note) return null;
  const label = running ? t('prompt.chat.stateRunning') : note === 'failed' ? t('prompt.chat.stateFailed') : t('prompt.chat.stateDone');
  return (
    <span className={`badge${!running && note === 'failed' ? ' err' : ' ai'}`} title={label} aria-hidden="true">
      {running ? <Spinner size={11} /> : note === 'failed' ? '!' : '•'}
    </span>
  );
}

const PANE_DEF: Record<Exclude<PaneId, 'chat'>, PaneDef> = {
  inspector: { icon: <Panel />, label: (t) => t('common.pane.inspector'), hint: (t) => t('common.pane.inspectorHint') },
  review: { icon: <ReviewI />, label: (t) => t('review.pane.label'), hint: (t) => t('review.pane.hint'), Badge: ReviewBadge },
  sources: { icon: <Database />, label: (t) => t('dash.sources.label'), Badge: SourcesBadge },
  files: { icon: <FilesI />, label: (t) => t('panel.tabs.files') },
  comments: { icon: <Message />, label: (t) => t('docs.comments.title'), Badge: CommentsBadge },
};

/** The conversation: the Agent tab of every kind's right column while the built-in agent is there. */
const CHAT_DEF: PaneDef = { icon: <Conversation />, label: (t) => t('common.pane.chat'), hint: (t) => t('common.pane.chatHint'), Badge: ChatBadge };

/** A pane's name, as its top-bar button and its tab in the right column say it. */
export function paneLabel(id: PaneId, t: TFunction): string {
  return (id === 'chat' ? CHAT_DEF : PANE_DEF[id]).label(t);
}

/**
 * The buttons that open a kind's right column: the conversation first (the Agent tab, in every kind
 * while the agent is there, or the host's own chat), then one per pane of the kind, in the same place
 * and look in every kind that has one (`KIND_PANE_IDS`). A kind adds a pane by listing it there; the
 * bar is not touched.
 */
export function PaneToggles({ kind }: { kind: ProjectKind }) {
  const { t } = useTranslation();
  const pane = useStore((s) => s.pane);
  const chat = actionSource('chat');
  return (
    <>
      {chat && <BarButton
        icon={CHAT_DEF.icon}
        label={CHAT_DEF.label(t)}
        title={chat === 'host' ? t('palette.showChat') : CHAT_DEF.hint?.(t)}
        on={chat === 'host' ? undefined : pane === 'chat'}
        badge={chat === 'builtin' && CHAT_DEF.Badge ? <CHAT_DEF.Badge /> : null}
        onClick={() => runCommand('view.chat', t)}
        data-pane="chat"
      />}
      {paneIds(kind).map((id) => {
        if (id === 'chat') return null;
        const def = PANE_DEF[id];
        return (
          <BarButton
            key={id}
            icon={def.icon}
            label={def.label(t)}
            title={def.hint?.(t)}
            on={pane === id}
            badge={def.Badge ? <def.Badge /> : null}
            onClick={() => togglePane(id)}
            data-pane={id}
          />
        );
      })}
    </>
  );
}
