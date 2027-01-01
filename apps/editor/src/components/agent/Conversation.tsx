import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { SxProps, Theme } from '@mui/material/styles';
import { Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import { elapsed, type AgentStep } from '@dc/core';
import { Failed, Info, Reuse, StepEdit, StepPlan, StepRead, StepRun, StepSearch, UndoAll } from '../icons';

/**
 * The parts of a run the editor still draws itself: the run card's one-line calls and counts
 * (`RunFeed`), and a turn's own notices and actions under Tingly Box's transcript (`Transcript`,
 * which renders the record itself from `@tingly/transcript`). The row look is Tingly Box's
 * (DisclosureRow `inline`), kept by value.
 */

/** Between two blocks (Tingly Box's `messageSpacing = 3`, at its 8 px unit). */
export const MESSAGE_GAP = '24px';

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

/** Who a request came from, when it was not typed in this editor. */
export function sourceLabel(t: TFunction, source: 'editor' | 'cli' | 'mcp'): string | undefined {
  if (source === 'editor') return undefined;
  return source === 'cli' ? t('prompt.chat.fromCli') : t('prompt.chat.fromMcp');
}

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
    <Box className="run-actions turn-actions" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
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
