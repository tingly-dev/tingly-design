import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Palette } from './icons';
import { Menu, MenuHeading, MenuHint, MenuItem } from './Menu';

/**
 * What a kind hands the top bar's Theme button (`.design/theme-button.md`): either a `panel`, the popover a
 * work's real theme lives in (canvas and slides' cards, a doc's look and faces), or a `preview`, the looks of
 * the work's own palette the stage can be shown in (a design system's themes, a dashboard's light and dark),
 * which change what is shown and never the work. The button is the same in every kind; only this differs.
 */
export type ThemeSlot = {
  /** the tooltip; the name is always the one word "Theme" */
  hint?: string;
  /** lit while the work wears a theme */
  worn?: boolean;
} & (
  | {
      panel: ReactNode;
      /** a kind that opens the popover from elsewhere (a doc's WeChat preview) controls it */
      open?: boolean;
      onOpenChange?: (open: boolean) => void;
      preview?: never;
    }
  | { preview: { options: { id: string; label: string }[]; value: string; onChange: (id: string) => void }; panel?: never; open?: never; onOpenChange?: never }
);

/** The one Theme button of the top bar: the Palette icon, the word "Theme", and its popover under it. */
export function ThemeButton(slot: ThemeSlot) {
  return slot.preview ? <PreviewTheme {...slot} preview={slot.preview} /> : <PanelTheme {...slot} />;
}

function PanelTheme({ hint, worn, panel, open: controlled, onOpenChange }: ThemeSlot) {
  const { t } = useTranslation();
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = (v: boolean) => (onOpenChange ? onOpenChange(v) : setOwn(v));
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  // a press outside the button and the popover closes it, and Escape does (focus back on the button)
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', key, true);
    };
  });
  const name = t('common.theme.button');
  return (
    <div className="popwrap" ref={wrap}>
      <button
        ref={btn}
        type="button"
        className="tb"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={name}
        title={hint ?? name}
        data-theme-button=""
        data-worn={worn ? '' : undefined}
        onClick={() => setOpen(!open)}
      >
        <Palette />
      </button>
      {open && (
        <div className="popmenu themepop" role="dialog" aria-label={name}>
          {panel}
        </div>
      )}
    </div>
  );
}

function PreviewTheme({ hint, worn, preview }: ThemeSlot & { preview: NonNullable<ThemeSlot['preview']> }) {
  const { t } = useTranslation();
  const btn = useRef<HTMLButtonElement>(null);
  // the menu closes itself on a press outside it, the button included: remember it was open then, so the click that follows does not open it again
  const wasOpen = useRef(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const name = t('common.theme.button');
  const current = preview.options.find((o) => o.id === preview.value)?.label ?? preview.value;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="tb"
        aria-haspopup="menu"
        aria-expanded={!!pos}
        aria-label={name}
        title={`${hint ?? name} · ${t('common.preview.current', { name: current })}`}
        data-theme-button=""
        data-worn={worn ? '' : undefined}
        onPointerDown={() => (wasOpen.current = !!pos)}
        onClick={() => {
          if (wasOpen.current) return void (wasOpen.current = false);
          const r = btn.current!.getBoundingClientRect();
          setPos(pos ? null : { x: r.right, y: r.bottom + 8 });
        }}
      >
        <Palette />
      </button>
      {pos && (
        <Menu x={pos.x} y={pos.y} align="right" label={name} onClose={() => setPos(null)}>
          <MenuHeading>{t('common.preview.as')}</MenuHeading>
          {preview.options.map((o) => (
            <MenuItem
              key={o.id}
              label={o.label}
              checked={o.id === preview.value}
              onSelect={() => {
                preview.onChange(o.id);
                setPos(null);
              }}
            />
          ))}
          <MenuHint faint>{t('common.preview.only')}</MenuHint>
        </Menu>
      )}
    </>
  );
}
