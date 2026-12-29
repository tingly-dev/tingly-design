import type { ReactNode, Ref } from 'react';
import { Caret } from './icons';

/** An icon button for the top bar: grey like every other control in it, lit only while what it opens is open. The name is the tooltip. */
export function BarButton({ icon, label, title, on, badge, menu, btnRef, disabled, onClick, onPointerDown, ...rest }: { icon: ReactNode; label: string; title?: string; on?: boolean; badge?: ReactNode; menu?: boolean | 'dialog'; btnRef?: Ref<HTMLButtonElement>; disabled?: boolean; onClick: () => void; onPointerDown?: () => void } & Record<`data-${string}`, string | undefined>) {
  // a button that opens a menu (or a popover, `menu="dialog"`) says so with a caret and `aria-expanded`; one that toggles something is `aria-pressed`
  return (
    <button ref={btnRef} className="tb" {...(menu ? { 'aria-haspopup': menu === 'dialog' ? ('dialog' as const) : ('menu' as const), 'aria-expanded': !!on } : { 'aria-pressed': on })} onPointerDown={onPointerDown} aria-label={label} aria-disabled={disabled} title={title ?? label} disabled={disabled} onClick={onClick} {...rest}>
      {icon}
      {menu && (
        <span className="caret">
          <Caret />
        </span>
      )}
      {badge}
    </button>
  );
}
