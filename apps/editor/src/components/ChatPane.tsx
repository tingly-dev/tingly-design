import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectKind } from '@dc/core';
import { useStore } from '../store';
import type { SideId } from '../sideWidth';
import { ColumnTabs } from './panel/SideTabs';
import { SideResizer } from './SideResizer';
import { Transcript } from './Transcript';
import { agentSlot } from '../sdk/runtime';
import { useAgentSession } from '../agentSession';

/**
 * The conversation as the Agent tab of the right column (.design/chat-panel.md): one pane among the
 * kind's own (Properties, Comments, Sources, Code), shown only while the built-in agent is there.
 * The provider holds the slot the bar's input portals into — no DOM and no containing block — so
 * showing or leaving the tab never rebuilds the work, and the draft and a running turn live in the
 * store, not here.
 */

export interface ChatSlots {
  /** where the request bar's input goes while the Agent tab is showing */
  composer: HTMLElement | null;
  setComposer: (el: HTMLElement | null) => void;
  /** what the bar does with a file or a request taken out of the record */
  bridge: MutableRefObject<{ onOpen?: (file: string) => void; onReuse?: (prompt: string) => void }>;
}

const Slots = createContext<ChatSlots>({ composer: null, setComposer: () => {}, bridge: { current: {} } });
export const useChat = () => useContext(Slots);

/** The one provider around every kind's app: the Agent tab's slot for the request bar and the record's bridge. */
export function ChatSlotsProvider({ children }: { children: ReactNode }) {
  const [composer, setComposer] = useState<HTMLElement | null>(null);
  const bridge = useRef<ChatSlots['bridge']['current']>({});
  const slots = useMemo<ChatSlots>(() => ({ composer, setComposer, bridge }), [composer]);
  return <Slots.Provider value={slots}>{children}</Slots.Provider>;
}

/** The Agent tab's content: the record of every turn and the request bar at its foot. */
export function ChatBody() {
  const { setComposer, bridge } = useChat();
  const note = useStore((s) => s.chatNote);
  const focus = useStore((s) => s.chatFocus);
  const body = useRef<HTMLDivElement>(null);

  // looking at the conversation reads what it had to say
  useEffect(() => {
    if (note) useStore.setState({ chatNote: null });
  }, [note]);

  // the bottom feed (or a history row) handed a turn over: scroll the record to it; the newest turn is read at its end
  useEffect(() => {
    if (!focus || !body.current) return;
    const turns = Array.from(body.current.querySelectorAll<HTMLElement>('.turn'));
    const target = turns.find((el) => el.dataset.turn === focus);
    if (target) {
      const feed = body.current.querySelector<HTMLElement>('.chat-feed');
      if (target === turns[turns.length - 1] && feed) feed.scrollTop = feed.scrollHeight;
      else target.scrollIntoView({ block: 'start', inline: 'nearest' });
    }
    useStore.setState({ chatFocus: null });
  }, [focus]);

  const onOpen = useCallback((f: string) => bridge.current.onOpen?.(f), [bridge]);
  const onReuse = useCallback((p: string) => bridge.current.onReuse?.(p), [bridge]);
  const HostedTranscript = agentSlot('Transcript');

  return (
    <>
      <div className="chat-body" ref={body}>
        {HostedTranscript ? <HostTranscript Slot={HostedTranscript} /> : <Transcript onOpen={onOpen} onReuse={onReuse} />}
      </div>
      <div className="chat-composer-slot" ref={setComposer} />
    </>
  );
}

/** A host's own record of turns, drawn from the same conversation the editor's would draw. */
function HostTranscript({ Slot }: { Slot: NonNullable<ReturnType<typeof agentSlot<'Transcript'>>> }) {
  return <Slot view={useAgentSession()} />;
}

/** Which width a kind's right column keeps, so the Agent tab is as wide as the pane beside it. */
const COLUMN: Record<Exclude<ProjectKind, 'design' | 'slides' | 'motion'>, SideId> = {
  docs: 'docrail',
  dashboard: 'dashside',
  'design-system': 'chat',
};

/**
 * The right column showing the Agent tab in the kinds whose column is not the inspector (docs,
 * dashboards, design systems): the column's tabs, then the conversation. Canvas, slides and motion
 * draw the same body under the inspector's tabs (`RightPanel`).
 */
export function ChatColumn({ kind }: { kind: keyof typeof COLUMN }) {
  const { t } = useTranslation();
  return (
    <aside className="chat-pane" aria-label={t('common.pane.chat')} data-kind={kind}>
      <SideResizer id={COLUMN[kind]} edge="start" name={t('common.pane.chat')} />
      <ColumnTabs kind={kind} pane="chat" />
      <ChatBody />
    </aside>
  );
}
