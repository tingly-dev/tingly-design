import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { type ProjectCard, type ProjectKind } from '@dc/core';
import { CopyPicture, FileZip, GroupFolder, Linked, More, Plus, Rename, Trash, Unlink } from '@dc/editor-kit/components/icons';
import { useElementSize } from '@dc/editor-kit/hooks';
import { KIND, KindIcon } from './kinds';
import type { MenuKit, ProjectHost } from './blocksTypes';

export function ago(t: TFunction, iso: string | null): string {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return t('launcher.ago.now');
  if (s < 3600) return t('launcher.ago.minutes', { count: Math.floor(s / 60) });
  if (s < 86400) return t('launcher.ago.hours', { count: Math.floor(s / 3600) });
  if (s < 86400 * 30) return t('launcher.ago.days', { count: Math.floor(s / 86400) });
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The ⋯ beside a card or row: it sits next to the card, not inside it, since a card is itself a button. */
function MoreButton({ p, onMore, hasMenu }: { p: ProjectCard; onMore: (name: string, at: DOMRect) => void; hasMenu: boolean }) {
  const { t } = useTranslation();
  if (!hasMenu) return null;
  return (
    <button className="lmore" aria-label={t('launcher.rowMenu', { title: p.title || p.name })} data-more={p.name} onClick={(e) => onMore(p.name, e.currentTarget.getBoundingClientRect())}>
      <More />
    </button>
  );
}

export function Card({ p, recent, flat, onMore, host }: { p: ProjectCard; recent: boolean; flat: boolean; onMore: (name: string, at: DOMRect) => void; host: ProjectHost }) {
  const { t } = useTranslation();
  const { open, renderPreview } = host;
  const [ref, { w: width }] = useElementSize<HTMLButtonElement>();
  const kindName = t(`launcher.kind.${p.kind}.name`);
  return (
    <div className="lcell">
      <button ref={ref} className="lcard" data-project={p.name} data-kind={p.kind} onClick={() => open(p.name)} aria-label={t('launcher.card.open', { title: p.title, kind: kindName })}>
        {renderPreview?.(p, width)}
        <div className="lbody">
          <div className="ltitle">
            <span className="name">{p.title || p.name}</span>
            {recent && <span className="recent">{t('launcher.card.recent')}</span>}
          </div>
          <div className="lmeta">
            <span className="kbadge">
              <KindIcon kind={p.kind} size={13} />
              {kindName}
            </span>
            <span>{t(`launcher.kind.${p.kind}.count`, { count: p.count })}</span>
            {p.updatedAt && <span>{ago(t, p.updatedAt)}</span>}
          </div>
          <div className={`lpath${p.path || p.symlink ? ' far' : ''}`} title={whereTitle(t, p)}>
            {p.symlink && <SymlinkMark t={t} p={p} />}
            <span className="lfolder">
              <bdi>{whereOf(p)}</bdi>
            </span>
            {flat && p.group && <span className="lgroup">· {p.group}</span>}
          </div>
        </div>
      </button>
      <MoreButton p={p} onMore={onMore} hasMenu={host.hasMenu(p)} />
    </div>
  );
}

/** Where a card says its folder is: a registered folder's path, a symbolic link's real target, or its place in the projects folder. */
const whereOf = (p: ProjectCard) => p.path ?? p.symlink ?? `projects/${p.name}`;
const whereTitle = (t: TFunction, p: ProjectCard) => (p.symlink ? t('launcher.card.symlink', { name: p.name, path: p.symlink }) : p.path);

/** The small mark of a project linked into the projects folder by a symbolic link. */
function SymlinkMark({ t, p }: { t: TFunction; p: ProjectCard }) {
  return (
    <span className="lsym" role="img" aria-label={whereTitle(t, p)}>
      <Linked />
    </span>
  );
}

const PEEK_W = 256;
const PEEK_DELAY = 280;

/** Where a row's preview floats: beside the list when there is room, else under (or over) the row. */
function peekSpot(row: DOMRect, list: DOMRect | undefined): { left: number; top: number } | null {
  const h = (PEEK_W * 10) / 16 + 12;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const right = (list ?? row).right + 20;
  if (vw - right >= PEEK_W + 16) return { left: right, top: Math.max(12, Math.min(vh - h - 12, row.top + row.height / 2 - h / 2)) };
  if (vw < PEEK_W + 32) return null;
  const left = Math.max(16, Math.min(vw - PEEK_W - 16, row.right - PEEK_W - 48));
  return row.bottom + h + 8 <= vh ? { left, top: row.bottom + 6 } : { left, top: Math.max(12, row.top - h - 6) };
}

/**
 * One project as a line: title, then what it is and where it lives. Its preview is drawn only on demand,
 * when the row is pointed at or focused, so a long list starts no frames at all.
 */
export function Row({ p, recent, onMore, host }: { p: ProjectCard; recent: boolean; onMore: (name: string, at: DOMRect) => void; host: ProjectHost }) {
  const { t } = useTranslation();
  const { open, renderPreview } = host;
  const kindName = t(`launcher.kind.${p.kind}.name`);
  const [peek, setPeek] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<number>(undefined);
  const show = (e: { currentTarget: HTMLElement }) => {
    const el = e.currentTarget;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(peekSpot(el.getBoundingClientRect(), el.closest('.llist')?.getBoundingClientRect())), PEEK_DELAY);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setPeek(null);
  };
  useEffect(() => {
    if (!peek) return;
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [peek]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <div className="lcell lrowcell">
      <button
        className="lrow"
        data-project={p.name}
        data-kind={p.kind}
        onClick={() => open(p.name)}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(e)}
        onPointerLeave={hide}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(e)}
        onBlur={hide}
        aria-label={t('launcher.card.open', { title: p.title, kind: kindName })}
      >
        <span className="c-title">
          <span className="kic" title={kindName}>
            <KindIcon kind={p.kind} size={16} />
          </span>
          <span className="c-text">
            <span className="c-line">
              <span className="name">{p.title || p.name}</span>
              {recent && <span className="recent">{t('launcher.card.recent')}</span>}
            </span>
            <span className="c-sub">
              <span className="c-size">{kindName} · {t(`launcher.kind.${p.kind}.count`, { count: p.count })}</span>
              {p.symlink && <SymlinkMark t={t} p={p} />}
              <span className={`c-path${p.path || p.symlink ? ' far' : ''}`} title={whereTitle(t, p)}>
                <bdi>{whereOf(p)}</bdi>
              </span>
              {p.group && <span className="c-group">{p.group}</span>}
            </span>
          </span>
        </span>
        <span className="c-when">{p.updatedAt ? ago(t, p.updatedAt) : ''}</span>
      </button>
      <MoreButton p={p} onMore={onMore} hasMenu={host.hasMenu(p)} />
      {peek && renderPreview && (
        <div className="lpeek" style={{ left: peek.left, top: peek.top, width: PEEK_W }} aria-hidden="true" data-peek={p.name}>
          {renderPreview?.(p, PEEK_W)}
        </div>
      )}
    </div>
  );
}

/** The list's own way to make one of the kind it is filtered to: a row like the others, not a card. */
export function NewRow({ kind, onClick }: { kind: ProjectKind; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="lcell lrowcell">
      <button className="lrow lnewrow" onClick={onClick} data-new={kind}>
        <span className="c-title">
          <span className="kic">
            <Plus />
          </span>
          <span className="c-text">
            <span className="c-line">
              <span className="name">{t(`launcher.kind.${kind}.new`)}</span>
            </span>
            <span className="c-sub">
              <span className="c-size">{t(`launcher.kind.${kind}.blurb`)}</span>
            </span>
          </span>
        </span>
      </button>
    </div>
  );
}

/** A small text box inside a menu: rename a title, or name a group. */
function MenuInput({ value, onChange, onEnter, label, placeholder }: { value: string; onChange: (v: string) => void; onEnter: () => void; label: string; placeholder?: string }) {
  return (
    <input
      className="input menu-input"
      autoFocus
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onEnter();
        }
      }}
    />
  );
}

/** What a project's ⋯ opens: its actions, then the rename box or the group list. Which actions exist is the caller's: a missing callback is a missing item. */
export interface ProjectActionsProps {
  p: ProjectCard;
  at: { x: number; y: number };
  onClose: () => void;
  onRename?: (title: string) => void;
  onDuplicate?: () => void;
  copying?: boolean;
  onDelete?: () => void;
  /** only servers that keep groups, links and a zip of one project (the Node server) */
  groups?: string[];
  onMove?: (group: string) => void;
  onSub?: () => void;
  onUnlink?: () => void;
  onExport?: () => void;
  /** the menu's own parts; the editor's MUI menu by default */
  kit: MenuKit;
}

export function ProjectActions({ p, at, groups = [], onClose, onRename, onDuplicate, copying, onMove, onSub, onUnlink, onExport, onDelete, kit }: ProjectActionsProps) {
  const { t } = useTranslation();
  const { Menu, MenuItem, MenuDivider } = kit;
  const [step, setStep] = useState<'menu' | 'rename' | 'group'>('menu');
  const [text, setText] = useState(p.title || p.name);
  const typed = text.trim();
  const matches = step === 'group' ? groups.filter((g) => g.toLowerCase().includes(typed.toLowerCase())) : [];
  const exact = groups.find((g) => g.toLowerCase() === typed.toLowerCase());
  const label = step === 'rename' ? t('launcher.rename.label') : step === 'group' ? t('launcher.group.moveTo') : t('launcher.rowMenu', { title: p.title || p.name });
  return (
    <Menu x={at.x} y={at.y} align="right" onClose={onClose} label={label}>
      {step === 'menu' && (
        <>
          {onRename && <MenuItem label={t('launcher.rename.menu')} icon={<Rename />} onSelect={() => setStep('rename')} />}
          {onDuplicate && (
            <MenuItem label={t('launcher.duplicate')} icon={<CopyPicture />} disabled={copying} onSelect={() => (onClose(), onDuplicate())} />
          )}
          {onMove && <MenuItem label={t('launcher.group.moveTo')} icon={<GroupFolder />} onSelect={() => (setText(''), setStep('group'))} />}
          {onSub && <MenuItem label={t('launcher.sub.menu')} icon={<Plus />} onSelect={() => (onSub(), onClose())} />}
          {onExport && <MenuItem label={t('launcher.archive.export')} icon={<FileZip />} onSelect={() => (onClose(), onExport())} />}
          {onDelete && (
            <>
              <MenuDivider />
              <MenuItem label={t('launcher.trash.menu')} icon={<Trash />} danger onSelect={() => (onDelete(), onClose())} />
            </>
          )}
          {onUnlink && p.path && !p.folderGroup && (
            <>
              <MenuDivider />
              <MenuItem label={t('launcher.folder.unlink')} icon={<Unlink />} onSelect={() => (onUnlink(), onClose())} />
            </>
          )}
        </>
      )}
      {step === 'rename' && (
        <div className="menu-form">
          <MenuInput label={t('launcher.rename.label')} value={text} onChange={setText} onEnter={() => typed && (onRename?.(typed), onClose())} />
          <div className="menu-note">{t('launcher.rename.hint')}</div>
        </div>
      )}
      {step === 'group' && (
        <>
          <div className="menu-form">
            <MenuInput
              label={t('launcher.group.pick')}
              placeholder={t('launcher.group.pick')}
              value={text}
              onChange={setText}
              onEnter={() => typed && (onMove?.(exact ?? typed), onClose())}
            />
          </div>
          {matches.map((g) => (
            <MenuItem key={g} label={g} icon={<GroupFolder />} checked={g === p.group} onSelect={() => (onMove?.(g), onClose())} />
          ))}
          {typed && !exact && <MenuItem label={t('launcher.group.create', { name: typed })} icon={<GroupFolder />} onSelect={() => (onMove?.(typed), onClose())} />}
          {p.group && !p.folderGroup?.derived && <MenuItem label={t('launcher.group.remove')} onSelect={() => (onMove?.(''), onClose())} />}
        </>
      )}
    </Menu>
  );
}

export function NewTile({ kind, onClick }: { kind: ProjectKind; onClick: () => void }) {
  const { t } = useTranslation();
  const k = KIND[kind];
  return (
    <button className={`lcard lnew t-${k.tone}`} onClick={onClick} data-new={kind}>
      <span className="ic">
        <KindIcon kind={kind} size={22} />
      </span>
      <span className="txt">
        <span className="name">{t(`launcher.kind.${kind}.new`)}</span>
        <span className="blurb">{t(`launcher.kind.${kind}.blurb`)}</span>
      </span>
    </button>
  );
}
