import { useTranslation } from 'react-i18next';

/** The files a run changed: a button that opens one where the kind can, plain text elsewhere. */
export function RunFiles({ changed, label, onOpen }: { changed: string[]; label: string; onOpen?: (file: string) => void }) {
  const { t } = useTranslation();
  if (!changed.length) return null;
  return (
    <div className="run-files">
      <span>{label}</span>
      {changed.map((f) =>
        onOpen ? (
          <button key={f} className="file-chip" onClick={() => onOpen(f)} title={t('prompt.run.viewFile', { file: f })}>
            {f}
          </button>
        ) : (
          <code key={f} className="file-chip">
            {f}
          </code>
        ),
      )}
    </div>
  );
}
