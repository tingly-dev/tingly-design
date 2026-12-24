import { useEffect, useRef, type Ref } from 'react';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import { parseProjectSort, PROJECT_SORTS, type ProjectSort } from '@dc/core';
import { PROJECT_KINDS, type ProjectKind } from '@dc/core/kinds';
import { GridLayout, ListLayout, Trash } from '@dc/editor-kit/components/icons';
import { tokenStyle, useLabels, usePortalStyle, type PortalHostState, type PortalLook } from './portalShared';

export type ProjectToolbarView = 'list' | 'grid';
export type ProjectToolbarTab = ProjectKind | 'all';

export interface ProjectToolbarProps extends PortalLook, PortalHostState {
  /** the kind tabs after "All", in this order; the six kinds by default */
  kinds?: readonly ProjectKind[];
  /** the selected tab */
  tab: ProjectToolbarTab;
  onTab: (tab: ProjectToolbarTab) => void;
  /** the number beside each tab; a missing key draws 0 */
  counts: Partial<Record<ProjectToolbarTab, number>>;
  /** the search box's text; the host decides what to filter and what to keep in the address */
  query: string;
  onQuery: (query: string) => void;
  /** Enter in the search box (the host opens its first hit, say) */
  onSubmitQuery?: () => void;
  sort: ProjectSort;
  onSort: (sort: ProjectSort) => void;
  view: ProjectToolbarView;
  onView: (view: ProjectToolbarView) => void;
  /** the recently-deleted button is drawn when both are given and the count is above 0 */
  trashCount?: number;
  onOpenTrash?: () => void;
  /** a "+" after the tabs that starts a new project of the selected kind (`undefined` on "All"); not drawn without it */
  onNew?: (kind: ProjectKind | undefined) => void;
  /** the `/` key focuses the search box (on by default; a host turns it off while a dialog is open) */
  shortcut?: boolean;
  /** to focus the search box from outside */
  searchRef?: Ref<HTMLInputElement>;
}

const typing = (el: Element | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable);

/**
 * The launcher's toolbar: type tabs with counts, a search box with the `/` key, sort, list/cards and the
 * recently-deleted button. Controlled: every value comes in and every change goes out; there is no
 * address, storage or routing in it. The class names (`ltabs`, `lsearch`, `lsort`, `lview`, `ltrash`) are the editor launcher's own.
 */
export function ProjectToolbar(props: ProjectToolbarProps) {
  const { tab, counts, query, sort, view, trashCount, onOpenTrash } = props;
  const labels = useLabels(props);
  usePortalStyle(props.nonce);
  const own = useRef<HTMLInputElement | null>(null);
  const setRef = (el: HTMLInputElement | null) => {
    own.current = el;
    const r = props.searchRef;
    if (typeof r === 'function') r(el);
    else if (r) (r as { current: HTMLInputElement | null }).current = el;
  };
  const shortcut = props.shortcut !== false;
  useEffect(() => {
    if (!shortcut) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || typing(document.activeElement)) return;
      e.preventDefault();
      own.current?.focus();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [shortcut]);
  const kinds = props.kinds ?? PROJECT_KINDS;
  const nameOf = (k: ProjectKind) => labels.kinds[k].name;
  const sortWord: Record<ProjectSort, string> = { recent: labels.sortRecent, modified: labels.sortModified, kind: labels.sortKind, name: labels.sortName };
  const views = [['list', labels.viewList, ListLayout], ['grid', labels.viewGrid, GridLayout]] as const;
  return (
    <div className={`tdp tdp-toolbar${props.className ? ' ' + props.className : ''}`} style={tokenStyle(props.tokens)}>
      <div className="tdp-tabrow">
        <nav className="ltabs" role="tablist" aria-label={labels.tabsLabel}>
          {(['all', ...kinds] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} data-tab={k} onClick={() => props.onTab(k)}>
              {k === 'all' ? labels.tabAll : nameOf(k)}
              <span className="n">{counts[k] ?? 0}</span>
            </button>
          ))}
        </nav>
        {props.onNew && (
          <button type="button" className="tdp-tbnew" data-toolbar-new disabled={props.disabled} title={labels.newProject} aria-label={labels.newProject} onClick={() => props.onNew?.(tab === 'all' ? undefined : tab)}>
            <IconPlus size={15} stroke={2} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="lfilters">
        <label className="lsearch">
          <IconSearch size={17} stroke={1.6} aria-hidden="true" />
          <input
            ref={setRef}
            placeholder={labels.searchPlaceholder}
            aria-label={labels.searchLabel}
            value={query}
            onChange={(e) => props.onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') props.onSubmitQuery?.();
              if (e.key === 'Escape') props.onQuery('');
            }}
          />
          <kbd>/</kbd>
        </label>
        <div className="ltools">
          {onOpenTrash && !!trashCount && trashCount > 0 && (
            <button type="button" className="ltrash" data-trash-open onClick={onOpenTrash}>
              <Trash />
              {labels.trashButton}
              <span className="n">{trashCount}</span>
            </button>
          )}
          <select className="lsort" aria-label={labels.sortLabel} value={sort} onChange={(e) => props.onSort(parseProjectSort(e.target.value))}>
            {PROJECT_SORTS.map((s) => <option key={s} value={s}>{sortWord[s]}</option>)}
          </select>
          <div className="lview" role="group" aria-label={labels.viewLabel}>
            {views.map(([v, word, Icon]) => (
              <button key={v} type="button" data-view={v} aria-pressed={view === v} title={word} aria-label={word} onClick={() => props.onView(v)}>
                <Icon />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
