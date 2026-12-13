import { actionSource, canListProjects } from '../sdk/actions';
import { runCommand } from '../palette';
import { BarButton } from './BarButton';
import { host, legacyBackend, supports, editorQuery } from '../sdk/runtime';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectCard } from '@dc/core';
import { api } from '../api';
import { at } from '../base';
import { useStore } from '../store';
import { Caret, FolderOpen, Home, Linked, Plus, Sliders, VersionsIcon } from './icons';
import { updateAllLinked, useChangedCount } from '../linkedPages';
import { ReferencesDialog } from './References';
import { Menu, MenuDivider, MenuHeading, MenuItem } from './Menu';
import { open, readRecent } from './launcher/recent';
import { KindIcon } from '@dc/portal/kinds';
import { NewDialog } from './launcher/NewDialog';

const SHOWN = 8;

/** The projects to offer next, the way the launcher orders them: last opened first, then last changed. */
function nextUp(list: ProjectCard[], current: string | null): ProjectCard[] {
  const recent = readRecent();
  const rank = (p: ProjectCard) => {
    const i = recent.indexOf(p.name);
    return i < 0 ? Infinity : i;
  };
  return list
    .filter((p) => p.name !== current)
    .sort((a, b) => rank(a) - rank(b) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.name.localeCompare(b.name))
    .slice(0, SHOWN);
}

/**
 * The way out of a project, in every kind's editor: a home button that goes straight to the launcher,
 * and next to it a menu to jump to another project, start one, or open the AI settings. Rendered by each kind's own bar, so no kind needs the launcher to move around.
 */
export function ProjectMenu() {
  const { t } = useTranslation();
  const kind = useStore((st) => st.kind);
  const current = editorQuery().get('p');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [list, setList] = useState<ProjectCard[] | null>(null);
  const [all, setAll] = useState<ProjectCard[]>([]);
  const [creating, setCreating] = useState<false | 'new' | 'sub'>(false);
  const linksOn = useStore((st) => st.health?.links !== false);
  const projectsPath = useStore((st) => st.health?.projectsPath ?? '');
  const projectsInRepo = useStore((st) => !!st.health?.projectsInRepo);
  const me = all.find((p) => p.name === current);
  const [referring, setReferring] = useState(false);
  const [refCount, setRefCount] = useState(0);
  const changed = useChangedCount();
  const btn = useRef<HTMLButtonElement>(null);
  const others = useMemo(() => nextUp(list ?? [], current), [list, current]);
  const toggle = () => {
    if (pos) return setPos(null);
    const r = btn.current?.getBoundingClientRect();
    setPos({ x: r?.left ?? 0, y: (r?.bottom ?? 0) + 8 });
    if (!canListProjects()) return;
    if (!host && current) api.references(current).then((r) => setRefCount(r.length), () => {});
    api.projects().then(
      (l) => {
        setList(l);
        setAll(l);
      },
      () => setList([]),
    );
  };
  if (host || !legacyBackend()) {
    const home = actionSource('home');
    const change = actionSource('switchProject');
    const folder = actionSource('openFolder');
    const versions = supports('history');
    const create = !host && supports('write') && supports('createProject');
    const menu = change || folder || versions || create;
    const label = t(change ? 'launcher.projectMenu.switch' : folder ? 'launcher.folder.menu' : 'versions.menu');
    const select = (command: string) => () => {
      setPos(null);
      runCommand(command, t);
    };
    if (!home && !menu) return null;
    return (
      <span className="pmenu">
        {home && <BarButton icon={<Home />} label={t('launcher.projectMenu.home')} onClick={() => runCommand('project.home', t)} />}
        {menu && <BarButton icon={change || folder ? <FolderOpen /> : <VersionsIcon />} menu btnRef={btn} on={!!pos} label={label} onClick={toggle} />}
        {menu && pos && (
          <Menu {...pos} onClose={() => setPos(null)} label={label}>
            {change && <MenuItem label={t('palette.cmd.project.switch')} onSelect={select('project.switch')} />}
            {folder && <MenuItem label={t('launcher.folder.menu')} onSelect={select('project.folder')} />}
            {canListProjects() && others.map(p => (
              <MenuItem key={p.name} label={p.title || p.name} onSelect={select(`project:${p.name}`)} />
            ))}
            {create && <MenuItem label={t('launcher.new.title')} icon={<Plus />} onSelect={() => { setPos(null); setCreating('new'); }} />}
            {versions && <MenuItem label={t('versions.menu')} icon={<VersionsIcon />} onSelect={() => { setPos(null); useStore.setState({ versionsOpen: true }); }} />}
          </Menu>
        )}
        {creating === 'new' && <NewDialog initial={kind ?? 'design'} taken={new Set(all.map(p => p.name))} linksOn={false} projectsPath={projectsPath} projectsInRepo={projectsInRepo} onClose={() => setCreating(false)} />}
      </span>
    );
  }
  return (
    <span className="pmenu">
      <a className="tb" href={at('')} aria-label={t('launcher.projectMenu.home')} title={t('launcher.projectMenu.home')}>
        <Home />
      </a>
      <button ref={btn} className="tb" aria-haspopup="menu" aria-expanded={!!pos} aria-label={t('launcher.projectMenu.switch')} title={t('launcher.projectMenu.switch')} onClick={toggle}>
        <Caret />
      </button>
      {pos && (
        <Menu {...pos} onClose={() => setPos(null)} label={t('launcher.projectMenu.switch')}>
          <MenuItem label={t('launcher.allProjects')} icon={<Home />} onSelect={() => (location.href = at(''))} />
          {others.length > 0 && <MenuHeading>{t('launcher.projectMenu.jump')}</MenuHeading>}
          {others.map((p) => (
            <MenuItem key={p.name} label={p.title || p.name} icon={<KindIcon kind={p.kind} size={14} />} onSelect={() => open(p.name)} />
          ))}
          {list === null && <MenuHeading>{t('launcher.loading')}</MenuHeading>}
          <MenuDivider />
          <MenuItem
            label={t('launcher.new.title')}
            icon={<Plus />}
            onSelect={() => {
              setPos(null);
              setCreating('new');
            }}
          />
          {current && linksOn && (
            <MenuItem
              label={t('launcher.sub.menu')}
              icon={<Plus />}
              onSelect={() => {
                setPos(null);
                setCreating('sub');
              }}
            />
          )}
          {current && (
            <MenuItem
              label={refCount ? t('launcher.refs.menuCount', { count: refCount }) : t('launcher.refs.menu')}
              icon={<FolderOpen />}
              onSelect={() => {
                setPos(null);
                setReferring(true);
              }}
            />
          )}
          {changed > 0 && (
            <MenuItem
              label={t('linked.all.update', { count: changed })}
              icon={<Linked />}
              onSelect={() => {
                setPos(null);
                void updateAllLinked();
              }}
            />
          )}
          {current && (
            <MenuItem
              label={t('versions.menu')}
              icon={<VersionsIcon />}
              onSelect={() => {
                setPos(null);
                useStore.setState({ versionsOpen: true });
              }}
            />
          )}
          <MenuDivider />
          <MenuItem
            label={t('aiSettings.title')}
            icon={<Sliders />}
            onSelect={() => {
              setPos(null);
              useStore.setState({ aiSettingsOpen: true });
            }}
          />
        </Menu>
      )}
      {referring && current && <ReferencesDialog project={current} onClose={() => setReferring(false)} onCount={setRefCount} />}
      {creating === 'new' && <NewDialog initial={kind ?? 'design'} taken={new Set(all.map((p) => p.name))} linksOn={linksOn} projectsPath={projectsPath} projectsInRepo={projectsInRepo} onClose={() => setCreating(false)} />}
      {creating === 'sub' && me && <NewDialog initial={kind ?? 'design'} taken={new Set(all.map((p) => p.name))} under={{ name: me.name, path: me.path, title: me.title || me.name }} linksOn={linksOn} projectsPath={projectsPath} projectsInRepo={projectsInRepo} onClose={() => setCreating(false)} />}
    </span>
  );
}
