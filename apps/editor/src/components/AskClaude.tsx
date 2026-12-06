import { useTranslation } from 'react-i18next';
import { delegateToClaude, interjectDelegate } from '../fastedit';
import { useStore } from '../store';
import { ContextChip } from './AgentBar';
import { ImageToggle } from './ImageToggle';
import { ReferencesChip } from './References';
import { RequestBar } from './RequestBar';

/**
 * The request bar of the kinds that hand work to Claude Code only (design
 * systems, dashboards, docs): the shared bar, with nothing in its head but
 * whether the request continues the last conversation.
 */
export function AskClaude({
  placeholder,
  file,
  context,
}: {
  placeholder?: string;
  file?: string;
  /** what the person is looking at, told to Claude Code before the request */
  context?: () => string;
}) {
  const { t } = useTranslation();
  const health = useStore((s) => s.health);
  const active = useStore((s) => [...s.delegates].reverse().find((d) => d.state === 'start' || d.state === 'progress'));
  const noCli = health?.claudeCli === false;
  return (
    <RequestBar
      variant="dsask"
      label={t('prompt.askClaude.label')}
      head={null}
      picker={
        noCli && (
          <button className="tb setup" onClick={() => useStore.setState({ aiSettingsOpen: true })}>
            {t('prompt.bar.setUp')}
          </button>
        )
      }
      options={
        <>
          <ContextChip target="claude" />
          <ReferencesChip /><ImageToggle />
        </>
      }
      placeholder={noCli ? t('prompt.bar.noClaudeCli') : (placeholder ?? t('prompt.askClaude.placeholder'))}
      disabled={noCli}
      busyRun={active ? { kind: 'delegate', id: active.id } : null}
      busyText={t('prompt.bar.busyClaude')}
      interjectable={!!active}
      onInterject={active ? (text) => interjectDelegate(active.id, text) : undefined}
      onSend={(req, files) => delegateToClaude(file, null, req, files, { context: context?.() || undefined })}
    />
  );
}
