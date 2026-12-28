// The pure core functions the Go backend runs in Goja, so a Go answer is Node's answer.
// Bundled into go/core.js by go/script/core.mjs; each entry takes and returns JSON-able values.
import { bindSql, cleanParams, fillArgs, isDatabasePath } from '../../packages/core/src/dash';
import { boardDeps, importedBoardDir, timeSpec } from '../../packages/core/src/boardEmbed';
import { dropLinked, linkModes, linkedPagesOf, linkedStem, newLinkId, pageDeps, pagesOf, putLinked, type LinkSource, type LinkedPage, type SourcePage } from '../../packages/core/src/linkedPage';
import { parseDc } from '../../packages/core/src/parse';
import { parseMotion } from '../../packages/core/src/motion';
import { DASH_BUNDLE_VERSION, DASH_VIEW, failedDataset, fitBundle, loaderIds, queryDataset, readyState, stringifyBundle, type DashBundle, type FrozenDataset } from '../../packages/core/src/dashBundle';
import { DASH_INDEX, datasetIdOf, fillArgs as fillDashArgs, formatOf, parseDash, parseDataFile, parseDataset, type FileSource, type QuerySource } from '../../packages/core/src/dash';
import { outlineProject } from '../../packages/core/src/project';
import type { ProjectKind } from '../../packages/core/src/kinds';
import { pruneVersions, sameFiles, versionDiff, type VersionFiles, type VersionMeta } from '../../packages/core/src/versions';

import { deckSize, isStarterCover, newSlideSource, parseDeck, slideFile } from '../../packages/core/src/deck';
import { dsFolderOf, dsGlance, parseDsIndex, resolveTokens, type DsRecord } from '../../packages/core/src/designSystem';
import { lookOf, lookTokens } from '../../packages/core/src/looks';
import { templateFiles, templateOf } from '../../packages/core/src/templates';
import enTemplates from '../../packages/i18n/src/locales/en/templates';
import zhTemplates from '../../packages/i18n/src/locales/zh/templates';
import { convertDeckToMotion, type ConvertNote, type ConvertReport } from '../../packages/core/src/deckToMotion';
import { deckOrder } from '../../packages/core/src/deck';
import { formatTime } from '../../packages/core/src/motion';
import enSlides from '../../packages/i18n/src/locales/en/slides';
import zhSlides from '../../packages/i18n/src/locales/zh/slides';
import { toClaudeDesign, hasClaudeDesign, type ClaudeDesignKind } from '../../packages/core/src/claudeDesign';
import enDs from '../../packages/i18n/src/locales/en/ds';
import zhDs from '../../packages/i18n/src/locales/zh/ds';
import { DS_INDEX, DS_README, DS_TOKENS, DS_TOKENS_CSS, compileTokensCss } from '../../packages/core/src/designSystem';
import { dsGenerated, dsGeneratedReads, isDsSource, withConsumingGuide } from '../../packages/core/src/dsGenerated';
import { agentBrief, agentSkillName, referenceBrief, replyLanguageLine, type AgentAsk, type BriefReference } from '../../packages/core/src/agentBrief';
import { AgentSession, type AgentSessionConfig, type AgentSessionInput } from '../../packages/core/src/agentSession';
import { acquireLease, leaseTtl, liveLeases, nextLeaseExpiry, releaseLease, renewLease, type AgentLeases } from '../../packages/core/src/agentLease';
import { parseConversation, sessionFor } from '../../packages/core/src/conversation';
import { compactTranscript, parseTranscript, trimTurn } from '../../packages/core/src/transcript';
import { modelLanguageName, type Language } from '../../packages/i18n/src/languages';
import enPrompt from '../../packages/i18n/src/locales/en/prompt';
import zhPrompt from '../../packages/i18n/src/locales/zh/prompt';
import enStarter from '../../packages/i18n/src/locales/en/starter';
import zhStarter from '../../packages/i18n/src/locales/zh/starter';
import { cleanPointerRequest } from '../../packages/core/src/pointer';
import { GIT_LOCAL, projectRepo, type GitFound } from '../../packages/core/src/projectRepo';
import enErrors from '../../packages/i18n/src/locales/en/errors';
import zhErrors from '../../packages/i18n/src/locales/zh/errors';

/**
 * A Go run's boundary folders: the project to change, the skills to read and never change. `real` holds
 * the two folders with links resolved (project, skills; Go's EvalSymlinks), since Claude Code matches
 * rules against resolved paths.
 */
function goScope(dir: string, skills: string, real: string[]) {
  const [rdir, rskills] = real;
  const also = (a: string, b?: string) => (b && b !== a ? [a, b] : [a]);
  return { writeDirs: also(dir, rdir).slice(1), readDirs: also(skills, rskills), denyDirs: also(skills, rskills) };
}

// the locale areas the Go backend speaks (ds.look.<id> titles, starter.lookDescription.<id>, errors.<key> for a commit's answer), zh falling back to en as i18next does
const LOCALE = { en: { ds: enDs, starter: enStarter, errors: enErrors }, zh: { ds: zhDs, starter: zhStarter, errors: zhErrors } };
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

/** A nested key of one locale area, `{{name}}` filled, zh falling back to en (i18next's defaults here). */
function lookup(table: unknown, key: string): string | undefined {
  let at: unknown = table;
  for (const part of key.split('.')) at = at && typeof at === 'object' && Object.hasOwn(at, part) ? (at as Record<string, unknown>)[part] : undefined;
  return typeof at === 'string' ? at : undefined;
}
function templateText(lang: string) {
  return (key: string, params: Record<string, unknown> = {}) => {
    const rest = key.replace(/^templates\./, '');
    const text = lookup(lang === 'zh' ? zhTemplates : enTemplates, rest) ?? lookup(enTemplates, rest) ?? key;
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (params[k] === undefined ? '' : String(params[k])));
  };
}

function areaText(en: unknown, zh: unknown, prefix: string, lang: string) {
  return (key: string, params: Record<string, unknown> = {}) => {
    const rest = key.startsWith(prefix + '.') ? key.slice(prefix.length + 1) : key;
    const text = lookup(lang === 'zh' ? zh : en, rest) ?? lookup(en, rest) ?? key;
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => (params[k] === undefined ? '' : String(params[k])));
  };
}

// routes/deckMotion.ts, word for word: the report kept in a deck's new motion piece
type T = (key: string, params?: Record<string, unknown>) => string;
function duration(ms: number): string {
  if (ms < 60_000) return formatTime(ms);
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}
function noteText(t: T, n: ConvertNote): string {
  const v = { slide: n.slide ?? '', detail: n.detail ?? '' };
  switch (n.code) {
    case 'magic':
      return t('slides.convert.report.noteMagic', v);
    case 'unknownTransition':
      return t('slides.convert.report.noteUnknownTransition', v);
    case 'externalImage':
      return t('slides.convert.report.noteExternalImage', v);
    case 'renamed':
      return t('slides.convert.report.noteRenamed', v);
    case 'embeddedSeek':
      return t('slides.convert.report.noteEmbeddedSeek', v);
    case 'missingAsset':
      return t('slides.convert.report.noteMissingAsset', v);
    case 'unreadable':
      return t('slides.convert.report.noteUnreadable', v);
  }
}
function renderReport(t: T, report: ConvertReport, extras: ConvertNote[]): string {
  const notes = [...report.notes, ...extras];
  const lines: string[] = [];
  lines.push(`# ${t('slides.convert.report.title')}`, '');
  lines.push(t('slides.convert.report.from', { deck: report.deckTitle, size: `${report.size[0]}×${report.size[1]}` }), '');
  lines.push(t('slides.convert.report.totals', { count: report.scenes.length, duration: duration(report.durationMs) }), '');
  lines.push(`## ${t('slides.convert.report.scenes')}`, '');
  lines.push(t('slides.convert.report.sceneHeader'));
  report.scenes.forEach((s, i) => {
    const builds = s.builds.length
      ? s.builds.map((b) => t(b.auto ? 'slides.convert.report.buildAuto' : 'slides.convert.report.buildItem', { time: formatTime(b.startMs), preset: b.preset })).join('; ')
      : t('slides.convert.report.noBuilds');
    lines.push(`| ${i + 1} | ${s.slide} | ${s.id} | ${duration(s.durationMs)} | ${s.transition} | ${builds} |`);
  });
  lines.push('');
  if (report.skipped.length) {
    lines.push(`## ${t('slides.convert.report.skipped')}`, '');
    for (const s of report.skipped) lines.push(`- ${t(s.code === 'hidden' ? 'slides.convert.report.skipHidden' : 'slides.convert.report.skipEmpty', { slide: s.slide })}`);
    lines.push('');
  }
  if (notes.length) {
    lines.push(`## ${t('slides.convert.report.notes')}`, '');
    for (const n of notes) lines.push(`- ${noteText(t, n)}`);
    lines.push('');
  }
  if (report.assets.length) {
    lines.push(`## ${t('slides.convert.report.assets')}`, '');
    for (const a of report.assets) lines.push(`- \`${a}\``);
    lines.push('');
  }
  if (!report.skipped.length && !notes.length) lines.push(t('slides.convert.report.nothing'), '');
  return lines.join('\n');
}

// a binary file crosses into Goja as this tag and its bytes stay in Go
const BIN = '\u0000TDBIN:';

const TD = {
  /** routes/shared.ts afterDsChange: whether a change to this path rebuilds a design system's generated files. */
  dsSource(input: { path: string }) {
    return input.path === DS_TOKENS || isDsSource(input.path);
  },
  /**
   * store/dsAssets.ts regenOnce, first half: the project's files in Node's listing order (listProjectEntries)
   * and the ones whose text the generated files are built from, beside the index, tokens and README.
   */
  dsRegenReads(input: { files: string[] }) {
    const files = [...input.files].sort((a, b) => a.localeCompare(b));
    return { files, reads: [DS_INDEX, DS_TOKENS, DS_README, ...dsGeneratedReads(files)] };
  },
  /**
   * regenOnce, second half: every generated file in the order Node writes it (tokens.css, manifest.json
   * and the api/ cards), the api/ cards whose thing is gone, and the README with its appendix (null: none).
   */
  dsRegen(input: { files: string[]; text: Record<string, string | null> }) {
    const text: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(input.text)) if (v !== null) text[k] = v;
    const indexText = text[DS_INDEX];
    if (indexText === undefined) return { write: [], remove: [], readme: null };
    const index = parseDsIndex(indexText);
    const t = text[DS_TOKENS] !== undefined ? resolveTokens(text[DS_TOKENS]!) : undefined;
    const write: { path: string; content: string }[] = [];
    if (t) write.push({ path: DS_TOKENS_CSS, content: compileTokensCss(t, { title: index.title || t.name }) });
    const reads: Record<string, string | undefined> = {};
    for (const f of dsGeneratedReads(input.files)) reads[f] = text[f];
    const gen = dsGenerated({ index, tokens: t, text: reads, files: input.files });
    for (const [path, content] of Object.entries(gen.files)) write.push({ path, content });
    const remove = input.files.filter((f) => /^api\/.*\.md$/.test(f) && !(f in gen.files));
    const readme = text[DS_README];
    return { write, remove, readme: readme === undefined ? null : withConsumingGuide(readme, gen.guide) };
  },
  /** archive.ts packClaudeDesign: the project in the original type's layout. Text files as text, others as tags Go fills back in. */
  claudeDesign(input: { kind: string; title: string; files: Record<string, { text?: string; bin?: true }>; queries: Record<string, { columns: string[]; rows: Record<string, unknown>[] }> }) {
    if (!hasClaudeDesign(input.kind as never)) return { error: 'noClaudeDesign' };
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const project: Record<string, Uint8Array> = {};
    for (const [rel, f] of Object.entries(input.files)) project[rel] = enc.encode(f.bin ? BIN + rel : (f.text ?? ''));
    const pkg = toClaudeDesign(input.kind as ClaudeDesignKind, project, input.title, input.queries);
    const files: Record<string, { text?: string; bin?: string }> = {};
    for (const [path, d] of Object.entries(pkg.files)) {
      const s = dec.decode(d);
      files[path] = s.startsWith(BIN) ? { bin: s.slice(BIN.length) } : { text: s };
    }
    return { files, notes: pkg.notes };
  },
  /** The deck's slide order (deckOrder over the slide files present). */
  deckOrder(input: { deck: string; files: string[] }) {
    return deckOrder(parseDeck(input.deck), input.files);
  },
  /** routes/deckMotion.ts: a deck as a new motion piece — its motion.json, scenes and the files to copy. */
  convertMotion(input: { deck: string; slides: { id: string; source: string }[]; lang: string }) {
    const t = areaText(enSlides, zhSlides, 'slides', input.lang);
    const deck = parseDeck(input.deck);
    const result = convertDeckToMotion(deck, input.slides, { title: t('slides.convert.titleSuffix', { title: deck.title }) });
    return { motion: JSON.stringify(result.motion, null, 2) + '\n', scenes: result.scenes, report: result.report };
  },
  /** The CONVERSION.md report, with what could not be copied. */
  convertReport(input: { report: ConvertReport; extras: ConvertNote[]; lang: string }) {
    return renderReport(areaText(enSlides, zhSlides, 'slides', input.lang), input.report, input.extras);
  },
  /** store/create.ts writeTemplateFiles: a starter template's files, or why not (badTemplate, templateKind). */
  templateFiles(input: { id: string; kind: string; title: string; lang: string }) {
    const def = templateOf(input.id);
    if (!def) return { error: 'badTemplate' };
    if (def.kind !== input.kind) return { error: 'templateKind' };
    return { files: templateFiles(input.id, { title: input.title, lang: input.lang === 'zh' ? 'zh' : 'en', t: templateText(input.lang) }) };
  },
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
  // ---- linked pages (apps/server/src/routes/linkPage.ts, linkedPage.ts, linkedCopy.ts)
  /** sourcesFor: the projects whose pages a project of `targetKind` can take, with their pages (no folder groups in Go). */
  linkSources(input: { targetKind: ProjectKind; projects: { name: string; title: string; kind: ProjectKind; files: Record<string, string> }[] }) {
    const out: LinkSource[] = [];
    for (const c of input.projects) {
      const modes = linkModes(c.kind, input.targetKind);
      if (!modes.length) continue;
      let pages: (SourcePage & { moving?: boolean })[];
      try {
        pages = pagesOf(c.kind, c.files).map((p): SourcePage & { moving?: boolean } => {
          if (c.kind !== 'design') return p;
          const moving = !!timeSpec(parseDc(c.files[p.page] ?? '').props);
          return moving ? { ...p, moving } : p;
        });
      } catch {
        continue;
      }
      if (c.kind === 'design') pages.sort((a, b) => Number(!!b.moving) - Number(!!a.moving));
      if (!pages.length) continue;
      out.push({ name: c.name, title: c.title, kind: c.kind, modes, pages });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  },
  /** One page of a project (pagesOf), or null; with the size a live copy is shown at and the export job that draws it. */
  linkPage(input: { kind: ProjectKind; into: ProjectKind; page: string; files: Record<string, string> }) {
    const found = pagesOf(input.kind, input.files).find((x) => x.page === input.page);
    if (!found) return null;
    const item = input.kind === 'motion' ? (parseMotion(input.files['motion.json']).cover ? 'cover' : 'frame') : 'png';
    const pick = input.kind === 'design' || input.kind === 'slides' || input.kind === 'docs' ? input.page : '';
    return { page: found.page, title: found.title, liveSize: input.kind === 'design' ? (found.size ?? [1280, 720]) : DASH_VIEW, modes: linkModes(input.kind, input.into), pick, item };
  },
  linkModes(input: { from: ProjectKind; into: ProjectKind }) {
    return linkModes(input.from, input.into);
  },
  pageDeps(input: { kind: ProjectKind; page: string; files: Record<string, string> }) {
    return pageDeps(input.kind, input.page, input.files);
  },
  /** The records an index keeps (linkedPagesOf), none when it is not JSON. */
  linkRecords(input: { index: string | null }) {
    try {
      return linkedPagesOf(input.index ? JSON.parse(input.index) : undefined);
    } catch {
      return [];
    }
  },
  /** editIndex with putLinked or dropLinked: the index as it is written back, or null when it is not JSON. */
  linkPut(input: { index: string | null; record: LinkedPage }) {
    return editIndex(input.index, (json) => void (json.imports = putLinked(json.imports, input.record)));
  },
  linkDrop(input: { index: string | null; path: string }) {
    return editIndex(input.index, (json) => void (json.imports = dropLinked(json.imports, input.path)));
  },
  /** The names a new copy takes: a fresh folder id not among `taken`, the page's file stem, an artboard copy's folder. */
  linkNames(input: { taken: string[]; stem: string; from: string; board: string }) {
    return { id: newLinkId(input.taken), stem: linkedStem(input.stem), boardDir: input.board ? importedBoardDir(input.from, input.board) : '' };
  },
  boardDeps(input: { source: string; file: string }) {
    return boardDeps(input.source, input.file);
  },
  /** freezeDashboard, first half: what each dataset needs read (a file of the project, a query through a connector), or why it cannot be. */
  freezeNeeds(input: { files: Record<string, string> }) {
    const dash = parseDash(input.files[DASH_INDEX]);
    const needs: Record<string, { file?: string; format?: string; connector?: string; tool?: string; args?: Record<string, unknown>; error?: string }> = {};
    for (const f of Object.keys(input.files)) {
      const id = datasetIdOf(f);
      if (!id) continue;
      const { dataset, error } = parseDataset(input.files[f]);
      if (!dataset || error) {
        needs[id] = { error: error ?? 'unreadable' };
        continue;
      }
      if (dataset.source.kind === 'file') {
        const src = dataset.source as FileSource;
        needs[id] = { file: src.url.replace(/^\.?\//, ''), format: formatOf(src) };
      } else {
        const q = dataset.source as QuerySource;
        needs[id] = { connector: q.connector, tool: q.tool, args: fillDashArgs(q.args, dash.params) };
      }
    }
    return { needs, params: dash.params };
  },
  /** freezeDashboard, second half: the bundle from what was read, kept under its size; `cut` the datasets that lost rows. */
  freezeBundle(input: { files: Record<string, string>; got: Record<string, { text?: string; format?: 'csv' | 'tsv' | 'json'; answer?: unknown; args?: Record<string, unknown>; error?: string; status?: 'error' | 'connect' | 'missing' }>; now: number }) {
    const dash = parseDash(input.files[DASH_INDEX]);
    const page: Record<string, string> = {};
    for (const [f, content] of Object.entries(input.files)) if (f.startsWith('files/')) page[f.slice(6)] = content;
    const loaders = loaderIds(page);
    const datasets: Record<string, FrozenDataset> = {};
    const failed: Record<string, string> = {};
    for (const [id, g] of Object.entries(input.got)) {
      if (g.error !== undefined) {
        datasets[id] = failedDataset(g.error, g.status ?? 'error');
        failed[id] = g.error;
      } else if (g.text !== undefined) {
        const { table, value } = parseDataFile(g.text, g.format ?? 'json');
        datasets[id] = { state: readyState(table, value, input.now) };
      } else datasets[id] = queryDataset(g.answer, g.args ?? {}, input.now, loaders.dynamic || loaders.ids.includes(id));
    }
    const bundle: DashBundle = { v: DASH_BUNDLE_VERSION, title: dash.title, files: page, datasets, params: dash.params, theme: 'light', frozenAt: new Date(input.now).toISOString(), ...(Object.keys(failed).length ? { failed } : {}) };
    const cut = fitBundle(bundle);
    return { text: stringifyBundle(bundle), cut };
  },
  // --- the built-in agent (.design/agent-host-integration.md): core's brief and session, so a Go run is a Node run ---

  /** The words and tools of a Go run: no command line, image generation or scripts. `skillFile` names the kind's skill as @@SKILL@@. */
  agentBrief(input: { kind: ProjectKind; project: string; dir: string; lang: Language; ask: AgentAsk; skillFile: string; real?: string[]; refs?: BriefReference[] }) {
    const { kind } = input;
    // the skills folder is read-only: the run changes only the project folder (.design/agent-scope.md)
    const skills = input.skillFile.replace(/[\\/]@@SKILL@@[\\/]SKILL\.md$/, '');
    const scope = goScope(input.dir, skills, input.real ?? []);
    // the projects it may consult, read and never changed (folders already real: Go resolves them)
    const refs = referenceBrief(input.dir, input.refs ?? []);
    return agentBrief({ kind, project: input.project, dir: input.dir, absProject: input.dir, skillFile: input.skillFile.replace('@@SKILL@@', agentSkillName(kind)), ask: input.ask, replyLanguage: replyLanguageLine(modelLanguageName(input.lang)), kindTools: false, newProject: false, images: false, cli: null, notes: [refs.note], writeDirs: scope.writeDirs, readDirs: [...scope.readDirs, ...refs.dirs], denyDirs: [...scope.denyDirs, ...refs.closed] });
  },
  /** A turn's session, kept in the VM for the whole turn; each step returns its effects as JSON. */
  agentSession(cfg: AgentSessionConfig) {
    const s = new AgentSession(cfg);
    return {
      step: (input: AgentSessionInput) => JSON.stringify(s.step(input)),
      record: () => JSON.stringify(trimTurn(s.turn)),
      count: () => s.interjectionCount,
      state: (ref: number) => s.interjectionState(ref),
      pending: (id: string) => s.isPending(id),
    };
  },
  /** A host's agent holding a project (core agentLease.ts): each takes the project's state and gives back the next, with the answer. */
  leaseAcquire(input: { state: AgentLeases | null; id: string; participant: { id?: unknown; name?: unknown } | null; ttlMs: number | null; now: number; busy: boolean }) {
    return acquireLease(input.state, { id: input.id, participant: input.participant, ttlMs: input.ttlMs === 0 ? 0 : leaseTtl(input.ttlMs ?? undefined), now: input.now, busy: input.busy });
  },
  leaseRenew(input: { state: AgentLeases | null; id: string; ttlMs: number | null; now: number }) {
    return renewLease(input.state, input.id, leaseTtl(input.ttlMs ?? undefined), input.now);
  },
  leaseRelease(input: { state: AgentLeases | null; id: string; now: number }) {
    return releaseLease(input.state, input.id, input.now);
  },
  /** The leases still held and when the next one runs out (null: none does). */
  leaseLive(input: { state: AgentLeases | null; now: number }) {
    return { state: { leases: liveLeases(input.state, input.now) }, next: nextLeaseExpiry(input.state, input.now) };
  },
  /** The announce route's body, checked (core pointer.ts): the pointer event to publish, or null. */
  cleanPointer(input: { body: unknown }) {
    return cleanPointerRequest(input.body);
  },
  /** The project's own repository or none (projectRepo): the rule Node's git.ts runs too. */
  projectRepo(input: { project: string; found: GitFound | null }) {
    return projectRepo(input.project, input.found);
  },
  /** What is never committed nor touched by a jump back (GIT_LOCAL). */
  gitLocal() {
    return GIT_LOCAL;
  },
  /** An error's words in the person's language (errors area), for answers Node words with trOf: a commit's. */
  errorText(input: { lang: string; key: string; vars?: Record<string, string> | null }) {
    return tr(input.lang, (l) => l.errors as Record<string, string>, input.key, input.vars ?? {}) ?? input.key;
  },
  /** What the transcript says of a turn the server lost with its process. */
  agentInterrupted(input: { lang: string }) {
    return (input.lang === 'zh' ? zhPrompt : enPrompt).run.interrupted;
  },
  parseTranscript(input: { text: string; limit: number }) {
    return parseTranscript(input.text, input.limit);
  },
  compactTranscript(input: { text: string; limit: number }) {
    return compactTranscript(parseTranscript(input.text, input.limit));
  },
  parseConversation(input: { text: string }) {
    return parseConversation(input.text);
  },
  /** The session a request continues ('' for a new one): `kept` is the conversation file's text. */
  sessionFor(input: { req: { resume?: unknown; fresh?: unknown }; kept: string }) {
    return sessionFor(input.req, parseConversation(input.kept)) ?? '';
  },
};
(globalThis as unknown as { TD: typeof TD }).TD = TD;
