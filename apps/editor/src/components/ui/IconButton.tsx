import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * The editor's icon button: the `ib` family (28px, `sm` 24px), with a label that
 * names it to assistive tech. An area class adds only what differs (`.send`,
 * `.attach`, `.x`, …); it never restates the base look. See .design/design-ui.md.
 *
 * The shape follows Tingly Box's composer icon buttons (tingly-box@3489a4dd9,
 * frontend/packages/projects/src/components/Composer.tsx); the look is the
 * editor's own tokens, not MUI.
 *
 * Phase 1 is a pure wrapper: the element, its class names and its attributes stay
 * exactly what the call site wrote. `title` defaults to `label` when omitted;
 * `title={null}` keeps a control that never had a tooltip tooltip-free.
 */
type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title'> & {
  /** the accessible name */
  label: string;
  /** the 24px step (`ib sm`) */
  size?: 'sm';
  /** area classes that state only what differs from `ib` */
  className?: string;
  /** a tooltip that differs from the accessible name; `null` renders none */
  title?: string | null;
  children: ReactNode;
};

export function IconButton({ label, size, className, title, children, ...rest }: Props) {
  return (
    <button
      className={`ib${size ? ` ${size}` : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      {...(title === null ? {} : { title: title ?? label })}
      {...rest}
    >
      {children}
    </button>
  );
}
