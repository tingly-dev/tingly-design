import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { contentTable, dropContentValue, setContentValue, sharedValueKey, timeSpec, type ContentRef, type ContentRow, type ContentSetResult, type ProjectKind } from '@dc/core';
import { edit, newUndoGroup } from '../../../editEngine';
import { LOCATE } from '../../../locate';
import { display, parsed, slideIds, toast, useStore, type State } from '../../../store';
import { Chevron } from '../../icons';
import { canWriteContent } from '../../../contentValues';
import { Segmented } from '../../Segmented';
import { TimeScrub, TweakControl } from '../props/OtherProps';

/** With more rows than this the groups start folded, so the list stays a list of pages. */
const OPEN_UP_TO = 12;

/** The last grouping chosen: the tab remounts whenever it is left. */
let lastView: 'page' | 'name' = 'page';

/** Every file of the open work as it is on screen (drafts and a preview's changes included). */
function filesOnScreen(s: State): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const f of new Set([...Object.keys(s.files), ...Object.keys(s.drafts), ...Object.keys(s.previewEdits)])) out[f] = display(s, f);
  return out;
}

/** The work's content table, rebuilt when a file or a runtime's report changes. */
export function useContentTable(kind: ProjectKind) {
  const files = useStore((s) => s.files);
  const drafts = useStore((s) => s.drafts);
  const previewEdits = useStore((s) => s.previewEdits);
  const missing = useStore((s) => s.emptyHoles);
  return useMemo(
    () => contentTable(kind, filesOnScreen(useStore.getState()), { missing }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, files, drafts, previewEdits, missing],
  );
}

/**
 * Write one row through the edit engine: the same pure function the command line's `content set`
 * runs, over the file as it is on screen, so undo, the change log and a preview behave as for any edit.
 */
function writeRow(row: ContentRow, run: (files: Record<string, string | undefined>) => ContentSetResult, errorText: (r: Extract<ContentSetResult, { ok: false }>) => string, group?: number) {
  const first = run(filesOnScreen(useStore.getState()));
  if (!first.ok) return void toast(errorText(first), 'error');
  edit(
    row.file,
    (cur) => {
      const r = run({ ...filesOnScreen(useStore.getState()), [row.file]: cur });
      if (!r.ok) throw new Error(errorText(r));
      return r.source;
    },
    { actor: 'human', summary: first.summary, ...(group ? { group } : {}) },
  );
}

/** Show where a value is used: the page, then the element it is drawn in (an artboard for a script line). */
function showRef(kind: ProjectKind, ref: ContentRef) {
  LOCATE[kind]?.(ref.file);
  if (ref.tid !== undefined) useStore.setState({ selection: { kind: 'el', file: ref.file, tid: ref.tid }, selected: [{ kind: 'el', file: ref.file, tid: ref.tid }] });
  else if (kind === 'design') useStore.setState({ selection: { kind: 'board', file: ref.file }, selected: [{ kind: 'board', file: ref.file }] });
}

/** A canvas's artboard a selection is in: what the Content tab narrows to (`null` elsewhere). */
function useFocus(kind: ProjectKind): string | null {
  return useStore((s) => (kind === 'design' && (s.selection?.kind === 'board' || s.selection?.kind === 'el') ? s.selection.file : null));
}

/** A moving artboard's time (`$time`): look at it at any moment from its values. */
function useTime(file: string | null) {
  const src = useStore((s) => (file ? display(s, file) : undefined));
  return file && src ? timeSpec(parsed(src).props) : null;
}

/**
 * The Content tab (`.design/content-i18n.md` §12): every template value of the work and every value an
 * artboard embed sets, in one list with search, grouped by page (or, on a canvas whose artboards share
 * a name, by name with a Set all that is one undo step), each with its uses (click to show one) and its
 * problems (missing, unused, set by an embed but not declared), edited in place with the Tweaks
 * controls. On a canvas a selected artboard (or an element in it) narrows the list to that artboard,
 * with its time scrubber when it moves, and one click shows the rest. Canvas, slides and motion; the
 * same component in the editor and a preview.
 */
export function ContentPane() {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind) as ProjectKind;
  const table = useContentTable(kind);
  // read with the table: a selector returning a new list each time would render forever
  const order = kind === 'slides' ? slideIds(useStore.getState()) : [];
  const focus = useFocus(kind);
  const time = useTime(focus);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<'all' | 'problems'>('all');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  // the artboard the person chose to see every value beside; selecting another narrows again
  const [allFor, setAllFor] = useState<string | null>(null);
  useEffect(() => setAllFor(null), [focus]);
  const [view, setView] = useState(lastView);
  const query = q.trim().toLowerCase();
  const scoped = focus && allFor !== focus ? focus : null;
  const inScope = (r: ContentRow) => !scoped || r.file === scoped || (r.type === 'key' && r.refs.some((x) => x.file === scoped));

  const pageName = (r: ContentRow) =>
    !r.page ? t('panel.content.unplaced') : kind === 'design' ? (r.title ?? r.page) : kind === 'slides' ? t('panel.content.slide', { n: order.indexOf(r.page) + 1 }) : t('panel.content.scene', { name: r.page });
  const groupName = (r: ContentRow) =>
    r.embed ? t('panel.content.embedOf', { page: pageName(r), board: r.embed.src.split('/').pop()!.replace(/\.dc\.html$/, '') }) : pageName(r);
  const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v));

  const scopeRows = table.rows.filter(inScope);
  const others = table.rows.length - scopeRows.length;
  // by name only where a canvas's artboards share one; a single artboard's list has nothing to share
  const shared = useMemo(() => {
    if (kind !== 'design') return false;
    const files = new Map<string, Set<string>>();
    for (const r of table.rows) if (r.type === 'prop' && r.spec) files.set(sharedValueKey(r.name, r.spec), (files.get(sharedValueKey(r.name, r.spec)) ?? new Set()).add(r.file));
    return [...files.values()].some((f) => f.size > 1);
  }, [kind, table]);
  const byName = shared && !scoped && view === 'name';
  const showing = only === 'problems' && table.problems ? 'problems' : 'all';
  const rows = scopeRows.filter(
    (r) =>
      (showing === 'all' || r.problems.length) &&
      (!query || r.name.toLowerCase().includes(query) || text(r.value).toLowerCase().includes(query) || groupName(r).toLowerCase().includes(query)),
  );
  const groups: { key: string; name: string; rows: ContentRow[] }[] = [];
  for (const r of rows) {
    // a key of content.json is filed under the page that uses it first; by name, one group per name
    // edited the same way, so a Set all never writes a colour into another artboard's text
    const key = byName ? `name:${r.type === 'prop' && r.spec ? sharedValueKey(r.name, r.spec) : `${r.type}:${r.name}`}` : r.embed ? `${r.file}#${r.embed.index}` : r.type === 'key' ? `page:${r.page}` : r.file;
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(r);
    else groups.push({ key, name: byName ? r.name : groupName(r), rows: [r] });
  }
  const isFolded = (key: string) => (query || scoped ? false : (folded[key] ?? scopeRows.length > OPEN_UP_TO));
  const fold = (key: string) => setFolded({ ...folded, [key]: !isFolded(key) });
  const errorText = (r: Extract<ContentSetResult, { ok: false }>) => t(`panel.content.error.${r.code}`, { id: r.params?.id ?? "" });
  const set = (r: ContentRow, v: unknown, group?: number) => {
    if (typeof v === 'number' && Number.isNaN(v)) return;
    writeRow(r, (files) => setContentValue(kind, files, r.id, v, { missing: useStore.getState().emptyHoles }), errorText, group);
  };
  const drop = (r: ContentRow) => writeRow(r, (files) => dropContentValue(kind, files, r.id, { missing: useStore.getState().emptyHoles }), errorText);
  const tagOf = (ref: ContentRef) => {
    const src = display(useStore.getState(), ref.file);
    return ref.tid !== undefined && src ? (parsed(src).elements[ref.tid]?.tag ?? '') : '';
  };
  const boardName = (file: string) => table.rows.find((r) => r.file === file)?.title ?? file.replace(/\.dc\.html$/, '');
  const scrub = focus && time && <TimeScrub key={focus} file={focus} spec={time} />;
  const scope = focus && (others > 0 || !scoped) && (
    <div className="tvscope">
      {scoped ? (
        <button className="btn ghost sm tvall" onClick={() => setAllFor(focus)}>
          {t('panel.templateValues.seeAll', { count: others })}
        </button>
      ) : (
        <button className="btn ghost sm tvonly" onClick={() => setAllFor(null)}>
          {t('panel.templateValues.only', { name: boardName(focus) })}
        </button>
      )}
    </div>
  );

  if (!table.rows.length)
    return (
      <div className="sec content-pane">
        {scrub}
        <p className="hint" style={{ margin: 0 }}>
          {t(`panel.content.empty.${kind === 'slides' ? 'slides' : kind === 'motion' ? 'motion' : 'design'}`)}
        </p>
      </div>
    );

  const row = (r: ContentRow, label?: string) => {
    const usesOpen = !!open[r.id];
    return (
      <fieldset key={r.id} className="crow" data-row={r.id} data-problems={r.problems.join(' ') || undefined} disabled={r.locked || (r.type === 'key' && !canWriteContent())}>
        {r.spec ? (
          <TweakControl name={r.name} label={label} spec={r.spec} value={r.value} onSet={(v) => set(r, v)} />
        ) : (
          <div className="crow-name">{label ? `${r.name} · ${label}` : r.name}</div>
        )}
        {r.problems.map((p) => (
          <p key={p} className="crow-problem" data-problem={p}>
            {t(`panel.content.problem.${p}`, { name: r.name })}
          </p>
        ))}
        <div className="crow-actions">
          {r.refs.length > 0 && (
            <button className="btn ghost sm" aria-expanded={usesOpen} aria-label={t('panel.content.usesLabel', { name: r.name })} onClick={() => setOpen({ ...open, [r.id]: !usesOpen })}>
              <Chevron open={usesOpen} /> {t('panel.content.uses', { count: r.refs.length })}
            </button>
          )}
          {r.overridden && r.spec && (
            <button className="btn ghost sm" onClick={() => set(r, null)} title={t('panel.content.reset')}>
              {t('panel.content.overridden')}
            </button>
          )}
          {r.type === 'prop' && !r.spec && (
            <button className="btn outline sm" title={t('panel.content.declareHint', { name: r.name })} onClick={() => set(r, '')}>
              {t('panel.content.declare')}
            </button>
          )}
          {r.problems.includes('unused') && (
            <button className="btn ghost sm" aria-label={t('panel.content.removeValue', { name: r.name })} onClick={() => drop(r)}>
              {t('panel.content.remove')}
            </button>
          )}
          {r.problems.includes('embed-unknown') && (
            <button className="btn ghost sm" onClick={() => drop(r)}>
              {t('panel.content.dropOverride')}
            </button>
          )}
          {r.locked && <span className="hint">{t('panel.content.locked')}</span>}
        </div>
        {usesOpen && (
          <ul className="crefs" aria-label={t('panel.content.usesLabel', { name: r.name })}>
            {r.refs.map((ref, i) => (
              <li key={i}>
                <button className="tvname cref" title={t('panel.content.goTo')} onClick={() => showRef(kind, ref)}>
                  {t(`panel.content.ref.${ref.how}`, { tag: tagOf(ref) })}
                </button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    );
  };

  /** A shared name's Set all: every artboard but a locked one, one undo step (a list is edited row by row on its artboard). */
  const setAll = (g: { rows: ContentRow[] }) => {
    const props = g.rows.filter((r) => r.type === 'prop' && r.spec);
    if (props.length < 2 || (props[0].value !== null && typeof props[0].value === 'object')) return null;
    const first = props[0];
    const same = props.every((r) => JSON.stringify(r.value) === JSON.stringify(first.value));
    return (
      <div className="tvall-row">
        <TweakControl
          name={first.name}
          label={t('panel.templateValues.setAll')}
          spec={first.spec!}
          // differing values show blank, so picking the first one's still counts as a change
          value={same || typeof first.value === 'boolean' ? first.value : ''}
          onSet={(v) => {
            const group = newUndoGroup();
            for (const r of props) if (!r.locked) set(r, v, group);
          }}
        />
        {!same && <span className="hint">{t('panel.templateValues.differ')}</span>}
      </div>
    );
  };

  return (
    <div className="sec content-pane">
      {scrub}
      {scope}
      <input className="inp" type="search" value={q} placeholder={t('panel.content.searchPlaceholder')} aria-label={t('panel.content.search')} onChange={(e) => setQ(e.currentTarget.value)} />
      {shared && !scoped && (
        <Segmented
          value={view}
          onChange={(v) => setView((lastView = v))}
          label={t('panel.templateValues.view')}
          options={[
            { value: 'page', label: t('panel.templateValues.byBoard') },
            { value: 'name', label: t('panel.templateValues.byName') },
          ]}
        />
      )}
      {table.problems > 0 ? (
        <Segmented
          value={showing}
          onChange={setOnly}
          label={t('panel.content.show')}
          options={[
            { value: 'all', label: t('panel.content.all') },
            { value: 'problems', label: t('panel.content.problems', { count: table.problems }) },
          ]}
        />
      ) : (
        <p className="hint" style={{ margin: 0 }}>
          {t('panel.content.allFine')}
        </p>
      )}
      {scoped && !scopeRows.length && (
        <p className="hint" style={{ margin: 0 }}>
          {t('panel.tweaks.empty')}
        </p>
      )}
      {query && !rows.length && (
        <p className="hint" style={{ margin: 0 }}>
          {t('panel.content.none', { q })}
        </p>
      )}
      {groups.map((g) => {
        const closed = isFolded(g.key);
        return (
          <div key={g.key} className="tvgroup cgroup" role="group" aria-label={g.name}>
            <div className="tvhead">
              <button className="ib sm" aria-expanded={!closed} aria-label={t(closed ? 'panel.templateValues.unfold' : 'panel.templateValues.fold', { name: g.name })} onClick={() => fold(g.key)}>
                <Chevron open={!closed} />
              </button>
              <button
                className="tvname"
                onClick={() => {
                  if (byName) return fold(g.key);
                  const r0 = g.rows[0];
                  const file = r0.type === 'key' ? r0.refs[0]?.file : r0.file;
                  if (file) showRef(kind, r0.embed ? r0.refs[0] : { file, how: 'script' });
                }}
              >
                {g.name}
              </button>
              <span className="faint">{t(byName ? 'panel.templateValues.boards' : 'panel.templateValues.count', { count: g.rows.length })}</span>
            </div>
            {!closed && (
              <>
                {byName && setAll(g)}
                {g.rows.map((r) => row(r, byName ? pageName(r) : undefined))}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
