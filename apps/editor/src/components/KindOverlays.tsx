import { ChatPane } from './ChatPane';
import { RightPanel } from './panel/RightPanel';
import { ContextMenu, JournalPopover } from './Overlays';

/**
 * The fixed overlays every kind's shell mounts: the conversation column, the right pane, the context
 * menu and the journal. Each kind keeps its own condition through `when` and its own position in the
 * shell, so the DOM order, class names, transitions, z-index and reduced-motion behaviour stay the
 * ones those components already have. Wrapping adds no element of its own.
 */

export function KindChat({ when }: { when: boolean }) {
  return when ? <ChatPane /> : null;
}

export function KindPanel({ when }: { when: boolean }) {
  return when ? <RightPanel /> : null;
}

export function KindContext() {
  return <ContextMenu />;
}

export function KindJournal() {
  return <JournalPopover />;
}
