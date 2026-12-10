import { useEffect, useRef, type ElementType, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import MuiMenu from '@mui/material/Menu';
import MuiMenuItem from '@mui/material/MenuItem';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { Check, Info } from './icons';

/** An entry that can take focus: a `MenuItem`, a form control or a plain control a few menus still draw themselves. */
const FOCUSABLE = 'button:not(:disabled), input, a[href], [role="menuitem"]:not([aria-disabled="true"])';
/** An entry the arrow keys move between, in menu order (a heading, a rule or a note is skipped). */
const ITEM = '.mi:not(:disabled):not([aria-disabled="true"])';

/**
 * A popover menu at a screen point; closes on outside click or Escape.
 *
 * MUI owns the shell now: the `Menu` is positioned from an anchor *position* (so a
 * caller inside a transformed ancestor still gets a menu on the window), flips and
 * shifts inside the window, fades in with the theme's motion, and draws its surface
 * (background, border, radius, shadow, hover and focus) from the editor's MUI theme.
 * `.menu` stays on the element with `role="menu"`, `.mi` on every entry and the
 * section classes below, so existing selectors and e2e keep working.
 *
 * The editor keeps its own keyboard contract: focus starts on the first entry, the
 * arrow keys cycle `.mi` entries (including the plain buttons a few menus still
 * draw), and Escape/outside click/blur close it exactly as before. MUI's menu-list
 * key handling is intercepted so it cannot move focus a second time.
 */
export function Menu({
  x,
  y,
  onClose,
  children,
  label,
  align = 'left',
}: {
  x: number;
  y: number;
  onClose: () => void;
  children: ReactNode;
  label: string;
  align?: 'left' | 'right';
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const focusedIn = useRef(false);

  // MUI mounts the list inside its own portal, after this component's effects: take focus from the
  // ref callback, the first commit where the list and its entries exist.
  const takeFocus = (el: HTMLDivElement | null) => {
    ref.current = el;
    if (!el || focusedIn.current) return;
    focusedIn.current = true;
    (el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
  };

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      const el = ref.current;
      if (!el) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      // Alt+↑/↓ belongs to a row that reorders its list (a page, say); only plain arrows move focus
      if (!e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        // MUI's MenuList would move focus itself on the same event: one owner only
        e.preventDefault();
        e.stopPropagation();
        const items = Array.from(el.querySelectorAll<HTMLElement>(ITEM));
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
        next?.focus();
        return;
      }
      // Tab leaves the menu as it always did; MUI would close it on Tab instead
      if (e.key === 'Tab') e.stopPropagation();
    };
    const blur = () => onClose();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', blur);
    };
  }, [onClose]);

  return (
    <MuiMenu
      open
      onClose={() => onClose()}
      // the editor keeps the focus, Tab and outside-click behaviour it had; MUI draws the shell
      autoFocus={false}
      disableAutoFocus
      disableEnforceFocus
      disableRestoreFocus
      disableScrollLock
      anchorReference="anchorPosition"
      anchorPosition={{ top: y, left: x }}
      anchorOrigin={{ vertical: 'top', horizontal: align === 'right' ? 'right' : 'left' }}
      transformOrigin={{ vertical: 'top', horizontal: align === 'right' ? 'right' : 'left' }}
      marginThreshold={8}
      transitionDuration={140}
      slotProps={{
        paper: { sx: { minWidth: 200 } },
        list: { ref: takeFocus, component: 'div', className: 'menu', 'aria-label': label },
      }}
    >
      {children}
    </MuiMenu>
  );
}

/** A section label inside a menu, above the entries it names. */
export function MenuHeading({ children }: { children: ReactNode }) {
  return (
    <Typography
      component="div"
      className="head"
      variant="caption"
      sx={{ display: 'block', px: 2, pt: 1, pb: 0.5, color: 'text.secondary', fontSize: 12, lineHeight: 1.4 }}
    >
      {children}
    </Typography>
  );
}

/** A quiet sentence in a menu: why a list is empty, or what an entry does. */
export function MenuHint({ children, faint }: { children: ReactNode; faint?: boolean }) {
  return (
    <Typography
      component="div"
      className={`mhint${faint ? ' faint' : ''}`}
      variant="caption"
      sx={{ display: 'block', px: 2, py: 0.5, color: faint ? 'text.disabled' : 'text.secondary', fontSize: 12, lineHeight: 1.5 }}
    >
      {children}
    </Typography>
  );
}

/** A rule between groups of entries. */
export function MenuDivider() {
  return <Divider className="msep" component="div" role="separator" sx={{ my: 0.5, mx: 1 }} />;
}

export function MenuItem({
  label,
  keys,
  icon,
  onSelect,
  disabled,
  danger,
  checked,
  selected,
  hint,
  role,
  href,
  target,
  rel,
  component,
  className,
  ...rest
}: {
  label?: ReactNode;
  /** the detail, shown on hover (and to screen readers) beside a small info mark; the label alone says what it is */
  hint?: string;
  keys?: ReactNode;
  icon?: ReactNode;
  onSelect?: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** the entry is one of a set: a check mark, `menuitemcheckbox` and `aria-checked` by default */
  checked?: boolean;
  /** draw the picked background of a radio-style set without replacing its icon (the appearance menu) */
  selected?: boolean;
  /** an explicit ARIA role; `checked` otherwise says menuitemcheckbox */
  role?: string;
  href?: string;
  target?: string;
  rel?: string;
  component?: ElementType;
  className?: string;
  'aria-checked'?: boolean | 'true' | 'false';
  [key: `data-${string}`]: unknown;
  lang?: string;
}) {
  // `lang`, `aria-checked` and `data-*` reach MUI through the rest spread

  const item = (
    <MuiMenuItem
      component={component ?? (href ? 'a' : 'div')}
      href={href}
      target={target}
      rel={rel}
      role={role ?? (checked === undefined ? 'menuitem' : 'menuitemcheckbox')}
      aria-checked={checked}
      selected={selected}
      disabled={disabled}
      onClick={onSelect}
      className={`mi${danger ? ' danger' : ''}${className ? ` ${className}` : ''}`}
      sx={{
        gap: 1.25,
        minWidth: 0,
        justifyContent: 'flex-start',
        color: danger ? 'error.main' : 'text.primary',
      }}
      {...rest}
    >
      {(icon || checked !== undefined) && (
        <Box
          component="span"
          className="ic"
          sx={{ display: 'inline-flex', flex: 'none', width: 16, color: danger ? 'error.main' : 'text.secondary' }}
        >
          {checked ? <Check /> : icon}
        </Box>
      )}
      <Box component="span" sx={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap' }}>
        {label}
      </Box>
      {keys !== undefined && keys !== '' && (
        <Box component="span" className="k" sx={{ ml: 1, flex: 'none', color: 'text.disabled', fontSize: 12 }}>
          {keys}
        </Box>
      )}
      {hint && (
        <Box
          component="span"
          className="mi-info"
          aria-hidden="true"
          sx={{ ml: keys ? 1 : 'auto', display: 'inline-flex', flex: 'none', color: 'text.disabled', opacity: 0.8 }}
        >
          <Info />
        </Box>
      )}
    </MuiMenuItem>
  );
  return hint ? (
    <Tooltip title={hint} placement="right" enterDelay={350} describeChild disableInteractive>
      {item}
    </Tooltip>
  ) : (
    item
  );
}
