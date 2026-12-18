import { useEffect, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import DialogActions from '@mui/material/DialogActions';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import MuiDialog from '@mui/material/Dialog';
import Tooltip from '@mui/material/Tooltip';
import { Close } from './icons';

/** The last control focused outside menus and dialogs: where focus goes back when the dialog was opened from a menu item that is gone by then. */
let lastOutside: HTMLElement | null = null;
document.addEventListener('focusin', (e) => {
  const el = e.target as HTMLElement;
  if (!el.closest?.('[role=menu], [role=dialog]')) lastOutside = el;
});

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * A modal dialog: a backdrop, a box with its title and a close button, and
 * the keyboard every dialog owes: focus moves in on open (to an autofocused
 * field, else the first control), Tab stays inside, Esc or a click on the
 * backdrop closes, and focus goes back where it was on close.
 * With `onSubmit` the box is a form, so Enter in a field submits.
 *
 * MUI owns the shell now (`Dialog`, `DialogTitle`, `DialogActions`, `IconButton`,
 * `Tooltip`): the scrim, stacking, Esc on the topmost modal and the surface
 * (background, radius, shadow, border) come from the editor's MUI theme.
 * MUI's own focus-in, focus trap and focus-back are off because the editor keeps
 * the finer contract it had: the first control after the header is focused, Tab
 * cycles inside, and a control that no longer exists (a menu item that opened the
 * dialog) falls back to the last one focused outside. `.lmodal` stays the layer,
 * `.ldialog` the box, with its `role=dialog`/`aria-modal`/`aria-label`, so
 * selectors and e2e keep working.
 */
export function Dialog({
  label,
  className,
  onClose,
  onSubmit,
  closable = true,
  actions,
  children,
}: {
  /** the title, shown in the header and named to assistive tech */
  label: string;
  /** the dialog's own class, beside `ldialog` */
  className?: string;
  onClose: () => void;
  onSubmit?: () => void;
  /** false while work is under way that closing would cut short: Esc, the backdrop and × do nothing */
  closable?: boolean;
  /** buttons for the foot of the dialog (MUI `DialogActions`); without it, children draw their own footer */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const box = useRef<(HTMLFormElement & HTMLDivElement) | null>(null);
  // where focus was before the dialog opened, and whether the first control already took it
  const back = useRef<HTMLElement | null>(null);
  const focusedIn = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  const open = useRef(closable);
  open.current = closable;

  // MUI mounts the Paper inside its own portal, after this component's effects: take focus from the
  // ref callback instead, the first commit where the box and its controls exist.
  const takeFocus = (el: (HTMLFormElement & HTMLDivElement) | null) => {
    box.current = el;
    if (!el || focusedIn.current) return;
    // an `autoFocus` field already took focus; the opener is whoever was last focused outside
    if (el.contains(document.activeElement)) {
      focusedIn.current = true;
      return;
    }
    back.current ??= document.activeElement as HTMLElement | null;
    focusedIn.current = true;
    // the first control after the header's ×, so typing can start at once
    const all = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
    (all.find((n) => !n.closest('header')) ?? all[0] ?? el).focus();
  };

  // Tab stays inside, as it did before MUI: the editor disables MUI's own trap so focusing back to
  // the opener on close is not undone by a trap that is still mounted for a moment.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = box.current;
      if (!el || e.key !== 'Tab') return;
      // over another dialog (a picker opened from a form) only the one on top hears the keys
      // (a host's own dialogs beside an embedded editor are not ours to count)
      const dialogs = (el.closest('[data-design-portals], [data-design-editor]') ?? document).querySelectorAll('[role=dialog]');
      if (dialogs[dialogs.length - 1] !== el) return;
      const at = document.activeElement as HTMLElement | null;
      // a menu opened from the dialog is drawn on the body: its own keys, not the dialog's
      if (at?.closest('[role=menu]')) return;
      const all = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
      if (!all.length) return;
      const first = all[0];
      const last = all[all.length - 1];
      if (!el.contains(at)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && at === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  // put focus back in the layout phase, while the opener still exists and before MUI removes the layer
  useLayoutEffect(() => {
    return () => {
      const to = back.current?.isConnected && back.current !== document.body ? back.current : lastOutside;
      if (to?.isConnected) to.focus();
    };
  }, []);

  const cls = `ldialog${className ? ` ${className}` : ''}`;
  return (
    <MuiDialog
      open
      onClose={(_event, reason) => {
        // a menu over the dialog handles its own Esc first; MUI only calls this for the topmost modal
        if (reason === 'escapeKeyDown' || reason === 'backdropClick') {
          if (open.current) close.current();
        }
      }}
      // the editor's own focus moves (the ref callback, Tab, focus back) replace MUI's
      disableAutoFocus
      disableEnforceFocus
      disableRestoreFocus
      transitionDuration={160}
      slotProps={{
        root: { className: 'lmodal' },
        backdrop: { sx: { backgroundColor: 'var(--backdrop)', backdropFilter: 'blur(2px)' } },
        paper: {
          ref: takeFocus,
          className: cls,
          'aria-label': label,
          // MUI's own Paper caps every dialog at 600px and sets its own width; the editor's sizes
          // come from the class's `--ldialog-width` (a wider picker, a narrow confirm) and stay
          // within the window on a phone
          sx: { width: 'var(--ldialog-width, min(520px, 100%))', maxWidth: 'calc(100% - 64px)', maxHeight: 'calc(100% - 32px)' },
          ...(onSubmit
            ? {
                component: 'form',
                onSubmit: (e: FormEvent) => {
                  e.preventDefault();
                  onSubmit();
                },
              }
            : {}),
        } as never,
      }}
    >
      <Box component="header" sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
        <DialogTitle sx={{ p: 0, flex: 1, minWidth: 0 }}>{label}</DialogTitle>
        <Tooltip title={t('common.close')}>
          <span>
            <IconButton size="small" aria-label={t('common.close')} onClick={onClose} disabled={!closable} sx={{ color: 'text.secondary' }}>
              <Close />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
      {children}
      {actions !== undefined && (
        <DialogActions sx={{ p: 0, gap: 1, justifyContent: 'flex-end' }}>
          {actions}
        </DialogActions>
      )}
    </MuiDialog>
  );
}
