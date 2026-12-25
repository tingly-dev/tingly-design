import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RECIPES, searchEffects, type EffectEntry, type RecipeDef } from '@dc/core';
import { api, canCallApi } from '../../api';
import { editability } from '../../editability';
import { toast, useStore } from '../../store';
import { Segmented } from '../Segmented';
import { RowMenu } from '../RowMenu';
import { MenuItem } from '../Menu';
import { applyRecipeToSelection, projectRecipeDefs, toastApply } from './effectsApply';

type Scope = 'all' | 'builtin' | 'project' | 'mine';
type Row = EffectEntry & { origin: 'builtin' | 'project' | 'mine'; def?: RecipeDef; update?: { have: number; latest: number } };

const builtinRow = (d: RecipeDef): Row => ({
  name: d.id,
  kind: 'recipe',
  file: '',
  description: d.summary,
  tags: [],
  props: Object.entries(d.params).map(([name, p]) => ({ name, editor: p.type, default: p.default })),
  problems: [],
  origin: 'builtin',
  def: d,
});

/**
 * The motion inspector's Effects tab (`.design/motion-effects-catalog.md`): the recipes that come with
 * the editor, the project's own `effects/` and the person's saved ones in one searchable list. A recipe
 * shows its parameters as fields; Apply puts it on the selected elements as ordinary attributes (one undo).
 * "Save to my effects" is the person's choice, never automatic. The same list in the viewer, with the
 * writing buttons off.
 */
export function EffectsPane() {
  const { t } = useTranslation();
  const project = useStore((s) => s.project);
  const assetRev = useStore((s) => s.assetRev);
  const picked = useStore((s) => s.selected.filter((x) => x.kind === 'el').length);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, number | string>>({});
  const [remote, setRemote] = useState<{ effects: (EffectEntry & { scope: 'project' | 'mine' })[]; updates: { name: string; have: number; latest: number }[] } | null>(null);
  const [rev, setRev] = useState(0);
  const canList = canCallApi('effects');
  const canWrite = editability().mode === 'edit';

  useEffect(() => {
    if (!project || !canList) return;
    let alive = true;
    api.effects(project).then((r) => alive && setRemote(r)).catch(() => alive && setRemote(null));
    return () => void (alive = false);
  }, [project, canList, assetRev, rev]);

  const rows = useMemo(() => {
    const mine = new Map<string, string>();
    const all: Row[] = RECIPES.map(builtinRow);
    for (const e of remote?.effects ?? []) {
      mine.set(`${e.scope}:${e.name}`, e.name);
      const up = e.scope === 'project' ? remote?.updates.find((u) => u.name === e.name) : undefined;
      all.push({ ...e, origin: e.scope, ...(up ? { update: { have: up.have, latest: up.latest } } : {}) });
    }
    const shown = scope === 'all' ? all : all.filter((r) => r.origin === scope);
    const found = searchEffects(shown, q) as Row[];
    return found;
  }, [remote, scope, q]);

  const defOf = (r: Row): RecipeDef | undefined => r.def ?? (r.kind === 'recipe' ? projectRecipeDefs().find((d) => d.id === r.name) : undefined);
  const select = (r: Row) => {
    const key = `${r.origin}:${r.name}`;
    setOpen(open === key ? null : key);
    const d = defOf(r);
    setValues(d ? Object.fromEntries(Object.entries(d.params).map(([k, p]) => [k, p.default])) : {});
  };
  const copy = async (r: Row, how: 'save' | 'use') => {
    if (!project) return;
    try {
      await (how === 'save' ? api.effectSave(project, r.name) : api.effectUse(project, r.name));
      toast(t(how === 'save' ? 'motion.effects.saved' : 'motion.effects.used', { name: r.name }));
      setRev((n) => n + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <div className="fxpane">
      <input className="input fxsearch" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('motion.effects.search')} aria-label={t('motion.effects.search')} />
      <Segmented
        value={scope}
        onChange={(v) => setScope(v as Scope)}
        label={t('motion.effects.scope')}
        options={[
          { value: 'all', label: t('motion.effects.scopeAll') },
          { value: 'builtin', label: t('motion.effects.scopeBuiltin') },
          ...(canList ? [{ value: 'project', label: t('motion.effects.scopeProject') }, { value: 'mine', label: t('motion.effects.scopeMine') }] : []),
        ]}
      />
      {!rows.length && <p className="hint">{q ? t('motion.effects.noMatch') : t('motion.effects.empty')}</p>}
      <ul className="fxlist">
        {rows.map((r) => {
          const key = `${r.origin}:${r.name}`;
          const isOpen = open === key;
          const d = isOpen ? defOf(r) : undefined;
          return (
            <li key={key} className={`fxrow${isOpen ? ' open' : ''}`}>
              <div className="fxhead">
                <button className="fxname" aria-expanded={isOpen} onClick={() => select(r)}>
                  <b>{r.name}</b>
                  <span className={`fxbadge ${r.origin}`}>{t(`motion.effects.origin.${r.origin}`)}</span>
                  {r.kind === 'artboard' && <span className="fxbadge">{t('motion.effects.artboard')}</span>}
                  {r.update && <span className="fxbadge update" title={t('motion.effects.updateHint', { have: r.update.have, latest: r.update.latest })}>{t('motion.effects.update')}</span>}
                </button>
                {canList && r.origin !== 'builtin' && (
                  <RowMenu label={r.name}>
                    {(close) => (
                      <>
                        {r.origin === 'project' && <MenuItem label={t('motion.effects.saveMine')} disabled={!canWrite || r.problems.length > 0} onSelect={() => (close(), void copy(r, 'save'))} />}
                        {r.origin === 'project' && r.update && <MenuItem label={t('motion.effects.updateFromMine')} disabled={!canWrite} onSelect={() => (close(), void copy({ ...r, origin: 'mine' }, 'use'))} />}
                        {r.origin === 'mine' && <MenuItem label={t('motion.effects.useHere')} disabled={!canWrite} onSelect={() => (close(), void copy(r, 'use'))} />}
                      </>
                    )}
                  </RowMenu>
                )}
              </div>
              <p className="fxdesc">{r.description}</p>
              {r.problems.length > 0 && <p className="fxproblem">{r.problems[0]}</p>}
              {isOpen && (
                <div className="fxbody">
                  {d ? (
                    <>
                      <p className="hint">{t('motion.effects.roles', { roles: d.roles.map((x) => (x.many ? `${x.name}…` : x.name)).join(', ') })}</p>
                      {Object.entries(d.params).map(([name, p]) => (
                        <label className="fxfield" key={name} title={p.note}>
                          <span>{name}</span>
                          {p.type === 'enum' ? (
                            <select className="input" value={String(values[name] ?? p.default)} onChange={(e) => setValues({ ...values, [name]: e.target.value })}>
                              {p.options!.map((o) => (
                                <option key={o}>{o}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              className="input"
                              type="number"
                              inputMode="decimal"
                              min={p.min}
                              max={p.max}
                              step={p.type === 'ms' ? 10 : 'any'}
                              value={values[name] ?? p.default}
                              onChange={(e) => setValues({ ...values, [name]: e.target.value === '' ? p.default : Number(e.target.value) })}
                            />
                          )}
                          <i>{p.type === 'ms' ? 'ms' : ''}</i>
                        </label>
                      ))}
                      <button
                        className="btn primary sm fxapply"
                        disabled={!canWrite || !picked}
                        title={!picked ? t('motion.effects.selectFirst') : undefined}
                        onClick={() => toastApply(r.name, applyRecipeToSelection(r.name, values))}
                      >
                        {t('motion.effects.apply', { count: picked })}
                      </button>
                    </>
                  ) : (
                    <>
                      {r.props.length > 0 && <p className="hint">{t('motion.effects.props', { props: r.props.map((x) => x.name).join(', ') })}</p>}
                      <p className="hint">{t('motion.effects.artboardNote')}</p>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
