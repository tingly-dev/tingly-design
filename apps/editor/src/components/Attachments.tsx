import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ATTACH_ACCEPT } from '@dc/core';
import type { Attached } from '../attachments';
import { IconButton } from './ui/IconButton';
import { Clip, Close, FilePdf, FileText } from './icons';

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The files on a request, as chips: a thumbnail or a file icon, the name, and × to take one off. */
export function AttachTray({ items, onRemove }: { items: Attached[]; onRemove: (key: string) => void }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <ul className="attach-tray" aria-label={t('prompt.attach.tray')}>
      {items.map((a) => (
        <li key={a.key} className={`attach-chip ${a.kind}`} title={`${a.name} · ${size(a.size)}`}>
          {a.preview ? <img src={a.preview} alt="" /> : <span className="ico">{a.kind === 'pdf' ? <FilePdf /> : <FileText />}</span>}
          <span className="name">{a.name}</span>
          <IconButton className="x" label={t('prompt.attach.remove', { name: a.name })} title={null} onClick={() => onRemove(a.key)}>
            <Close />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

/** The paperclip: opens the file picker. */
export function AttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton className="attach" label={t('prompt.attach.button')} title={t('prompt.attach.buttonHint')} disabled={disabled} onClick={() => input.current?.click()}>
        <Clip />
      </IconButton>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={ATTACH_ACCEPT}
        aria-label={t('prompt.attach.choose')}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
    </>
  );
}
