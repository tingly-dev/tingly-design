import { MenuItem, Select, Stack, Typography } from '@mui/material';
import { MenuChoiceContent } from '@tingly/ui/components/MenuChoiceItem';
import { ExpandMore, Lock } from '@tingly/ui/icons';
import { fontSizes } from '@tingly/ui/theme/fonts';
import { iconSize } from '@tingly/ui/theme/iconSize';
import { radius } from '@tingly/ui/theme/radius';

/**
 * @dc/ui extension: Tingly Box Projects' permission mode picker
 * (frontend/packages/projects/src/components/workdir/PermissionModeSelect.tsx and the composer picker
 * look in composerPicker.ts @ 7b537badd), copied by value: a quiet picker with a lock in the message
 * box's strip, whose menu opens above it. Words come from the caller, so it carries no i18n of its own;
 * TB's "inherit the project's default" first row is left out, as a Design project has one mode.
 */

/** The composer picker's look (TB `composerPickerSx`). */
const pickerSx = {
  px: 0.75,
  borderRadius: radius.row,
  maxWidth: '100%',
  minWidth: 0,
  color: 'text.secondary',
  fontSize: fontSizes.sm,
  '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
  '& .MuiSelect-select': {
    py: { xs: 0.75, md: 0.5 },
    pr: '18px !important',
    minHeight: 'initial !important',
    display: 'flex',
    alignItems: 'center',
    bgcolor: 'transparent !important',
  },
  '& .MuiSelect-icon': { fontSize: iconSize.sm, right: 0, color: 'inherit' },
  '& svg:not(.MuiSelect-icon)': { fontSize: iconSize.xs },
} as const;

/** TB `composerPickerLabelSx`. */
const labelSx = { fontSize: fontSizes.sm, lineHeight: 1.4, color: 'inherit', minWidth: 0 } as const;

/** TB `composerPickerMenuProps`: the menu opens above its trigger. */
const menuProps = {
  anchorOrigin: { vertical: 'top', horizontal: 'right' },
  transformOrigin: { vertical: 'bottom', horizontal: 'right' },
} as const;

export interface PermissionModeSelectProps {
  value: string;
  modes: readonly string[];
  onChange: (mode: string) => void;
  /** a mode's words */
  labelOf: (mode: string) => string;
  /** the picker's accessible name */
  label: string;
  disabled?: boolean;
  className?: string;
  title?: string;
}

export function PermissionModeSelect({ value, modes, onChange, labelOf, label, disabled, className, title }: PermissionModeSelectProps) {
  return (
    <Select
      className={className}
      title={title}
      disabled={disabled}
      size="small"
      variant="standard"
      disableUnderline
      IconComponent={ExpandMore}
      inputProps={{ 'aria-label': label }}
      value={value}
      onChange={(e) => {
        if (!disabled) onChange(e.target.value);
      }}
      renderValue={(v) => (
        <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
          <Lock />
          <Typography noWrap sx={labelSx}>
            {labelOf(v)}
          </Typography>
        </Stack>
      )}
      sx={pickerSx}
      MenuProps={menuProps}
    >
      {(modes.includes(value) ? modes : [...modes, value]).map((m) => (
        <MenuItem key={m} value={m} data-mode={m}>
          <MenuChoiceContent selected={value === m} label={labelOf(m)} />
        </MenuItem>
      ))}
    </Select>
  );
}
