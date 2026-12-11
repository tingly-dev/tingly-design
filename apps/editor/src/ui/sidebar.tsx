import { Box, ButtonBase, Typography, alpha, type ButtonBaseProps, type SxProps, type Theme } from '@mui/material';
import type { ReactNode } from 'react';

/**
 * The shell every side column shares: a header (title, optional count, actions),
 * section headings, one-line rows, count badges and an empty state.
 *
 * These are MUI-first: type, colour, radius, spacing and focus come from the
 * editor's MUI theme (`ui/muiTheme.ts`), not from an area stylesheet. An area
 * adds only a semantic class (which e2e may select) and the layout its column
 * needs. High-touch content (thumbnails, layer rows, comment threads, the code
 * editor) stays hand-written and only sits inside this shell.
 *
 * `SidebarSection`'s `dense` heading and `SidebarSubheading` are for a pane that
 * already pads its sections (the inspector's `.sec`): the heading then lines up
 * with the rows instead of taking the column padding twice.
 * See .design/design-ui.md.
 */

const rowSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: 1,
  width: '100%',
  minWidth: 0,
  px: 1.5,
  py: 0.75,
  borderRadius: 1.5,
  color: 'text.primary',
  font: 'inherit',
  textAlign: 'left',
  '&:hover': { bgcolor: 'action.hover' },
  '&.Mui-focusVisible': { boxShadow: (t) => `inset 0 0 0 2px ${t.palette.primary.main}` },
};

/** A side column's heading: the title, an optional quiet fact (a count, a note), optional actions on the right. */
export function SidebarHeader({ title, hint, actions, className }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <Box
      component="header"
      className={className}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        flex: 'none',
        px: 2,
        py: 1.25,
        borderBottom: '1px solid',
        borderColor: 'divider',
        minWidth: 0,
      }}
    >
      <Typography variant="h6" component="h3" sx={{ m: 0, fontSize: 13, lineHeight: 1.4, whiteSpace: 'nowrap' }}>
        {title}
      </Typography>
      {hint !== undefined && (
        <Typography variant="caption" component="span" color="text.secondary" sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {hint}
        </Typography>
      )}
      {actions !== undefined && (
        <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 0.5, flex: 'none' }}>{actions}</Box>
      )}
    </Box>
  );
}

/** The one section-heading style: a quiet, muted title with room for an action on the right. */
function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Typography variant="subtitle2" component="h3" sx={{ m: 0, fontWeight: 600, color: 'text.secondary', flex: 1, minWidth: 0 }}>
      {children}
    </Typography>
  );
}

/**
 * A group of rows under a small muted heading.
 *
 * `dense` is for a section that already sits in a padded pane (the inspector's `.sec`):
 * the heading then has no padding of its own, so it lines up with the rows below it.
 */
export function SidebarSection({ title, children, className, action, ariaLabel, sx, dense }: { title?: ReactNode; children?: ReactNode; className?: string; action?: ReactNode; ariaLabel?: string; sx?: SxProps<Theme>; dense?: boolean }) {
  return (
    <Box component="section" className={className} aria-label={ariaLabel} sx={[{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
      {(title !== undefined || action !== undefined) && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: dense ? 0 : 1.5, pt: dense ? 0 : 1.5, pb: dense ? 0.25 : 0.5, minWidth: 0 }}>
          {title !== undefined && <SectionTitle>{title}</SectionTitle>}
          {action}
        </Box>
      )}
      {children}
    </Box>
  );
}

/**
 * A heading inside a section that already has its own shell (an inspector `.sec`, a form):
 * same type and colour as `SidebarSection`'s title, no padding and no row group around it.
 */
export function SidebarSubheading({ children, action, className, sx }: { children: ReactNode; action?: ReactNode; className?: string; sx?: SxProps<Theme> }) {
  return (
    <Box className={className} sx={[{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
      <SectionTitle>{children}</SectionTitle>
      {action}
    </Box>
  );
}

type RowProps = Omit<ButtonBaseProps, 'children'> & {
  /** the current row of the section */
  selected?: boolean;
  children: ReactNode;
};

/** One row of a side column: a full-width, quiet button with the MUI focus ring. */
export function SidebarRow({ selected, children, className, sx, ...rest }: RowProps) {
  return (
    <ButtonBase
      focusRipple={false}
      className={className}
      sx={[
        rowSx,
        ...(selected ? [{ bgcolor: 'action.selected', color: 'primary.main', '&:hover': { bgcolor: 'action.selected' } } as SxProps<Theme>] : []),
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
      {...rest}
    >
      {children}
    </ButtonBase>
  );
}

/** A quiet fact attached to a row or a header: a count, "stale", "paused". */
export function CountBadge({ children, tone, className }: { children: ReactNode; tone?: 'warn'; className?: string }) {
  return (
    <Box
      component="span"
      className={className}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flex: 'none',
        minWidth: 18,
        height: 18,
        px: 0.75,
        borderRadius: 999,
        fontSize: 10.5,
        fontWeight: 500,
        lineHeight: 1,
        whiteSpace: 'nowrap',
        bgcolor: tone === 'warn' ? (t) => alpha(t.palette.warning.main, 0.14) : 'action.hover',
        color: tone === 'warn' ? 'warning.main' : 'text.secondary',
      }}
    >
      {children}
    </Box>
  );
}

/** What a side column says when it has nothing to list. */
export function EmptyState({ title, description, hint, icon, className, sx }: { title?: ReactNode; description?: ReactNode; hint?: ReactNode; icon?: ReactNode; className?: string; sx?: SxProps<Theme> }) {
  return (
    <Box className={className} sx={[{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 1.25, p: 1, color: 'text.secondary' }, ...(Array.isArray(sx) ? sx : sx ? [sx] : [])]}>
      {icon}
      {(title !== undefined || description !== undefined) && (
        <Typography variant="body2" component="p" sx={{ m: 0, lineHeight: 1.55 }}>
          {title !== undefined && <Box component="b" sx={{ color: 'text.primary', fontWeight: 600 }}>{title} </Box>}
          {description}
        </Typography>
      )}
      {hint !== undefined && (
        <Typography variant="caption" component="p" color="text.secondary" sx={{ m: 0 }}>
          {hint}
        </Typography>
      )}
    </Box>
  );
}
