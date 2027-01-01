import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Stack } from '@mui/material';
import { MODE_FALLBACK_KIND, OMITTED_KIND, readPageHref, requestsOf, type Turn } from '@dc/core';
import { CodeBlock, ReferenceProvider, preloadCodeBlock, preloadMarkdown, TimeDivider, Transcript as Record, buildTranscript, timeMarks, useDayRollover, type ReferenceHost, type Respond, type TranscriptEntry } from '@tingly/transcript';
import { emptyIndex } from '@tingly/transcript/references';
import { useStore } from '../store';
import { permissionModeLabel } from '../agentMode';
import { undoDelegate } from '../editEngine';
import { answerRequest } from '../claude';
import { followPageLink } from '../pageLink';
import { agentSlot } from '../sdk/runtime';
import { useTurns } from '../turns';
import { RunFiles } from './RunFiles';
import { VerificationLine } from './RunFeed';
import { ArrowDown } from './icons';
import { MESSAGE_GAP, Notice, TurnActions, sourceLabel } from './agent/Conversation';
import { PendingRequests } from './agent/RequestCard';

/**
 * The conversation of a project: every request, what the agent did about it, what it answered
 * and which files it changed, oldest first. Each turn's record is already Tingly Box's transcript
 * entries (core writes them, `Turn.entries`), drawn by its own transcript (`@tingly/transcript`,
 * synced into `@tingly/transcript`); what only Design has (changed files, the check, undo, back to
 * prompt) is the turn's footer under it, and Design's own kinds of entry are drawn through
 * `renderCustom`. Time marks sit between turns. See .design/chat-panel.md and .design/chat-transcript.md.
 */

type Actions = {
  /** show a file the turn changed */
  onOpen?: (file: string) => void;
  /** put the request back in the box */
  onReuse?: (prompt: string) => void;
};

/** A link in a reply to one of the project's pages opens it here, not in a new tab. */
const references: ReferenceHost = {
  index: emptyIndex,
  linkTarget: (href) => (readPageHref(href) ? { open: () => void followPageLink(href) } : null),
};

/** What only Design has under a turn: how it ended, its check, the files it changed and its actions. */
function TurnFooter({ turn, latest, onOpen, onReuse }: { turn: Turn } & Actions & { latest?: boolean }) {
  const { t } = useTranslation();
  const running = turn.state === 'running';
  const changed = turn.files.filter((f) => !f.startsWith('.'));
  const undone = useStore((s) => !!s.delegates.find((d) => d.id === turn.id)?.undone);
  const canUndo = useStore((s) => {
    if (!latest || running) return false;
    const d = s.delegates.find((x) => x.id === turn.id);
    return !!d && !d.undone && Object.keys(d.after).length > 0;
  });
  const ending = turn.state === 'stopped' ? t('prompt.run.stoppedNote') : turn.state === 'error' ? turn.answer : undefined;
  const parts = [
    !running && ending ? <Notice key="end" text={ending} tone={turn.state === 'stopped' ? 'muted' : 'error'} /> : null,
    !running && turn.verification ? <VerificationLine key="check" v={turn.verification} /> : null,
    !running && undone ? <Notice key="undone" text={t('prompt.run.claudeUndone')} tone="muted" className="run-undone" /> : null,
    changed.length ? (
      <RunFiles
        key="files"
        changed={changed}
        label={running ? t('prompt.run.filesChanging') : undone ? t('prompt.run.filesRestored') : t('prompt.run.filesChanged')}
        onOpen={onOpen}
      />
    ) : null,
    !running && (canUndo || onReuse) ? (
      <TurnActions key="actions" onUndo={canUndo ? () => undoDelegate(turn.id) : null} onReuse={onReuse ? () => onReuse(turn.prompt) : null} />
    ) : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return <Stack spacing={1.5} className="turn-footer" sx={{ minWidth: 0 }}>{parts}</Stack>;
}

/** The reply being written now, unless it is the one that already arrived. */
function withStream(entries: TranscriptEntry[], stream: string | undefined): TranscriptEntry[] {
  if (!stream) return entries;
  const last = entries.at(-1);
  if (last && !last.kind && last.role === 'assistant' && (last.content.startsWith(stream) || stream.startsWith(last.content))) return entries;
  return [...entries, { role: 'assistant', content: stream, timestamp: new Date().toISOString() }];
}

/** One turn: its record (the person's words, what the agent did and said), then Design's footer. */
const TurnView = memo(function TurnView({ turn, latest, first, onOpen, onReuse }: { turn: Turn; latest: boolean; first: boolean } & Actions) {
  const { t } = useTranslation();
  const running = turn.state === 'running';
  // the answer being written now
  const stream = useStore((s) => (running ? s.delegates.find((d) => d.id === turn.id)?.stream : undefined));
  const source = sourceLabel(t, turn.source);
  const entries = useMemo(() => {
    // core's entries are Tingly Box's (this stops compiling if the two part); the column's first
    // turn has nothing above it for a new conversation to set apart from
    const shown: TranscriptEntry[] = first && turn.entries[0]?.kind === 'command' ? turn.entries.slice(1) : turn.entries;
    return withStream(shown, running ? stream : undefined);
  }, [turn.entries, first, running, stream]);
  const blocks = useMemo(() => buildTranscript(entries), [entries]);
  const pendingRequestId = running ? requestsOf(turn.entries).find((r) => !r.decision)?.request.id : undefined;
  // a host that draws request cards itself keeps them; the record then shows only the asked line
  const hosted = !!agentSlot('RequestCard');
  const respond = useCallback<Respond>(
    (requestId, approved, answer, remember) => {
      const ask = turn.entries.some((e) => e.request_id === requestId && e.kind === 'ask_request');
      return answerRequest(turn.id, requestId, ask ? { allow: true, answer } : { allow: approved, scope: remember ? 'run' : 'once' });
    },
    [turn.entries, turn.id],
  );
  const rememberLabel = useCallback(() => t('prompt.request.allowRun'), [t]);
  // where the person's words came from, when not this editor ("From the command line")
  const messageSource = useCallback((e: TranscriptEntry) => (source && e.id === `turn:${turn.id}` ? source : null), [source, turn.id]);
  // Design's own kinds of entry
  const renderCustom = useCallback(
    (e: TranscriptEntry) => {
      if (e.kind === OMITTED_KIND) return <Notice text={t('prompt.chat.omitted', { count: (e.payload as { count?: number } | undefined)?.count ?? 0 })} tone="muted" />;
      if (e.kind === MODE_FALLBACK_KIND) {
        const { asked = '', mode = '' } = (e.payload ?? {}) as { asked?: string; mode?: string };
        return <Notice text={t('prompt.chat.modeFallback', { asked: permissionModeLabel(asked), mode: permissionModeLabel(mode) })} tone="muted" className="mode-fallback" />;
      }
      return null;
    },
    [t],
  );
  return (
    <article className="turn" data-turn={turn.id} data-state={turn.state}>
      <Box
        className={`turn-body ${running ? 'running' : turn.state}`}
        sx={{
          minWidth: 0,
          // the editor's own actions stay quiet: one hover (or keyboard focus) away, as the message copy is
          '& .turn-actions': { opacity: 0, transition: 'opacity 120ms' },
          '&:hover .turn-actions, &:focus-within .turn-actions': { opacity: 1 },
          // the answer's copy row is one hover away from anywhere in the turn, not only from the answer itself
          '&:hover .message-actions, &:focus-within .message-actions': { opacity: 1, pointerEvents: 'auto' },
          '@media (hover: none)': { '& .turn-actions': { opacity: 1 } },
        }}
      >
        <Stack spacing={MESSAGE_GAP} sx={{ minWidth: 0 }}>
          <Record
            blocks={blocks}
            working={running}
            pendingRequestId={hosted ? undefined : pendingRequestId}
            onRespond={respond}
            rememberLabel={rememberLabel}
            codeBlock={CodeBlock}
            messageSource={messageSource}
            renderCustom={renderCustom}
            timeMarked={false}
          />
          {hosted && running && <PendingRequests runId={turn.id} entries={turn.entries} />}
          <TurnFooter turn={turn} latest={latest} onOpen={onOpen} onReuse={onReuse} />
        </Stack>
      </Box>
    </article>
  );
});

/** The column's body: the turns, following the newest one unless the person scrolled up to read. */
export function Transcript({ onOpen, onReuse, hidden }: Actions & { hidden?: boolean }) {
  const { t } = useTranslation();
  const turns = useTurns();
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  // where the follower last put the scroll; a person scrolling up moves above it
  const lastTop = useRef(0);
  // a jump in flight: its own smooth-scroll events must not count as the person leaving
  const jumping = useRef(false);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [away, setAway] = useState(false);
  const [fresh, setFresh] = useState(false);
  const last = turns.at(-1);
  // what changes as the newest turn (or the text it is writing) grows
  const streamLength = useStore((s) => (last ? (s.delegates.find((d) => d.id === last.id)?.stream?.length ?? 0) : 0));
  const mark = `${turns.length}:${last?.entries.length ?? 0}:${last?.state}:${last?.answer?.length ?? 0}:${streamLength}`;
  const marks = timeMarks(turns.map((turn) => new Date(turn.startedAt).toISOString()));
  useDayRollover(turns.length > 0);

  // the Markdown engine and the highlighter are chunks of their own: fetch them as the column opens, not at the first reply
  useEffect(() => {
    void preloadMarkdown();
    void preloadCodeBlock();
  }, []);

  // while a feed is on screen, finished runs are told here rather than by a toast
  useEffect(() => {
    useStore.setState((s) => ({ feeds: s.feeds + 1 }));
    return () => useStore.setState((s) => ({ feeds: s.feeds - 1 }));
  }, []);

  const pinEnd = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  };

  useLayoutEffect(() => {
    if (hidden) return;
    if (pinned.current) {
      pinEnd();
      setAway(false);
    }
  }, [mark, hidden]);
  useEffect(() => () => clearTimeout(jumpTimer.current), []);

  // the pane opens, a font arrives or a picture loads: while the person has not scrolled up, the end stays in view
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const keepEnd = () => {
      if (!pinned.current) return;
      pinEnd();
      setAway(false);
    };
    const raf = requestAnimationFrame(keepEnd);
    // Markdown is parsed after the first paint and fonts land later: follow the end once each has settled
    const timers = [80, 300, 900].map((ms) => setTimeout(keepEnd, ms));
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(keepEnd);
    if (ro && el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      ro?.disconnect();
    };
  }, [mark, hidden]);

  const prevState = useRef(last?.state);
  useEffect(() => {
    if (prevState.current === 'running' && last && last.state !== 'running' && !pinned.current) setFresh(true);
    prevState.current = last?.state;
  }, [last]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (atBottom) {
      pinned.current = true;
      jumping.current = false;
      lastTop.current = el.scrollTop;
      setAway(false);
      setFresh(false);
      return;
    }
    if (jumping.current) return;
    // not at the end, yet not above where the follower was: the content grew, not the person
    if (pinned.current && el.scrollTop >= lastTop.current - 1) {
      pinEnd();
      setAway(false);
      return;
    }
    pinned.current = false;
    setAway(true);
  };
  const jump = () => {
    const el = box.current;
    if (!el) return;
    pinned.current = true;
    jumping.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setAway(false);
    setFresh(false);
    // a jump whose end never reports (nothing moved) must not deafen the column to scrolling
    clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => {
      jumping.current = false;
      if (pinned.current) pinEnd();
    }, 700);
  };
  // a wheel gesture during a jump is the person taking the column back
  const onWheel = () => {
    jumping.current = false;
    clearTimeout(jumpTimer.current);
  };

  return (
    <div className="chat-feed-wrap" hidden={hidden}>
      <div className="chat-feed" ref={box} onScroll={onScroll} onWheel={onWheel} role="log" aria-live="polite" aria-label={t('common.pane.chat')}>
        {turns.length === 0 ? (
          <p className="chat-empty">{t('prompt.chat.empty')}</p>
        ) : (
          <ReferenceProvider value={references}>
          <Stack spacing={MESSAGE_GAP} sx={{ minWidth: 0 }}>
            {turns.map((turn, i) => (
              <Fragment key={turn.id}>
                {marks.get(i) && <TimeDivider mark={marks.get(i)!} />}
                <TurnView turn={turn} latest={i === turns.length - 1} first={i === 0} onOpen={onOpen} onReuse={onReuse} />
              </Fragment>
            ))}
          </Stack>
          </ReferenceProvider>
        )}
      </div>
      {away && (
        <button className={`chat-jump${fresh ? ' fresh' : ''}`} onClick={jump} title={fresh ? t('prompt.chat.jumpNew') : t('prompt.chat.jump')}>
          <ArrowDown /> {t('prompt.chat.jump')}
        </button>
      )}
    </div>
  );
}
