import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { VersionMeta } from '@dc/core';
import { api, type VersionDetail } from '../api';
import { isSaving, waitForSaves } from '../editEngine';
import { toast, useStore } from '../store';
import { Dialog } from './Dialog';
import { askConfirm } from './ConfirmDialog';

/** How many changed files the detail lists before folding the rest into a count. */
const SHOWN = 12;

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** The one place the project-level version history dialog is drawn; mounted next to the toasts for every kind. */
export function VersionHistoryHost() {
  const open = useStore((s) => s.versionsOpen);
  const project = useStore((s) => s.project);
  if (!open || !project) return null;
  return <VersionHistory project={project} onClose={() => useStore.setState({ versionsOpen: false })} />;
}

/**
 * The project's versions as a timeline: an automatic snapshot after edits, a manual one with a note,
 * and the ones a restore keeps. Picking one previews what restoring it would change; restoring asks
 * first, saves the project as a version before it, and the toast can put the pre-restore state back
 * (`.design/version-history.md`).
 */
function VersionHistory({ project, onClose }: { project: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [usage, setUsage] = useState<{ bytes: number; objects: number } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (): Promise<VersionMeta[] | null> => {
    try {
      const r = await api.versions(project);
      setVersions(r.versions);
      setUsage(r.usage);
      setError(null);
      return r.versions;
    } catch (e) {
      setVersions([]);
      setError((e as Error).message);
      return null;
    }
  };

  useEffect(() => {
    void load();
    // the list is loaded once when the dialog opens; the actions below refresh it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);

  const pick = async (id: string) => {
    setPicked(id);
    setDetail(null);
    try {
      setDetail(await api.versionDetail(project, id));
    } catch (e) {
      toast(t('versions.failed', { detail: (e as Error).message }), 'error');
    }
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { version } = await api.createVersion(project, note.trim() || undefined);
      await load();
      if (!version) {
        toast(t('versions.same'));
      } else {
        setNote('');
        toast(t('versions.saved'));
        await pick(version.id);
      }
    } catch (e) {
      toast(t('versions.failed', { detail: (e as Error).message }), 'error');
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!picked || !detail || busy) return;
    const files = detail.changes.filter((f) => f.status !== 'same').length;
    const removed = detail.changes.filter((f) => f.status === 'removed').length;
    const pending = isSaving(useStore.getState());
    const body =
      t('versions.confirmBody', { files: t('versions.files', { count: files - removed }), removed: t('versions.files', { count: removed }) }) +
      (pending ? t('versions.confirmPending') : '');
    if (!(await askConfirm(t('versions.confirm'), t('versions.restore'), body))) return;
    setBusy(true);
    try {
      if (!(await waitForSaves())) {
        toast(t('versions.saveFirst'), 'error');
        return;
      }
      const r = await api.restoreVersion(project, picked);
      if (r.same) {
        toast(t('versions.restoredSame'));
      } else {
        toast(t('versions.restored'), 'info', r.backup ? { label: t('common.undo'), run: () => void undoRestore(project, r.backup!) } : undefined);
      }
      await load();
      if (r.version) await pick(r.version);
      else await pick(picked);
    } catch (e) {
      toast(t('versions.restoreFailed', { detail: (e as Error).message }), 'error');
    } finally {
      setBusy(false);
    }
  };

  const changed = detail?.changes.filter((f) => f.status !== 'same') ?? [];
  const shown = changed.slice(0, SHOWN);

  return (
    <Dialog label={t('versions.title')} className="versionsdlg" onClose={onClose}>
      <form
        className="vnew"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          className="input"
          value={note}
          maxLength={200}
          placeholder={t('versions.notePlaceholder')}
          aria-label={t('versions.notePlaceholder')}
          onChange={(e) => setNote(e.target.value)}
          data-versions-note=""
        />
        <button className="btn primary sm" type="submit" disabled={busy} data-versions-save="">
          {t('versions.save')}
        </button>
      </form>
      <p className="hint vusage">
        {t('versions.usage', { count: versions?.length ?? 0, size: fmtSize(usage?.bytes ?? 0) })}
      </p>
      <div className="vwrap">
        <div className="vtime-list" role="listbox" aria-label={t('versions.title')}>
          {versions === null && <p className="empty">{t('versions.loading')}</p>}
          {versions?.length === 0 && <p className="empty">{error ? t('versions.failed', { detail: error }) : t('versions.empty')}</p>}
          {(versions ?? []).map((v) => (
            <button key={v.id} className="vrow" role="option" aria-selected={picked === v.id} aria-pressed={picked === v.id} onClick={() => void pick(v.id)}>
              <span className="vrow-head">
                <time dateTime={v.at}>{new Date(v.at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                <span className={`vtag v-${v.trigger}`}>{t(`versions.trigger.${v.trigger}`)}</span>
              </span>
              {v.note && <span className="vnote">{v.note}</span>}
              <span className="vmeta">
                {t('versions.files', { count: v.files })}
                {v.pages !== undefined ? ` · ${t('versions.pages', { count: v.pages })}` : ''}
              </span>
            </button>
          ))}
        </div>
        <section className="vdetail" aria-live="polite">
          {!picked && <p className="empty">{t('versions.pick')}</p>}
          {picked && !detail && <p className="empty">{t('versions.loading')}</p>}
          {detail && (
            <>
              <h3 className="vdetail-title">{new Date(detail.version.at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}</h3>
              {detail.version.note && <p className="vnote">{detail.version.note}</p>}
              {changed.length === 0 ? (
                <p className="empty">{t('versions.diffNone')}</p>
              ) : (
                <>
                  <p className="vsummary">
                    {t('versions.diff', {
                      changed: t('versions.files', { count: detail.totals.changed }),
                      added: t('versions.files', { count: detail.totals.added }),
                      removed: t('versions.files', { count: detail.totals.removed }),
                    })}
                  </p>
                  <h4>{t('versions.changes')}</h4>
                  <ul className="vfiles">
                    {shown.map((f) => (
                      <li key={f.path} className={`vfile v-${f.status}`}>
                        <span className="vstatus">{t(`versions.status.${f.status}` as 'versions.status.changed')}</span>
                        <span className="vpath">{f.path}</span>
                      </li>
                    ))}
                  </ul>
                  {changed.length > shown.length && <p className="hint">{t('versions.more', { count: changed.length - shown.length })}</p>}
                </>
              )}
              <p className="hint">{t('versions.restoreHint')}</p>
              <button className="btn primary" type="button" disabled={busy || changed.length === 0} onClick={() => void restore()} data-versions-restore="">
                {t('versions.restore')}
              </button>
            </>
          )}
        </section>
      </div>
    </Dialog>
  );
}

/** The toast's Undo: restore the version the restore itself kept (it asks nothing; that is the point of the toast). */
async function undoRestore(project: string, backup: string): Promise<void> {
  try {
    if (!(await waitForSaves())) return;
    await api.restoreVersion(project, backup);
  } catch {
    // the toast is gone by now; a failed undo leaves the restore in place
  }
}
