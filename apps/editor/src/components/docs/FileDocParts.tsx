import { useTranslation } from 'react-i18next';
import { useStore } from '../../store';
import { setFileAgent, useFileAgent } from './fileDoc';

/**
 * The top bar's word on a Markdown file opened on its own (`.design/standalone-markdown.md`): that the
 * doc is a file on disk, and — once Claude Code was allowed to work on it — a way to take that back.
 */
export function FileDocBar({ name }: { name: string }) {
  const { t } = useTranslation();
  const agent = useFileAgent((s) => s.agent);
  const project = useStore((s) => s.project);
  return (
    <>
      <span className="docfile-badge" title={t('docs.file.onDisk', { name })} data-file-doc-badge="">
        {t('docs.file.badge')}
      </span>
      {agent === 'allowed' && project && (
        <button className="btn ghost sm" data-file-agent-revoke="" title={t('docs.fileAgent.allowed')} onClick={() => void setFileAgent(project, false)}>
          {t('docs.fileAgent.revoke')}
        </button>
      )}
    </>
  );
}
