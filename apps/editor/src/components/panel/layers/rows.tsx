import type React from 'react';
import { createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { setFlags } from '../../../layerFlags';
import { Chevron, Eye, EyeOff, Lock, RoleIcon, Unlock } from '../../icons';
import { CountBadge } from '../../../ui/sidebar';
import { layerIcon } from './names';

/**
 * One layer row and the two contexts around it: the rows ticked together and the drag actions a row
 * borrows from the tree. The rows are shared by every kind; `LayerTree.tsx` still builds them and
 * owns the tree state. DOM, class names, icon choice and the switch click order are unchanged.
 */

/** One switch: its own state, whether an outer layer already sets it, and how to flip it. */
interface Flag {
  on: boolean;
  inherited: boolean;
  set: (on: boolean) => void;
  /** hide only: Alt-click keeps just this one of its siblings shown */
  solo?: () => void;
}
interface Switches {
  hide: Flag;
  lock: Flag;
}

/** The rows ticked together (Shift or ⌘/Ctrl-click): a switch on one of them flips all of them. */
export const Marks = createContext<Set<string>>(new Set());

function Switch({ kind, flag, rowKey }: { kind: 'hide' | 'lock'; flag: Flag; rowKey: string }) {
  const { t } = useTranslation();
  const marked = useContext(Marks);
  const on = flag.on || flag.inherited;
  const label = flag.inherited && !flag.on ? t(`panel.layers.${kind}Inherited`) : on ? t(`panel.layers.${kind === 'hide' ? 'show' : 'unlock'}`) : t(`panel.layers.${kind}`);
  const Icon = kind === 'hide' ? (on ? EyeOff : Eye) : on ? Lock : Unlock;
  const title = kind === 'hide' && flag.solo && !on ? `${label} · ${t('panel.layers.soloHint')}` : label;
  const click = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (marked.size > 1 && marked.has(rowKey)) return setFlags([...marked].map((k) => [k, !flag.on]), kind);
    if (e.altKey && kind === 'hide' && flag.solo) return flag.solo();
    flag.set(!flag.on);
  };
  return (
    <button
      className={`sw${flag.inherited && !flag.on ? ' inh' : ''}`}
      aria-label={label}
      title={title}
      aria-pressed={on}
      disabled={flag.inherited && !flag.on}
      onClick={click}
    >
      <Icon />
    </button>
  );
}

interface RowProps {
  dataKey: string;
  depth: number;
  role: string;
  name: string;
  label?: string;
  selected: boolean;
  /** undefined: nothing inside; otherwise whether the children show */
  open?: boolean;
  /** the row can't be collapsed (a slide's own root) */
  pinned?: boolean;
  onToggle?: () => void;
  onSelect: () => void;
  onOpen?: () => void;
  onHover?: (on: boolean) => void;
  /** a count or when it shows, right-aligned */
  tail?: string;
  tailClass?: 'rc' | 'rt';
  className?: string;
  switches?: Switches;
}

export function LayerRow(p: RowProps) {
  const { t } = useTranslation();
  const off = !!(p.switches?.hide.on || p.switches?.hide.inherited);
  const tree = useContext(TreeActions);
  const marked = useContext(Marks).has(p.dataKey);
  return (
    <div
      className={['lr', p.className, off ? 'off' : '', marked ? 'marked' : ''].filter(Boolean).join(' ')}
      role="treeitem"
      aria-selected={p.selected || marked}
      aria-expanded={p.open}
      data-key={p.dataKey}
      style={{ paddingLeft: 6 + p.depth * 14 }}
      onPointerDown={(e) => tree.down(p.dataKey, e)}
      onClick={(e) => {
        if (tree.wasDrag()) return;
        if (tree.mark(p.dataKey, e)) return;
        p.onSelect();
      }}
      onDoubleClick={p.onOpen}
      onMouseEnter={p.onHover && (() => p.onHover!(true))}
      onMouseLeave={p.onHover && (() => p.onHover!(false))}
    >
      {p.open !== undefined && !p.pinned ? (
        <button className="tw" aria-label={p.open ? t('panel.layers.collapse') : t('panel.layers.expand')} onClick={(e) => (e.stopPropagation(), p.onToggle?.())}>
          <Chevron open={p.open} />
        </button>
      ) : (
        <span className="tw" />
      )}
      <span className="ri">
        <RoleIcon role={layerIcon(p.role)} />
      </span>
      <span className="rn" style={p.depth === 0 ? { overflow: 'hidden', textOverflow: 'ellipsis' } : undefined}>
        {p.name}
      </span>
      {p.label && <span className="rl">“{p.label}”</span>}
      {p.tail &&
        (p.tailClass === 'rc' ? <CountBadge className="rc">{p.tail}</CountBadge> : <span className={p.tailClass ?? 'rt'}>{p.tail}</span>)}
      {p.switches && (
        <span className="sws">
          <Switch kind="hide" flag={p.switches.hide} rowKey={p.dataKey} />
          <Switch kind="lock" flag={p.switches.lock} rowKey={p.dataKey} />
        </span>
      )}
    </div>
  );
}

export interface TreeActions {
  mark: (key: string, e: React.MouseEvent) => boolean;
  down: (key: string, e: React.PointerEvent) => void;
  wasDrag: () => boolean;
  /** a row drag is under way: hover outlines stay quiet while it is */
  dragging: () => boolean;
}
export const TreeActions = createContext<TreeActions>({ mark: () => false, down: () => {}, wasDrag: () => false, dragging: () => false });
