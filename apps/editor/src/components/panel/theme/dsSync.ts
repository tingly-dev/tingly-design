import { useEffect, useState } from 'react';
import {
  CANVAS_FILE,
  DECK_FILE,
  DOC_INDEX,
  applyThemePlanTo,
  themeSourceOf,
  detectTheme,
  filePlanChanges,
  parseCanvas,
  parseDeck,
  parseDoc,
  planDsSync,
  resolveTokens,
  scanSources,
  stringifyCanvas,
  stringifyDeck,
  stringifyDoc,
  themeRecordOf,
  type DsUpdate,
  type ThemeRecord,
  type ThemeSystem,
} from '@dc/core';
import { api } from '../../../api';
import { t } from '../../../i18n';
import { display, toast, useStore } from '../../../store';
import { dropGroup, edit, isLastGroup, newUndoGroup, undo } from '../../../editEngine';
import { installedOf, useInstalled } from '../../ds/ds';
import { themeFiles } from './themeApply';

/**
 * Where each installed design system stands against its source (`.design/design-system-unified.md`).
 * Read once when the panel opens and again when a copy is installed or synced; never polled.
 */
export function useDsUpdates(): Record<string, DsUpdate> {
  const project = useStore((s) => s.project);
  const installed = useInstalled();
  // the record's version, and the copy's first-theme values (Undo puts those back without moving the record)
  const key = installed.map((x) => `${x.record.namespace}:${x.record.version}:${x.tokens.colors.map((c) => c.values[x.tokens.themes[0]?.id] ?? '').join(',')}`).join('|');
  const [updates, setUpdates] = useState<Record<string, DsUpdate>>({});
  useEffect(() => {
    if (!project) return;
    let live = true;
    api.dsCheck(project).then(
      (r) => live && setUpdates(Object.fromEntries(r.systems.map((x) => [x.namespace, x]))),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [project, key]);
  return updates;
}

/** The index file a kind keeps its `theme` record in. */
const INDEX_OF = { design: CANVAS_FILE, slides: DECK_FILE, docs: DOC_INDEX } as const;

function setThemeRecord(kind: 'design' | 'slides' | 'docs', text: string, record: ThemeRecord): string {
  if (kind === 'slides') {
    const d = structuredClone(parseDeck(text));
    d.theme = record;
    return stringifyDeck(d);
  }
  if (kind === 'design') {
    const c = structuredClone(parseCanvas(text));
    c.theme = record;
    return stringifyCanvas(c);
  }
  const d = structuredClone(parseDoc(text));
  d.theme = record;
  return stringifyDoc(d);
}

/**
 * Copy a design system's current source into this project (`.design/design-system-unified.md`): the copy of
 * `tokens.json` and its fonts are refreshed through the ordinary install path, and for a canvas or deck the
 * files follow by role — but only where the old token's value still stands, so a colour or face someone
 * changed on one page stays. A doc needs no rewrite: its look is resolved from the new copy when drawn.
 * Everything the editor writes is one step of undo; the toast's Undo is that step.
 */
export async function syncDesignSystem(namespace: string): Promise<void> {
  const s = useStore.getState();
  const project = s.project;
  if (!project || (s.kind !== 'design' && s.kind !== 'slides' && s.kind !== 'docs')) return;
  const kind = s.kind;
  const inst = installedOf(s).find((x) => x.record.namespace === namespace);
  if (!inst) return;
  let source: Awaited<ReturnType<typeof api.dsSource>>;
  try {
    source = await api.dsSource(project, namespace);
  } catch (e) {
    toast((e as Error).message, 'error');
    return;
  }
  const after = resolveTokens(source.tokens);
  if (!after.themes.length) {
    toast(t('panel.ds.syncNoThemes', { name: inst.record.title }), 'error');
    return;
  }
  const oldSys: ThemeSystem = { namespace, title: inst.record.title, tokens: inst.tokens };
  const newSys: ThemeSystem = { namespace, title: source.title || inst.record.title, tokens: after };
  const index = INDEX_OF[kind];
  let record: ThemeRecord | null = null;
  try {
    record = themeRecordOf(JSON.parse(display(s, index) ?? '{}'));
  } catch {
    record = null;
  }
  const baseTheme = record?.system === namespace ? record.theme : inst.tokens.themes[0]?.id;
  const newTheme = baseTheme && after.themes.some((x) => x.id === baseTheme) ? baseTheme : after.themes[0].id;
  const summary = `design system ${inst.record.title} synced`;
  const group = newUndoGroup();
  const before: Record<string, string> = {};
  const afterText: Record<string, string> = {};
  let changes = 0;

  if (kind !== 'docs') {
    for (const f of themeFiles(s, 'all')) {
      const src = display(s, f) ?? '';
      // an HTML deck's deck.css is read as one <style> block, like a slide's own
      const read = themeSourceOf(f, src);
      // a deck can be half light and half dark: each file follows the theme it wears, or the project's
      const worn = detectTheme(scanSources([read]), [oldSys], record?.system === namespace ? record : null);
      const fromTheme = worn?.theme ?? baseTheme ?? inst.tokens.themes[0].id;
      const toTheme = after.themes.some((x) => x.id === fromTheme) ? fromTheme : newTheme;
      const plan = planDsSync([read], oldSys, newSys, fromTheme, toTheme, { fonts: true })[0];
      const n = filePlanChanges(plan);
      const next = applyThemePlanTo(f, src, plan);
      if (!n || next === src) continue;
      changes += n;
      before[f] = src;
      afterText[f] = next;
      edit(f, (cur) => applyThemePlanTo(f, cur, plan), { actor: 'human', summary, group });
    }
  }

  // the copy itself is an ordinary text edit, so Undo puts the old tokens back
  const rel = `ds/${namespace}/tokens.json`;
  const oldText = display(s, rel) ?? '';
  if (oldText !== source.tokens) {
    before[rel] = oldText;
    afterText[rel] = source.tokens;
    edit(rel, () => source.tokens, { actor: 'human', summary, group });
  }

  // the theme the project wore is gone from the new version: the record moves to the first one
  let moved = false;
  if (record && record.system === namespace && record.theme !== newTheme) {
    before[index] = display(s, index) ?? '';
    afterText[index] = setThemeRecord(kind, before[index], { ...record, theme: newTheme });
    edit(index, (text) => setThemeRecord(kind, text, { ...record, theme: newTheme }), { actor: 'human', summary, group });
    moved = true;
  }

  // fonts, README and the record's version: the ordinary install path, which writes the same tokens again
  try {
    await api.installDs(project, source.source);
  } catch (e) {
    toast((e as Error).message, 'error');
    return;
  }

  if (!changes && !moved && oldText === source.tokens) {
    toast(t('panel.ds.syncCurrent', { name: inst.record.title }), 'info');
    dropGroup(group);
    return;
  }
  toast(t('panel.ds.synced', { name: inst.record.title, count: changes }), 'info', {
    label: t('common.undo'),
    run: () => {
      const now = useStore.getState();
      if (now.project !== project) return;
      // nothing was done since: the same step ⌘Z takes
      if (isLastGroup(group)) return undo();
      let skipped = false;
      for (const f of Object.keys(before)) {
        if ((display(now, f) ?? '') !== afterText[f]) {
          skipped = true;
          continue;
        }
        edit(f, () => before[f], { actor: 'human', summary: `undo ${summary}`, undoable: false });
      }
      dropGroup(group);
      if (skipped) toast(t('panel.theme.restoreFailed'), 'error');
    },
  });
}
