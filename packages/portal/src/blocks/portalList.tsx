import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { projectActions } from '@dc/core';
import type { ProjectCard } from '@dc/core/launcher';
import { agoText, countText, fill } from './portalLabels';
import {
  KindMark, MenuEntry, PopMenu, titleOf, tokenStyle, toPortalError, useLabels, usePortalStyle,
  type PortalError, type PortalHostState, type PortalLook,
} from './portalShared';

/** What the host bound with `projectActions(client, health)`; a missing action is a missing menu entry. */
export type PortalProjectActions = Pick<ReturnType<typeof projectActions>, 'forProject'>;

/** Reported once, after the server said yes. The list never refetches: the host reloads its own. */
export type PortalChange =
  | { type: 'renamed'; name: string; title: string }
  | { type: 'duplicated'; source: string; name: string }
  | { type: 'trashed'; name: string; id: string };

/** An entry the host adds to a project's ⋯ menu, between the built-in ones and the destructive Move to trash, which stays last (a download, a share, …). */
export interface PortalExtraAction {
  id: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: (project: ProjectCard) => void;
}

export interface PortalConfirmRequest {
  action: 'trash';
  project: ProjectCard;
}

export interface ProjectListProps extends PortalLook, PortalHostState {
  projects: ProjectCard[];
  view?: 'list' | 'grid';
  /** `hover`: a floating preview beside a row pointed at or focused (mouse and keyboard only); `visible`: a thumbnail drawn once the row scrolls into view; `none` */
  previews?: 'hover' | 'visible' | 'none';
  renderPreview?: (project: ProjectCard, width: number) => ReactNode;
  /** show where the folder is (`path`, else `projects/<name>`); off by default, since a host's names may be ids */
  showPath?: boolean;
  /** one more line under the title */
  renderMeta?: (project: ProjectCard) => ReactNode;
  /** names to mark as recently opened */
  recent?: string[];
  onOpen: (project: ProjectCard) => void;
  /** without it (and without `extraActions`) the ⋯ menu has nothing to offer and is not drawn */
  actions?: PortalProjectActions;
  /** host entries for a project's ⋯ menu, drawn after rename and duplicate and before Move to trash; the host owns what they do and say */
  extraActions?: (project: ProjectCard) => readonly PortalExtraAction[];
  /** a name for a copy (a UUID, say), never derived from the title */
  newName?: () => string;
  /** asked before a project goes to the trash; without it nothing is asked (the host's Undo is the way back) */
  confirm?: (request: PortalConfirmRequest) => Promise<boolean>;
  onChanged?: (change: PortalChange) => void;
  onError?: (error: PortalError) => void;
}

const PEEK_W = 256;
const PEEK_DELAY = 280;

function peekSpot(row: DOMRect, list: DOMRect | undefined) {
  const h = (PEEK_W * 10) / 16 + 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const right = (list ?? row).right + 20;
  if (vw - right >= PEEK_W + 16) return { left: right, top: Math.max(12, Math.min(vh - h - 12, row.top + row.height / 2 - h / 2)) };
  if (vw < PEEK_W + 32) return null;
  const left = Math.max(16, Math.min(vw - PEEK_W - 16, row.right - PEEK_W - 48));
  return row.bottom + h + 8 <= vh ? { left, top: row.bottom + 6 } : { left, top: Math.max(12, row.top - h - 6) };
}

/** Draws its preview only after the row is within a screen of the viewport. */
function VisiblePreview({ render }: { render: () => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const o = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && (setNear(true), o.disconnect()), { rootMargin: '200px' });
    o.observe(el);
    return () => o.disconnect();
  }, [near]);
  return <div ref={ref} className="tdp-thumb">{near && render()}</div>;
}

function Item({ p, recent, look, labels, props, onMore, busy }: {
  p: ProjectCard; recent: boolean; look: PortalLook; labels: ReturnType<typeof useLabels>; props: ProjectListProps;
  onMore: (p: ProjectCard, at: DOMRect) => void; busy: boolean;
}) {
  const info = labels.kinds[p.kind];
  const title = titleOf(p, labels.untitled);
  const mode = props.previews ?? 'hover';
  const draw = props.renderPreview;
  const [peek, setPeek] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<number>(undefined);
  const show = (e: { currentTarget: HTMLElement }) => {
    if (mode !== 'hover' || !draw) return;
    const el = e.currentTarget;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(peekSpot(el.getBoundingClientRect(), el.closest('.tdp-list')?.getBoundingClientRect())), PEEK_DELAY);
  };
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setPeek(null);
  }, []);
  useEffect(() => {
    if (!peek) return;
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [peek, hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const mine = props.actions?.forProject(p);
  const hasMenu = !!mine && !!(mine.rename || mine.duplicate || mine.remove) || !!props.extraActions?.(p).length;
  const when = p.updatedAt ? agoText(p.updatedAt, props.locale) : '';
  return (
    <li className="tdp-item" data-project={p.name} data-kind={p.kind}>
      <button
        type="button"
        className="tdp-open"
        disabled={props.disabled}
        aria-label={fill(labels.open, { title, kind: info.name })}
        onClick={() => props.onOpen(p)}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(e)}
        onPointerLeave={hide}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(e)}
        onBlur={hide}
      >
        {mode === 'visible' && draw && <VisiblePreview render={() => draw(p, 96)} />}
        <span className="tdp-kic" aria-hidden="true"><KindMark kind={p.kind} size={16} look={look} /></span>
        <span className="tdp-text">
          <span className="tdp-name">{title}{recent && <> <span className="tdp-recent">·</span></>}</span>
          <span className="tdp-sub">
            <span>{info.name} · {countText(labels, p.kind, p.count, props.locale)}</span>
            {when && <span>{when}</span>}
            {props.showPath && <span>{p.path ?? p.symlink ?? `projects/${p.name}`}</span>}
            {props.renderMeta?.(p)}
          </span>
        </span>
      </button>
      {hasMenu && (
        <button type="button" className="tdp-more" aria-haspopup="menu" disabled={props.disabled || busy} aria-label={fill(labels.more, { title })} data-more={p.name} onClick={(e) => onMore(p, e.currentTarget.getBoundingClientRect())}>
          <span aria-hidden="true">⋯</span>
        </button>
      )}
      {peek && draw && <div className="tdp-peek" style={{ ...peek, width: PEEK_W }} aria-hidden="true">{draw(p, PEEK_W)}</div>}
    </li>
  );
}

/**
 * The project list: rows (or cards), a preview on demand and the ⋯ menu. The host owns the layout around it,
 * what opening means, what to ask and what to tell the person; this draws and reports.
 */
export function ProjectList(props: ProjectListProps) {
  const { projects, view = 'list', actions, onChanged, onError, newName, confirm, recent = [] } = props;
  const look: PortalLook = props;
  const labels = useLabels(look);
  usePortalStyle(props.nonce);
  const [acting, setActing] = useState<{ p: ProjectCard; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [text, setText] = useState('');
  const [working, setWorking] = useState(false);
  const busy = !!props.busy || working;
  const close = useCallback(() => (setActing(null), setRenaming(false)), []);

  const run = async <T,>(action: PortalError['action'], p: ProjectCard, call: () => Promise<T>, done: (r: T) => void) => {
    if (busy) return;
    setWorking(true);
    try {
      const result = await call();
      // reported once; whatever the host does next is its own
      done(result);
    } catch (e) {
      onError?.(toPortalError(action, e, p.name));
    } finally {
      setWorking(false);
    }
  };
  const mine = acting ? actions?.forProject(acting.p) : undefined;
  const extras = acting ? props.extraActions?.(acting.p) ?? [] : [];
  return (
    <div className={`tdp${props.className ? ' ' + props.className : ''}`} style={tokenStyle(props.tokens)} aria-busy={busy || undefined}>
      {projects.length === 0 ? (
        <div className="tdp-empty">{labels.emptyList}</div>
      ) : (
        <ul className={`tdp-list${view === 'grid' ? ' tdp-grid' : ''}`}>
          {projects.map((p) => (
            <Item key={p.name} p={p} recent={recent.includes(p.name)} look={look} labels={labels} props={props} busy={busy}
              onMore={(card, r) => (setRenaming(false), setActing({ p: card, x: r.right, y: r.bottom + 4 }))} />
          ))}
        </ul>
      )}
      {acting && (mine || extras.length > 0) && (
        <PopMenu key={acting.p.name} at={acting} look={look} label={fill(labels.more, { title: titleOf(acting.p, labels.untitled) })} onClose={close}>
          {!renaming && (
            <>
              {mine?.rename && <MenuEntry label={labels.rename} onSelect={() => (setText(acting.p.title ?? ''), setRenaming(true))} />}
              {mine?.duplicate && (
                <MenuEntry label={labels.duplicate} disabled={busy} onSelect={() => {
                  const p = acting.p;
                  const copy = mine!.duplicate!;
                  close();
                  void run('duplicate', p, () => copy(newName?.()), ({ name }) => onChanged?.({ type: 'duplicated', source: p.name, name }));
                }} />
              )}
              {extras.map((x) => (
                <MenuEntry key={x.id} label={x.label} danger={x.danger} disabled={x.disabled} onSelect={() => {
                  const p = acting.p;
                  close();
                  x.onSelect(p);
                }} />
              ))}
              {mine?.remove && (
                <MenuEntry label={labels.trash} danger disabled={busy} onSelect={() => {
                  const p = acting.p;
                  const remove = mine!.remove!;
                  close();
                  void (async () => {
                    if (confirm && !(await confirm({ action: 'trash', project: p }))) return;
                    await run('trash', p, remove, ({ id }) => onChanged?.({ type: 'trashed', name: p.name, id }));
                  })();
                }} />
              )}
            </>
          )}
          {renaming && mine?.rename && (
            <form className="tdp-form" onSubmit={(e) => {
              e.preventDefault();
              const title = text.trim();
              if (!title) return;
              const p = acting.p;
              const rename = mine!.rename!;
              close();
              void run('rename', p, () => rename(title), () => onChanged?.({ type: 'renamed', name: p.name, title }));
            }}>
              <input className="tdp-input" autoFocus aria-label={labels.renameLabel} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="tdp-note">{labels.renameHint}</div>
            </form>
          )}
        </PopMenu>
      )}
    </div>
  );
}
