// The pure core functions the Go backend runs in Goja, so a Go answer is Node's answer.
// Bundled into go/core.js by go/script/core.mjs; each entry takes and returns JSON-able values.
import { bindSql, cleanParams, fillArgs, isDatabasePath } from '../../packages/core/src/dash';
import { outlineProject } from '../../packages/core/src/project';
import type { ProjectKind } from '../../packages/core/src/kinds';
import { pruneVersions, sameFiles, versionDiff, type VersionFiles, type VersionMeta } from '../../packages/core/src/versions';

import { deckSize, isStarterCover, newSlideSource, parseDeck, slideFile } from '../../packages/core/src/deck';
import { dsFolderOf, dsGlance, parseDsIndex, resolveTokens, type DsRecord } from '../../packages/core/src/designSystem';
import { lookOf, lookTokens } from '../../packages/core/src/looks';
import enDs from '../../packages/i18n/src/locales/en/ds';
import zhDs from '../../packages/i18n/src/locales/zh/ds';
import enStarter from '../../packages/i18n/src/locales/en/starter';
import zhStarter from '../../packages/i18n/src/locales/zh/starter';

// the two locale areas an install speaks (ds.look.<id> titles, starter.lookDescription.<id>), zh falling back to en as i18next does
const LOCALE = { en: { ds: enDs, starter: enStarter }, zh: { ds: zhDs, starter: zhStarter } };
function tr(lang: string, pick: (l: typeof LOCALE.en) => Record<string, string>, key: string, vars: Record<string, string> = {}): string | undefined {
  const own = pick((LOCALE as Record<string, typeof LOCALE.en>)[lang] ?? LOCALE.en);
  const text = Object.hasOwn(own, key) ? own[key] : Object.hasOwn(pick(LOCALE.en), key) ? pick(LOCALE.en)[key] : undefined;
  return text?.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? '');
}

/** routes/shared.ts editIndex: the index as it is written back, or null when it is not JSON. */
function editIndex(text: string | null, fn: (json: Record<string, unknown>) => void): string | null {
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    return null;
  }
  fn(json);
  return JSON.stringify(json, null, 2) + '\n';
}

const INDEX_OF: Record<string, string> = { design: 'canvas.json', slides: 'deck.json', docs: 'doc.json' };

/** syncFaces (routes/designSystems.ts): a deck's typefaces for the fonts a system brought. */
function syncFaces(json: Record<string, unknown>, folder: string, fonts: { family: string; file: string }[], hosted: { family: string; href: string }[], copied: string[]): void {
  const faces = (json.faces && typeof json.faces === 'object' ? json.faces : {}) as Record<string, { family: string; src?: string; href?: string; ds?: string }>;
  for (const [key, f] of Object.entries(faces)) if (f && (f.ds === folder || (typeof f.src === 'string' && f.src.startsWith(`ds/${folder}/`)))) delete faces[key];
  const key = (family: string) => family.toLowerCase().replace(/\s+/g, '-');
  for (const f of fonts) {
    if (!copied.includes(f.file)) continue;
    const k = key(f.family);
    if (!faces[k] && Object.keys(faces).length < 4) faces[k] = { family: f.family, src: `ds/${folder}/${f.file}`, ds: folder };
  }
  for (const h of hosted) {
    const k = key(h.family);
    if (!faces[k] && Object.keys(faces).length < 4) faces[k] = { family: h.family, href: h.href, ds: folder };
  }
  json.faces = faces;
}

const TD = {
  isDatabasePath,
  /** routes/dashboards.ts + connectors.ts: the SQL and values a sqlite query runs, or why not */
  sqliteQuery(input: { args: Record<string, unknown>; params: unknown }) {
    const params = cleanParams(input.params) ?? {};
    const args = fillArgs(input.args, params);
    const db = typeof args.db === 'string' ? args.db.replace(/^\.?\//, '') : '';
    if (!isDatabasePath(db)) return { state: 'failed', message: `args.db names a database under data/ (.db, .sqlite), not ${JSON.stringify(args.db)}` };
    const bound = bindSql(String(args.sql ?? ''), params);
    if ('error' in bound) return { state: 'refused', message: bound.error, db };
    return { db, sql: bound.sql.replace(/;\s*$/, ''), values: bound.values };
  },
  /** versions.ts snapshot: how many pages the kind's index describes (null when it cannot be read) */
  pages(input: { kind: ProjectKind; texts: Record<string, string> }): number | null {
    try {
      return outlineProject(input.kind, input.texts).items.length;
    } catch {
      return null;
    }
  },
  sameFiles(input: { a: VersionFiles; b: VersionFiles }) {
    return sameFiles(input.a, input.b);
  },
  versionDiff(input: { target: VersionFiles; current: VersionFiles }) {
    return versionDiff(input.target, input.current);
  },
  pruneVersions(input: { versions: VersionMeta[]; now: number; keep: number; days: number }) {
    return pruneVersions(input.versions, input.now, input.keep, input.days);
  },
  /**
   * routes/designSystems.ts install, first half: what the copy holds. A look's tokens and words in the
   * person's language, or a project system's own; `versionText` is what the record's version hashes.
   */
  dsCopy(input: { lang: string; look?: string; fromIndex?: string | null; fromTokens?: string | null }) {
    const builtin = input.look !== undefined ? lookOf(String(input.look)) : undefined;
    if (input.look !== undefined && !builtin) return { error: 'badLook' };
    const index = builtin
      ? { title: tr(input.lang, (l) => l.ds.look as Record<string, string>, builtin.id) ?? builtin.id, namespace: `look-${builtin.id}` }
      : parseDsIndex(input.fromIndex ?? undefined);
    const content = builtin ? lookTokens(builtin, index.title) : input.fromTokens;
    if (content === null || content === undefined) return { error: 'noTokens' };
    const readme = builtin ? tr(input.lang, (l) => l.starter.lookDescription as Record<string, string>, builtin.id, { title: index.title }) : undefined;
    const resolved = resolveTokens(content);
    return {
      title: index.title,
      folder: dsFolderOf(index.namespace),
      content,
      readme: readme ?? null,
      versionText: builtin ? lookTokens(builtin, 'builtin') : content,
      artifact: builtin ? `builtin:${builtin.id}` : null,
      fonts: builtin ? [] : resolved.fonts.map((f) => f.file),
    };
  },
  /** install, second half: the index with the record (and a deck's faces), and a deck's starter cover painted from the system. */
  dsRecord(input: { kind: string; index: string | null; record: DsRecord; tokens: string; copied: string[]; cover: string | null }) {
    const resolved = resolveTokens(input.tokens);
    const folder = input.record.namespace;
    const index = editIndex(input.index, (json) => {
      const list = (Array.isArray(json.designSystems) ? json.designSystems : []) as DsRecord[];
      const at = list.findIndex((r) => r && r.namespace === folder);
      if (at >= 0) list[at] = input.record;
      else list.push(input.record);
      json.designSystems = list;
      if (input.kind === 'slides') syncFaces(json, folder, resolved.fonts, resolved.hosted, input.copied);
    });
    if (index === null) return { error: 'invalidJson' };
    let cover: { path: string; content: string } | null = null;
    if (input.kind === 'slides') {
      const deck = parseDeck(index);
      const id = deck.cover ?? deck.order[0];
      if (id && isStarterCover(input.cover ?? undefined, deck)) {
        const glance = dsGlance(resolved);
        const paint = { background: glance.paper ?? glance.surface, color: glance.ink, family: glance.headingFont ?? glance.bodyFont };
        if (paint.background && paint.color) cover = { path: slideFile(id), content: newSlideSource(id, { title: deck.title, body: '', size: deckSize(deck), titleSize: 112, paint }) };
      }
    }
    return { index, cover };
  },
  /** The deck's cover slide file, which `dsRecord` may repaint. */
  deckCover(input: { index: string | null }) {
    const deck = parseDeck(input.index ?? '{}');
    const id = deck.cover ?? deck.order[0];
    return id ? slideFile(id) : null;
  },
  /** The records an index keeps (installedRecords). */
  dsRecords(input: { index: string | null }) {
    try {
      const list = (JSON.parse(input.index ?? '{}').designSystems ?? []) as unknown;
      return (Array.isArray(list) ? list : []).filter(
        (r): r is DsRecord => !!r && typeof r === 'object' && typeof (r as DsRecord).namespace === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test((r as DsRecord).namespace),
      );
    } catch {
      return [];
    }
  },
  /** A built-in look's tokens under a copy's own title (dsSourceOf), or null for an unknown look. */
  lookSource(input: { id: string; title: string }) {
    const look = lookOf(input.id);
    return look ? { content: lookTokens(look, input.title), id: look.id } : null;
  },
  /** A system's title from its index (parseDsIndex). */
  dsTitle(input: { index: string | null }) {
    return parseDsIndex(input.index ?? undefined).title;
  },
  /** uninstall: the index without the record (and a doc wearing it back to its own look). */
  dsRemove(input: { kind: string; index: string | null; folder: string }) {
    return editIndex(input.index, (json) => {
      const wearing = (json.theme as { system?: string } | undefined)?.system === input.folder;
      if (wearing && input.kind === 'docs') delete json.theme;
      json.designSystems = ((Array.isArray(json.designSystems) ? json.designSystems : []) as DsRecord[]).filter((r) => r?.namespace !== input.folder);
    });
  },
};
(globalThis as unknown as { TD: typeof TD }).TD = TD;
