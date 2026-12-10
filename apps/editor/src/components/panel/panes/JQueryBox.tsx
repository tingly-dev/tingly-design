import { Trans, useTranslation } from 'react-i18next';
import { useStore } from '../../../store';
import { runJQuery } from '../../../jquery';
import { SidebarSection } from '../../../ui/sidebar';

/**
 * jQuery typed by hand, through the same execution and write-back path as any
 * other edit. An advanced tool, so it lives in the Code tab next to the source
 * (.design/agent-feedback.md §7).
 */
export function JQueryBox({ file, handle }: { file: string; handle?: string }) {
  const { t } = useTranslation();
  const draft = useStore((s) => s.jqDraft);
  const running = useStore((s) => s.jq.status === 'running');
  const run = () => {
    if (!draft.trim() || running) return;
    void runJQuery(file, draft);
  };
  return (
    <SidebarSection dense className="sec jqbox" title="jQuery">
      <textarea
        className="code"
        rows={4}
        value={draft}
        placeholder={`${handle ? `$('${handle}')` : "$('h1')"}.css('color', '#15803d')`}
        aria-label={t('panel.jquery.label')}
        onChange={(e) => useStore.setState({ jqDraft: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            run();
          }
        }}
      />
      <div className="jqrow">
        <span className="hint">
          <Trans t={t} i18nKey="panel.jquery.hint" values={{ file }} components={{ code: <code /> }} />
          {handle ? (
            <>
              {' '}
              <Trans t={t} i18nKey="panel.jquery.selected" values={{ handle }} components={{ code: <code /> }} />
            </>
          ) : null}
        </span>
        <button className="btn primary sm" onClick={run} disabled={!draft.trim() || running} title={t('panel.jquery.runTitle')}>
          {t('panel.jquery.run')}
        </button>
      </div>
    </SidebarSection>
  );
}
