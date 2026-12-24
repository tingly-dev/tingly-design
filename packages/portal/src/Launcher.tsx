import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconFileImport, IconFileText, IconPlus, IconSearch } from '@tabler/icons-react';
import { filterProjects, parseProjectSort, PROJECT_SORTS, type ProjectCard, type ProjectKind, type ProjectSort, type TrashedProject } from '@dc/core';
import { Chevron, FileZip, FolderOpen, GridLayout, ListLayout, Sliders, Trash, Unlink } from '@dc/editor-kit/components/icons';
import { Menu, MenuDivider, MenuItem } from '@dc/editor-kit/components/Menu';
import type { MenuKit, ProjectHost } from './blocksTypes';
import { Appearance, LanguageMenu } from '@dc/editor-kit/components/Appearance';
import { ISSUES_URL, REPO_URL } from '@dc/editor-kit/links';
import { readPref, writePref } from '@dc/editor-kit/local';
import { toast } from '@dc/editor-kit/toasts';
import { PortalProvider, usePortal, type PortalDeps } from './deps';
import { Card, NewRow, NewTile, ProjectActions, Row } from './ProjectCards';
import { TrashDialog } from './TrashDialog';
import { KINDS, KindIcon } from './kinds';
import { readRecent } from './recent';
import { droppedFiles, pickedFromText, readPicked, type Picked } from '@dc/editor-kit/importer';

const MENU_KIT: MenuKit = { Menu, MenuItem, MenuDivider };
const VIEW_KEY = 'dc:launcher-view';
const SORT_KEY = 'dc:launcher-sort';

/** The list's filter lives in the address (`?tab=slides&q=…&sort=name`) so a view can be linked and survives a reload; only what differs from the default is written. */
function readView(): { tab: ProjectKind | 'all'; q: string; sort: ProjectSort } {
  const u = new URLSearchParams(window.location.search);
  const tab = u.get('tab');
  return {
    tab: KINDS.some((k) => k.kind === tab) ? (tab as ProjectKind) : 'all',
    q: u.get('q') ?? '',
    sort: u.has('sort') ? parseProjectSort(u.get('sort')) : parseProjectSort(readPref(SORT_KEY)),
  };
}
const FOLDED_KEY = 'dc:launcher-folded-groups';

function Mark() {
  return (
    <svg width="28" height="28" viewBox="0 0 88 88" aria-hidden="true">
      <rect width="88" height="88" rx="24" fill="var(--ink)" />
      <rect x="25" y="25" width="38" height="9" rx="2" fill="var(--panel)" />
      <rect x="39.5" y="25" width="9" height="39" rx="2" fill="var(--panel)" />
    </svg>
  );
}

/** Move focus between cards with the arrow keys, by where they sit on screen. */
function arrowNav(e: React.KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('.lcard, .lrow')];
  const i = cards.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    cards[Math.max(0, Math.min(cards.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus();
    return;
  }
  const r = cards[i].getBoundingClientRect();
  const down = e.key === 'ArrowDown';
  let best: HTMLElement | null = null;
  let bestD = Infinity;
  for (const c of cards) {
    const q = c.getBoundingClientRect();
    if (down ? q.top <= r.top + 4 : q.top >= r.top - 4) continue;
    const d = Math.abs(q.top - r.top) * 4 + Math.abs(q.left - r.left);
    if (d < bestD) [best, bestD] = [c, d];
  }
  best?.focus();
}

/** The launcher page; `deps` is what the surface supplies (`.design/portal-package.md`). */
export function Launcher({ deps }: { deps: PortalDeps }) {
  return (
    <PortalProvider deps={deps}>
      <LauncherBody />
    </PortalProvider>
  );
}

function LauncherBody() {
  const { t } = useTranslation();
  const {
    can, api, actions, linksOn, projectsPath, projectsInRepo, onOpenAiSettings, onOpenMarkdownFile, NewProjectDialog, OpenFolderDialog, ImportMaterialDialog, archive, open, renderPreview,
  } = usePortal();
  const host = useMemo<ProjectHost>(() => ({
    open, renderPreview,
    hasMenu: (p) => {
      const { rename, remove, duplicate } = actions.forProject(p);
      return can.legacy || !!rename || !!remove || !!duplicate;
    },
  }), [open, renderPreview, actions, can.legacy]);
  const [list, setList] = useState<ProjectCard[] | null>(null);
  const initial = useMemo(readView, []);
  const [tab, setTab] = useState<ProjectKind | 'all'>(initial.tab);
  const [q, setQ] = useState(initial.q);
  const [sort, setSortState] = useState<ProjectSort>(initial.sort);
  const setSort = (v: ProjectSort) => (writePref(SORT_KEY, v), setSortState(v));
  useEffect(() => {
    const u = new URL(window.location.href);
    const set = (k: string, v: string, def: string) => (v === def ? u.searchParams.delete(k) : u.searchParams.set(k, v));
    set('tab', tab, 'all');
    set('q', q.trim(), '');
    set('sort', sort, 'recent');
    if (u.href !== window.location.href) window.history.replaceState(window.history.state, '', u);
  }, [tab, q, sort]);
  const [view, setView] = useState<'grid' | 'list'>(() => (readPref(VIEW_KEY) === 'grid' ? 'grid' : 'list'));
  const [folded, setFolded] = useState<Set<string>>(() => new Set(readPref(FOLDED_KEY).split('\n').filter(Boolean)));
  const [subOf, setSubOf] = useState<ProjectCard | null>(null);
  const [acting, setActing] = useState<{ name: string; x: number; y: number } | null>(null);
  const [newMenu, setNewMenu] = useState<DOMRect | null>(null);
  const [creating, setCreating] = useState<ProjectKind | null>(null);
  const [createAt, setCreateAt] = useState<string | undefined>(undefined);
  const [opening, setOpening] = useState(false);
  const [importing, setImporting] = useState<{ picked?: Picked } | null>(null);
  const [dropping, setDropping] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const recent = useMemo(readRecent, []);

  const reload = useCallback(() => {
    if (!can.projects) return setList([]);
    api.projects().then(setList, (e) => {
      setList([]);
      toast(e.message, 'error');
    });
  }, [can.projects]);
  useEffect(reload, [reload]);
  const [trashed, setTrashed] = useState<TrashedProject[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const loadTrash = useCallback(() => { void actions.trash?.().then(setTrashed, () => {}); }, [actions.trash]);
  useEffect(loadTrash, [loadTrash]);
  // a folder of projects opened as a group is taken off again from its heading; the toast puts it back
  const closeFolder = (id: string, path: string) => {
    const folder = path.split('/').filter(Boolean).pop() ?? path;
    api.closeFolder(id).then(
      () => {
        reload();
        toast(t('launcher.folder.groupClosed', { folder }), 'info', { label: t('launcher.group.undo'), run: () => api.openFolder(path).then(reload, (e) => toast(e.message, 'error')) });
      },
      (e) => toast(e.message, 'error'),
    );
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const a = document.activeElement;
      if (e.key === '/' && !(a instanceof HTMLInputElement) && !creating && !importing && !opening) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    // SVG on the clipboard (Figma: Copy as SVG) pasted onto the launcher opens the import with it
    const paste = (e: ClipboardEvent) => {
      if (!can.legacy || creating || importing || document.activeElement instanceof HTMLInputElement) return;
      const picked = pickedFromText(e.clipboardData?.getData('text/plain') ?? '');
      if (!picked) return;
      e.preventDefault();
      setImporting({ picked });
    };
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('paste', paste);
    };
  }, [creating, importing, can.legacy]);

  const counts = useMemo(() => {
    const c = { all: list?.length ?? 0 } as Record<ProjectKind | 'all', number>;
    for (const k of KINDS) c[k.kind] = list?.filter((p) => p.kind === k.kind).length ?? 0;
    return c;
  }, [list]);
  const shown = useMemo(() => {
    return filterProjects(list ?? [], { kind: tab, query: q, sort, recent, kindName: (k) => t(`launcher.kind.${k}.name`) });
  }, [list, tab, q, sort, recent, t]);
  const taken = useMemo(() => new Set((list ?? []).map((p) => p.name)), [list]);
  const lastOpened = recent.find((n) => taken.has(n));
  const groups = useMemo(() => [...new Set((list ?? []).map((p) => p.group).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b)), [list]);
  // with groups, the list falls into one section per group (the most recent first, or by name), the loose ones last; a search flattens it
  const sections = useMemo(() => {
    type Section = { key: string; name: string; items: ProjectCard[]; folder?: { id: string; path: string } };
    if (!groups.length || q.trim()) return [{ key: '', name: '', items: shown } as Section];
    const by = new Map<string, ProjectCard[]>();
    for (const p of shown) by.set(p.group ?? '', [...(by.get(p.group ?? '') ?? []), p]);
    const names = [...by.keys()].filter(Boolean);
    // a group that is an opened folder says so, and can be closed from its heading
    const folderOf = (items: ProjectCard[]) => items.find((p) => p.folderGroup?.derived)?.folderGroup;
    return [...names.map((n): Section => ({ key: n, name: n, items: by.get(n)!, folder: folderOf(by.get(n)!) })), ...(by.has('') ? [{ key: '', name: t('launcher.group.ungrouped'), items: by.get('')! } as Section] : [])];
  }, [shown, groups, q, t]);
  const flat = sections.length === 1 && !sections[0].name;
  const apply = (name: string, patch: { title?: string; group?: string }) => {
    const before = list?.find((p) => p.name === name);
    if (!before) return;
    const request = patch.title === undefined ? api.patchProject(name, patch) : actions.forProject(before).rename?.(patch.title);
    if (!request) return;
    const next = (p: ProjectCard, v: { title?: string; group?: string }): ProjectCard => ({ ...p, ...(v.title !== undefined ? { title: v.title } : {}), ...(v.group !== undefined ? { group: v.group || undefined } : {}) });
    setList((l) => l && l.map((p) => (p.name === name ? next(p, patch) : p)));
    request.then(
      () => {
        if (patch.group === undefined) return;
        const title = before.title || before.name;
        const undo = { label: t('launcher.group.undo'), run: () => apply(name, { group: before.group ?? '' }) };
        if (patch.group) toast(t('launcher.group.moved', { title, group: patch.group }), 'info', undo);
        else toast(t('launcher.group.removed', { title, group: before.group ?? '' }), 'info', undo);
      },
      (e: Error) => {
        setList((l) => l && l.map((p) => (p.name === name ? before : p)));
        toast(e.message, 'error');
      },
    );
  };
  // off the list only: the folder and its files stay, and Undo lists it again
  const unlink = (p: ProjectCard) => {
    const title = p.title || p.name;
    setList((l) => l && l.filter((x) => x.name !== p.name));
    api.unlink(p.name).then(
      () =>
        toast(t('launcher.folder.unlinked', { title }), 'info', {
          label: t('launcher.group.undo'),
          run: () => api.link(p.path!).then(() => api.projects().then(setList), (e: Error) => toast(e.message, 'error')),
        }),
      (e: Error) => {
        setList((l) => l && [...l, p]);
        toast(e.message, 'error');
      },
    );
  };
  // the folder moves to the trash and the toast's Undo brings it back whole
  const remove = (p: ProjectCard) => {
    const { remove } = actions.forProject(p);
    if (!remove) return;
    const title = p.title || p.name;
    setList((l) => l && l.filter((x) => x.name !== p.name));
    remove().then(
      ({ id }) => {
        loadTrash();
        toast(t('launcher.trash.moved', { title }), 'info', actions.restore ? {
          label: t('launcher.group.undo'),
          run: () => actions.restore?.(id).then(() => (reload(), loadTrash()), (e: Error) => toast(e.message, 'error')),
        } : undefined);
      },
      (e: Error) => {
        setList((l) => l && [...l, p]);
        toast(e.message, 'error');
      },
    );
  };
  const setViewTo = (v: 'grid' | 'list') => {
    setView(v);
    writePref(VIEW_KEY, v);
  };
  const fold = (key: string) =>
    setFolded((f) => {
      const n = new Set(f);
      if (!n.delete(key)) n.add(key);
      writePref(FOLDED_KEY, [...n].join('\n'));
      return n;
    });
  const main = useRef<HTMLElement>(null);
  const [copying, setCopying] = useState(false);
  const [reveal, setReveal] = useState<string>();
  useEffect(() => {
    if (!reveal) return;
    const card = main.current?.querySelector<HTMLElement>(`[data-project="${CSS.escape(reveal)}"]`);
    card?.focus();
    card?.scrollIntoView({ block: 'nearest' });
    setReveal(undefined);
  }, [reveal]);
  const duplicate = async (source: ProjectCard) => {
    const { duplicate } = actions.forProject(source);
    if (copying || !duplicate) return;
    setCopying(true);
    try {
      const { name } = await duplicate();
      toast(t('launcher.duplicated', { name }), 'info', { label: t('launcher.openCopy'), run: () => open(name) });
      const cards = await api.projects();
      setList(cards);
      const copy = cards.find((p) => p.name === name);
      if (!copy) return;
      setQ('');
      setTab((current) => current === copy.kind ? current : 'all');
      setFolded((prev) => {
        const next = new Set(prev);
        next.delete(copy.group || '\u0000');
        return next;
      });
      setReveal(name);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCopying(false);
    }
  };
  const onMore = (name: string, r: DOMRect) => setActing({ name, x: r.right, y: r.bottom + 4 });
  const acted = acting ? list?.find((p) => p.name === acting.name) : undefined;

  return (
    <div
      className={`launcher${dropping ? ' dropping' : ''}`}
      data-drop-hint={t('launcher.dropHint')}
      onDragOver={(e) => {
        if (!can.legacy || creating || importing || !e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setDropping(false)}
      onDrop={(e) => {
        if (!dropping) return;
        e.preventDefault();
        setDropping(false);
        const files = Array.from(e.dataTransfer.files);
        // Read DataTransfer now (the browser clears it after the event). Project files go
        // straight through the same shared file import path, not the HTML/SVG dialog.
        const material = droppedFiles(e.dataTransfer);
        void (async () => {
          const dropped = await material;
          if (files.length === 1 && await archive.isProjectImportFile(files[0])) {
            const name = await archive.importProjectFile(files[0]);
            if (name) open(name);
            return;
          }
          const picked = await readPicked(dropped);
          if (picked.entry) setImporting({ picked });
          else toast(t('launcher.dropNoEntry'), 'error');
        })().catch(e => toast((e as Error).message, 'error'));
      }}
    >
      <header className="lhead">
        <div className="brand">
          <a className="mark" href={REPO_URL} target="_blank" rel="noopener noreferrer" title={t('launcher.brand.title')} aria-label={t('launcher.brand.title')}>
            <Mark />
          </a>
          <h1>Tingly Design</h1>
        </div>
        <div className="tools">
          <LanguageMenu className="btn lbtn" />
          {can.agent && <button className="btn lbtn" aria-label={t('aiSettings.title')} title={t('aiSettings.title')} onClick={onOpenAiSettings}>
            <Sliders />
          </button>}
          <Appearance className="btn lbtn" />
          {can.create && <button className="btn primary lnewbtn" aria-haspopup="menu" data-new-menu onClick={(e) => setNewMenu(e.currentTarget.getBoundingClientRect())}>
            <IconPlus size={15} stroke={2} aria-hidden="true" /> {t('launcher.new.title')}
          </button>}
        </div>
      </header>

      <main ref={main} className="lmain" onKeyDown={arrowNav}>
        <div className="lbar">
          <div className="ltop">
            <h2>{tab === 'all' ? t('launcher.allProjects') : t(`launcher.kind.${tab}.name`)}</h2>
            <div className="sub">{list ? t('launcher.subtitle', { count: list.length }) : t('launcher.subtitleLoading')}</div>
          </div>
          <nav className="ltabs" role="tablist" aria-label={t('launcher.tabs.label')}>
            {(['all', ...KINDS.map((k) => k.kind)] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} data-tab={k} onClick={() => setTab(k)}>
                {k === 'all' ? t('launcher.tabs.all') : t(`launcher.kind.${k}.name`)}
                <span className="n">{counts[k]}</span>
              </button>
            ))}
          </nav>
          <div className="lfilters">
            <label className="lsearch">
              <IconSearch size={17} stroke={1.6} aria-hidden="true" />
              <input
                ref={search}
                placeholder={t('launcher.search.placeholder')}
                aria-label={t('launcher.search.label')}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && shown[0]) open(shown[0].name);
                  if (e.key === 'Escape') setQ('');
                }}
              />
              <kbd>/</kbd>
            </label>
            <div className="ltools">
              {actions.trash && trashed.length > 0 && (
                <button className="btn ghost sm ltrash" data-trash-open onClick={() => setTrashOpen(true)}>
                  <Trash />
                  {t('launcher.trash.title')}
                  <span className="n">{trashed.length}</span>
                </button>
              )}
              <select className="lsort" aria-label={t('launcher.sort.label')} value={sort} onChange={(e) => setSort(parseProjectSort(e.target.value))}>
                {PROJECT_SORTS.map((s) => <option key={s} value={s}>{t(`launcher.sort.${s}`)}</option>)}
              </select>
              <div className="lview" role="group" aria-label={t('launcher.view.label')}>
                {(['list', 'grid'] as const).map((v) => (
                  <button key={v} data-view={v} aria-pressed={view === v} title={t(`launcher.view.${v}`)} aria-label={t(`launcher.view.${v}`)} onClick={() => setViewTo(v)}>
                    {v === 'grid' ? <GridLayout /> : <ListLayout />}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        {list === null && <div className="lhint">{t('launcher.loading')}</div>}
        {list !== null && (
          <section className={`lall${flat && groups.length ? '' : ' lnogroup'}`} aria-label={t('launcher.projects')}>
            {sections.map((sec, i) => {
              const key = sec.key || (sec.name ? '\u0000' : '');
              const shut = !!sec.name && folded.has(key);
              const last = i === sections.length - 1;
              const tile = can.create && tab !== 'all' && <NewTile kind={tab} onClick={() => setCreating(tab)} />;
              return (
                <div key={key} className="lsection" data-group={sec.name || undefined}>
                  {sec.name && (
                    <h3>
                      <button className="lghead" aria-expanded={!shut} aria-label={t(shut ? 'launcher.group.expand' : 'launcher.group.collapse', { name: sec.name })} onClick={() => fold(key)}>
                        <Chevron open={!shut} />
                        <span className="gname">{sec.name}</span>
                        <span className="n">{sec.items.length}</span>
                      </button>
                      {can.legacy && sec.folder && (
                        <>
                          <span className="gpath mono" title={sec.folder.path}>{sec.folder.path}</span>
                          <button className="btn ghost sm gclose" onClick={() => closeFolder(sec.folder!.id, sec.folder!.path)}>
                            <Unlink />
                            {t('launcher.folder.groupClose')}
                          </button>
                        </>
                      )}
                    </h3>
                  )}
                  {!shut && (
                    <div className={view === 'grid' ? 'lgrid' : 'llist'}>
                      {sec.items.map((p) => (view === 'grid' ? <Card key={p.name} p={p} recent={p.name === lastOpened} flat={flat || !!q.trim()} onMore={onMore} host={host} /> : <Row key={p.name} p={p} recent={p.name === lastOpened} onMore={onMore} host={host} />))}
                      {view === 'grid' && last && tile}
                    </div>
                  )}
                </div>
              );
            })}
            {can.create && view === 'list' && tab !== 'all' && <div className="llist ltail"><NewRow kind={tab} onClick={() => setCreating(tab)} /></div>}
            {!shown.length && <div className="lhint">{q.trim() ? t('launcher.notFound', { q: q.trim() }) : tab === 'all' ? t('launcher.noProjects') : t(`launcher.kind.${tab}.empty`)}</div>}
          </section>
        )}
      </main>
      <footer className="lfoot">
        <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer">
          {t('launcher.links.report')}
        </a>
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          {t('launcher.links.star')}
        </a>
      </footer>
      {newMenu && (
        <Menu x={newMenu.right} y={newMenu.bottom + 6} align="right" onClose={() => setNewMenu(null)} label={t('launcher.new.title')}>
          {KINDS.map((k) => (
            <div key={k.kind} data-new={k.kind} className="mwrap">
              <MenuItem label={t(`launcher.kind.${k.kind}.new`)} icon={
                  <span className={`kic t-${k.tone}`}>
                    <KindIcon kind={k.kind} size={14} />
                  </span>
                }
                onSelect={() => (setNewMenu(null), setCreating(k.kind))} />
            </div>
          ))}
          {can.legacy && <>
          <MenuDivider />
          <div data-new="import" className="mwrap">
            <MenuItem label={t('launcher.importTile.name')} icon={
                <span className="kic t-blue">
                  <IconFileImport size={14} stroke={1.7} aria-hidden="true" />
                </span>
              }
              onSelect={() => (setNewMenu(null), setImporting({}))} />
          </div>
          {(['pptx', 'markdown', 'table', 'zip'] as const).map((format) => (
            <div key={format} data-new={format === 'zip' ? 'archive' : format} className="mwrap">
              <MenuItem label={t(`launcher.archive.${format}`)} hint={t(`launcher.archive.${format}Hint`)} icon={
                  <span className="kic t-blue">
                    {format === 'zip' ? <FileZip /> : <IconFileImport size={14} stroke={1.7} aria-hidden="true" />}
                  </span>
                }
                onSelect={() => (setNewMenu(null), void archive.chooseProjectArchive(format).then((name) => name && open(name)))} />
            </div>
          ))}
          </>}
          {linksOn && (
            <div data-new="folder" className="mwrap">
              <MenuItem label={t('launcher.folder.menu')} icon={
                  <span className="kic t-blue">
                    <FolderOpen />
                  </span>
                }
                onSelect={() => (setNewMenu(null), setOpening(true))} />
            </div>
          )}
          {onOpenMarkdownFile && (
            <div data-new="markdown-file" className="mwrap">
              <MenuItem label={t('launcher.openMarkdown')} hint={t('launcher.openMarkdownHint')} icon={
                  <span className="kic t-blue">
                    <IconFileText size={14} stroke={1.7} aria-hidden="true" />
                  </span>
                }
                onSelect={() => (setNewMenu(null), onOpenMarkdownFile())} />
            </div>
          )}
        </Menu>
      )}
      {acting && acted && (() => {
        const mine = actions.forProject(acted);
        return <ProjectActions key={acting.name} kit={MENU_KIT} p={acted} at={acting} groups={groups} onClose={() => setActing(null)} copying={copying}
          onRename={mine.rename ? (title) => apply(acting.name, { title }) : undefined}
          onDuplicate={mine.duplicate ? () => void duplicate(acted) : undefined}
          onDelete={mine.remove ? () => remove(acted) : undefined}
          onMove={can.legacy ? (group) => apply(acting.name, { group }) : undefined}
          onSub={linksOn ? () => setSubOf(acted) : undefined}
          onUnlink={can.legacy ? () => unlink(acted) : undefined}
          onExport={can.legacy ? () => void archive.saveProjectArchive(acted.name, true) : undefined} />;
      })()}
      {actions.trash && trashOpen && <TrashDialog initial={trashed} onClose={() => setTrashOpen(false)} onChanged={() => (reload(), loadTrash())} />}
      {importing && <ImportMaterialDialog initial={importing.picked} taken={taken} onClose={() => setImporting(null)} onDone={open} />}
      {creating && <NewProjectDialog initial={creating} taken={taken} at={createAt} linksOn={linksOn} projectsPath={projectsPath} projectsInRepo={projectsInRepo} onClose={() => (setCreating(null), setCreateAt(undefined))} />}
      {subOf && <NewProjectDialog initial={subOf.kind} taken={taken} under={{ name: subOf.name, path: subOf.path, title: subOf.title || subOf.name }} linksOn={linksOn} projectsPath={projectsPath} projectsInRepo={projectsInRepo} onClose={() => setSubOf(null)} />}
      {opening && <OpenFolderDialog onClose={() => setOpening(false)} onOpened={() => (setOpening(false), reload())} onCreateHere={(path) => (setOpening(false), setCreateAt(path), setCreating('design'))} />}
    </div>
  );
}
