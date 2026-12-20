import { describe, expect, it } from 'vitest';
import { COMMANDS, PROJECT_KINDS, commandsFor, matchCommands, type CommandRow } from '../src';

/** The registry's ids as the dialog hands them to `commandsFor`; before the titles are localized. */
const byId = (id: string) => id;

describe('commandsFor', () => {
  it('lists every command and enables the ones the kind supports', () => {
    const rows = commandsFor('slides', byId);
    expect(rows).toHaveLength(COMMANDS.length);
    expect(rows.find((r) => r.id === 'present.start')).toMatchObject({ enabled: true });
    expect(rows.find((r) => r.id === 'export.pptx')).toMatchObject({ enabled: true });
    expect(rows.find((r) => r.id === 'new.slide')).toMatchObject({ enabled: true });
    // a doc cannot present or make slides
    const docs = commandsFor('docs', byId);
    expect(docs.find((r) => r.id === 'present.start')).toMatchObject({ enabled: false, reason: 'kind' });
    expect(docs.find((r) => r.id === 'new.slide')).toMatchObject({ enabled: false, reason: 'kind' });
    expect(docs.find((r) => r.id === 'new.tab')).toMatchObject({ enabled: true });
  });

  it('keeps the commands every kind has enabled everywhere', () => {
    for (const kind of PROJECT_KINDS) {
      const rows = commandsFor(kind, byId);
      for (const id of ['view.chat', 'export.project', 'project.switch', 'app.settings', 'app.shortcuts']) {
        expect(rows.find((r) => r.id === id), `${id} in ${kind}`).toMatchObject({ enabled: true });
      }
    }
    // a design system has no side pane
    expect(commandsFor('design-system', byId).find((r) => r.id === 'view.pane')).toMatchObject({ enabled: false, reason: 'kind' });
  });
});

describe('copy as Markdown', () => {
  it('is offered where a work reads as text, and not for a dashboard or a motion piece', () => {
    for (const kind of ['design', 'slides', 'docs', 'design-system'] as const) expect(commandsFor(kind, byId).find((r) => r.id === 'copy.markdown'), kind).toMatchObject({ enabled: true });
    for (const kind of ['dashboard', 'motion'] as const) {
      expect(commandsFor(kind, byId).find((r) => r.id === 'copy.markdown'), kind).toMatchObject({ enabled: false, reason: 'kind' });
      expect(commandsFor(kind, byId).find((r) => r.id === 'copy.markdownAll'), kind).toMatchObject({ enabled: false, reason: 'kind' });
    }
    // a design system has one README to copy, no "all"
    expect(commandsFor('design-system', byId).find((r) => r.id === 'copy.markdownAll')).toMatchObject({ enabled: false });
    expect(matchCommands(commandsFor('docs', byId), 'markdown clipboard').map((h) => h.row.id)).toEqual(expect.arrayContaining(['copy.markdown', 'copy.markdownAll']));
  });
});

describe('matchCommands', () => {
  it('matches the localized title, ignoring case', () => {
    const rows = commandsFor('slides', (id) => (id === 'new.slide' ? 'New slide' : id));
    const hits = matchCommands(rows, 'slide');
    expect(hits[0].row.id).toBe('new.slide');
    expect(hits[0].titleRanges).toEqual([[4, 9]]);
  });

  it('matches Chinese titles as written', () => {
    const rows = commandsFor('slides', (id) => (id === 'present.start' ? '开始放映' : id));
    const hits = matchCommands(rows, '放映');
    expect(hits[0].row.id).toBe('present.start');
  });

  it('matches English keywords the title does not hold', () => {
    const rows = commandsFor('design', (id) => (id === 'new.artboard' ? 'New artboard' : id));
    const hits = matchCommands(rows, 'board');
    expect(hits.some((h) => h.row.id === 'new.artboard')).toBe(true);
    // every word has to match somewhere
    expect(matchCommands(rows, 'artboard zzz')).toHaveLength(0);
  });

  it('puts an enabled command above a disabled one with the same words', () => {
    const rows: CommandRow[] = [
      { id: 'a', group: 'view', title: 'Present the deck', keywords: [], enabled: true },
      { id: 'b', group: 'view', title: 'Present the deck later', keywords: [], enabled: false, reason: 'kind' },
    ];
    const hits = matchCommands(rows, 'present deck');
    expect(hits[0].row.id).toBe('a');
    expect(hits.find((h) => h.row.id === 'b')?.row.enabled).toBe(false);
  });

  it('hides a disabled command found only by the shared verb, and shows it when the query names it', () => {
    const rows = commandsFor('docs', (id) => (id === 'new.slide' ? 'New slide' : id === 'new.tab' ? 'New tab' : id));
    // "new" is the verb every create command shares: a doc should not list the slide one
    expect(matchCommands(rows, 'new').some((h) => h.row.id === 'new.slide')).toBe(false);
    // "slide" names what is distinctive about it, so the disabled command says why
    expect(matchCommands(rows, 'slide').find((h) => h.row.id === 'new.slide')?.row.reason).toBe('kind');
    // a word from the keywords alone is not enough to surface a command of another kind
    const present = commandsFor('docs', (id) => (id === 'present.start' ? 'Start presenting' : id));
    expect(matchCommands(present, 'presentation').some((h) => h.row.id === 'present.start')).toBe(false);
  });

  it('returns nothing for an empty query', () => {
    expect(matchCommands(commandsFor('slides', byId), '  ')).toEqual([]);
  });

  it('caps the list', () => {
    const rows = commandsFor('design', byId);
    const wide = rows.map((r) => ({ ...r, title: 'same word', keywords: [] as string[] }));
    expect(matchCommands(wide, 'same', 3)).toHaveLength(3);
  });
});
