/**
 * The effects catalog (`.design/motion-enhancement-2026-12.md` §3.5): what a project (or the person's own
 * folder, `~/.tingly-design/effects/`) keeps under `effects/` — `$time` artboards (`<name>.dc.html`) and
 * recipes (`<name>.recipe.json`), plus an optional `index.json` that adds what a file cannot say (tags,
 * a poster, where a copy came from). Pure: files in, entries and a search out; reading and writing the
 * folders is the server's. An agent searches here before it generates anything.
 */
import { declaresTime, lintTimeSource } from './timeLint';
import { isRecipePath, parseRecipeFile } from './recipeFile';

export const EFFECTS_DIR = 'effects';
export const EFFECTS_INDEX = 'effects/index.json';

const BOARD = /^effects\/([a-z0-9][a-z0-9-]{0,63})\.dc\.html$/;
export const isEffectBoardPath = (p: string): boolean => BOARD.test(p);
/** A file the catalog is made of (what `effects use` copies, what a project zip carries). */
export const isEffectFile = (p: string): boolean => p === EFFECTS_INDEX || isEffectBoardPath(p) || isRecipePath(p);

export interface EffectProp {
  name: string;
  /** `color`, `number`, `boolean`, `text`, … as the board's `data-props` says */
  editor: string;
  default?: unknown;
}

export interface EffectEntry {
  name: string;
  kind: 'artboard' | 'recipe';
  file: string;
  description: string;
  tags: string[];
  /** The knobs: a board's props (they become the Tweaks panel), a recipe's parameters */
  props: EffectProp[];
  /** Artboard only: the loop and still moment (`$time`), as written */
  time?: { loop?: string; still?: string };
  poster?: string;
  /** Where a copy came from (`mine` or a project) and its version */
  source?: string;
  version?: number;
  /** What is wrong with the file (a recipe that does not parse, a board that reads the clock, a board with no `$time`) */
  problems: string[];
}

export interface EffectMeta {
  description?: string;
  tags?: string[];
  poster?: string;
  source?: string;
  version?: number;
}
export interface EffectsIndexFile {
  v: 1;
  effects: Record<string, EffectMeta>;
}

export function parseEffectsIndex(text: string | undefined): EffectsIndexFile {
  const empty: EffectsIndexFile = { v: 1, effects: {} };
  if (!text) return empty;
  try {
    const j = JSON.parse(text) as { effects?: Record<string, EffectMeta> };
    return j && typeof j.effects === 'object' && j.effects ? { v: 1, effects: j.effects } : empty;
  } catch {
    return empty;
  }
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const metaOf = (src: string, name: string): string | undefined => {
  const m = new RegExp(`<meta\\s+name=["']${name}["']\\s+content=(?:"([^"]*)"|'([^']*)')`, 'i').exec(src);
  const v = m?.[1] ?? m?.[2];
  return v ? decode(v).trim() : undefined;
};

/** A board's `data-props` as the knobs it exposes (the `$`-keys are not knobs). */
export function boardProps(src: string): { props: EffectProp[]; time?: { loop?: string; still?: string } } {
  const m = /data-props=(?:'([^']*)'|"([^"]*)")/.exec(src);
  const raw = m?.[1] ?? (m?.[2] ? decode(m[2]) : undefined);
  if (!raw) return { props: [] };
  try {
    const j = JSON.parse(raw) as Record<string, { editor?: string; default?: unknown }>;
    const props = Object.entries(j)
      .filter(([k, v]) => !k.startsWith('$') && v && typeof v === 'object')
      .map(([name, v]) => ({ name, editor: String(v.editor ?? 'text'), ...('default' in v ? { default: v.default } : {}) }));
    const t = j.$time as { loop?: string; still?: string } | undefined;
    return { props, ...(t && typeof t === 'object' ? { time: { ...(t.loop ? { loop: String(t.loop) } : {}), ...(t.still ? { still: String(t.still) } : {}) } } : {}) };
  } catch {
    return { props: [] };
  }
}

/** Every effect among `files` (paths relative to the folder that holds `effects/`), sorted by name. */
export function effectsIndex(files: Record<string, string | undefined>): EffectEntry[] {
  const meta = parseEffectsIndex(files[EFFECTS_INDEX]).effects;
  const out: EffectEntry[] = [];
  for (const file of Object.keys(files).sort()) {
    const text = files[file];
    const board = BOARD.exec(file);
    if (board) {
      const name = board[1];
      const src = text ?? '';
      const { props, time } = boardProps(src);
      const problems: string[] = [];
      if (!declaresTime(src)) problems.push('no "$time" in data-props: a seekable effect declares it');
      for (const i of lintTimeSource(src)) problems.push(`line ${i.line}: ${i.rule}`);
      const m = meta[name] ?? {};
      out.push({
        name,
        kind: 'artboard',
        file,
        description: m.description ?? metaOf(src, 'description') ?? decode(/<title>([^<]*)<\/title>/i.exec(src)?.[1] ?? name).trim(),
        tags: m.tags ?? (metaOf(src, 'keywords') ?? '').split(',').map((x) => x.trim()).filter(Boolean),
        props,
        ...(time ? { time } : {}),
        ...(m.poster ? { poster: m.poster } : {}),
        ...(m.source ? { source: m.source } : {}),
        ...(m.version != null ? { version: m.version } : {}),
        problems,
      });
    } else if (isRecipePath(file)) {
      const r = parseRecipeFile(file, text);
      const name = /^effects\/(.+)\.recipe\.json$/.exec(file)![1];
      const m = meta[name] ?? {};
      out.push({
        name,
        kind: 'recipe',
        file,
        description: m.description ?? (r.ok ? r.def.summary : name),
        tags: m.tags ?? [],
        props: r.ok ? Object.entries(r.def.params).map(([n, p]) => ({ name: n, editor: p.type === 'enum' ? 'enum' : 'number', default: p.default })) : [],
        ...(m.source ? { source: m.source } : {}),
        ...(m.version != null ? { version: m.version } : {}),
        problems: r.ok ? [] : [r.detail],
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The entries that answer a query, best first: every word must hit the name, a tag, the description or a prop (name hits weigh most). No query lists everything. */
export function searchEffects(entries: EffectEntry[], query: string | undefined): EffectEntry[] {
  const q = words(query ?? '');
  if (!q.length) return entries;
  const scored: [number, EffectEntry][] = [];
  for (const e of entries) {
    let score = 0;
    let all = true;
    for (const w of q) {
      const s = e.name.includes(w) ? 4 : e.tags.some((t) => t.toLowerCase().includes(w)) ? 3 : e.description.toLowerCase().includes(w) ? 2 : e.props.some((p) => p.name.toLowerCase().includes(w)) ? 1 : 0;
      if (!s) all = false;
      score += s;
    }
    if (all) scored.push([score, e]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)).map((x) => x[1]);
}

/** The files of one effect (its file, plus the index row that describes it, written into `index`'s text). */
export function withEffectMeta(indexText: string | undefined, name: string, meta: EffectMeta): string {
  const idx = parseEffectsIndex(indexText);
  idx.effects[name] = { ...idx.effects[name], ...meta };
  return JSON.stringify(idx, null, 2) + '\n';
}
