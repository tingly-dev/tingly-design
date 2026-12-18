import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ElementType, type ReactNode } from 'react';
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
 * A popover menu at a screen point; closes on outside click, a scroll outside it, or Escape.
 *
 * MUI draws the shell: the `Menu` is anchored at a screen *position* (so a caller inside a
 * transformed ancestor still gets a menu on the window), fades in with the theme's motion,
 * and draws its surface (background, border, radius, shadow, hover and focus) from the
 * editor's MUI theme. `.menu` stays on the element with `role="menu"`, `.mi` on every entry
 * and the section classes below, so existing selectors and e2e keep working.
 *
 * MUI places the paper once, when it opens. Its own size can change afterwards (a webfont
 * settled, an entry was added, the window or a host pane got narrower) and MUI does not
 * re-place it, which left the menu hanging past the window's right or bottom edge. The
 * editor therefore clamps it itself: from the same pointer, inside the *visible* viewport
 * (`visualViewport` when it differs from the layout one) with an 8 px margin, and again
 * whenever the paper, the list or the viewport changes size. A window narrower than the
 * menu shrinks the paper and its entries ellipsize instead of being cut.
 *
 * The editor keeps its own keyboard contract: focus starts on the first entry that can
 * take it (a disabled one is skipped), the arrow keys cycle `.mi` entries (including the
 * plain buttons a few menus still draw), and Escape/outside click/blur close it exactly as
 * before. MUI's menu-list key handling is intercepted so it cannot move focus a second time.
 *
 * That first focus is not a highlight: a row lights up only once a key moves through the menu
 * (`.nav`, set by the arrows or Tab) or the pointer is over it, and moving the pointer clears
 * the keyboard's row, so the two never light together. A programmatic focus after a right-click
 * inside a sandboxed artboard reaches the editor from another document, which Chromium takes for
 * keyboard input and paints as `:focus-visible`; the explicit marker keeps that from looking
 * selected.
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
  // the positioned element: MUI's paper, found from the list it draws into
  const [paper, setPaper] = useState<HTMLElement | null>(null);
  // the pointer's row and the keyboard's row are two ways of saying "this one"; only one is lit
  const [nav, setNav] = useState(false);
  const navRef = useRef(false);
  const markNav = useCallback((on: boolean) => {
    if (navRef.current === on) return;
    navRef.current = on;
    setNav(on);
  }, []);

  // MUI mounts the list inside its own portal, after this component's effects: take focus from the
  // ref callback, the first commit where the list and its entries exist.
  const takeFocus = useCallback((el: HTMLDivElement | null) => {
    ref.current = el;
    setPaper(el?.closest<HTMLElement>('.MuiPaper-root') ?? null);
    if (!el || focusedIn.current) return;
    focusedIn.current = true;
    (el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
  }, []);

  // the pointer and the side it hangs from, kept stable so MUI's own one-shot positioning does not
  // fight the clamp below on every render
  const anchor = useMemo(() => ({ top: y, left: x }), [x, y]);
  const origin = useMemo(
    () => ({ vertical: 'top' as const, horizontal: align === 'right' ? ('right' as const) : ('left' as const) }),
    [align],
  );

  useLayoutEffect(() => {
    if (!paper) return;
    const place = () => {
      // the visible viewport: a pinned or zoomed page (and a host pane) can be smaller than the layout one
      const vv = window.visualViewport;
      const vx = vv?.offsetLeft ?? 0;
      const vy = vv?.offsetTop ?? 0;
      const vw = vv?.width ?? window.innerWidth;
      const vh = vv?.height ?? window.innerHeight;
      const maxW = Math.max(80, vw - 16);
      const maxH = Math.max(80, vh - 16);
      paper.style.maxWidth = `${maxW}px`;
      paper.style.maxHeight = `${maxH}px`;
      paper.style.minWidth = `${Math.min(200, maxW)}px`;
      const w = paper.offsetWidth;
      const h = paper.offsetHeight;
      const left = Math.min(Math.max(align === 'right' ? x - w : x, vx + 8), vx + vw - 8 - w);
      const top = Math.min(Math.max(y, vy + 8), vy + vh - 8 - h);
      paper.style.left = `${Math.round(left)}px`;
      paper.style.top = `${Math.round(top)}px`;
      paper.style.transformOrigin = align === 'right' ? 'right top' : 'left top';
    };
    place();
    // the paper grows after a font loads or an entry appears, and the window can resize under an open menu
    const ro = new ResizeObserver(place);
    ro.observe(paper);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
  }, [paper, x, y, align]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    // content moved under the anchor (a panel scrolled): the pointer's menu would point at something else
    const scroll = (e: Event) => {
      const t = e.target as Node | null;
      // the menu's own scrolling (the paper or the list inside it) stays
      if (t && (ref.current?.contains(t) || paper?.contains(t))) return;
      onClose();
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
        // nothing is lit yet, so the first arrow lands on the first (Down) or last (Up) item, not past it
        const i = navRef.current ? items.indexOf(document.activeElement as HTMLElement) : -1;
        const down = e.key === 'ArrowDown';
        const next = down
          ? items[i < 0 ? 0 : (i + 1) % items.length]
          : items[i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length];
        markNav(true);
        next?.focus();
        return;
      }
      // Tab leaves the menu as it always did; MUI would close it on Tab instead
      if (e.key === 'Tab') {
        markNav(true);
        e.stopPropagation();
      }
    };
    const blur = () => onClose();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('blur', blur);
    };
  }, [onClose, paper]);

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
      anchorPosition={anchor}
      anchorOrigin={origin}
      transformOrigin={origin}
      marginThreshold={8}
      transitionDuration={140}
      slotProps={{
        paper: { sx: { minWidth: 200 } },
        list: {
          ref: takeFocus,
          component: 'div',
          // `.nav` says the keyboard is moving through the menu, so its row is the lit one (shell.css)
          className: nav ? 'menu nav' : 'menu',
          'aria-label': label,
          onPointerMove: () => markNav(false),
        },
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
      <Box component="span" sx={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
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
