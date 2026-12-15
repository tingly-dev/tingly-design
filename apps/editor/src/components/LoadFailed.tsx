import { t } from '../i18n';
import type { LoadFailure } from '../useLoaded';
import { Toasts } from './Toasts';

/** A chunk that did not arrive: what failed, and the two ways out — fetch it again, or leave for all projects. */
export function LoadFailed({ failure, onRetry }: { failure: LoadFailure; onRetry: () => void }) {
  return (
    <div className="project-loading">
      <div role="alert" data-load-failed="">
        <p>{t('app.open.loadFailed')}</p>
        <p className="detail">
          {failure.timedOut ? t('app.open.loadTimedOut', { seconds: failure.seconds }) : failure.message}
        </p>
        <p className="detail">{t('app.open.loadHint')}</p>
        <div className="load-actions">
          <button className="btn outline" onClick={onRetry}>
            {t('common.retry')}
          </button>
          <a className="btn ghost" href="?">
            {t('app.open.home')}
          </a>
        </div>
      </div>
      <Toasts />
    </div>
  );
}
