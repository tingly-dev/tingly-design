import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, canCallApi, type DesignSystemChoice } from '../../../api';
import { DesignSystemPicker } from '../../DesignSystemPicker';
import { useInstalled } from '../../ds/ds';
import { forgetChange, recordChange, toast, useStore } from '../../../store';
import { wearWhenInstalled } from '../../docs/docLookState';
import { syncDesignSystem, useDsUpdates } from './dsSync';
import { SidebarSubheading } from '../../../ui/sidebar';

/**
 * Design systems in a canvas, deck or doc: install a project system or built-in look
 * (its tokens are copied into ds/<folder>/, and recorded in the
 * index), remove one, and sync one whose source changed (`.design/design-system-unified.md`).
 * Once installed, colour fields and the text style menu offer its tokens.
 */
export function DsInstall({ heading = true }: { heading?: boolean } = {}) {
  const { t } = useTranslation();
  const project = useStore((s) => s.project);
  const docs = useStore((s) => s.kind === 'docs');
  const installed = useInstalled();
  const updates = useDsUpdates();
  const [systems, setSystems] = useState<{ name: string; title: string; aliases?: string[] }[]>([]);
  const [pick, setPick] = useState<DesignSystemChoice>('');
  const [busy, setBusy] = useState(false);
  // a backend without design-system installs (no `designSystems`) still lists what the project holds
  const can = canCallApi('installDs');
  useEffect(() => {
    api.projects().then((l) => setSystems(l.filter((p) => p.kind === 'design-system')), () => setSystems([]));
  }, []);
  const install = async (from: DesignSystemChoice) => {
    if (!project || !from) return;
    setBusy(true);
    try {
      const r = await api.installDs(project, from);
      const rec = (r.record ?? {}) as { namespace?: string; title?: string };
      // a doc has no content to restyle: installing a system there wears it, and that is the one change Claude Code is told about
      if (rec.namespace && docs) {
        if (!installed.some((x) => x.record.namespace === rec.namespace)) void wearWhenInstalled(rec.namespace);
      } else if (rec.namespace) recordChange({ type: 'designSystem', namespace: rec.namespace, title: rec.title ?? rec.namespace });
      // a doc has no colour or text style menus: its toast says what happened to the doc
      toast(docs ? t('docs.theme.installed', { name: rec.title ?? rec.namespace ?? '' }) : r.fonts.length ? t('panel.ds.installedWithFonts', { count: r.fonts.length }) : t('panel.ds.installed'));
      setPick('');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {heading && <SidebarSubheading>{t('panel.ds.title')}</SidebarSubheading>}
      {installed.map((x) => {
        const from = x.record.artifact.replace(/^projects\//, '');
        const up = updates[x.record.namespace];
        const gone = up?.state === 'missing' || up?.state === 'unreadable';
        return (
          <div key={x.record.namespace} className="dsinst" data-ds={x.record.namespace} data-update={up?.state}>
            <div className="dsi-t">
              <b>{x.record.title}</b>
              <span className="hint">
                {t('panel.ds.summary', { colors: x.tokens.colors.length, styles: x.tokens.groups.reduce((n, g) => n + g.styles.length, 0) })}
              </span>
            </div>
            <div className="dsi-sw">
              {x.tokens.colors.slice(0, 12).map((c) => (
                <span key={c.name} title={c.name} style={{ background: c.values[x.tokens.themes[0].id] }} />
              ))}
            </div>
            {up && (up.state === 'changed' || gone) && (
              <p className="hint dsi-state" data-ds-state={up.state} aria-live="polite">
                {gone ? t('panel.ds.sourceGone') : t('panel.ds.updateAvailable')}
              </p>
            )}
            {can && <div className="dsi-a">
              {systems.some((s) => s.name === from || s.aliases?.includes(from)) && (
                <a className="btn ghost" href={`?p=${encodeURIComponent(from)}`} target="_blank" rel="noreferrer">
                  {t('common.open')}
                </a>
              )}
              <button
                className="btn outline"
                data-ds-sync={x.record.namespace}
                disabled={busy || gone}
                title={gone ? t('panel.ds.sourceGone') : t('panel.ds.syncHint')}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await syncDesignSystem(x.record.namespace);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('panel.ds.sync')}
              </button>
              <button
                className="btn ghost danger"
                disabled={busy}
                onClick={async () => {
                  if (!project) return;
                  await api.uninstallDs(project, x.record.namespace).then(() => forgetChange(`designSystem:${x.record.namespace}`), (e) => toast(e.message, 'error'));
                }}
              >
                {t('common.remove')}
              </button>
            </div>}
          </div>
        );
      })}
      {can && <div className="faceadd">
        <DesignSystemPicker value={pick} onChange={setPick} systems={systems} label={t('panel.ds.pickLabel')} placeholder={t('panel.ds.pickPlaceholder')} disabled={busy} />
        <button className="btn outline" disabled={!pick || busy} onClick={() => install(pick)}>
          {t('panel.ds.install')}
        </button>
      </div>}
    </>
  );
}
