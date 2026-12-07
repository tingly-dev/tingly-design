import { useTranslation } from 'react-i18next';

/**
 * The "N design systems have updates" badge both design-system panels hang under their summary.
 * Never drawn for no updates; the DOM (`.badge` with `data-ds-updates`) is the same in the theme
 * tab and the document theme.
 */
export function DsUpdateBadge({ count }: { count: number }) {
  const { t } = useTranslation();
  if (count <= 0) return null;
  return (
    <span className="badge" data-ds-updates={count}>
      {t('panel.theme.systemsUpdate', { count })}
    </span>
  );
}
