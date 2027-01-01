import type { ReactNode } from 'react';
import { Button, type ButtonProps } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import { useTheme } from '@mui/material/styles';
import { fontSizes } from '@tingly/ui/theme/fonts';
import { radius } from '@tingly/ui/theme/radius';
import { softSelectedColors } from '@tingly/ui/theme/selection';

/**
 * A quiet pill in the request bar's toolbar: the references, ImageGen. Area classes (`refchip`,
 * `imgtoggle`) add only what differs.
 *
 * Drawn the way Tingly Box draws the pickers in its composer's toolbar (tingly-box@3489a4dd9,
 * `ModelPicker`): a small text button, 12px, secondary ink, 8px radius, no border. A chip that
 * is on takes Tingly Box's soft-selected tint (`selection.ts`), the same look its in-page
 * choices use. The classes stay: the e2e suites name them.
 */
type Base = {
  /** lit: the accent-soft fill that says this is on (or continuing) */
  on?: boolean;
  /** the "continues this conversation" accent, kept apart from a plain on */
  tone?: 'continues';
  className?: string;
  children: ReactNode;
};

function chipClass(on: boolean, tone: 'continues' | undefined, clickable: boolean, className?: string): string {
  return `ctx-chip${clickable ? ' action' : ''}${className ? ` ${className}` : ''}${tone === 'continues' ? ' continues' : ''}${on ? ' on' : ''}`;
}

/** The look both kinds share; `soft` is Tingly Box's selected tint, read from the live MUI theme. */
function chipSx(on: boolean, tone: 'continues' | undefined, clickable: boolean, soft: ReturnType<typeof softSelectedColors>): SxProps<Theme> {
  const lit = on || tone === 'continues';
  return {
    minWidth: 0,
    px: 0.75,
    py: 0.25,
    borderRadius: radius.row,
    color: 'text.secondary',
    fontSize: fontSizes.sm,
    fontWeight: lit ? 600 : 500,
    lineHeight: 1.5,
    gap: 0.5,
    textTransform: 'none',
    whiteSpace: 'nowrap',
    maxWidth: 320,
    ...(clickable && { cursor: 'pointer' }),
    '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
    ...(lit && { bgcolor: soft.bg, color: soft.ink, '&:hover': { bgcolor: soft.bgHover } }),
    '&.Mui-disabled': { color: 'text.disabled' },
  };
}

export function Chip({ on = false, tone, className, children, ...rest }: Base & Omit<ButtonProps, 'className' | 'children' | 'onChange'>) {
  const soft = softSelectedColors(useTheme());
  return (
    <Button
      size="small"
      color="inherit"
      className={chipClass(on, tone, true, className)}
      sx={chipSx(on, tone, true, soft)}
      {...rest}
    >
      {children}
    </Button>
  );
}
