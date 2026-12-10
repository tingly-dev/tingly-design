import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ATTACH_ACCEPT } from '@dc/core';
import { Box, IconButton, Tooltip } from '@mui/material';
import type { Attached } from '../attachments';
import { Clip, Close, FilePdf, FileText } from './icons';

/**
 * The attachments on a request: chips above the writing row, and the paperclip.
 *
 * Ported from tingly-box frontend/packages/projects/src/components/Composer.tsx @ 3489a4dd9
 * (its chip row and attach button), on the editor's own attachment store. The classes
 * (`attach-tray`, `attach-chip`, `attach`) stay: the area's CSS and the e2e suites name them.
 */

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The files on a request, as chips: a thumbnail or a file icon, the name, and × to take one off. */
export function AttachTray({ items, onRemove }: { items: Attached[]; onRemove: (key: string) => void }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <Box component="ul" className="attach-tray" aria-label={t('prompt.attach.tray')}>
      {items.map((a) => (
        <Box component="li" key={a.key} className={`attach-chip ${a.kind}`} title={`${a.name} · ${size(a.size)}`}>
          {a.preview ? <Box component="img" src={a.preview} alt="" /> : <Box component="span" className="ico">{a.kind === 'pdf' ? <FilePdf /> : <FileText />}</Box>}
          <Box component="span" className="name">{a.name}</Box>
          <Tooltip title={t('prompt.attach.remove', { name: a.name })}>
            <span>
              <IconButton className="x" size="small" aria-label={t('prompt.attach.remove', { name: a.name })} onClick={() => onRemove(a.key)} sx={{ p: '2px' }}>
                <Close size={12} />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      ))}
    </Box>
  );
}

/** The paperclip: opens the file picker. */
export function AttachButton({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Tooltip title={t('prompt.attach.buttonHint')}>
        <span>
          <IconButton
            className="attach"
            size="small"
            aria-label={t('prompt.attach.button')}
            disabled={disabled}
            onClick={() => input.current?.click()}
            sx={{ p: 0, width: 32, height: 32, color: 'var(--ink-2)' }}
          >
            <Clip size={16} />
          </IconButton>
        </span>
      </Tooltip>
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
