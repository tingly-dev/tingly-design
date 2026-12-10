import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ATTACH_ACCEPT } from '@dc/core';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import { radius } from '../tingly-box/radius';
import type { Attached } from '../attachments';
import { Attach, Close, Description } from '../ui/muiIcons';

/**
 * The attachments on a request: the chip row above the writing row, and the paperclip.
 *
 * Ported from tingly-box frontend/packages/projects/src/components/Composer.tsx @ 3489a4dd9
 * (its `chips` block and `AttachButton`), on the editor's own attachment store. The geometry —
 * 8px row radius, 6px thumbnail radius, 28px thumbnail, caption text, 6px gaps — is Tingly
 * Box's, drawn with MUI the way it draws it there. The classes (`attach-tray`, `attach-chip`,
 * `attach`, and each chip's kind) stay: the e2e suites name them.
 */

function size(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The files on a request, as chips: a thumbnail or a file icon, the name, and × to take one off. */
export function AttachTray({ items, onRemove }: { items: Attached[]; onRemove: (key: string) => void }) {
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <Box
      component="ul"
      className="attach-tray"
      aria-label={t('prompt.attach.tray')}
      sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, listStyle: 'none', m: 0, mb: 1, p: 0, minWidth: 0 }}
    >
      {items.map((a) => (
        <Box
          component="li"
          key={a.key}
          className={`attach-chip ${a.kind}`}
          title={`${a.name} · ${size(a.size)}`}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            pl: a.preview ? 0.5 : 1,
            pr: 0.5,
            py: 0.5,
            borderRadius: radius.row,
            border: 1,
            borderColor: 'divider',
            maxWidth: 240,
          }}
        >
          {a.preview ? (
            <Box component="img" src={a.preview} alt="" sx={{ width: 28, height: 28, borderRadius: radius.chip, objectFit: 'cover', flexShrink: 0 }} />
          ) : (
            <Description fontSize="small" sx={{ color: 'text.secondary', flexShrink: 0 }} />
          )}
          <Typography variant="caption" noWrap className="name" sx={{ minWidth: 0 }}>
            {a.name}
          </Typography>
          <Tooltip title={t('prompt.attach.remove', { name: a.name })}>
            <span>
              <IconButton
                className="x"
                size="small"
                aria-label={t('prompt.attach.remove', { name: a.name })}
                onClick={() => onRemove(a.key)}
                sx={{ p: 0.25 }}
              >
                <Close sx={{ fontSize: 14 }} />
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
            sx={{ color: 'text.secondary' }}
          >
            <Attach fontSize="small" />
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
