import { builtinEnabled } from '../sdk/runtime';
import { useTranslation } from 'react-i18next';
import { delegateToClaude } from '../claude';
import { useStore } from '../store';
import { KindRequestOptions, KindRequestSetup, useKindRequest } from './KindRequest';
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
  const { noCli, busyRun, busyText, interjectable, onInterject } = useKindRequest();
  if (!builtinEnabled('agent')) return null;
  return (
    <RequestBar
      variant="dsask"
      label={t('prompt.askClaude.label')}
      head={null}
      picker={noCli && <KindRequestSetup />}
      options={<KindRequestOptions />}
      placeholder={noCli ? t('prompt.bar.noClaudeCli') : (placeholder ?? t('prompt.askClaude.placeholder'))}
      disabled={noCli}
      busyRun={busyRun}
      busyText={busyText}
      interjectable={interjectable}
      onInterject={onInterject}
      onSend={(req, files) => delegateToClaude(file, null, req, files, { context: context?.() || undefined })}
    />
  );
}
