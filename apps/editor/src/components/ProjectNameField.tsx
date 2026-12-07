import { useTranslation } from 'react-i18next';

/**
 * The "projects/<name>" field the two convert dialogs ask for, with the name check's message under it.
 * The label is the dialog's own word for what the new project is; the refusal is the launcher's.
 */
export function ProjectNameField({ label, value, onChange, disabled, invalid }: { label: string; value: string; onChange: (value: string) => void; disabled: boolean; invalid: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="loc">
        <div className="loc-row">
          <span className="loc-label">{label}</span>
          <span className="folder">
            <span className="pre">projects/</span>
            <input className="input" aria-label={label} value={value} disabled={disabled} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
          </span>
        </div>
      </div>
      <div className={`problem${invalid ? ' on' : ''}`} role="alert">
        {invalid ? t('launcher.new.folderInvalid') : ''}
      </div>
    </>
  );
}
