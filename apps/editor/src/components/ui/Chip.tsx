import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

/**
 * A quiet pill in the request bar's options row: the conversation it continues,
 * the references, ImageGen. `Chip` is the clickable one; `StaticChip` states a
 * fact and is a span, so "actionable" and "information" look the same but do not
 * lie. Area classes (`refchip`, `imgtoggle`) add only what differs.
 * See .design/design-ui.md.
 *
 * Phase 1 is a pure wrapper: the element, its class names and its attributes stay
 * exactly what the call site wrote.
 */
type Base = {
  /** lit: the accent-soft fill that says this is on (or continuing) */
  on?: boolean;
  /** the "continues this conversation" accent, kept apart from a plain on */
  tone?: 'continues';
  /** clicking does something (adds the pointer cursor) */
  action?: boolean;
  className?: string;
  children: ReactNode;
};

function chipClass({ on, tone, action, className }: Pick<Base, 'on' | 'tone' | 'action' | 'className'>): string {
  return `ctx-chip${action ? ' action' : ''}${className ? ` ${className}` : ''}${tone === 'continues' ? ' continues' : ''}${on ? ' on' : ''}`;
}

export function Chip({ on, tone, action = true, className, children, ...rest }: Base & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'>) {
  return (
    <button className={chipClass({ on, tone, action, className })} {...rest}>
      {children}
    </button>
  );
}

export function StaticChip({ on, tone, action, className, children, ...rest }: Base & Omit<HTMLAttributes<HTMLSpanElement>, 'className' | 'children'>) {
  return (
    <span className={chipClass({ on, tone, action, className })} {...rest}>
      {children}
    </span>
  );
}
