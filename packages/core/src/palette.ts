/**
 * The command palette's registry and matching, as data: every action the search dialog can run,
 * which kinds it belongs to, the extra words that find it, and a pure matcher that ranks commands
 * against a query. The editor supplies the localized title and the runtime availability (an export
 * the kind is offering right now, a pane that exists, a window wide enough for the conversation)
 * and runs the command; core only decides what exists and how a query finds it. See
 * .design/command-palette.md.
 */
import type { ProjectKind } from './kinds';
import { findRanges } from './search';

/** The sections a command belongs to, in the order the dialog lists them. */
export type CommandGroup = 'create' | 'navigate' | 'view' | 'export' | 'app';

export const COMMAND_GROUPS: readonly CommandGroup[] = ['create', 'navigate', 'view', 'export', 'app'];

/** Why a command matched but cannot run now. The editor turns each code into words. */
export type CommandReason =
  /** the open project is not a kind this command works in */
  | 'kind'
  /** the command applies but something is missing (a selection, a slide, a tab) */
  | 'no-target'
  /** the conversation column does not fit in the window */
  | 'narrow'
  /** anything else the editor knows about */
  | 'blocked';

export interface CommandSpec {
  id: string;
  group: CommandGroup;
  /** the kinds it can run in; absent means every kind */
  kinds?: readonly ProjectKind[];
  /** English words that also find it, beside the localized title */
  keywords: readonly string[];
  /** asks before running (destructive, or hard to take back) */
  confirm?: boolean;
}

/** One command as the dialog sees it: the localized title and whether it can run now. */
export interface CommandRow {
  id: string;
  group: CommandGroup;
  title: string;
  keywords: readonly string[];
  enabled: boolean;
  reason?: CommandReason;
}

export interface CommandHit {
  row: CommandRow;
  /** the matched words inside the title, to highlight */
  titleRanges: [number, number][];
  score: number;
}

/**
 * The first batch, chosen for value: create the kind's page, move between projects, open the
 * conversation and the side pane, present, export, and reach the settings and the key list. A
 * command that a kind cannot run is still listed, disabled with `kind`, so "present" in a doc says
 * why instead of disappearing.
 */
export const COMMANDS = [
  { id: 'new.tab', group: 'create', kinds: ['docs'], keywords: ['new', 'page', 'tab', 'document', 'create', 'add'] },
  { id: 'new.slide', group: 'create', kinds: ['slides'], keywords: ['new', 'slide', 'page', 'create', 'add'] },
  { id: 'new.artboard', group: 'create', kinds: ['design'], keywords: ['new', 'artboard', 'board', 'page', 'create', 'add'] },
  { id: 'new.page', group: 'create', kinds: ['design'], keywords: ['new', 'page', 'canvas', 'create', 'add'] },
  { id: 'view.chat', group: 'view', keywords: ['chat', 'conversation', 'panel', 'show', 'hide', 'toggle'] },
  {
    id: 'view.pane',
    group: 'view',
    kinds: ['design', 'slides', 'motion', 'dashboard', 'docs'],
    keywords: ['panel', 'sidebar', 'inspector', 'properties', 'comments', 'sources', 'files', 'code', 'show', 'hide', 'toggle'],
  },
  { id: 'present.start', group: 'view', kinds: ['slides'], keywords: ['present', 'presentation', 'slideshow', 'play', 'fullscreen'] },
  { id: 'export.pdf', group: 'export', kinds: ['design', 'slides', 'docs', 'dashboard'], keywords: ['export', 'save', 'pdf', 'download'] },
  { id: 'export.pptx', group: 'export', kinds: ['slides'], keywords: ['export', 'save', 'pptx', 'powerpoint', 'download'] },
  {
    id: 'export.png',
    group: 'export',
    kinds: ['design', 'slides', 'docs', 'dashboard', 'design-system', 'motion'],
    keywords: ['export', 'save', 'png', 'image', 'picture', 'download'],
  },
  { id: 'copy.markdown', group: 'export', kinds: ['design', 'slides', 'docs', 'design-system'], keywords: ['copy', 'markdown', 'md', 'text', 'clipboard'] },
  { id: 'copy.markdownAll', group: 'export', kinds: ['design', 'slides', 'docs'], keywords: ['copy', 'markdown', 'md', 'text', 'clipboard', 'all', 'whole'] },
  { id: 'export.project', group: 'export', keywords: ['export', 'project', 'zip', 'archive', 'download', 'backup'] },
  { id: 'project.switch', group: 'navigate', keywords: ['open', 'switch', 'project', 'another', 'launcher', 'home', 'go'] },
  { id: 'app.settings', group: 'app', keywords: ['settings', 'ai', 'model', 'claude', 'connection', 'setup', 'configure'] },
  { id: 'app.shortcuts', group: 'app', keywords: ['keyboard', 'shortcuts', 'keys', 'help'] },
] as const satisfies readonly CommandSpec[];

/** Every registered command, as a union of literal ids (the editor's i18n keys are typed from it). */
export type CommandId = (typeof COMMANDS)[number]['id'];

const matchesKind = (spec: CommandSpec, kind: ProjectKind): boolean => !spec.kinds || spec.kinds.includes(kind);

/**
 * Every registered command as a row for the open kind, with the editor's localized title.
 * A command the kind does not support is disabled with the reason `kind`.
 */
export function commandsFor(kind: ProjectKind, title: (id: CommandId) => string): CommandRow[] {
  return COMMANDS.map((spec) => {
    const ok = matchesKind(spec, kind);
    return {
      id: spec.id,
      group: spec.group,
      title: title(spec.id),
      keywords: spec.keywords,
      enabled: ok,
      ...(ok ? {} : { reason: 'kind' as const }),
    };
  });
}

/**
 * Match commands against a query. Every word must appear in the title or in a keyword; a title
 * match counts for more, the whole phrase more still, and an enabled command always outranks a
 * disabled one with the same words (so the action a person can actually run comes first). The
 * empty query matches nothing: an empty palette keeps the recent content list, so Enter never
 * fires an action by accident.
 */
export function matchCommands(rows: CommandRow[], query: string, limit = 12): CommandHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const hits: CommandHit[] = [];
  for (const row of rows) {
    const title = row.title.toLowerCase();
    const keywords = row.keywords.map((k) => k.toLowerCase());
    if (!terms.every((t) => title.includes(t) || keywords.some((k) => k.includes(t) || t.includes(k)))) continue;
    // a disabled command shows when the query names what is distinctive about it ("slide", "present",
    // "panel"), not when it only matches the shared verb ("new", "show", "export") every kind has
    if (!row.enabled && !terms.some((t) => title.indexOf(t) > 0)) continue;
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 10;
      if (title.startsWith(t)) score += 6;
      if (keywords.some((k) => k === t)) score += 6;
      else if (keywords.some((k) => k.includes(t))) score += 3;
    }
    if (title.includes(q)) score += 20;
    if (title.startsWith(q)) score += 16;
    if (title === q) score += 40;
    if (!row.enabled) score -= 40;
    hits.push({ row, titleRanges: findRanges(row.title, terms), score });
  }
  hits.sort(
    (a, b) =>
      b.score - a.score ||
      COMMAND_GROUPS.indexOf(a.row.group) - COMMAND_GROUPS.indexOf(b.row.group) ||
      a.row.title.localeCompare(b.row.title),
  );
  return hits.slice(0, limit);
}
