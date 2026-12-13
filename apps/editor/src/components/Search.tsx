import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { actionSource, canListProjects, canReadEntries } from '../sdk/actions';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { matchCommands, type CommandHit, type CommandRow, type ProjectCard, type ProjectKind, type SearchHit } from '@dc/core';
import { api } from '../api';
import { toast, useStore } from '../store';
import { closeSearch, focusEditor, jumpTo, projectIndex, rememberRecent, resetSearchIndex, runSearch, useSearchFiles } from '../search';
import { commandRows, commandReturnsToEditor, runCommand } from '../palette';
import { readRecent } from './launcher/recent';
import { useWindowWidth } from '../hooks';
import { Dialog } from './Dialog';
import { Database, FileText, Film, Frame, Home, Keyboard, Palette, Panel, Plus, Presentation, Search as SearchIcon, Sliders, Transfer, Close } from './icons';

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'];
const TEXT_EXTS = ['md', 'txt', 'json', 'csv', 'tsv', 'css', 'js', 'mjs', 'html', 'xml', 'yml', 'yaml'];
const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

/** The words the query matched, wrapped in `<mark>`; ranges are merge-sorted and non-overlapping. */
function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
  if (!ranges.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([s, e], i) => {
    if (s > at) out.push(text.slice(at, s));
    out.push(<mark key={i}>{text.slice(s, e)}</mark>);
    at = e;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

const GROUP_ICON: Record<SearchHit['group'], ReactNode> = {
  docs: <FileText />,
  slides: <Presentation />,
  canvas: <Frame />,
  motion: <Film />,
  'design-system': <Palette />,
  dashboard: <Database />,
  files: <FileText />,
};

/** A command's icon says what running it touches, not which kind of project it is in. */
const COMMAND_ICON: Record<CommandRow['group'], ReactNode> = {
  create: <Plus />,
  navigate: <Home />,
  view: <Panel />,
  export: <Transfer />,
  app: <Sliders />,
};

/** Why a command is disabled, in the current language. */
function reasonText(row: CommandRow, t: TFunction, kind: ProjectKind): string {
  switch (row.reason) {
    case 'kind':
      return t('palette.reason.kind', { kind: t(`launcher.kind.${kind}.name`) });
    case 'narrow':
      return t('palette.reason.narrow');
    case 'no-target':
      return t('palette.reason.noTarget');
    default:
      return t('palette.reason.blocked');
  }
}

/** One row of the merged list: an action that runs, or a piece of the project that is opened. */
type Result = { type: 'command'; hit: CommandHit } | { type: 'content'; hit: SearchHit };

/** A file result's preview, drawn beside the search dialog: a picture, its text, or a link for anything else. */
function EntryPreview({ path, onClose }: { path: string; onClose: () => void }) {
  const { t } = useTranslation();
  const project = useStore((s) => s.project)!;
  const [state, setState] = useState<{ kind: 'image' | 'text' | 'other'; text?: string; error?: string }>({ kind: 'other' });
  useEffect(() => {
    const e = ext(path);
    if (IMAGE_EXTS.includes(e)) return setState({ kind: 'image' });
    if (!TEXT_EXTS.includes(e)) return setState({ kind: 'other' });
    let live = true;
    setState({ kind: 'text' });
    api.entryBytes(project, path).then(
      (buf) => live && setState({ kind: 'text', text: new TextDecoder().decode(buf).slice(0, 200_000) }),
      (err) => live && setState({ kind: 'text', error: (err as Error).message }),
    );
    return () => {
      live = false;
    };
  }, [project, path]);
  const name = path.split('/').pop() ?? path;
  return (
    <Dialog label={name} className="files-preview" onClose={onClose}>
      <p className="hint">{path}</p>
      {state.kind === 'image' ? (
        <img className="fpreview-img" src={api.entryUrl(project, path)} alt={name} />
      ) : state.kind === 'text' ? (
        state.error ? <p className="bpick-error" role="alert">{state.error}</p> : <pre className="fpreview-text">{state.text ?? t('search.loading')}</pre>
      ) : (
        <>
          <p className="hint">{t('search.preview.none')}</p>
          <a className="btn outline" href={api.entryUrl(project, path)} target="_blank" rel="noopener noreferrer">
            {t('search.preview.open')}
          </a>
        </>
      )}
      <div className="fp-foot">
        <span className="grow" />
        <a className="btn ghost" href={api.entryUrl(project, path)} target="_blank" rel="noopener noreferrer">
          {t('search.preview.open')}
        </a>
        <button className="btn primary" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </Dialog>
  );
}

/**
 * Project-wide search and the command palette (.design/search.md, .design/command-palette.md):
 * one field; matching commands (marked as actions) come first, then the project's content grouped
 * by kind, each saying where it lives. Enter runs a command or opens a result, Esc closes. The
 * index is built from the files the editor already holds.
 */
export function SearchHost() {
  const open = useStore((s) => s.searchOpen);
  const project = useStore((s) => s.project);
  const kind = useStore((s) => s.kind);
  // the preview outlives the dialog: it opens as the search closes
  const [preview, setPreview] = useState<string | null>(null);
  if (!project || !kind) return null;
  return (
    <>
      {open && <SearchBox key={project} project={project} kind={kind} onFile={setPreview} />}
      {preview && <EntryPreview path={preview} onClose={() => (setPreview(null), focusEditor())} />}
    </>
  );
}

function SearchBox({ project, kind, onFile }: { project: string; kind: ProjectKind; onFile: (path: string) => void }) {
  const { t } = useTranslation();
  const filesRef = useStore((s) => s.files);
  const draftsRef = useStore((s) => s.drafts);
  const pane = useStore((s) => s.pane);
  const chatOpen = useStore((s) => s.chatOpen);
  const width = useWindowWidth();
  const disk = useSearchFiles((s) => s.files);
  const filesLoading = useSearchFiles((s) => s.loading);
  const filesFailed = useSearchFiles((s) => s.failed);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [version, setVersion] = useState(0);
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const assetRev = useStore((s) => s.assetRev);
  const list = useRef<HTMLDivElement>(null);
  // filtering is an in-memory scan; it runs on every key, with no debounce, so a result is never later than a keystroke
  const q = query;

  const listProjects = canListProjects();
  // the folder may have gained a file since last time (a tool wrote one): list it again
  useEffect(() => {
    if (!canReadEntries()) return;
    useSearchFiles.setState({ project: null });
    useSearchFiles.getState().load(project);
  }, [project, assetRev]);

  // the other projects, for "Open [project]"; loaded beside the list, never blocking the dialog
  useEffect(() => {
    if (!listProjects) return;
    let live = true;
    api.projects().then(
      (all) => {
        if (!live) return;
        const rank = new Map(readRecent().map((n, i) => [n, i]));
        setProjects(
          [...all].sort(
            (a, b) =>
              (rank.get(a.name) ?? 1e9) - (rank.get(b.name) ?? 1e9) ||
              (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') ||
              a.name.localeCompare(b.name),
          ),
        );
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [listProjects]);

  // the index is built once on first paint, then reused until a file changes (the cache in search.ts)
  const built = useMemo(() => projectIndex(), [project, filesRef, draftsRef, disk, version]);

  const chat = actionSource('chat');
  const git = actionSource('git');
  const switchProject = actionSource('switchProject');
  const folder = actionSource('openFolder');
  const rows = useMemo(
    () => commandRows({ kind, pane, chatOpen, width, projects, current: project, t }),
    [kind, pane, chatOpen, width, projects, project, t, chat, git, switchProject, folder, listProjects],
  );

  // commands and content in one measured pass; the first screen adds the index build it just paid for
  const search = useMemo(() => {
    const started = performance.now();
    const content = runSearch(q);
    const cmds = matchCommands(rows, q);
    return { ...content, cmds, ms: performance.now() - started + (built.built ? built.ms : 0) };
  }, [q, built, rows]);
  const { groups, cmds } = search;
  const flat = useMemo<Result[]>(
    () => [
      ...cmds.map((hit): Result => ({ type: 'command', hit })),
      ...groups.flatMap((g) => g.hits.map((hit): Result => ({ type: 'content', hit }))),
    ],
    [cmds, groups],
  );
  useEffect(() => setActive(0), [q]);
  const at = Math.min(active, Math.max(0, flat.length - 1));
  const activeId = flat.length ? `search-opt-${at}` : undefined;

  // keep the active row in view as the arrows move it
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, q]);

  const choose = (result: Result) => {
    if (result.type === 'command') {
      const row = result.hit.row;
      // a disabled action says why instead of doing nothing under the person's fingers
      if (!row.enabled) {
        toast(reasonText(row, t, kind), 'info');
        return;
      }
      const id = row.id;
      closeSearch();
      // the dialog unmounts first: the action runs after its focus restore
      setTimeout(() => {
        runCommand(id, t);
        if (commandReturnsToEditor(id)) focusEditor();
      }, 0);
      return;
    }
    const hit = result.hit;
    rememberRecent(project, hit);
    if (hit.group === 'files' && hit.entry.page) {
      closeSearch();
      onFile(hit.entry.page);
      return;
    }
    closeSearch();
    // the dialog unmounts first: the jump runs after its restore, and focus lands in the editor
    setTimeout(() => {
      jumpTo(hit, q);
      focusEditor();
    }, 0);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(flat.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(Math.max(0, flat.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const result = flat[at];
      if (result) choose(result);
    }
  };

  const recent = !q.trim();
  // the content rows continue the numbering after the commands, in the same order they are drawn
  let running = cmds.length;
  const indexedGroups = groups.map((g) => ({ group: g.group, rows: g.hits.map((hit) => ({ hit, index: running++ })) }));
  return (
    <>
      <Dialog label={t('search.title')} className="searchdlg" onClose={closeSearch}>
        <div className="searchbar">
          <SearchIcon />
          <input
            autoFocus
            className="search-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-list"
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label={t('search.title')}
            placeholder={t('search.placeholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
          />
          {query && (
            <button className="tb ib sm" aria-label={t('search.clear')} title={t('search.clear')} onClick={() => setQuery('')}>
              <Close />
            </button>
          )}
        </div>

        {built.failed ? (
          <div className="search-empty" role="alert">
            <p>{t('search.failed')}</p>
            <button
              className="btn outline"
              onClick={() => {
                resetSearchIndex();
                setVersion((v) => v + 1);
              }}
            >
              {t('common.retry')}
            </button>
          </div>
        ) : (
          <div
            ref={list}
            id="search-list"
            className="searchlist"
            role="listbox"
            aria-label={t('search.results')}
            data-index-ms={Math.round(built.ms * 10) / 10}
            data-search-ms={Math.round(search.ms * 10) / 10}
            data-entries={built.index.length}
          >
            {recent && (
              <p className="search-head" role="presentation">
                {t('search.recent')}
              </p>
            )}
            {cmds.length > 0 && (
              <section className="sgroup sgroup-cmd" data-group="commands" role="group" aria-label={t('palette.commands')}>
                <h3>
                  <span className="sicon">
                    <Keyboard />
                  </span>
                  {t('palette.commands')}
                  <span className="scount">{cmds.length}</span>
                </h3>
                {cmds.map((hit, i) => {
                  const reason = hit.row.enabled ? undefined : reasonText(hit.row, t, kind);
                  return (
                    <button
                      key={hit.row.id}
                      id={`search-opt-${i}`}
                      role="option"
                      aria-selected={i === at}
                      aria-disabled={reason ? true : undefined}
                      className={`srow cmd${i === at ? ' on' : ''}${reason ? ' off' : ''}`}
                      data-cmd={hit.row.id}
                      title={reason}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => choose({ type: 'command', hit })}
                    >
                      <span className="sicon">{COMMAND_ICON[hit.row.group]}</span>
                      <span className="sbody">
                        <span className="stitle">
                          <Marked text={hit.row.title} ranges={hit.titleRanges} />
                          <span className="scmd">{t('palette.action')}</span>
                        </span>
                        <span className="ssub">{reason ?? t(`palette.group.${hit.row.group}`)}</span>
                      </span>
                    </button>
                  );
                })}
              </section>
            )}
            {indexedGroups.map((g) => (
              <section key={g.group} className="sgroup" data-group={g.group} role="group" aria-label={t(`search.group.${g.group}`)}>
                <h3>
                  <span className="sicon">{GROUP_ICON[g.group]}</span>
                  {t(`search.group.${g.group}`)}
                  <span className="scount">{g.rows.length}</span>
                </h3>
                {g.rows.map(({ hit, index: i }) => (
                  <button
                    key={hit.entry.key}
                    id={`search-opt-${i}`}
                    role="option"
                    aria-selected={i === at}
                    className={`srow${i === at ? ' on' : ''}`}
                    data-key={hit.entry.key}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose({ type: 'content', hit })}
                  >
                    <span className="sicon">{GROUP_ICON[hit.group]}</span>
                    <span className="sbody">
                      <span className="stitle">
                        <Marked text={hit.entry.title} ranges={hit.titleRanges} />
                      </span>
                      {hit.entry.sub && <span className="ssub">{hit.entry.sub}</span>}
                      {hit.snippet && (
                        <span className="ssnip">
                          <Marked text={hit.snippet} ranges={hit.ranges} />
                        </span>
                      )}
                    </span>
                  </button>
                ))}
              </section>
            ))}
            {!flat.length && (
              <div className="search-empty">
                {recent ? (
                  <>
                    <p>{t('search.empty')}</p>
                    <p className="hint">{t('search.emptyHint')}</p>
                  </>
                ) : (
                  <>
                    <p>{t('search.noResult', { query: q })}</p>
                    <ul className="hint">
                      <li>{t('search.suggest.words')}</li>
                      <li>{t('search.suggest.names')}</li>
                      <li>{t('search.suggest.spelling')}</li>
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <div className="searchfoot">
          <span className="hint">{t('search.hint')}</span>
          {filesLoading && <span className="hint">{t('search.filesLoading')}</span>}
          {filesFailed && (
            <span className="bpick-error" role="alert">
              {t('search.filesFailed')}
            </span>
          )}
        </div>
      </Dialog>
    </>
  );
}
