import { SideResizer } from '../SideResizer';
import { KindJournal } from '../KindOverlays';
import { ChatColumn } from '../ChatPane';
import { useEffect, useMemo, useState } from 'react';
import { DS_COVER, DS_README, compileTokensCss, componentNames, dsGlance, dsViewContext, isDsGenerated, sectionFiles, type DsTokens } from '@dc/core';
import { FilesPane } from '../canvas/FilesPane';
import { AskClaude } from '../AskClaude';
import { display, toast, useStore } from '../../store';
import { edit } from '../../editEngine';
import { canEditDs, dsViewFromUrl, useDsView, type DsViewId, dsImport, editDsIndex, unlockDs, useDsIndex, useDsLock, useTokens } from './ds';
import { FileMenu, imageExportItems } from '../FileMenu';
import { KindTopBar } from '../TopBar';
import { PreviewAs } from '../PreviewAs';
import { CopyPicture, Lock, Palette } from '../icons';
import { copyMarkdown } from '../../copyMarkdown';
import { fileStem, nodeToPng } from '../../imageExport';
import { ColorsView, FamiliesView, TypeView } from './TokenViews';
import { AssetsView, ComponentsView, Markdown, Preview } from './ComponentViews';
import { Specimen } from './Specimen';
import { currentTheme } from '../../theme';
import { Segmented } from '../Segmented';
import { readPref, writePref } from '../../local';
import { ReadmeDesigned } from './ReadmeDesigned';
import { DocView } from './DocView';
import { PlatformNote } from './PlatformNote';
import { replaceUrl } from '../../host';
import { useTranslation } from 'react-i18next';
import { CountBadge, SidebarRow } from '../../ui/sidebar';

type View = DsViewId;

const FAMILY_VIEWS = ['spacing', 'radius', 'shadow'] as const;

/** The nav in the original type's order: Overview, Colors, Typography, Spacing, Corner radius, Shadows, a page per further family, then our Doc, Components, Assets, Files. */
function navViews(t: DsTokens): View[] {
  const extra = t.others.map((f) => f.key).filter((k) => !(FAMILY_VIEWS as readonly string[]).includes(k));
  return ['overview', 'colors', 'type', ...FAMILY_VIEWS, ...extra.map((k) => `f:${k}` as View), 'doc', 'components', 'assets', 'files'];
}

/** The token family a page shows, if it is a family page. */
const familyOf = (v: View): string | undefined => ((FAMILY_VIEWS as readonly string[]).includes(v) ? v : v.startsWith('f:') ? v.slice(2) : undefined);

/**
 * Who changed the system last and how (the index's `lastChange`), as the original page shows it;
 * a `via` starting "CI" is a pipeline's write, which its next run may overwrite, so it says so.
 */
function LastChange() {
  const { t: tr, i18n } = useTranslation();
  const index = useDsIndex();
  const lc = index.lastChange;
  if (!lc || typeof lc.by !== 'string' || typeof lc.at !== 'string') return null;
  const at = new Date(lc.at);
  const when = Number.isNaN(at.getTime()) ? lc.at : at.toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const via = typeof lc.via === 'string' && lc.via.trim() ? lc.via.trim() : undefined;
  return (
    <>
      {via && /^CI\b/.test(via) && (
        <div className="locknote dsci" role="status">
          <span>{tr('ds.lastChange.ci', { via })}</span>
        </div>
      )}
      <p className="hint dslast" title={typeof lc.note === 'string' ? lc.note : undefined}>
        {via ? tr('ds.lastChange.lineVia', { by: lc.by, via, when }) : tr('ds.lastChange.line', { by: lc.by, when })}
        {typeof lc.note === 'string' && lc.note ? ` · ${lc.note}` : ''}
      </p>
    </>
  );
}

function FilesView() {
  const { t: tr } = useTranslation();
  return (
    <section className="dsview dsfiles" aria-label={tr('ds.filesView.title')}>
      <header>
        <h2>{tr('ds.filesView.title')}</h2>
      </header>
      <p className="hint">{tr('ds.filesView.hint')}</p>
      <FilesPane place={false} generated={(p) => isDsGenerated(p)} />
    </section>
  );
}

/** One brand-book section: rendered, or edited as markdown. */
function Section({ path, theme }: { path: string; theme: string }) {
  const { t: tr } = useTranslation();
  const text = useStore((s) => display(s, path)) ?? '';
  const tokens = useTokens();
  const [editing, setEditing] = useState(false);
  // the README can be read plain or drawn in the system itself (default); the choice stays in this browser
  const isReadme = path === DS_README;
  const [look, setLook] = useState<'design' | 'plain'>(() => (readPref('dc.ds.readme') === 'plain' ? 'plain' : 'design'));
  const designed = isReadme && look === 'design' && tokens.themes.length > 0;
  const [draft, setDraft] = useState(text);
  useEffect(() => {
    if (!editing) setDraft(text);
  }, [text, editing]);
  return (
    <div className="dssection" data-section={path} data-designed={designed && !editing && text.trim() ? '' : undefined}>
      <div className="secbar">
        <span className="hint">{path}</span>
        {isReadme && !editing && (
          <Segmented
            value={look}
            label={tr('ds.readme.switchLabel')}
            data="readme"
            options={[
              { value: 'design', label: tr('ds.readme.withDesign') },
              { value: 'plain', label: tr('ds.readme.noDesign') },
            ]}
            onChange={(v) => {
              setLook(v);
              writePref('dc.ds.readme', v);
            }}
          />
        )}
        {editing ? (
          <>
            <button className="btn ghost" onClick={() => setEditing(false)}>
              {tr('common.cancel')}
            </button>
            <button
              className="btn primary"
              onClick={() => {
                if (draft !== text && canEditDs()) edit(path, () => draft, { actor: 'human', summary: `${path} edited` });
                setEditing(false);
              }}
            >
              {tr('common.save')}
            </button>
          </>
        ) : (
          <button className="btn ghost ds-edit" onClick={() => canEditDs() && setEditing(true)}>
            {tr('common.edit')}
          </button>
        )}
      </div>
      {editing ? (
        <textarea className="code mdedit" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.stopPropagation()} aria-label={tr('ds.section.editLabel', { path })} spellCheck={false} />
      ) : text.trim() && designed ? (
        <ReadmeDesigned text={text} tokens={tokens} theme={theme} />
      ) : text.trim() ? (
        <Markdown text={text} />
      ) : (
        <p className="hint">{tr('ds.section.empty')}</p>
      )}
    </div>
  );
}

function Overview({ theme }: { theme: string }) {
  const { t: tr } = useTranslation();
  const t = useTokens();
  const index = useDsIndex();
  const files = useStore((s) => s.files);
  const cover = useStore((s) => display(s, DS_COVER));
  const sections = useMemo(() => {
    const list = sectionFiles(Object.keys(files));
    return list.includes(DS_README) ? list : [DS_README, ...list];
  }, [files]);
  const bundle = useStore((s) => display(s, 'components/bundle.js'));
  const glance = useMemo(() => dsGlance(t), [t]);
  const alt = useMemo(() => (t.themes[1] ? { name: t.themes[1].name, glance: dsGlance(t, t.themes[1].id) } : undefined), [t]);
  const components = useMemo(() => componentNames(Object.keys(files), bundle).length, [files, bundle]);
  const stack = (f?: string) => f?.split(',')[0].replace(/["']/g, '').trim();
  return (
    <section className="dsview" aria-label={tr('ds.nav.overview')}>
      <div className="glance">
        <Specimen glance={glance} alt={alt} themeName={t.themes[0]?.name} title={index.title} />
        <div className="gfacts">
          <p>{tr('ds.glance.what')}</p>
          <dl>
            <dt>{tr('ds.glance.faces')}</dt>
            <dd>
              <span style={{ fontFamily: glance.headingFont }}>{stack(glance.headingFont) ?? '–'}</span> · {tr('ds.glance.heading')}
              {glance.bodyFont && glance.bodyFont !== glance.headingFont && (
                <>
                  <br />
                  <span style={{ fontFamily: glance.bodyFont }}>{stack(glance.bodyFont)}</span> · {tr('ds.glance.body')}
                </>
              )}
            </dd>
            <dt>{tr('ds.glance.shape')}</dt>
            <dd>
              {tr('ds.glance.radius')} {glance.radius ?? tr('ds.glance.none')} · {tr('ds.glance.shadow')} {glance.shadow ? '✓' : tr('ds.glance.none')}
            </dd>
            <dt>{tr('ds.glance.themes')}</dt>
            <dd>{glance.themes.join(' / ') || '–'}</dd>
          </dl>
          <div className="gcount">
            <span>{tr('ds.glance.colorsN', { count: glance.colors })}</span>
            <span>{tr('ds.glance.typeN', { count: glance.typeStyles })}</span>
            <span>{tr('ds.glance.tokensN', { count: glance.tokens })}</span>
            <span>{tr('ds.glance.componentsN', { count: components })}</span>
          </div>
        </div>
      </div>
      {t.colors.length > 0 && (
        <div className="gpalette" aria-label={tr('ds.glance.palette')}>
          {t.colors.map((c) => (
            <span key={c.name} className="gsw" title={c.name}>
              <i style={{ background: c.values[theme] ?? Object.values(c.values)[0] }} />
              <b>{c.name}</b>
            </span>
          ))}
        </div>
      )}
      {cover && (
        <div className="cover">
          <Preview comp="Cover" html={cover} t={t} index={index} theme={theme} minHeight={320} />
        </div>
      )}
      {sections.map((p) => (
        <Section key={p} path={p} theme={theme} />
      ))}
    </section>
  );
}

/**
 * A system its index says is not edited here (`editing`: synced from code, or turned off): it reads
 * like any other, the editing controls are gone, and this line says why and offers the way to edit
 * it after all, which takes `editing` out of the index as one undoable edit.
 */
function LockNote() {
  const { t: tr } = useTranslation();
  const lock = useDsLock();
  if (!lock) return null;
  return (
    <div className="locknote dslock" role="status">
      <Lock />
      <span>{tr(`ds.locked.why.${lock}`)}</span>
      <button
        className="btn sm outline"
        onClick={() => {
          if (unlockDs()) toast(tr(`ds.locked.unlocked.${lock}`), 'info');
        }}
      >
        {tr('ds.locked.unlock')}
      </button>
    </div>
  );
}

function Issues({ theme }: { theme: string }) {
  const { t: tr } = useTranslation();
  const t = useTokens();
  return (
    <section className="dsview" aria-label={tr('ds.nav.issues')}>
      <header>
        <h2>{tr('ds.issues.title')}</h2>
      </header>
      {t.issues.length ? (
        <ul className="issue-list">
          {t.issues.map((i, n) => (
            <li key={n} className="error">
              <code>{i.at}</code> {i.message}
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">{tr('ds.issues.none')}</p>
      )}
      <PlatformNote t={t} theme={theme} />
    </section>
  );
}

export function DsApp() {
  const { t: tr } = useTranslation();
  const t = useTokens();
  const index = useDsIndex();
  const view = useDsView((s) => s.view);
  const setView = (v: View) => useDsView.setState({ view: v });
  const chat = useStore((s) => s.pane === 'chat');
  const lock = useDsLock();
  // a design system opens on the page its address names, not the one the last one was left on
  useEffect(() => useDsView.setState({ view: dsViewFromUrl() }), []);
  // previews open in the system's dark theme when the editor itself is dark
  const [theme, setTheme] = useState(() => (currentTheme()?.theme.scheme === 'dark' && t.themes.find((x) => /dark|night|\u6697|\u6df1/i.test(`${x.id} ${x.name}`))?.id) || t.themes[0].id);
  useEffect(() => {
    if (!t.themes.some((x) => x.id === theme)) setTheme(t.themes[0].id);
  }, [t, theme]);
  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set('v', view);
    replaceUrl(url);
  }, [view]);
  useEffect(() => {
    document.title = tr('ds.app.docTitle', { title: index.title });
  }, [index.title, tr]);
  // the system's own faces and tokens, for samples on this page
  const pageCss = useMemo(() => compileTokensCss({ ...t, colors: [], others: [], docStyles: [], groups: [] }), [t]);
  return (
    <>
    <KindTopBar title={{ value: index.title, label: tr('ds.app.nameLabel'), hint: tr('ds.app.renameHint'), onRename: (v) => editDsIndex((d) => (d.title = v), `title → ${v}`) }}>
      {t.themes.length > 1 && <PreviewAs icon={<Palette />} options={t.themes.map((x) => ({ id: x.id, label: x.name }))} value={theme} onChange={setTheme} />}
  <FileMenu
        claudeDesign
        target={dsImport}
        label={tr('ds.app.label')}
        items={[...imageExportItems({
          hint: tr('common.transfer.hint.dsView'),
          name: `${fileStem(index.title, 'design-system')}-${view}.png`,
          make: async () => {
            const node = document.querySelector<HTMLElement>('.dsmain .dsview');
            if (!node) throw new Error(tr('ds.app.nothingToSave'));
            const bg = getComputedStyle(document.querySelector('.app.ds')!).backgroundColor;
            return nodeToPng(node, { backgroundColor: bg, width: node.offsetWidth, style: { margin: '0' } });
          },
        }),
        {
          id: 'copy-md',
          label: tr('common.transfer.label.copyMarkdownReadme'),
          hint: tr('common.transfer.hint.dsCopyReadme'),
          icon: <CopyPicture />,
          rule: true,
          // the README is Markdown already: it goes as written (.design/copy-markdown.md)
          run: async () => void (await copyMarkdown(display(useStore.getState(), DS_README) ?? '', `${fileStem(index.title, 'design-system')}-README`)),
        }]}
      />
    </KindTopBar>
    <div className={`app ds${chat ? ' with-side' : ''}`} data-theme={theme} data-locked={lock}>
      <style>{pageCss}</style>
      <nav className="dsnav" aria-label={tr('ds.app.label')}>
        <SideResizer id="dsnav" edge="end" name={tr('ds.app.label')} />
        <div className="hint ns">window.{index.namespace}</div>
        {navViews(t).map((v) => {
          const fam = familyOf(v);
          const count = v === 'colors' ? t.colors.length : v === 'type' ? t.groups.reduce((n, g) => n + g.styles.length, 0) : fam ? (t.others.find((f) => f.key === fam)?.tokens.length ?? 0) : 0;
          return (
            <SidebarRow key={v} className="navi" data-view={v} selected={view === v} aria-current={view === v ? 'page' : undefined} sx={{ justifyContent: 'space-between' }} onClick={() => setView(v)}>
              {v.startsWith('f:') ? (t.others.find((f) => f.key === fam)?.title ?? fam) : tr(`ds.nav.${v as Exclude<View, `f:${string}`>}`)}
              {count > 0 && <CountBadge className="cnt">{count}</CountBadge>}
            </SidebarRow>
          );
        })}
        {t.issues.length > 0 && (
          <SidebarRow className="navi warn" selected={view === 'issues'} aria-current={view === 'issues' ? 'page' : undefined} sx={{ justifyContent: 'space-between', color: 'error.main' }} onClick={() => setView('issues')}>
            {tr('ds.nav.issues')} <CountBadge className="cnt">{t.issues.length}</CountBadge>
          </SidebarRow>
        )}
      </nav>
      <main className="dsmain">
        <LockNote />
        {view === 'overview' && <LastChange />}
        {view === 'overview' && <Overview theme={theme} />}
        {view === 'colors' && <ColorsView t={t} theme={theme} />}
        {view === 'type' && <TypeView t={t} />}
        {familyOf(view) && <FamiliesView key={view} t={t} theme={theme} family={familyOf(view)!} />}
        {view === 'doc' && <DocView t={t} theme={theme} />}
        {view === 'components' && <ComponentsView t={t} index={index} theme={theme} />}
        {view === 'assets' && <AssetsView index={index} />}
        {view === 'files' && <FilesView />}
        {view === 'issues' && <Issues theme={theme} />}
        <AskClaude
          context={() => {
            const current = t.themes.find((x) => x.id === theme);
            return dsViewContext({ view, theme: current && { id: current.id, name: current.name }, themes: t.themes.length, issues: t.issues });
          }}
        />
        <KindJournal />
      </main>
      {chat && <ChatColumn kind="design-system" />}
    </div>
    </>
  );
}
