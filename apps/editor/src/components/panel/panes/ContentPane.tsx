import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { contentTable, dropContentValue, setContentValue, type ContentRef, type ContentRow, type ContentSetResult, type ProjectKind } from '@dc/core';
import { edit } from '../../../editEngine';
import { LOCATE } from '../../../locate';
import { display, parsed, slideIds, toast, useStore, type State } from '../../../store';
import { Chevron } from '../../icons';
import { canWriteContent } from '../../../contentValues';
import { Segmented } from '../../Segmented';
import { TweakControl } from '../props/OtherProps';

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
function writeRow(row: ContentRow, run: (files: Record<string, string | undefined>) => ContentSetResult, errorText: (r: Extract<ContentSetResult, { ok: false }>) => string) {
  const first = run(filesOnScreen(useStore.getState()));
  if (!first.ok) return void toast(errorText(first), 'error');
  edit(
    row.file,
    (cur) => {
      const r = run({ ...filesOnScreen(useStore.getState()), [row.file]: cur });
      if (!r.ok) throw new Error(errorText(r));
      return r.source;
    },
    { actor: 'human', summary: first.summary },
  );
}

/** Show where a value is used: the page, then the element it is drawn in (an artboard for a script line). */
function showRef(kind: ProjectKind, ref: ContentRef) {
  LOCATE[kind]?.(ref.file);
  if (ref.tid !== undefined) useStore.setState({ selection: { kind: 'el', file: ref.file, tid: ref.tid }, selected: [{ kind: 'el', file: ref.file, tid: ref.tid }] });
  else if (kind === 'design') useStore.setState({ selection: { kind: 'board', file: ref.file }, selected: [{ kind: 'board', file: ref.file }] });
}

/**
 * The Content tab (`.design/content-i18n.md` §12): every template value of the work and every value an
 * artboard embed sets, in one list with search, grouped by page, each with its uses (click to show
 * one) and its problems (missing, unused, set by an embed but not declared), edited in place with the
 * Tweaks controls. Canvas, slides and motion; the same component in the editor and a preview.
 */
export function ContentPane() {
  const { t } = useTranslation();
  const kind = useStore((s) => s.kind) as ProjectKind;
  const table = useContentTable(kind);
  // read with the table: a selector returning a new list each time would render forever
  const order = kind === 'slides' ? slideIds(useStore.getState()) : [];
  const [q, setQ] = useState('');
  const [only, setOnly] = useState<'all' | 'problems'>('all');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const query = q.trim().toLowerCase();

  const pageName = (r: ContentRow) =>
    !r.page ? t('panel.content.unplaced') : kind === 'design' ? (r.title ?? r.page) : kind === 'slides' ? t('panel.content.slide', { n: order.indexOf(r.page) + 1 }) : t('panel.content.scene', { name: r.page });
  const groupName = (r: ContentRow) =>
    r.embed ? t('panel.content.embedOf', { page: pageName(r), board: r.embed.src.split('/').pop()!.replace(/\.dc\.html$/, '') }) : pageName(r);
  const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined ? '' : JSON.stringify(v));

  const showing = only === 'problems' && table.problems ? 'problems' : 'all';
  const rows = table.rows.filter(
    (r) =>
      (showing === 'all' || r.problems.length) &&
      (!query || r.name.toLowerCase().includes(query) || text(r.value).toLowerCase().includes(query) || groupName(r).toLowerCase().includes(query)),
  );
  const groups: { key: string; name: string; rows: ContentRow[] }[] = [];
  for (const r of rows) {
    // a key of content.json is filed under the page that uses it first
    const key = r.embed ? `${r.file}#${r.embed.index}` : r.type === 'key' ? `page:${r.page}` : r.file;
    const g = groups.find((x) => x.key === key);
    if (g) g.rows.push(r);
    else groups.push({ key, name: groupName(r), rows: [r] });
  }
  const errorText = (r: Extract<ContentSetResult, { ok: false }>) => t(`panel.content.error.${r.code}`, { id: r.params?.id ?? "" });
  const set = (r: ContentRow, v: unknown) => {
    if (typeof v === 'number' && Number.isNaN(v)) return;
    writeRow(r, (files) => setContentValue(kind, files, r.id, v, { missing: useStore.getState().emptyHoles }), errorText);
  };
  const drop = (r: ContentRow) => writeRow(r, (files) => dropContentValue(kind, files, r.id, { missing: useStore.getState().emptyHoles }), errorText);
  const tagOf = (ref: ContentRef) => {
    const src = display(useStore.getState(), ref.file);
    return ref.tid !== undefined && src ? (parsed(src).elements[ref.tid]?.tag ?? '') : '';
  };

  if (!table.rows.length)
    return (
      <div className="sec content-pane">
        <p className="hint" style={{ margin: 0 }}>
          {t(`panel.content.empty.${kind === 'slides' ? 'slides' : kind === 'motion' ? 'motion' : 'design'}`)}
        </p>
      </div>
    );

  return (
    <div className="sec content-pane">
      <input className="inp" type="search" value={q} placeholder={t('panel.content.searchPlaceholder')} aria-label={t('panel.content.search')} onChange={(e) => setQ(e.currentTarget.value)} />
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
      {query && !rows.length && (
        <p className="hint" style={{ margin: 0 }}>
          {t('panel.content.none', { q })}
        </p>
      )}
      {groups.map((g) => (
        <div key={g.key} className="tvgroup cgroup" role="group" aria-label={g.name}>
          <div className="tvhead">
            <button className="tvname" onClick={() => {
                const r0 = g.rows[0];
                const file = r0.type === 'key' ? r0.refs[0]?.file : r0.file;
                if (file) showRef(kind, r0.embed ? r0.refs[0] : { file, how: 'script' });
              }}>
              {g.name}
            </button>
          </div>
          {g.rows.map((r) => {
            const usesOpen = !!open[r.id];
            return (
              <fieldset key={r.id} className="crow" data-row={r.id} data-problems={r.problems.join(' ') || undefined} disabled={r.locked || (r.type === 'key' && !canWriteContent())}>
                {r.spec ? (
                  <TweakControl name={r.name} spec={r.spec} value={r.value} onSet={(v) => set(r, v)} />
                ) : (
                  <div className="crow-name">{r.name}</div>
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
          })}
        </div>
      ))}
    </div>
  );
}
