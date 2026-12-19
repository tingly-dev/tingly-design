import { useState, type ReactNode } from 'react';
import type { projectActions } from '@dc/core';
import type { TrashedProject } from '@dc/core/launcher';
import { agoText, fill } from './portalLabels';
import { KindMark, titleOf, tokenStyle, toPortalError, useLabels, usePortalStyle, type PortalError, type PortalHostState, type PortalLook } from './portalShared';

export interface ProjectTrashProps extends PortalLook, PortalHostState {
  /** what `trash()` answered, as it is */
  items: TrashedProject[];
  /** only `restore` is used; without it nothing can be restored and the button is not drawn */
  actions?: Pick<ReturnType<typeof projectActions>, 'restore'>;
  /** the name the server gave the restored project, which may differ from the deleted one on a collision */
  onChanged?: (change: { type: 'restored'; id: string; name: string }) => void;
  onError?: (error: PortalError) => void;
  showPath?: boolean;
  renderMeta?: (item: TrashedProject) => ReactNode;
}

/** The recently deleted projects, each of which can come back whole. Deleting for good is the host's. */
export function ProjectTrash(props: ProjectTrashProps) {
  const { items, actions, onChanged, onError } = props;
  const labels = useLabels(props);
  usePortalStyle(props.nonce);
  const [working, setWorking] = useState<string | null>(null);
  const busy = !!props.busy || working !== null;
  const restore = async (p: TrashedProject) => {
    if (busy || !actions?.restore) return;
    setWorking(p.id);
    try {
      const { name } = await actions.restore(p.id);
      onChanged?.({ type: 'restored', id: p.id, name });
    } catch (e) {
      onError?.(toPortalError('restore', e, p.name));
    } finally {
      setWorking(null);
    }
  };
  return (
    <div className={`tdp${props.className ? ' ' + props.className : ''}`} style={tokenStyle(props.tokens)} aria-busy={busy || undefined}>
      {items.length === 0 ? (
        <div className="tdp-empty">{labels.trashEmpty}</div>
      ) : (
        <ul className="tdp-list">
          {items.map((p) => {
            const title = titleOf(p, labels.untitled);
            return (
              <li key={p.id} className="tdp-trow" data-trashed={p.name} data-kind={p.kind}>
                <span className="tdp-kic" aria-hidden="true"><KindMark kind={p.kind} size={16} look={props} /></span>
                <span className="tdp-text">
                  <span className="tdp-name">{title}</span>
                  <span className="tdp-sub">
                    <span>{fill(labels.trashDeleted, { when: agoText(p.deletedAt, props.locale) })}</span>
                    {props.showPath && <span>{p.path ?? p.symlink ?? `projects/${p.name}`}</span>}
                    {props.renderMeta?.(p)}
                  </span>
                </span>
                {actions?.restore && (
                  <button type="button" className="tdp-btn" disabled={props.disabled || busy} aria-label={`${labels.restore}: ${title}`} onClick={() => void restore(p)}>
                    {labels.restore}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
