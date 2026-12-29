import { IconGitBranch } from '@tabler/icons-react';
import { runCommand } from '../palette';
import { actionSource } from '../sdk/actions';
import { host, supports } from '../sdk/runtime';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ISSUES_URL, REPO_URL } from '../links';
import { Bug, Check, External, Keyboard, More, Search as SearchIcon, Star } from './icons';
import { useStore } from '../store';
import { openSearch } from '../search';
import { Menu, MenuDivider, MenuHeading, MenuItem } from './Menu';
import { THEME_MODES, currentTheme, onTheme, pickTheme } from '../theme';
import { SUPPORTED_LANGUAGES, chooseLanguage, currentLanguage } from '../i18n';
import { InlineRename } from './InlineRename';
import { PaneToggles } from './panes';
import { ProjectMenu } from './ProjectMenu';
import { SyncStatus } from './SyncStatus';
import { ActivityPill } from './ActivityPill';
import { BarButton } from './BarButton';
import { ThemeButton, type ThemeSlot } from './ThemeButton';
import { editorUrl, previewReadOnly } from '../preview';

export { BarButton };

/**
 * The name of the project in the bar, renamed in place with a double click. Every kind hands its own
 * label, hint and what to do with the new name, so a kind keeps its own wording and journal entry.
 */
export function ProjectTitle({ value, label, hint, onRename }: { value: string; label: string; hint: string; onRename: (v: string) => void }) {
  const [renaming, setRenaming] = useState(false);
  if (renaming) return <InlineRename className="dashtitle" value={value} label={label} onCommit={onRename} onDone={() => setRenaming(false)} />;
  return (
    <h1 className="dashtitle" title={hint} onDoubleClick={() => setRenaming(true)}>
      {value}
    </h1>
  );
}

/**
 * The one top bar of every editor, in the same place with the same ends: the way out of the project,
 * its name on the left; what this kind of project does in the middle and to
 * the right (`children`: view switches, import / export, panels); and at the far end the things that
 * belong to the product and not to the project, behind one "more" button: report an issue,
 * star the repository, the language and the look of the editor. Floating tool bars (canvas, slides)
 * keep only tools; nothing about the project lives anywhere else.
 */

/**
 * What belongs to the product and is rarely used, behind one button: report an issue, star the
 * repository, the language and the look of the editor. A person who wants one knows what it is
 * called; the bar does not need four more icons to say so.
 */
/** In a host the language and the look are the host's, and the links are ours: only the keys stay. */
function MoreMenu({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const theme = useSyncExternalStore(onTheme, currentTheme);
  const lang = currentLanguage();
  const close = () => setPos(null);
  const link = (href: string, icon: ReactNode, label: string, key: string) => (
    <MenuItem component="a" role="menuitem" href={href} target="_blank" rel="noopener noreferrer" data-link={key} icon={icon} keys={<External />} label={label} onSelect={close} />
  );
  return (
    <>
      <button
        ref={btn}
        className="tb"
        aria-haspopup="menu"
        aria-expanded={!!pos}
        aria-label={t('common.more')}
        title={t('common.more')}
        data-more=""
        onClick={() => {
          const r = btn.current!.getBoundingClientRect();
          setPos(pos ? null : { x: r.right, y: r.bottom + 8 });
        }}
      >
        <More />
      </button>
      {pos && (
        <Menu x={pos.x} y={pos.y} align="right" label={t('common.more')} onClose={close}>
          <MenuItem icon={<Keyboard />} label={t('common.shortcut.title')} keys="?" onSelect={() => (useStore.setState({ shortcutsOpen: true }), close())} />
          {!embedded && <>
          {link(ISSUES_URL, <Bug />, t('launcher.links.report'), 'report')}
          {link(REPO_URL, <Star />, t('launcher.links.star'), 'star')}
          <MenuDivider />
          <MenuHeading>{t('appearance.language')}</MenuHeading>
          {SUPPORTED_LANGUAGES.map((l) => (
            <MenuItem
              key={l.code}
              label={l.label}
              icon={lang === l.code ? <Check /> : undefined}
              role="menuitemradio"
              aria-checked={lang === l.code}
              selected={lang === l.code}
              data-lang={l.code}
              lang={l.code}
              onSelect={() => (chooseLanguage(l.code), close())}
            />
          ))}
          {theme && (
            <>
              <MenuDivider />
              <MenuHeading>{t('appearance.theme')}</MenuHeading>
              {THEME_MODES.map((m) => (
                <MenuItem key={m} label={t(`appearance.mode.${m}`)} checked={theme.theme.mode === m} onSelect={() => (pickTheme(m), close())} />
              ))}
            </>
          )}
          </>}
        </Menu>
      )}
    </>
  );
}

/**
 * The kind's own actions go in `children`; then the work's Theme button when the kind has one (`theme`, the same
 * button in every kind, only its popover differs: `.design/theme-button.md`) and its Import / Export menu (`file`);
 * the toggles of its side panes follow them, the same buttons in the same place in every kind that has a column.
 */
export function TopBar({ title, theme, file, children }: { title: ReactNode; theme?: ThemeSlot; file?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind);
  const project = useStore((s) => s.project);
  // a kind preview says so where every kind already shows what this window is, and offers the real editor
  const preview = previewReadOnly();
  const git = actionSource('git');
  if (host && !host.topBar) return null;
  return (
    <header className="topbar dashbar" role="banner" aria-label={t('common.topbar.label')}>
      <ProjectMenu />
      {preview && (
        <span className="tb previewchip" data-preview="" title={t('app.preview.readOnly')}>
          {t('app.preview.badge')}
        </span>
      )}
      {title}
      <div className="grow" />
      {children}
      {theme && <ThemeButton {...theme} />}
      {file}
      {!host && preview && supports('write') && project && (
        <a className="tb previewopen" href={editorUrl(project)} title={t('app.preview.readOnly')} data-preview-open="">
          {t('app.preview.open')}
        </a>
      )}
      {kind && <BarButton icon={<SearchIcon />} label={t('common.search')} title={t('search.title')} onClick={openSearch} data-search="" />}
      {kind && <PaneToggles kind={kind} />}
      <ActivityPill />
      {supports('history') && <SyncStatus />}
      {(git === 'host' || (git && !supports('history'))) && (
        <BarButton icon={<IconGitBranch size={16} />} label={t('canvas.journal.git')} data-git="" onClick={() => runCommand('project.git', t)} />
      )}
      <span className="tsep" /><MoreMenu embedded={!!host} />
    </header>
  );
}

/** What every kind's bar says about the project: its name and how renaming it is written down. */
interface KindTitleProps {
  value: string;
  label: string;
  hint: string;
  onRename: (v: string) => void;
}

/**
 * The top bar with the kind's own title: a kind hands the project's name and its own rename, and its
 * actions as `children`; the bar draws the title in the same place and keeps the shared ends (search,
 * side panes, sync status, the "more" menu) as `TopBar` has them.
 */
export function KindTopBar({ title, theme, file, children }: { title: KindTitleProps; theme?: ThemeSlot; file?: ReactNode; children?: ReactNode }) {
  return (
    <TopBar title={<ProjectTitle {...title} />} theme={theme} file={file}>
      {children}
    </TopBar>
  );
}
