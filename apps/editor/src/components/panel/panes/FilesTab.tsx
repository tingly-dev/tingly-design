import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CANVAS_FILE, type Range } from '@dc/core';
import { api } from '../../../api';
import { canvasOf, display, parsed, toast, useStore, type State } from '../../../store';
import { edit } from '../../../editEngine';
import { stageFile } from '../../../selection';
import { download } from '../../../local';
import { FilesPane, IMAGE_EXTS, TEXT_EXTS, TEXT_LIMIT, ext } from '../../canvas/FilesPane';
import { onPage, toCanvas } from '../../canvas/view';
import { Chevron } from '../../icons';
import { RowMenu } from '../../RowMenu';
import { MenuItem } from '../../Menu';

/** Where the Files tab opens: a file, and the part of it the selection stands for. */
export interface SourceTarget {
  path: string;
  range?: Range;
}

/** The artboard on the canvas's current page whose centre is nearest the middle of the view. */
function boardInView(s: State): string | null {
  const c = canvasOf(s);
  const at = toCanvas(s.viewport.w / 2, s.viewport.h / 2);
  let best: string | null = null;
  let far = Infinity;
  for (const f of c.order) {
    const b = c.boards[f];
    if (!b || b.hidden || !onPage(c, b.page, s.page)) continue;
    const d = Math.hypot(b.x + b.w / 2 - at.x, b.y + b.h / 2 - at.y);
    if (d < far) (far = d), (best = f);
  }
  return best;
}

/**
 * What the target depends on, as one string: the selection (and its element's place in the file),
 * else the page on stage. A canvas with nothing selected says only which page it is on, so panning
 * does not move the tab; the artboard in view is looked up when this changes.
 */
function targetKey(s: State): string {
  const sel = s.selection;
  if (sel?.kind === 'el') {
    const src = display(s, sel.file);
    const r = src ? parsed(src).elements[sel.tid]?.range : undefined;
    return r ? `${sel.file}|${r.start}|${r.end}` : sel.file;
  }
  if (sel?.kind === 'board') return sel.file;
  if (sel?.kind === 'note') return CANVAS_FILE;
  const onStage = stageFile(s);
  if (onStage) return onStage;
  return s.kind === 'design' ? `@view|${s.page}` : '';
}

/**
 * The file a canvas, deck or motion piece shows in its Files tab before the person picks one
 * (.design/side-tabs.md §3.1): the selected element's file at the element, the selected artboard,
 * `canvas.json` for a canvas item, else the slide or scene on stage, or the artboard in view.
 */
export function useSourceTarget(): SourceTarget | null {
  const key = useStore(targetKey);
  return useMemo(() => {
    if (!key) return null;
    if (key.startsWith('@view|')) {
      const board = boardInView(useStore.getState());
      return board ? { path: board } : null;
    }
    const [path, start, end] = key.split('|');
    return start ? { path, range: { start: Number(start), end: Number(end) } } : { path };
  }, [key]);
}

/**
 * One file, opened from the tree or by the target: the source the editor holds (live, as on
 * screen), any other text read from the folder, a picture drawn. `editable` turns the same view into
 * an editor with Save (the dashboard's files); the others are read only, and a range is marked.
 */
export function FileView({ path, range, editable, onBack, below }: { path: string; range?: Range; editable?: boolean; onBack: () => void; below?: ReactNode }) {
  const { t } = useTranslation();
  const project = useStore((s) => s.project)!;
  const held = useStore((s) => display(s, path));
  const kind = held !== undefined ? 'held' : IMAGE_EXTS.includes(ext(path)) ? 'image' : TEXT_EXTS.includes(ext(path)) ? 'text' : 'other';
  const [read, setRead] = useState<{ text: string; truncated: boolean } | null | 'failed'>(null);
  useEffect(() => {
    setRead(null);
    if (kind !== 'text') return;
    let alive = true;
    api.entryBytes(project, path)
      .then((buf) => {
        if (!alive) return;
        const s = new TextDecoder().decode(new Uint8Array(buf));
        setRead({ text: s.slice(0, TEXT_LIMIT), truncated: s.length > TEXT_LIMIT });
      })
      .catch(() => alive && setRead('failed'));
    return () => {
      alive = false;
    };
  }, [project, path, kind]);

  const name = path.split('/').pop()!;
  const save = async () => download(name, new Blob([await api.entryBytes(project, path)]));
  const copyPath = async () => {
    await navigator.clipboard.writeText(path);
    toast(t('files.copied', { path }));
  };
  return (
    <div className="fview" data-path={path}>
      <div className="fvhead">
        <button className="btn ghost sm fback" onClick={onBack} aria-label={t('files.view.backLabel')}>
          <span className="fbackch">
            <Chevron open={false} />
          </span>
          {t('files.view.back')}
        </button>
        <span className="fvpath" title={path}>
          {path}
        </span>
        <RowMenu label={path}>
          {(close) => (
            <>
              <MenuItem label={t('files.preview.openNew')} onSelect={() => (close(), window.open(api.entryUrl(project, path), '_blank', 'noopener'))} />
              <MenuItem label={t('files.menu.download')} onSelect={() => (close(), void save())} />
              <MenuItem label={t('files.menu.copyPath')} onSelect={() => (close(), void copyPath())} />
            </>
          )}
        </RowMenu>
      </div>
      <div className="fvbody">
        {kind === 'held' && editable ? (
          <EditText path={path} text={held ?? ''} />
        ) : kind === 'held' ? (
          <Source text={held ?? ''} range={range} label={t('files.view.source', { path })} />
        ) : kind === 'image' ? (
          <img className="fvimg" src={api.entryUrl(project, path)} alt={name} />
        ) : kind === 'text' ? (
          read === 'failed' ? (
            <p className="hint">{t('files.view.loadFailed', { path })}</p>
          ) : (
            <>
              <Source text={read?.text ?? ''} label={t('files.view.source', { path })} />
              {read?.truncated && <p className="hint">{t('files.preview.truncated', { limit: TEXT_LIMIT.toLocaleString() })}</p>}
            </>
          )
        ) : (
          <p className="hint">{t('files.preview.noPreview')}</p>
        )}
        {below}
      </div>
    </div>
  );
}

/** Read-only source with the selection's part marked and scrolled to. */
function Source({ text, range, label }: { text: string; range?: Range; label: string }) {
  const mark = useRef<HTMLElement>(null);
  const ok = range && range.start >= 0 && range.end <= text.length && range.end > range.start;
  useLayoutEffect(() => {
    mark.current?.scrollIntoView({ block: 'center' });
  }, [ok ? range.start : -1, ok ? range.end : -1]);
  return (
    <pre className="code fsource" aria-label={label} tabIndex={0}>
      {ok ? (
        <>
          {text.slice(0, range.start)}
          <mark className="fmark" ref={mark}>
            {text.slice(range.start, range.end)}
          </mark>
          {text.slice(range.end)}
        </>
      ) : (
        text
      )}
    </pre>
  );
}

/** The same source as an editor: a draft kept while it differs, saved with ⌘S or Save; JSON is checked first. */
function EditText({ path, text }: { path: string; text: string }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(text);
  const last = useRef(text);
  useEffect(() => {
    // a write from elsewhere replaces the draft only while nothing is typed
    if (draft === last.current) setDraft(text);
    last.current = text;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  const save = () => {
    if (draft === text) return;
    if (path.endsWith('.json')) {
      try {
        JSON.parse(draft);
      } catch (e) {
        return toast(t('files.view.badJson', { path, message: (e as Error).message }), 'error');
      }
    }
    edit(path, () => draft, { actor: 'human', summary: `${path} edited` });
  };
  return (
    <>
      <div className="row fvsave">
        {draft !== text && <span className="hint">{t('files.view.unsaved')}</span>}
        <span style={{ flex: 1 }} />
        <button className="btn primary sm fsave" disabled={draft === text} onClick={save}>
          {t('common.save')}
        </button>
      </div>
      <textarea
        className="code fsource"
        spellCheck={false}
        value={draft}
        aria-label={t('files.view.edit', { path })}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if ((e.metaKey || e.ctrlKey) && e.key === 's') {
            e.preventDefault();
            save();
          }
        }}
      />
    </>
  );
}

/**
 * The Files tab (.design/side-tabs.md §3.1): the project's file tree, and a file opened from it in
 * place. It follows `target` (the selection's file, the page on stage) until the person goes back to
 * the tree or opens another file, and again once the target changes. `editable` says which files
 * the view may change (the dashboard's); `below` goes under the target's source (the jQuery box).
 */
export function FilesTab({
  target,
  editable,
  place,
  generated,
  below,
}: {
  target?: SourceTarget | null;
  editable?: (path: string) => boolean;
  place?: boolean;
  generated?: (path: string) => boolean;
  below?: (path: string) => ReactNode;
}) {
  // null: follow the target; 'tree': the list; a path: the file the person opened
  const [chosen, setChosen] = useState<string | null>(null);
  const key = target ? `${target.path}#${target.range?.start ?? ''}` : '';
  useEffect(() => setChosen(null), [key]);
  const path = chosen === 'tree' ? null : (chosen ?? target?.path ?? null);
  return (
    <div className="filestab">
      {path ? (
        <FileView
          key={path}
          path={path}
          range={path === target?.path ? target.range : undefined}
          editable={editable?.(path)}
          onBack={() => setChosen('tree')}
          below={below?.(path)}
        />
      ) : (
        <FilesPane place={place} generated={generated} onOpen={(p) => setChosen(p)} />
      )}
    </div>
  );
}
