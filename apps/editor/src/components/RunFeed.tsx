import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { TurnEntry } from '@dc/core';
import { useTranslation } from 'react-i18next';
import { Box, CircularProgress, Typography } from '@mui/material';
import { useStore } from '../store';
import { stopRun } from '../claude';
import { undo, undoDelegate } from '../editEngine';
import { ChatMarkdown } from './ChatMarkdown';
import { RunFiles } from './RunFiles';
import type { DelegateState, JqState } from '../store/agent';
import { Chevron, Close, Done, Failed, Reuse, Spinner, Undo, UndoAll } from './icons';
import {
  AssistantBlock,
  InterjectBubble,
  Notice,
  ToolRow,
  UserBubble,
  elapsedLabel,
  turnSegments,
  type TurnSegment,
} from './agent/Conversation';

/**
 * The feed above the prompt: the request just sent, what is happening to it
 * right now, and what came of it. One component for every kind, for Claude Code
 * and for jQuery typed by hand, so the same questions get the same answers
 * everywhere: what did I ask, is it still working and on what, what changed,
 * and how do I take it back. Its rows and reply are Tingly Box's transcript
 * presentation (see ./agent/Conversation.tsx); the card and its header are the
 * editor's own, because the bar needs one line to fold to. See
 * .design/agent-feedback.md and .design/chat-transcript.md.
 */
export { elapsedLabel } from './agent/Conversation';

export function RunFeed({ onReuse, onOpen }: { onReuse?: (prompt: string) => void; onOpen?: (file: string) => void }) {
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
  if (lastRun.kind === 'delegate' && delegate) return <DelegateRun key={delegate.id} d={delegate} onReuse={onReuse} onOpen={onOpen} />;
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

/** One segment of the card: a run's rows (an `<ol>`, so the fold CSS can hide them), or a reply/interjection. */
function Segment({ s, live, onReuse }: { s: TurnSegment; live: boolean; onReuse?: (p: string) => void }) {
  const { t } = useTranslation();
  if (s.type === 'run') {
    return (
      <Box component="ol" className="run-steps">
        {s.steps.map((step, i) => (
          <Box component="li" key={i}>
            <ToolRow step={step} live={live && i === s.steps.length - 1} />
          </Box>
        ))}
      </Box>
    );
  }
  if (s.type === 'say') return <AssistantBlock text={s.text} at={s.at} say />;
  if (s.type === 'interject') return <InterjectBubble text={s.text} state={s.state} onReuse={onReuse} />;
  return (
    <Typography className="run-divider" variant="caption" sx={{ color: 'text.secondary' }}>
      {t('prompt.chat.omitted', { count: s.count })}
    </Typography>
  );
}

/** The card's folded line, while a run is going: its newest step, or the words being read. */
function LiveLine({ entry, quiet, onReuse }: { entry?: TurnEntry; quiet: number; onReuse?: (p: string) => void }) {
  const { t } = useTranslation();
  if (entry && 'step' in entry) {
    return (
      <Box component="ol" className="run-steps folded">
        <Box component="li">
          <ToolRow step={entry.step} live />
        </Box>
      </Box>
    );
  }
  return (
    <>
      {entry && 'say' in entry && <AssistantBlock text={entry.say} at={entry.at} say />}
      {entry && 'interject' in entry && <InterjectBubble text={entry.interject} state={entry.state} onReuse={onReuse} />}
      {(!entry || 'say' in entry || 'interject' in entry || quiet >= 8) && (
        <Box className="run-wait" sx={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'text.secondary' }}>
          <CircularProgress size={12} />
          <Typography variant="body2" sx={{ color: 'inherit' }}>
            {!entry ? t('prompt.run.preparing') : quiet >= 8 ? t('prompt.run.thinkingQuiet', { count: quiet }) : t('prompt.run.thinking')}
          </Typography>
        </Box>
      )}
    </>
  );
}

function DelegateRun({ d, onReuse, onOpen }: { d: DelegateState; onReuse?: (p: string) => void; onOpen?: (f: string) => void }) {
  const { t } = useTranslation();
  const running = d.state === 'start' || d.state === 'progress';
  const now = useNow(running);
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const onScroll = useFollow(list, d.log.length);
  const result = d.state === 'stopped' ? t('prompt.run.stoppedNote') : d.result;
  // the final assistant message is both the last `say` and the answer: draw it once
  const allSegments = turnSegments(d.log);
  const tail = allSegments.at(-1);
  const sayText = tail?.type === 'say' ? tail.text.trim() : '';
  const resultText = result?.trim() ?? '';
  const segments = !running && result && sayText && (sayText === resultText || (sayText.length > 20 && resultText.startsWith(sayText)))
    ? allSegments.slice(0, -1)
    : allSegments;
  const last = d.log.at(-1);
  // steps are folded by default, even while running: the newest one stays in view as a single line
  const shown = open ? segments : running ? segments.slice(-1) : [];
  const quiet = running ? Math.floor((now - (last?.at ?? d.startedAt)) / 1000) : 0;
  const took = elapsedLabel(t, (d.endedAt ?? now) - d.startedAt);
  const changed = d.files.filter((f) => !f.startsWith('.'));
  const steps = d.log.filter((e) => 'step' in e).length;
  const lastSay = [...segments].reverse().find((s) => s.type === 'say');
  const streamText = running && d.stream && !(lastSay?.type === 'say' && (lastSay.text.startsWith(d.stream) || d.stream.startsWith(lastSay.text))) ? d.stream : undefined;

  const title = running
    ? d.log.length
      ? t('prompt.run.claudeWorking')
      : t('prompt.run.claudeStarting')
    : d.state === 'done'
      ? d.undone
        ? t('prompt.run.claudeUndone')
        : t('prompt.run.claudeDone')
      : d.state === 'stopped'
        ? t('prompt.run.stopped')
        : t('prompt.run.claudeFailed');

  return (
    <section className={`runfeed ${running ? 'running' : d.state}`} data-state={d.state} aria-label={t('prompt.run.claudeProgress')} aria-live="polite">
      <Box className="run-ask">
        <UserBubble text={d.prompt} />
      </Box>
      <header className="run-head">
        <span className="run-state">{running ? <Spinner size={16} /> : d.state === 'done' ? <Done /> : <Failed />}</span>
        <b>{title}</b>
        <span className="run-time">{running ? t('prompt.run.elapsedSoFar', { took }) : t('prompt.run.took', { took })}</span>
        {steps > 0 && (
          <button className="run-link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t('prompt.run.steps', { count: steps })} <Chevron open={open} />
          </button>
        )}
        <span className="run-actions">
          {running ? (
            <button className="btn outline sm run-stop" onClick={() => stopRun({ kind: 'delegate', id: d.id })}>{t('common.stop')}</button>
          ) : (
            <>
              {Object.keys(d.after).length > 0 && !d.undone && (
                <button className="btn outline sm" onClick={() => undoDelegate(d.id)} title={t('prompt.run.undoAllHint')}>
                  <UndoAll /> {t('prompt.run.undoAll')}
                </button>
              )}
              {d.state !== 'done' && onReuse && (
                <button className="btn outline sm" onClick={() => onReuse(d.prompt)} title={t('prompt.run.reuseHint')}>
                  <Reuse /> {t('prompt.run.reuse')}
                </button>
              )}
              <button className="ib sm" aria-label={t('prompt.run.collapse')} onClick={close}>
                <Close />
              </button>
            </>
          )}
        </span>
      </header>
      {!open && running && <LiveLine entry={last} quiet={quiet} onReuse={onReuse} />}
      {/* a message sent into the turn stays visible after the turn ends, so an undelivered one is never lost */}
      {!open && !running && shown.length === 0 && segments.filter((s) => s.type === 'interject').map((s, i) => (
        <Segment key={`interject-${i}`} s={s} live={false} onReuse={onReuse} />
      ))}
      {open && (
        <Box ref={list} onScroll={onScroll} sx={{ display: 'flex', flexDirection: 'column', gap: '8px', minHeight: 0, overflow: 'auto', maxHeight: '38vh' }}>
          {shown.map((s, i) => <Segment key={i} s={s} live={running && i === shown.length - 1} onReuse={onReuse} />)}
          {running && (!last || 'say' in last || 'interject' in last || quiet >= 8) && (
            <Box className="run-wait" sx={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'text.secondary' }}>
              <CircularProgress size={12} />
              <Typography variant="body2" sx={{ color: 'inherit' }}>
                {quiet >= 8 ? t('prompt.run.thinkingQuiet', { count: quiet }) : t('prompt.run.thinking')}
              </Typography>
            </Box>
          )}
        </Box>
      )}
      {running && streamText && <AssistantBlock text={streamText} streaming />}
      {!running && result && (d.state === 'done' ? <AssistantBlock text={result} /> : <Notice text={result} tone={d.state === 'stopped' ? 'muted' : 'error'} />)}
      <RunFiles
        changed={changed}
        label={running ? t('prompt.run.filesChanging') : d.undone ? t('prompt.run.filesRestored') : t('prompt.run.filesChanged')}
        onOpen={onOpen}
      />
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
      {f.prompt && <Box className="run-ask"><CodeAsk text={f.prompt} /></Box>}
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

/** The hand-typed jQuery sentence, kept monospace (the ported bubble is the same shape). */
function CodeAsk({ text }: { text: string }) {
  return (
    <Box className="turn-bubble" sx={{ maxWidth: '80%', px: '16px', py: '10px', borderRadius: '12px', borderBottomRightRadius: '4px', bgcolor: 'action.hover', overflow: 'hidden' }}>
      <Typography sx={{ fontFamily: '"Fira Code", "Cascadia Code", ui-monospace, "SF Mono", Consolas, Menlo, monospace', fontSize: '0.75rem', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {text}
      </Typography>
    </Box>
  );
}

/** Grow a one-line textarea with what is typed, up to its CSS max-height (`again` measures it anew). */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, again = 0) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [ref, value, again]);
}
