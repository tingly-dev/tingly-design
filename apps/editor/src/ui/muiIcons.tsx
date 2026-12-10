/**
 * MUI-sized Tabler icons for the composer.
 *
 * Ported from tingly-box frontend/packages/ui/src/icons/tablerMui.tsx @ 3489a4dd9: Tabler
 * icons wrapped as MUI `SvgIcon`s, so `fontSize` and the theme `color` semantics work the
 * way Tingly Box's composer expects (20px at `fontSize="small"`, stroke 1.75). The editor's
 * own icon set (`components/icons.tsx`) draws fixed-size, thinner marks for CSS chrome; this
 * file is only for the MUI-drawn request bar.
 */
import { forwardRef } from 'react';
import { SvgIcon, type SvgIconProps } from '@mui/material';
import {
  IconArrowUp,
  IconFileDescription,
  IconPaperclip,
  IconPlayerStopFilled,
  IconX,
  type Icon as TablerIcon,
} from '@tabler/icons-react';

/** A Tabler outline icon as an MUI icon: `fill: none`, `stroke: currentColor`. */
export function tablerMui(Icon: TablerIcon, defaultStrokeWidth = 1.75) {
  const Wrapped = forwardRef<SVGSVGElement, SvgIconProps>(function TablerMuiIcon(props, ref) {
    const { sx, ...rest } = props;
    return (
      <SvgIcon
        ref={ref}
        component={Icon}
        inheritViewBox
        stroke={defaultStrokeWidth as unknown as string}
        sx={[{ fill: 'none' }, ...(Array.isArray(sx) ? sx : [sx])]}
        {...rest}
      />
    );
  });
  Wrapped.displayName = `TablerMui(${Icon.displayName ?? 'Icon'})`;
  return Wrapped;
}

/** Same, for Tabler's filled icons (they are drawn with `fill: currentColor` and no stroke). */
export function tablerMuiFilled(Icon: TablerIcon) {
  const Wrapped = forwardRef<SVGSVGElement, SvgIconProps>(function TablerMuiFilledIcon(props, ref) {
    return <SvgIcon ref={ref} component={Icon} inheritViewBox {...props} />;
  });
  Wrapped.displayName = `TablerMuiFilled(${Icon.displayName ?? 'Icon'})`;
  return Wrapped;
}

export const ArrowUpward = tablerMui(IconArrowUp);
export const Attach = tablerMui(IconPaperclip);
export const Description = tablerMui(IconFileDescription);
export const Stop = tablerMuiFilled(IconPlayerStopFilled);
export const Close = tablerMui(IconX);
