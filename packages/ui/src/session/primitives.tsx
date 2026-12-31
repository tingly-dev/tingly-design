import type { ReactNode } from 'react';
import { Box } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import { CopyIconButton, type CopyIconButtonProps } from '../components/inputs/CopyIconButton';
import { DisclosureRow } from '../components/navigation/Disclosure';

/**
 * @dc/ui extensions: the ported primitives with the optional `className` the editor's contracts
 * need. TB's own exports keep their signatures; new behaviour belongs here, not in a copied file.
 */

/** The transcript's one folded line for what a run did, with `className` on its host. */
export function RunFold({
  open,
  onToggle,
  className,
  children,
  sx,
}: {
  open: boolean;
  onToggle: () => void;
  className?: string;
  children: ReactNode;
  sx?: SxProps<Theme>;
}) {
  return (
    <Box className={className}>
      <DisclosureRow variant="inline" open={open} onToggle={onToggle} sx={sx}>
        {children}
      </DisclosureRow>
    </Box>
  );
}

/** A message's copy button, in the transcript's hover row; `className` names the host for tests and placement. */
export function MessageCopy({
  className,
  value,
  label,
  copiedLabel,
}: Pick<CopyIconButtonProps, 'value' | 'label' | 'copiedLabel'> & { className?: string }) {
  return (
    <Box component="span" className={className} sx={{ display: 'inline-flex' }}>
      <CopyIconButton value={value} label={label} copiedLabel={copiedLabel} size="small" iconSize={14} sx={{ p: 0.5 }} />
    </Box>
  );
}
