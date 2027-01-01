// Ported from tingly-box frontend/packages/ui/src/components/layout/PageToolbar.tsx @ 7b537badd. Synced by scripts/sync-tingly-box.mjs; edit it in Tingly Box and run that again.
import { Box } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import type { ReactNode } from 'react';
import { pageToolbarSx } from '../../theme/page';

export interface PageToolbarProps {
  children: ReactNode;
  sx?: SxProps<Theme>;
}

/** The filter row above a list: search, filters, secondary actions, on one row. */
export default function PageToolbar({ children, sx }: PageToolbarProps) {
  return <Box role="toolbar" sx={[pageToolbarSx, ...(Array.isArray(sx) ? sx : [sx])]}>{children}</Box>;
}
