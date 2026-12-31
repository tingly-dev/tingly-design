import { outsideEditor } from '../sdk/runtime';
import { useEffect, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Turn } from '@dc/core';
import { agentApi } from '../agentApi';
import { setBarCollapsed, toast, useStore } from '../store';
import { isRunning } from '../store/agent';
import { useTurns } from '../turns';
import { useChat } from './ChatPane';
import { useOpenInChat } from './RunFeed';
import { IconButton } from './ui/IconButton';
import { IconButton as MuiIconButton, Tooltip } from '@mui/material';
import type { ReactNode } from 'react';
import { Chevron, Done, Failed, History as HistoryIcon, Plus, Reuse, Sparkle, Spinner } from './icons';

/** Ctrl/⌘ J puts the cursor in the request box, opening the folded bar on the way; a click on the work lets go of the box, which folds the run card of the floating bar. */
export function useBarKeys(box: RefObject<HTMLTextAreaElement | null>): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (outsideEditor(e)) return;
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'j') return;
      e.preventDefault();
      if (useStore.getState().barCollapsed) setBarCollapsed(false);
      requestAnimationFrame(() => box.current?.focus());
    };
    // a click anywhere outside lets go of the box of the floating bar: the canvas may keep focus where it is, so let go of it here
    const letGo = () => {
      const bar = box.current?.closest('.prompt:not(.chat-composer), .dsask:not(.chat-composer)');
      if (bar && bar.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    };
    // a click inside an artboard never reaches this document, but it selects something (or moves focus into its frame)
    const away = (e: PointerEvent) => {
      // a menu opened from the bar is drawn on the body but belongs to it
      if ((e.target as Element).closest?.('[role=menu]')) return;
      // the run card and history float above the bar: clicking a record must not blur the box (the Enter hint
      // would disappear and the card would move between mousedown and mouseup, swallowing the click)
      if ((e.target as Element).closest?.('.runfeed, .run-history')) return;
      if (!box.current?.closest('.prompt, .dsask')?.contains(e.target as Node)) letGo();
    };
    const unselect = useStore.subscribe((s, prev) => {
      if (s.selection !== prev.selection) letGo();
    });
    window.addEventListener('keydown', on);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', letGo);
    return () => {
      unselect();
      window.removeEventListener('keydown', on);
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', letGo);
    };
  }, [box]);
}

/**
 * The parts of the request bar that every kind shares, whether it is the
 * canvas/deck/motion `PromptBar` or the Claude-Code-only `AskClaude`: the fold
 * and history buttons, the pill the bar folds into, the explicit way to start a
 * new Claude Code conversation, and the list of earlier requests.
 * See .design/agent-panel.md.
 */

/**
 * A tool in the request bar's head row: Tingly Box's composer icon button (MUI small, 30px round,
 * `text.secondary`), with its tooltip. The class names stay (`.on` when pressed), e2e selects by them.
 */
export function HeadButton({ label, title, className, pressed, disabled, onClick, children }: {
  label: string;
  /** a tooltip that differs from the name; null shows none */
  title?: string | null;
  className?: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const button = (
    <MuiIconButton
      size="small"
      className={[className, pressed && 'on'].filter(Boolean).join(' ') || undefined}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      sx={{ color: pressed ? 'primary.main' : 'text.secondary' }}
    >
      {children}
    </MuiIconButton>
  );
  return title === null ? button : (
    <Tooltip title={title ?? label}>
      <span>{button}</span>
    </Tooltip>
  );
}

/** The history and fold buttons, at the right end of the bar's header; the conversation pane's foot has neither (the record is the history, and folding is the bottom card's). */
export function BarTools() {
  const { t } = useTranslation();
  const open = useStore((s) => s.historyOpen);
  const count = useStore((s) => s.turns.length + s.delegates.length);
  const inPane = !!useChat().composer;
  if (inPane) return null;
  return (
    <span className="bar-tools">
      <HeadButton pressed={open} label={t('prompt.history.title')} disabled={!count} onClick={() => useStore.setState({ historyOpen: !open })}>
        <HistoryIcon />
      </HeadButton>
      <HeadButton label={t('prompt.bar.fold')} onClick={() => setBarCollapsed(true)}>
        <Chevron />
      </HeadButton>
    </span>
  );
}

/** What the last run is doing, for the pill and the dock's edge tab. */
export function useRunState(): { state: 'idle' | 'running' | 'done' | 'failed'; claude: boolean } {
  const lastRun = useStore((s) => s.lastRun);
  const hidden = useStore((s) => s.runHidden);
  const jq = useStore((s) => s.jq);
  const delegate = useStore((s) => (s.lastRun?.kind === 'delegate' ? s.delegates.find((d) => d.id === (s.lastRun as { id: string }).id) : undefined));
  const claude = lastRun?.kind === 'delegate';
  const state: 'idle' | 'running' | 'done' | 'failed' = hidden || !lastRun
    ? 'idle'
    : claude
      ? !delegate
        ? 'idle'
        : isRunning(delegate)
          ? 'running'
          : delegate.state === 'done'
            ? 'done'
            : 'failed'
      : jq.status === 'running'
        ? 'running'
        : jq.status === 'done'
          ? 'done'
          : jq.status === 'error'
            ? 'failed'
            : 'idle';
  return { state, claude };
}

function StateIcon({ state }: { state: 'idle' | 'running' | 'done' | 'failed' }) {
  return state === 'running' ? <Spinner size={14} /> : state === 'done' ? <Done /> : state === 'failed' ? <Failed /> : <Sparkle />;
}

/** The bar folded to a pill: one click opens it again, and it still says whether a run is going or how it ended. */
export function BarPill() {
  const { t } = useTranslation();
  const { state, claude } = useRunState();
  const who = claude ? 'Claude Code' : t('prompt.bar.jquery');
  const label =
    state === 'idle' ? t('prompt.pill.idle') : state === 'running' ? t('prompt.pill.working', { who }) : state === 'done' ? t('prompt.pill.done', { who }) : t('prompt.pill.failed', { who });
  return (
    <button className={`bar-pill ${state}`} aria-label={`${t('prompt.bar.unfold')}: ${label}`} title={t('prompt.bar.unfold')} onClick={() => setBarCollapsed(false)}>
      <StateIcon state={state} />
      <span>{label}</span>
    </button>
  );
}

/** Start a new Claude Code conversation: clear the context the next request would continue, and keep the record of what ran. */
export function NewConversationButton() {
  const { t } = useTranslation();
  const conversation = useStore((s) => s.conversation);
  const running = useStore((s) => s.delegates.some(isRunning));
  const [busy, setBusy] = useState(false);
  // nothing to clear before the first run reported a session
  if (!conversation) return null;
  const start = async () => {
    const project = useStore.getState().project;
    if (!project || running || busy) return;
    setBusy(true);
    try {
      await agentApi().forgetConversation(project);
      // the record of what ran stays; only the context the next request would continue is let go
      useStore.setState({ conversation: null, runHidden: true, lastRun: null });
      toast(t('prompt.chat.newStarted'), 'info');
    } catch (e) {
      toast(t('prompt.chat.newFailed', { error: (e as Error).message }), 'error');
    } finally {
      setBusy(false);
    }
  };
  const hint = running ? t('prompt.chat.newWhileRunning') : t('prompt.chat.newHint');
  return (
    <span className="new-conversation" title={hint}>
      <HeadButton label={t('prompt.chat.newConversation')} title={null} disabled={running || busy} onClick={() => void start()}>
        <Plus />
      </HeadButton>
    </span>
  );
}

function time(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** The requests of this project, newest first, from the same record as the conversation pane; a row opens that turn in the conversation. */
export function HistoryList({ onReuse }: { onReuse?: (prompt: string) => void }) {
  const { t } = useTranslation();
  const turns = useTurns();
  const list = [...turns].reverse();
  return (
    <section className="run-history" aria-label={t('prompt.history.title')}>
      <header>
        <b>{t('prompt.history.title')}</b>
        <IconButton size="sm" label={t('prompt.history.close')} title={null} onClick={() => useStore.setState({ historyOpen: false })}>
          <Chevron />
        </IconButton>
      </header>
      {list.length === 0 ? (
        <p className="hint">{t('prompt.history.empty')}</p>
      ) : (
        <ol>
          {list.map((r) => (
            <HistoryRow key={r.id} r={r} onReuse={onReuse} />
          ))}
        </ol>
      )}
    </section>
  );
}

function HistoryRow({ r, onReuse }: { r: Turn; onReuse?: (prompt: string) => void }) {
  const { t } = useTranslation();
  const openAt = useOpenInChat();
  return (
    <li className={`hist ${r.state}`}>
      <button className="hist-open" title={r.prompt} onClick={() => openAt(r.id)}>
        <span className="hist-state" title={t(`prompt.history.${r.state}`)}>
          {r.state === 'running' ? <Spinner size={14} /> : r.state === 'done' ? <Done /> : <Failed />}
        </span>
        <span className="hist-body">
          <span className="hist-prompt">{r.prompt}</span>
          <span className="hist-meta">
            {time(r.startedAt)} · {t(`prompt.history.${r.agent}`)}
            {` · ${r.continued ? t('prompt.history.continued') : t('prompt.history.new')}`}
            {r.source !== 'editor' && ` · ${r.source === 'cli' ? t('prompt.chat.fromCli') : t('prompt.chat.fromMcp')}`}
          </span>
        </span>
      </button>
      {onReuse && (
        <IconButton size="sm" label={t('prompt.history.reuse')} onClick={() => onReuse(r.prompt)}>
          <Reuse />
        </IconButton>
      )}
    </li>
  );
}
