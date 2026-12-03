import { useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { ISSUES_URL, REPO_URL } from '../links';
import { Bug, Caret, Check, External, Keyboard, More, Search as SearchIcon, Star } from './icons';
import { useStore } from '../store';
import { openSearch } from '../search';
import { Menu, MenuItem } from './Menu';
import { THEME_MODES, currentTheme, onTheme, pickTheme } from '../theme';
import { SUPPORTED_LANGUAGES, chooseLanguage, currentLanguage } from '../i18n';
import { InlineRename } from './InlineRename';
import { PaneToggles } from './panes';
import { ProjectMenu } from './ProjectMenu';
import { SyncStatus } from './SyncStatus';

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
/** An icon button for the bar: grey like every other control in it, lit only while what it opens is open. The name is the tooltip. */
export function BarButton({ icon, label, title, on, badge, menu, btnRef, disabled, onClick, ...rest }: { icon: ReactNode; label: string; title?: string; on?: boolean; badge?: ReactNode; menu?: boolean; btnRef?: Ref<HTMLButtonElement>; disabled?: boolean; onClick: () => void } & Record<`data-${string}`, string | undefined>) {
  // a button that opens a menu says so with a caret and `aria-expanded`; one that toggles something is `aria-pressed`
  return (
    <button ref={btnRef} className="tb" {...(menu ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': !!on } : { 'aria-pressed': on })} aria-label={label} aria-disabled={disabled} title={title ?? label} disabled={disabled} onClick={onClick} {...rest}>
      {icon}
      {menu && (
        <span className="caret">
          <Caret />
        </span>
      )}
      {badge}
    </button>
  );
}


/**
 * What belongs to the product and is rarely used, behind one button: report an issue, star the
 * repository, the language and the look of the editor. A person who wants one knows what it is
 * called; the bar does not need four more icons to say so.
 */
function MoreMenu() {
  const { t } = useTranslation();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const theme = useSyncExternalStore(onTheme, currentTheme);
  const lang = currentLanguage();
  const close = () => setPos(null);
  const link = (href: string, icon: ReactNode, label: string, key: string) => (
    <a className="mi" role="menuitem" href={href} target="_blank" rel="noopener noreferrer" data-link={key} onClick={close}>
      <span className="ic">{icon}</span>
      {label}
      <span className="k">
        <External />
      </span>
    </a>
  );
  return (
    <>
      <button
        ref={btn}
        className="tb"
        aria-haspopup="menu"
        aria-expanded={!!pos}
        aria-label={t('common.topbar.more')}
        title={t('common.topbar.more')}
        data-more=""
        onClick={() => {
          const r = btn.current!.getBoundingClientRect();
          setPos(pos ? null : { x: r.right, y: r.bottom + 8 });
        }}
      >
        <More />
      </button>
      {pos && (
        <Menu x={pos.x} y={pos.y} align="right" label={t('common.topbar.more')} onClose={close}>
          <MenuItem icon={<Keyboard />} label={t('common.shortcut.title')} keys="?" onSelect={() => (useStore.setState({ shortcutsOpen: true }), close())} />
          {link(ISSUES_URL, <Bug />, t('launcher.links.report'), 'report')}
          {link(REPO_URL, <Star />, t('launcher.links.star'), 'star')}
          <hr />
          <div className="head">{t('appearance.language')}</div>
          {SUPPORTED_LANGUAGES.map((l) => (
            <button key={l.code} className="mi" role="menuitemradio" aria-checked={lang === l.code} data-lang={l.code} lang={l.code} onClick={() => (chooseLanguage(l.code), close())}>
              <span className="ic">{lang === l.code && <Check />}</span>
              {l.label}
            </button>
          ))}
          {theme && (
            <>
              <hr />
              <div className="head">{t('appearance.theme')}</div>
              {THEME_MODES.map((m) => (
                <MenuItem key={m} label={t(`appearance.mode.${m}`)} checked={theme.theme.mode === m} onSelect={() => (pickTheme(m), close())} />
              ))}
            </>
          )}
        </Menu>
      )}
    </>
  );
}

/** The kind's own actions go in `children`; the toggles of its side panes follow them, the same buttons in the same place in every kind that has a column. */
export function TopBar({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind);
  return (
    <header className="topbar dashbar" role="banner" aria-label={t('common.topbar.label')}>
      <ProjectMenu />
      {title}
      <div className="grow" />
      {children}
      {kind && <BarButton icon={<SearchIcon />} label={t('search.open')} title={t('search.title')} onClick={openSearch} data-search="" />}
      {kind && <PaneToggles kind={kind} />}
      <SyncStatus />
      <span className="tsep" />
      <MoreMenu />
    </header>
  );
}
