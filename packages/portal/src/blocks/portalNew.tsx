import { type KeyboardEvent } from 'react';
import { PROJECT_KINDS, type ProjectKind } from '@dc/core/kinds';
import type { BackendCapabilities } from '@dc/core';
import { KindMark, tokenStyle, useLabels, usePortalStyle, type PortalHostState, type PortalLook } from './portalShared';

/** Creating needs both grants spelled out; a missing map grants nothing. */
export function canCreateProject(capabilities: BackendCapabilities | undefined): boolean {
  return capabilities?.write === true && capabilities.createProject === true;
}

export interface NewProjectMenuProps extends PortalLook, PortalHostState {
  /** the host's `health.backendCapabilities` */
  capabilities: BackendCapabilities | undefined;
  /** `menu`: a list the host puts in its own popover; `cards`: a grid of cards with a line about each kind; `chips`: a compact grid of icon and name only */
  variant?: 'menu' | 'cards' | 'chips';
  /** a subset or another order of the six kinds */
  kinds?: readonly ProjectKind[];
  /** hand it to `DesignCreateProjectDialog` as `initialKind` */
  onSelect: (kind: ProjectKind) => void;
}

/** The six ways to start a project. Draws nothing when the backend cannot create. */
export function NewProjectMenu(props: NewProjectMenuProps) {
  const { variant = 'menu', kinds = PROJECT_KINDS, onSelect } = props;
  const labels = useLabels(props);
  usePortalStyle(props.nonce);
  if (!canCreateProject(props.capabilities)) return null;
  const off = props.disabled || props.busy;
  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    if (variant !== 'menu' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return (
    <div className={`tdp${props.className ? ' ' + props.className : ''}`} style={tokenStyle(props.tokens)}>
      <div className={variant === 'cards' ? 'tdp-cards' : variant === 'chips' ? 'tdp-chips' : 'tdp-menu'} role={variant === 'menu' ? 'menu' : 'group'} aria-label={labels.newProject} onKeyDown={arrows}>
        {kinds.map((kind) => (
          <button key={kind} type="button" role={variant === 'menu' ? 'menuitem' : undefined} data-new={kind} disabled={off}
            className={variant === 'cards' ? 'tdp-kcard' : variant === 'chips' ? 'tdp-chip' : 'tdp-mi'} onClick={() => onSelect(kind)}>
            <KindMark kind={kind} size={variant === 'cards' ? 22 : variant === 'chips' ? 18 : 16} look={props} />
            <span className="tdp-text">
              <span className="tdp-name">{labels.kinds[kind].new}</span>
              {variant === 'cards' && <span className="tdp-sub">{labels.kinds[kind].blurb}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
