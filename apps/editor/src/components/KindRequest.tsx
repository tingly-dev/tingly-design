import { useTranslation } from 'react-i18next';
import { interjectDelegate } from '../claude';
import { useStore } from '../store';
import type { LastRun } from '../store/agent';

/**
 * The parts of the shared request bar that every kind handing work to Claude Code writes the same
 * way: the running turn a bar can stop or send a message into, the "set it up" button when this
 * machine has no command (registered in the bar as `design.setup`).
 * Each kind keeps its own bar, target, placeholder and send; only this wiring is written once.
 */

/** The newest Claude Code turn that is still going, and what a request bar needs to reach it. */
export function useKindRequest() {
  const { t } = useTranslation();
  const health = useStore((s) => s.health);
  const active = useStore((s) => [...s.delegates].reverse().find((d) => d.state === 'start' || d.state === 'progress'));
  const noCli = health?.claudeCli === false;
  return {
    noCli,
    busyRun: (active ? { kind: 'delegate', id: active.id } : null) as LastRun,
    busyText: t('prompt.bar.busyClaude'),
    interjectable: !!active,
    onInterject: active ? (text: string) => interjectDelegate(active.id, text) : undefined,
  };
}

/** Shown in the picker when this machine has no claude command: the way to the model settings. */
export function KindRequestSetup() {
  const { t } = useTranslation();
  return (
    <button className="tb setup" onClick={() => useStore.setState({ aiSettingsOpen: true })}>
      {t('prompt.bar.setUp')}
    </button>
  );
}
