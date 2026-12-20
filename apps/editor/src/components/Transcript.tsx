import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Box, Stack } from '@mui/material';
import type { Turn } from '@dc/core';
import { useStore } from '../store';
import { undoDelegate } from '../editEngine';
import { useTurns } from '../turns';
import { RunFiles } from './RunFiles';
import { VerificationLine } from './RunFeed';
import { ArrowDown } from './icons';
import {
  AssistantBlock,
  MESSAGE_GAP,
  Notice,
  SegmentList,
  StreamingBlock,
  TimeDivider,
  TurnActions,
  UserBubble,
  WorkingLine,
  sourceLabel,
  turnSegments,
  useDayRollover,
  workingVerb,
} from './agent/Conversation';
import { timeMarks } from './agent/timeMarks';

/**
 * The conversation of a project: every request, what the agent did about it, what it answered
 * and which files it changed, oldest first. The presentation is Tingly Box's transcript
 * (`apps/editor/src/components/agent/Conversation.tsx`, ported from
 * tingly-box frontend/packages/projects/src/transcript @ 3489a4dd9): the person's words are a
 * right-aligned bubble, the agent's words are full-width Markdown, a run of calls folds to one
 * quiet line of counts, and the exact time and a copy button sit one hover away. The left column
 * shows all of it (`Transcript`), the history above the bottom bar shows the same turns as rows
 * (`TurnBody` under each). See .design/chat-panel.md and .design/chat-transcript.md.
 */

type Actions = {
  /** show a file the turn changed */
  onOpen?: (file: string) => void;
  /** put the request back in the box */
  onReuse?: (prompt: string) => void;
};

/** Everything about a turn except the request: the process, the answer and the files. */
export function TurnBody({ turn, latest, onOpen, onReuse }: { turn: Turn } & Actions & { latest?: boolean }) {
  const { t } = useTranslation();
  const running = turn.state === 'running';
  const changed = turn.files.filter((f) => !f.startsWith('.'));
  // the answer being written now, and whether the run's changes can be taken back
  const stream = useStore((s) => (running ? s.delegates.find((d) => d.id === turn.id)?.stream : undefined));
  const undone = useStore((s) => !!s.delegates.find((d) => d.id === turn.id)?.undone);
  const canUndo = useStore((s) => {
    if (!latest || running) return false;
    const d = s.delegates.find((x) => x.id === turn.id);
    return !!d && !d.undone && Object.keys(d.after).length > 0;
  });
  const segments = turnSegments(turn.steps);
  const answer = turn.state === 'stopped' ? t('prompt.run.stoppedNote') : turn.answer;
  // The server records each assistant message as a `say` and keeps the last one as the answer too:
  // draw that final reply once, as the answer, not twice.
  const tail = segments.at(-1);
  // the stored `say` is cut to 300 characters, so the final reply often is a prefix of the answer
  const sayText = tail?.type === 'say' ? tail.text.trim() : '';
  const answerText = answer?.trim() ?? '';
  const shown = answer && sayText && (sayText === answerText || (sayText.length > 20 && answerText.startsWith(sayText)))
    ? segments.slice(0, -1)
    : segments;
  // While the reply is still arriving, one of the two is the whole reply and the other its prefix.
  const lastSay = [...shown].reverse().find((s) => s.type === 'say');
  const streamText = running && stream && !(lastSay?.type === 'say' && (lastSay.text.startsWith(stream) || stream.startsWith(lastSay.text)))
    ? stream
    : undefined;

  return (
    <Box
      className={`turn-body ${running ? 'running' : turn.state}`}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: MESSAGE_GAP,
        minWidth: 0,
        // the editor's own actions stay quiet: one hover (or keyboard focus) away, as the message copy is
        '& .turn-actions': { opacity: 0, transition: 'opacity 120ms' },
        '&:hover .turn-actions, &:focus-within .turn-actions': { opacity: 1 },
        // the answer's copy row is one hover away from anywhere in the turn, not only from the answer itself
        '&:hover .message-actions, &:focus-within .message-actions': { opacity: 1, pointerEvents: 'auto' },
        '@media (hover: none)': { '& .turn-actions': { opacity: 1 }, '& .message-actions': { opacity: 1, pointerEvents: 'auto' } },
      }}
    >
      <SegmentList segments={shown} live={running} runId={turn.id} onReuse={onReuse} />
      {running && streamText && <StreamingBlock text={streamText} />}
      {running && <WorkingLine verb={workingVerb(turn.steps)} since={turn.startedAt} />}
      {!running && answer && (
        turn.state === 'done'
          ? <AssistantBlock text={answer} at={turn.endedAt} />
          : <Notice text={answer} tone={turn.state === 'stopped' ? 'muted' : 'error'} />
      )}
      {!running && <VerificationLine v={turn.verification} />}
      {!running && undone && <Notice text={t('prompt.run.claudeUndone')} tone="muted" className="run-undone" />}
      <RunFiles
        changed={changed}
        label={running ? t('prompt.run.filesChanging') : undone ? t('prompt.run.filesRestored') : t('prompt.run.filesChanged')}
        onOpen={onOpen}
      />
      {!running && (canUndo || onReuse) && (
        <TurnActions
          onUndo={canUndo ? () => undoDelegate(turn.id) : null}
          onReuse={onReuse ? () => onReuse(turn.prompt) : null}
        />
      )}
    </Box>
  );
}

const TurnView = memo(function TurnView({ turn, latest, first, ...actions }: { turn: Turn; latest: boolean; first: boolean } & Actions) {
  const { t } = useTranslation();
  const source = sourceLabel(t, turn.source);
  return (
    <article className="turn" data-turn={turn.id} data-state={turn.state}>
      {!first && turn.continued === false && (
        <Box component="div" className="turn-divider">
          {t('prompt.chat.newConversation')}
        </Box>
      )}
      <UserBubble text={turn.prompt} at={turn.startedAt} source={source} />
      <TurnBody turn={turn} latest={latest} {...actions} />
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
  const mark = `${turns.length}:${last?.steps.length ?? 0}:${last?.state}:${last?.answer?.length ?? 0}:${streamLength}`;
  const marks = timeMarks(turns.map((turn) => new Date(turn.startedAt).toISOString()));
  useDayRollover(turns.length > 0);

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
          <Stack spacing={MESSAGE_GAP} sx={{ minWidth: 0 }}>
            {turns.map((turn, i) => (
              <Fragment key={turn.id}>
                {marks.get(i) && <TimeDivider mark={marks.get(i)!} />}
                <TurnView turn={turn} latest={i === turns.length - 1} first={i === 0} onOpen={onOpen} onReuse={onReuse} />
              </Fragment>
            ))}
          </Stack>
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
