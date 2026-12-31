import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { OMITTED_KIND, requestsOf, type AgentDecision, type TranscriptEntry, type Verification } from '@dc/core';
import { useTranslation } from 'react-i18next';
import { CircularProgress, Typography } from '@mui/material';
import { openChatAt, toast, useStore } from '../store';
import { stopRun } from '../claude';
import { undo, undoDelegate } from '../editEngine';
import { isRunning, type DelegateState, type JqState } from '../store/agent';
import { IconButton } from './ui/IconButton';
import { Notice, ToolRow, elapsedLabel, summarizeSteps, summaryText } from './agent/Conversation';
import { PendingRequests, RequestLine } from './agent/RequestCard';
import { agentSlot } from '../sdk/runtime';
import { useAgentSession } from '../agentSession';
import { ArrowDown, Chevron, Close, Conversation, Done, Failed, Reuse, Spinner, StepSay, Undo, UndoAll } from './icons';

/**
 * The feed above the prompt: the request just sent, what is happening to it
 * right now, and what came of it. The floating card is compact: one line of
 * state, totals and elapsed time, then single-line records. The detail — the
 * request, every step in full, the answer and the changed files — is read in
 * the conversation column: clicking the summary or a record opens that column
 * at this turn ("Open in the conversation"). Everything here is the editor's
 * own card around Tingly Box's transcript rows (see ./agent/Conversation.tsx);
 * the conversation column draws the same rows without folding. See
 * .design/composer.md and .design/agent-feedback.md.
 */
export { elapsedLabel } from './agent/Conversation';

/** Open the right column's Agent tab at a turn. */
export function useOpenInChat(): (turn: string) => void {
  return (turn) => openChatAt(turn);
}

export function RunFeed({ onReuse }: { onReuse?: (prompt: string) => void }) {
  // a host may draw the run card itself, or none (`RunCard: null`)
  const Hosted = agentSlot('RunCard');
  if (Hosted === null) return null;
  if (Hosted) return <HostRunCard Slot={Hosted} />;
  return <OwnRunFeed onReuse={onReuse} />;
}

function HostRunCard({ Slot }: { Slot: NonNullable<ReturnType<typeof agentSlot<'RunCard'>>> }) {
  return <Slot view={useAgentSession()} />;
}

function OwnRunFeed({ onReuse }: { onReuse?: (prompt: string) => void }) {
  const lastRun = useStore((s) => s.lastRun);
  const hidden = useStore((s) => s.runHidden);
  const jq = useStore((s) => s.jq);
  const delegate = useStore((s) => {
    const r = s.lastRun;
    return r?.kind === 'delegate' ? s.delegates.find((d) => d.id === r.id) : undefined;
  });

  // while a feed is on screen, finished runs are told here rather than by a toast
  useEffect(() => {
    useStore.setState((s) => ({ feeds: s.feeds + 1 }));
    return () => useStore.setState((s) => ({ feeds: s.feeds - 1 }));
  }, []);

  if (hidden || !lastRun) return null;
  if (lastRun.kind === 'delegate' && delegate) return <DelegateRun key={delegate.id} d={delegate} onReuse={onReuse} />;
  if (lastRun.kind === 'jq' && jq.status !== 'idle') return <JqRun f={jq} />;
  return null;
}

const close = () => useStore.setState({ runHidden: true });

/** Re-render every second while `on`, for the elapsed time. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** Keep a scrolling list pinned to its end while it grows, unless the person scrolled up to read. */
export function useFollow(ref: RefObject<HTMLElement | null>, dep: unknown) {
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [ref, dep]);
  return () => {
    const el = ref.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };
}

/** The same, and whether the list is away from its end, so the card can offer "back to latest". */
function useFollowBar(ref: RefObject<HTMLElement | null>, dep: unknown) {
  const pinned = useRef(true);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [ref, dep]);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
    pinned.current = atEnd;
    setAway(!atEnd);
  };
  const jump = () => {
    const el = ref.current;
    if (!el) return;
    pinned.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setAway(false);
  };
  return { away, onScroll, jump };
}

/** The first readable line of a failure: a reason, never a whole stack. */
function firstLine(text: string): string {
  return text.split('\n').map((s) => s.trim()).find(Boolean) ?? '';
}

/** Whether a run checked what it drew: its own check, an open editor's `.runs.json`, or nothing. */
export function VerificationLine({ v }: { v?: Verification }) {
  const { t } = useTranslation();
  if (!v) return null;
  const label = v.state === 'verified' ? t('prompt.run.verified') : v.state === 'failed' ? t('prompt.run.verifyFailed') : t('prompt.run.unverified');
  const detail =
    v.state === 'verified'
      ? t('prompt.run.verifiedDetail', { errors: v.errors ?? 0, warnings: v.warnings ?? 0, pictures: v.pictures ?? 0 })
      : v.reason || (v.state === 'unverified' ? t('prompt.run.unverifiedNote') : '');
  return (
    <p className={`run-verify ${v.state}`} data-verify={v.state}>
      <b>{label}</b>
      {detail && <span>{detail}</span>}
    </p>
  );
}

/** The rows of a run's record the compact feed shows: calls, replies, failures, messages sent in, questions, gaps. */
function feedRows(entries: TranscriptEntry[]): TranscriptEntry[] {
  return entries.filter((e) => {
    if (e.kind === 'tool_use') return !!e.step;
    if (e.kind === 'tool_result') return !!(e.payload as { is_error?: boolean } | undefined)?.is_error;
    if (e.kind === 'approval_request' || e.kind === 'ask_request') return !!e.request;
    if (e.kind === OMITTED_KIND) return true;
    if (e.kind) return false;
    // the person's own words head the card already, and the answer is the result (`turn:<id>:answer`), not a row;
    // a message sent into the run has its state
    return (e.role === 'assistant' && !e.id?.endsWith(':answer')) || !!e.delivery;
  });
}

/**
 * One line of the compact feed: a tool call is Tingly Box's own row (`ToolRow`); the agent's
 * words and a message sent into the turn stay one plain line; an omitted count is one line too.
 * Every row opens the conversation at this turn.
 */
function CompactEntry({ e, tool, current, decision, onReuse, onOpenTurn }: { e: TranscriptEntry; tool?: string; current: boolean; decision?: AgentDecision; onReuse?: (p: string) => void; onOpenTurn: () => void }) {
  const { t } = useTranslation();
  const row = {
    role: 'button' as const,
    tabIndex: 0,
    onClick: onOpenTurn,
    onKeyDown: (ev: KeyboardEvent<HTMLLIElement>) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      onOpenTurn();
    },
  };
  if (e.kind === 'tool_use' && e.step)
    return (
      <li className="run-record" {...row}>
        <ToolRow step={e.step} live={current} />
      </li>
    );
  if (e.kind === 'tool_result')
    return (
      <li className="run-step error">
        <i>
          <Failed />
        </i>
        <span>{t('prompt.run.toolFailed', { tool: tool ?? 'tool', message: e.content.slice(0, 300) || 'failed' })}</span>
      </li>
    );
  // a question to the person leaves one line (the card above the records answers it); its answer is that line's state
  if (e.request)
    return (
      <li className="run-step run-asked compact" {...row}>
        <RequestLine request={e.request} decision={decision} />
      </li>
    );
  if (e.kind === OMITTED_KIND)
    return (
      <li className="run-divider compact" {...row}>
        {t('prompt.chat.omitted', { count: (e.payload as { count?: number } | undefined)?.count ?? 0 })}
      </li>
    );
  if (e.delivery)
    return (
      <li className={`run-interject ${e.delivery} compact`} data-state={e.delivery} {...row}>
        <span className="run-interject-label">{t('prompt.interject.label')}</span>
        <span className="run-interject-text">{e.content}</span>
        <span className="run-interject-state">{t(`prompt.interject.${e.delivery}`)}</span>
        {e.delivery === 'failed' && onReuse && (
          <button
            className="run-link"
            onClick={(ev) => {
              ev.stopPropagation();
              onReuse(e.content);
            }}
          >
            {t('prompt.interject.resend')}
          </button>
        )}
      </li>
    );
  return (
    <li className="run-say compact" {...row}>
      <i>
        <StepSay />
      </i>
      <span>{e.content}</span>
    </li>
  );
}

function DelegateRun({ d, onReuse }: { d: DelegateState; onReuse?: (p: string) => void }) {
  const { t } = useTranslation();
  const openAt = useOpenInChat();
  const running = isRunning(d);
  const now = useNow(running);
  const list = useRef<HTMLOListElement>(null);
  const rows = feedRows(d.entries);
  const tools = new Map(d.entries.flatMap((e) => (e.kind === 'tool_use' && e.request_id ? [[e.request_id, e.content] as const] : [])));
  const { away, onScroll, jump } = useFollowBar(list, rows.length);
  const last = rows.at(-1);
  const quiet = running ? Math.floor((now - (last ? Date.parse(last.timestamp) : d.startedAt)) / 1000) : 0;
  const took = elapsedLabel(t, (d.endedAt ?? now) - d.startedAt);
  const steps = d.entries.flatMap((e) => (e.step ? [e.step] : []));
  const totals = summaryText(t, summarizeSteps(steps));
  const summary = running && !totals ? t('prompt.run.preparing') : totals;

  const title = running
    ? rows.length
      ? t('prompt.run.claudeWorking')
      : t('prompt.run.claudeStarting')
    : d.state === 'done'
      ? d.undone
        ? t('prompt.run.claudeUndone')
        : t('prompt.run.claudeDone')
      : d.state === 'stopped'
        ? t('prompt.run.stopped')
        : t('prompt.run.claudeFailed');
  const note = !running && d.state !== 'done' ? (d.state === 'stopped' ? t('prompt.run.stoppedNote') : firstLine(d.result ?? '')) : '';
  const answers = new Map(requestsOf(d.entries).map((r) => [r.request.id, r.decision]));
  const asking = running && [...answers.values()].some((x) => !x);
  const waiting = running && !asking && (!last || (!last.kind && (last.role === 'assistant' || !!last.delivery)) || quiet >= 8);

  return (
    <section className={`runfeed compact ${running ? 'running' : d.state}`} data-state={d.state} aria-label={t('prompt.run.claudeProgress')} aria-live="polite">
      {d.prompt && (
        <div className="run-request" title={d.prompt}>
          <span className="run-request-mark" aria-hidden="true">
            ❯
          </span>
          {d.prompt}
        </div>
      )}
      <header className="run-head" onMouseDown={(e) => e.preventDefault()}>
        <button className="run-open" onClick={() => openAt(d.id)} title={t('prompt.feed.expand')}>
          <span className="run-state">{running ? <Spinner size={16} /> : d.state === 'done' ? <Done /> : <Failed />}</span>
          <b>{title}</b>
          {summary && <span className="run-summary">{summary}</span>}
          {summary && <span className="run-sep" aria-hidden="true">·</span>}
          <span className="run-time">{running ? t('prompt.run.elapsedSoFar', { took }) : t('prompt.run.took', { took })}</span>
        </button>
        <span className="run-actions">
          {!running && Object.keys(d.after).length > 0 && !d.undone && (
            <IconButton size="sm" label={t('prompt.run.undoAll')} title={t('prompt.run.undoAllHint')} onClick={() => undoDelegate(d.id)}>
              <UndoAll />
            </IconButton>
          )}
          {!running && d.state !== 'done' && onReuse && (
            <IconButton size="sm" label={t('prompt.run.reuse')} title={t('prompt.run.reuseHint')} onClick={() => onReuse(d.prompt)}>
              <Reuse />
            </IconButton>
          )}
          <IconButton size="sm" label={t('prompt.feed.expand')} onClick={() => openAt(d.id)}>
            <Conversation />
          </IconButton>
          <IconButton size="sm" label={t('prompt.run.collapse')} onClick={close}>
            <Close />
          </IconButton>
        </span>
      </header>
      {!running && <VerificationLine v={d.verification} />}
      {running && <PendingRequests runId={d.id} entries={d.entries} />}
      {(rows.length > 0 || running) && (
        <div className="run-records">
          <ol className="run-steps records" ref={list} onScroll={onScroll} onMouseDown={(e) => e.preventDefault()} aria-label={t('prompt.feed.records')}>
            {rows.map((e, i) => (
              <CompactEntry key={e.id ?? i} e={e} tool={e.request_id ? tools.get(e.request_id) : undefined} current={running && i === rows.length - 1 && !!e.step} decision={e.request ? answers.get(e.request.id) : undefined} onReuse={onReuse} onOpenTurn={() => openAt(d.id)} />
            ))}
            {waiting && (
              <li className="run-wait">
                <CircularProgress size={12} />
                <Typography variant="body2" sx={{ color: 'inherit' }}>
                  {!last ? t('prompt.run.preparing') : quiet >= 8 ? t('prompt.run.thinkingQuiet', { count: quiet }) : t('prompt.run.thinking')}
                </Typography>
              </li>
            )}
          </ol>
          {away && (
            <button className="run-jump" onClick={jump} onMouseDown={(e) => e.preventDefault()}>
              <ArrowDown /> {t('prompt.chat.jump')}
            </button>
          )}
        </div>
      )}
      {note && (
        <div className="run-note" title={note}>
          <Notice text={note} tone={d.state === 'stopped' ? 'muted' : 'error'} className="run-result" />
        </div>
      )}
    </section>
  );
}

function JqRun({ f }: { f: JqState }) {
  const { t } = useTranslation();
  const running = f.status === 'running';
  const now = useNow(running);
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const onScroll = useFollow(list, f.lines.length);
  const canUndo = useStore((s) => f.status === 'done' && !!f.changed && s.undo.at(-1)?.file === f.file);
  const took = f.startedAt ? elapsedLabel(t, (f.endedAt ?? now) - f.startedAt) : '';
  const statements = f.lines.filter((l) => l.ok);
  const title = running
    ? t('prompt.run.jqRunning')
    : f.status === 'done'
      ? f.changed
        ? t('prompt.run.saved')
        : t('prompt.run.noChange')
      : t('prompt.run.jqFailed');
  const showLines = running || open || f.status === 'error';

  return (
    <section className={`runfeed jq ${running ? 'running' : f.status}`} data-state={f.status} aria-label={t('prompt.run.jqProgress')} aria-live="polite">
      {f.prompt && (
        <div className="run-request" title={f.prompt}>
          <span className="run-request-mark" aria-hidden="true">
            ❯
          </span>
          {f.prompt}
        </div>
      )}
      <header className="run-head">
        <span className="run-state">{running ? <Spinner size={16} /> : f.status === 'done' ? <Done /> : <Failed />}</span>
        <b>{title}</b>
        {took && <span className="run-time">{running ? t('prompt.run.elapsedSoFar', { took }) : t('prompt.run.took', { took })}</span>}
        {!running && statements.length > 0 && f.status !== 'error' && (
          <button className="run-link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t('prompt.run.statements', { count: statements.length })} <Chevron open={open} />
          </button>
        )}
        <span className="run-actions">
          {running ? null : (
            <>
              {canUndo && (
                <button className="btn outline sm" onClick={undo} title={t('prompt.run.undoHint')}>
                  <Undo size={14} /> {t('common.undo')}
                </button>
              )}
              <button className="ib sm" aria-label={t('prompt.run.collapse')} onClick={close}>
                <Close />
              </button>
            </>
          )}
        </span>
      </header>
      {showLines && f.lines.length > 0 && (
        <ol className="run-steps code" ref={list} onScroll={onScroll}>
          {f.lines.map((l, i) => (
            <li key={i} className={`run-step${l.ok ? '' : ' bad'}`}>
              <i>{l.ok ? '✓' : '✕'}</i>
              <span>
                {l.code}
                {l.error ? `\n${l.error}` : ''}
              </span>
            </li>
          ))}
        </ol>
      )}
      {f.note && <p className={`run-result${f.status === 'error' ? ' bad' : ''}`}>{f.note}</p>}
    </section>
  );
}

