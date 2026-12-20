import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { alpha, type SxProps, type Theme } from '@mui/material/styles';
import { Box, Button, CircularProgress, Collapse, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { elapsed, type AgentDecision, type AgentRequest, type AgentStep, type InterjectionState, type TurnEntry } from '@dc/core';
import { RequestCard, RequestLine } from './RequestCard';
import { ChatMarkdown } from '../ChatMarkdown';
import { Check, Chevron, CopyPicture, Failed, Info, Reuse, StepEdit, StepPlan, StepRead, StepRun, StepSearch, UndoAll } from '../icons';
import { exactLabel, fullLabel, markLabel, nextMidnight, type TimeMark } from './timeMarks';

/**
 * The conversation's presentation, ported from Tingly Box's transcript
 * (frontend/packages/projects/src/transcript @ tingly-box@3489a4dd9:
 * Transcript.tsx, conversationStyles.ts, model.ts). The editor's model is a
 * `Turn` (core's transcript.ts), not agentboot entries, so the parts Tingly
 * Box reads from its own model — tool input/output, approvals, questions,
 * subagents, the checklist — have no counterpart here and are left out; the
 * parts both have (user and assistant messages, one call per line, a run folded
 * to its counts, the working line, time marks, copy) keep Tingly Box's numbers
 * and behaviour. Tingly Box's theme spacing is 8 px; the editor's MUI theme uses
 * 4 px, so every `sx` value below is the ported 8 px number written out.
 */

/** Between two blocks (Tingly Box's `messageSpacing = 3`, at its 8 px unit). */
export const MESSAGE_GAP = '24px';

export const conversationText = {
  color: 'text.primary',
  fontSize: '0.875rem',
  lineHeight: 1.65,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  m: 0,
} satisfies SxProps<Theme>;

/** A user message's bubble: Tingly Box's `userBubble` (alpha of the accent, 12/12/4 corners). */
const userBubble = (theme: Theme) => ({
  maxWidth: '80%',
  bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.16 : 0.08),
  border: '1px solid',
  borderColor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.2 : 0.1),
  px: '16px',
  py: '10px',
  borderRadius: '12px',
  borderBottomRightRadius: '4px',
});

/** The row a call or a run is read on: quiet, one line, lifted on hover (Tingly Box's DisclosureRow `inline`). */
const rowSx = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  minWidth: 0,
  px: '4px',
  mx: '-4px',
  py: '2px',
  borderRadius: '8px',
  color: 'text.secondary',
  userSelect: 'none',
  '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
  '&:focus-visible': { boxShadow: (theme: Theme) => `inset 0 0 0 2px ${theme.palette.primary.main}` },
} satisfies SxProps<Theme>;

const mono = { fontFamily: '"Fira Code", "Cascadia Code", ui-monospace, "SF Mono", Consolas, Menlo, monospace', fontSize: '0.75rem' } as const;


/** `formatDuration` from Tingly Box, worded by the editor's own `prompt.elapsed`. */
export function elapsedLabel(t: TFunction, ms: number): string {
  const { m, s } = elapsed(ms);
  return m ? t('prompt.elapsed.minutes', { m, ss: String(s).padStart(2, '0') }) : t('prompt.elapsed.seconds', { s });
}

/**
 * A row's open state, ported from Tingly Box's `useExpanded`: it follows "expand all"
 * (or `auto`, for what should be open until the person says otherwise), and a row's
 * own toggle holds until "expand all" is flipped again.
 */
function useExpanded(expandAll: boolean, auto = false): [boolean, () => void] {
  const [toggled, setToggled] = useState<{ under: boolean; open: boolean } | null>(null);
  const open = toggled?.under === expandAll ? toggled.open : expandAll || auto;
  return [open, () => setToggled({ under: expandAll, open: !open })];
}

// ---------------------------------------------------------------------------
// time marks

/** Re-render at local midnight, so "Today" turns into "Yesterday" while the page stays open. */
export function useDayRollover(on: boolean): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const now = Date.now();
    const timer = setTimeout(() => tick((n) => n + 1), Math.max(1000, nextMidnight(now) - now + 1000));
    return () => clearTimeout(timer);
  });
}

/** A quiet, centred "when" between two blocks, named for a screen reader by the full date and time. */
export function TimeDivider({ mark }: { mark: TimeMark }) {
  const { i18n } = useTranslation();
  const full = fullLabel(mark.at, i18n.language);
  const line = <Box sx={{ flex: 1, borderTop: '1px solid', borderColor: 'divider' }} />;
  return (
    <Stack
      className="time-divider"
      role="separator"
      aria-label={full}
      title={full}
      data-time-divider={mark.day ? 'day' : 'hour'}
      direction="row"
      spacing={'12px'}
      sx={{ alignItems: 'center', color: 'text.secondary' }}
    >
      {line}
      <Typography component="time" dateTime={mark.at} variant="caption" sx={{ color: 'inherit', fontWeight: mark.day ? 600 : 400, whiteSpace: 'nowrap' }}>
        {markLabel(mark, i18n.language)}
      </Typography>
      {line}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// a message's quiet action row: its exact time and its copy button

const stampHost = {
  position: 'relative',
  '& .message-actions': { opacity: 0, pointerEvents: 'none', transition: 'opacity 120ms' },
  '@media (hover: hover)': {
    '&:hover .message-actions, &:focus-within .message-actions': { opacity: 1, pointerEvents: 'auto' },
  },
  '@media (hover: none)': { '& .message-actions': { opacity: 1, pointerEvents: 'auto' } },
} satisfies SxProps<Theme>;

/** Copies one message's own text (raw Markdown, never the rendered output), and says so in place. */
function MessageCopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    clearTimeout(timer.current);
    const done = (ok: boolean) => {
      setState(ok ? 'copied' : 'failed');
      timer.current = setTimeout(() => setState('idle'), 1600);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
    else done(false);
  };
  const label = state === 'copied' ? t('common.copied') : state === 'failed' ? t('prompt.chat.copyFailed') : t('common.copy');
  return (
    <Tooltip title={label}>
      <IconButton
        size="small"
        aria-label={label}
        data-copy-state={state}
        onClick={copy}
        sx={{ p: '5px', color: state === 'copied' ? 'success.main' : state === 'failed' ? 'error.main' : 'text.secondary' }}
      >
        {state === 'copied' ? <Check size={14} /> : state === 'failed' ? <Failed size={14} /> : <CopyPicture size={14} />}
      </IconButton>
    </Tooltip>
  );
}

function MessageStamp({ at }: { at: number }) {
  const { i18n } = useTranslation();
  const exact = exactLabel(new Date(at).toISOString(), i18n.language);
  if (!exact) return null;
  return (
    <Typography
      className="message-stamp"
      component="time"
      dateTime={new Date(at).toISOString()}
      aria-hidden
      variant="caption"
      sx={{
        color: 'text.secondary',
        fontSize: '11px',
        whiteSpace: 'nowrap',
        display: 'none',
        '@media (hover: hover)': { display: 'block' },
      }}
    >
      {exact}
    </Typography>
  );
}

function MessageActions({ at, text }: { at: number; text?: string }) {
  return (
    <Box className="message-actions" sx={{ position: 'absolute', right: 0, bottom: '100%', display: 'flex', alignItems: 'center', gap: '4px' }}>
      <MessageStamp at={at} />
      {text !== undefined && <MessageCopyButton text={text} />}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// messages

/** Who a request came from, when it was not typed in this editor. */
export function sourceLabel(t: TFunction, source: 'editor' | 'cli' | 'mcp'): string | undefined {
  if (source === 'editor') return undefined;
  return source === 'cli' ? t('prompt.chat.fromCli') : t('prompt.chat.fromMcp');
}

/** The person's words: a right-aligned bubble, its time and copy a hover away (Tingly Box's UserBubble). */
export function UserBubble({ text, at, source }: { text: string; at?: number; source?: string }) {
  return (
    <Box
      className="turn-ask"
      sx={[{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', minWidth: 0 }, stampHost]}
    >
      {at !== undefined && <MessageActions at={at} text={text} />}
      {source && (
        <Typography className="turn-who" variant="caption" sx={{ color: 'text.secondary', mb: '2px' }}>
          <Box component="span" className="turn-source">
            {source}
          </Box>
        </Typography>
      )}
      {text.trim() !== '' && (
        <Box className="turn-bubble" sx={[userBubble, { overflow: 'hidden' }]}>
          <Typography sx={conversationText}>{text}</Typography>
        </Box>
      )}
    </Box>
  );
}

/** One of the agent's replies: full-width Markdown, no frame, a time and copy a hover away. */
export function AssistantBlock({ text, at, streaming, say = false }: { text: string; at?: number; streaming?: boolean; say?: boolean }) {
  return (
    <Box className={say ? 'run-say' : undefined} sx={at !== undefined ? [stampHost, { minWidth: 0 }] : { minWidth: 0 }}>
      {at !== undefined && <MessageActions at={at} text={text} />}
      <ChatMarkdown text={text} streaming={streaming} className={say ? 'conv-md' : 'run-result md conv-md'} />
    </Box>
  );
}

/** A message sent into the running turn, and what became of it (the server's state, never a guess). */
export function InterjectBubble({ text, state, onReuse }: { text: string; state: InterjectionState; onReuse?: (prompt: string) => void }) {
  const { t } = useTranslation();
  const tone = state === 'failed' ? 'error.main' : state === 'read' ? 'success.main' : 'primary.main';
  return (
    <Box className={`run-interject ${state}`} data-state={state} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px', minWidth: 0 }}>
      <Box sx={[userBubble, { maxWidth: '85%', px: '12px', py: '7px', overflow: 'hidden' }]}>
        <Typography sx={{ ...conversationText, fontSize: '0.85rem' }}>{text}</Typography>
      </Box>
      <Stack direction="row" spacing={'6px'} sx={{ alignItems: 'center', minWidth: 0 }}>
        <Typography className="run-interject-state" variant="caption" sx={{ color: tone }}>
          {t(`prompt.interject.${state}`)}
        </Typography>
        {state === 'failed' && onReuse && (
          <Button size="small" variant="text" onClick={() => onReuse(text)} sx={{ minWidth: 0, px: '4px', py: 0, fontSize: '0.7rem', lineHeight: 1.4 }}>
            {t('prompt.interject.resend')}
          </Button>
        )}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// a run of calls

/** What a run of calls did, counted by what a reader asks about (Tingly Box's `summarizeRun`). */
export interface RunSummary {
  read: number;
  searched: number;
  commands: number;
  edited: number;
  other: number;
  durationMs?: number;
}

export function summarizeSteps(steps: AgentStep[], at: number[] = []): RunSummary {
  const sum: RunSummary = { read: 0, searched: 0, commands: 0, edited: 0, other: 0 };
  const edited = new Set<string>();
  for (const [i, s] of steps.entries()) {
    if (s.kind === 'read') sum.read++;
    else if (s.kind === 'search') sum.searched++;
    else if (s.kind === 'run') sum.commands++;
    else if (s.kind === 'edit') edited.add(s.changed ?? s.target ?? String(i));
    else sum.other++;
  }
  sum.edited = edited.size;
  if (at.length > 1) {
    const ms = Math.max(...at) - Math.min(...at);
    if (ms >= 1000) sum.durationMs = ms;
  }
  return sum;
}

/** A run folds into one line once it has this many calls (Tingly Box's `FOLD_MIN_CALLS`). */
const FOLD_MIN_CALLS = 2;

export function summaryText(t: TFunction, sum: RunSummary): string {
  const parts = [
    sum.read > 0 && t('prompt.run.summary.read', { count: sum.read }),
    sum.searched > 0 && t('prompt.run.summary.searched', { count: sum.searched }),
    sum.commands > 0 && t('prompt.run.summary.commands', { count: sum.commands }),
    sum.edited > 0 && t('prompt.run.summary.edited', { count: sum.edited }),
    sum.other > 0 && t('prompt.run.summary.other', { count: sum.other }),
  ].filter(Boolean) as string[];
  return parts.map((p, i) => (i === 0 ? p.charAt(0).toUpperCase() + p.slice(1) : p)).join(t('prompt.run.summary.join'));
}

function StepIcon({ step, live }: { step: AgentStep; live: boolean }) {
  if (live) return <CircularProgress size={12} sx={{ flexShrink: 0 }} />;
  switch (step.kind) {
    case 'read':
      return <StepRead />;
    case 'search':
      return <StepSearch />;
    case 'edit':
      return <StepEdit />;
    case 'run':
      return <StepRun />;
    case 'plan':
      return <StepPlan />;
    default:
      return <StepRun />;
  }
}

/** The verb + concrete thing of a call, with the target set in mono where the sentence carries it. */
function StepLabel({ step }: { step: AgentStep }) {
  const { t } = useTranslation();
  const label = t(`prompt.step.${step.op}`, { target: step.target ?? '', within: step.within ?? '' });
  const target = step.target ?? '';
  const at = target ? label.indexOf(target) : -1;
  if (at < 0) return <Typography variant="body2" sx={{ fontWeight: 600, color: 'inherit', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Typography>;
  return (
    <Typography component="span" variant="body2" noWrap sx={{ color: 'inherit', minWidth: 0, flex: 1 }}>
      <Box component="span" sx={{ fontWeight: 600 }}>{label.slice(0, at)}</Box>
      <Box component="span" sx={mono}>{target}</Box>
      <Box component="span" sx={{ fontWeight: 600 }}>{label.slice(at + target.length)}</Box>
    </Typography>
  );
}

/** One tool call on one quiet line: what it did, and a spinner while it is the one running. */
export function ToolRow({ step, live }: { step: AgentStep; live: boolean }) {
  return (
    <Box className={`run-step ${step.kind}${live ? ' current' : ''}`} data-op={step.op} sx={rowSx}>
      <StepIcon step={step} live={live} />
      <StepLabel step={step} />
    </Box>
  );
}

/** The stacked rows of a run, in order (Tingly Box's `RunRows`). */
function RunRows({ steps, live }: { steps: AgentStep[]; live: boolean }) {
  return (
    <Stack spacing={'2px'}>
      {steps.map((s, i) => (
        <ToolRow key={i} step={s} live={live && i === steps.length - 1} />
      ))}
    </Stack>
  );
}

/**
 * A run of calls with no reply in between: once it has a few calls it folds into one line saying
 * what it did, so a long turn reads as its replies, not as a wall of rows. The run still going stays
 * open and settles shut when the turn moves on; opened, it is the per-call rows (Tingly Box's ActivityRun).
 */
function ActivityRun({ steps, at, live = false }: { steps: AgentStep[]; at: number[]; live?: boolean }) {
  const { t } = useTranslation();
  const sum = useMemo(() => summarizeSteps(steps, at), [steps, at]);
  const [open, toggle] = useExpanded(false, live);
  const calls = sum.read + sum.searched + sum.commands + sum.edited + sum.other;
  if (calls < FOLD_MIN_CALLS) return <RunRows steps={steps} live={live} />;
  return (
    <Box>
      <Box
        component="button"
        type="button"
        className="run-link"
        aria-expanded={open}
        onClick={toggle}
        sx={[{ ...rowSx, width: '100%', border: 0, bgcolor: 'transparent', font: 'inherit', textAlign: 'left', cursor: 'pointer' }]}
      >
        <Info />
        <Typography variant="body2" noWrap sx={{ flex: 1, minWidth: 0, color: 'inherit' }}>
          {summaryText(t, sum)}
          {sum.durationMs !== undefined && <Box component="span" sx={{ ml: '6px' }}>· {elapsedLabel(t, sum.durationMs)}</Box>}
        </Typography>
        <Chevron open={open} />
      </Box>
      <Collapse in={open} unmountOnExit>
        <Box sx={{ mt: '4px', mb: '8px', pl: '12px', borderLeft: '2px solid', borderColor: 'divider' }}>
          <RunRows steps={steps} live={live} />
        </Box>
      </Collapse>
    </Box>
  );
}

/** What the live turn is doing, for the line under it. */
export type WorkingVerb = 'thinking' | 'running' | 'reading' | 'editing' | 'searching' | 'working';

const VERB_BY_KIND: Record<string, WorkingVerb> = { read: 'reading', search: 'searching', edit: 'editing', run: 'running', plan: 'working', other: 'working' };

/** The live turn's verb, from its last step or reply (Tingly Box's `workingState`). */
export function workingVerb(entries: TurnEntry[]): WorkingVerb {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if ('say' in e || 'interject' in e) return 'thinking';
    if ('step' in e) return VERB_BY_KIND[e.step.kind] ?? 'working';
  }
  return 'working';
}

/** Says the live turn is still going: what it is doing and for how long, so a stuck turn is told from a slow one. */
export function WorkingLine({ verb, since }: { verb: WorkingVerb; since: number }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const took = elapsedLabel(t, Math.max(0, now - since));
  return (
    <Stack role="status" data-working direction="row" spacing={'8px'} sx={{ alignItems: 'center', color: 'text.secondary', minWidth: 0 }}>
      <CircularProgress size={12} sx={{ flexShrink: 0 }} />
      <Typography variant="body2" sx={{ color: 'inherit' }}>{t(`prompt.run.verb.${verb}`)}</Typography>
      {took && <Typography variant="body2" sx={{ color: 'text.disabled', fontVariantNumeric: 'tabular-nums' }}>{took}</Typography>}
    </Stack>
  );
}

/** A stopped or failed turn's diagnostic line: red for a failure, quiet for a stop. */
export function Notice({ text, tone = 'error', className = 'run-notice' }: { text: string; tone?: 'error' | 'muted'; className?: string }) {
  return (
    <Stack direction="row" spacing={'6px'} sx={{ alignItems: 'flex-start', color: tone === 'error' ? 'error.main' : 'text.secondary', minWidth: 0 }}>
      {tone === 'error' ? <Failed size={16} /> : <Info size={14} />}
      <Typography className={className} component="p" variant="body2" sx={{ m: 0, color: 'inherit', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {text}
      </Typography>
    </Stack>
  );
}

/** These quiet actions are the editor's own (Tingly Box's host draws them): undo a run, reuse its words. */
export function TurnActions({ onUndo, onReuse }: { onUndo?: (() => void) | null; onReuse?: (() => void) | null }) {
  const { t } = useTranslation();
  if (!onUndo && !onReuse) return null;
  const sx = { color: 'text.secondary', minHeight: 24, px: '6px', fontSize: '0.72rem', '&:hover': { bgcolor: 'action.hover', color: 'text.primary' } } as const;
  return (
    <Box className="run-actions turn-actions" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', mt: '-12px' }}>
      {onUndo && (
        <Button size="small" variant="text" startIcon={<UndoAll />} onClick={onUndo} sx={sx}>
          {t('prompt.run.undoAll')}
        </Button>
      )}
      {onReuse && (
        <Button size="small" variant="text" startIcon={<Reuse />} onClick={onReuse} sx={sx}>
          {t('prompt.run.reuse')}
        </Button>
      )}
    </Box>
  );
}

/** The parts of a turn in the order it reads: runs of calls, the agent's replies, interjections. */
export type TurnSegment =
  | { type: 'run'; steps: AgentStep[]; at: number[] }
  | { type: 'say'; text: string; at?: number }
  | { type: 'interject'; text: string; state: InterjectionState; at: number }
  | { type: 'omitted'; count: number }
  /** the agent asked the person; `decision` once answered */
  | { type: 'request'; request: AgentRequest; decision?: AgentDecision };

export function turnSegments(entries: TurnEntry[]): TurnSegment[] {
  const out: TurnSegment[] = [];
  for (const e of entries) {
    if ('step' in e) {
      const last = out[out.length - 1];
      if (last?.type === 'run') {
        last.steps.push(e.step);
        last.at.push(e.at);
      } else out.push({ type: 'run', steps: [e.step], at: [e.at] });
    } else if ('say' in e) out.push({ type: 'say', text: e.say, at: e.at });
    else if ('interject' in e) out.push({ type: 'interject', text: e.interject, state: e.state, at: e.at });
    else if ('omitted' in e) out.push({ type: 'omitted', count: e.omitted });
    else if ('request' in e) out.push({ type: 'request', request: e.request });
    else if ('decision' in e) {
      const asked = out.find((s): s is Extract<TurnSegment, { type: 'request' }> => s.type === 'request' && s.request.id === e.decision.id && !s.decision);
      if (asked) asked.decision = e.decision;
    }
  }
  return out;
}

/** The reply currently being written, read the same way as the finished one. */
export function StreamingBlock({ text }: { text: string }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <ChatMarkdown text={text} streaming className="run-result md conv-md" />
    </Box>
  );
}

/** A renderer for a turn's segments, shared by the conversation column and the run card. */
export function SegmentList({ segments, live = false, runId, onReuse }: { segments: TurnSegment[]; live?: boolean; runId?: string; onReuse?: (prompt: string) => void }): ReactNode {
  const { t } = useTranslation();
  const lastRun = segments.reduce((found, s, i) => (s.type === 'run' ? i : found), -1);
  return (
    <>
      {segments.map((s, i) => {
        if (s.type === 'run') return <ActivityRun key={i} steps={s.steps} at={s.at} live={live && i === lastRun} />;
        if (s.type === 'say') return <AssistantBlock key={i} text={s.text} at={s.at} say />;
        if (s.type === 'interject') return <InterjectBubble key={i} text={s.text} state={s.state} onReuse={onReuse} />;
        if (s.type === 'request')
          return live && runId && !s.decision ? (
            <RequestCard key={i} runId={runId} request={s.request} />
          ) : (
            <div key={i} className="turn-request">
              <RequestLine request={s.request} decision={s.decision} />
            </div>
          );
        return (
          <Typography key={i} className="run-divider" variant="caption" sx={{ color: 'text.secondary' }}>
            {t('prompt.chat.omitted', { count: s.count })}
          </Typography>
        );
      })}
    </>
  );
}
