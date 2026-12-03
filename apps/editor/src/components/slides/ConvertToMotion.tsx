import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { NAME_RE } from '../../projectName';
import { toast } from '../../store';
import { open } from '../launcher/recent';
import { Dialog } from '../Dialog';
import { Spinner } from '../icons';

/** Where a finished conversion's summary is kept for the new project's page to show once. */
export const CONVERT_TOAST_KEY = 'dc.convertToast';

/**
 * "Convert to Motion": makes a new motion project from the open deck and opens it.
 * The deck is only read; if anything fails the server removes the half-written
 * folder, and this dialog says so and stays open.
 */
export function ConvertToMotionDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const project = new URLSearchParams(location.search).get('p') ?? 'deck';
  const [name, setName] = useState(`${project}-motion`.slice(0, 64));
  const [busy, setBusy] = useState(false);
  const valid = NAME_RE.test(name.trim());
  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const r = await api.convertMotion(project, name.trim());
      const text = t(r.skipped ? 'slides.convert.doneSkipped' : 'slides.convert.done', { name: r.name, count: r.scenes, skipped: r.skipped });
      try {
        sessionStorage.setItem(CONVERT_TOAST_KEY, text);
      } catch {
        // private mode: the new project still opens, just without the summary toast
      }
      open(r.name);
    } catch (e) {
      setBusy(false);
      toast((e as Error).message || t('slides.convert.failed'), 'error');
    }
  };
  return (
    <Dialog label={t('slides.convert.dialogTitle')} onClose={onClose} onSubmit={() => void submit()} closable={!busy}>
      <p className="kblurb">{t('slides.convert.intro')}</p>
      <div className="loc">
        <div className="loc-row">
          <span className="loc-label">{t('slides.convert.nameLabel')}</span>
          <span className="folder">
            <span className="pre">projects/</span>
            <input
              className="input"
              aria-label={t('slides.convert.nameLabel')}
              value={name}
              disabled={busy}
              spellCheck={false}
              onChange={(e) => setName(e.target.value)}
            />
          </span>
        </div>
      </div>
      <div className={`problem${!valid && name.trim() ? ' on' : ''}`} role="alert">
        {!valid && name.trim() ? t('launcher.new.folderInvalid') : ''}
      </div>
      <footer>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </button>
        <button className="btn primary" type="submit" disabled={!valid || busy}>
          {busy ? (
            <>
              <Spinner /> {t('slides.convert.converting')}
            </>
          ) : (
            t('slides.convert.start')
          )}
        </button>
      </footer>
    </Dialog>
  );
}
