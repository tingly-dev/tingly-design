import { editorQuery } from '../../sdk/runtime';
import { editability } from '../../editability';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  DS_INDEX,
  DS_TOKENS,
  compileTokensCss,
  dsEditing,
  editTokensJson,
  faceMarkup,
  parseDsIndex,
  resolveTokens,
  stringifyDsIndex,
  type DeckFace,
  type DeckJson,
  type DsEditing,
  type DsIndex,
  type DsTokens,
  canChange,
  type Editability,
} from '@dc/core';
import { api, canCallApi } from '../../api';
import { display, recordChange, toast, useStore } from '../../store';
import { edit, editParsed } from '../../editEngine';
import { SERVER } from '../../base';
import { filesOf, type ImportTarget } from '../ImportHere';
import { t } from '../../i18n';
import { framePreview, type PreviewDocOptions } from './previewDoc';
import { setAssetsChanged } from '../../fileEvents';

/**
 * Design-system helpers: tokens as the page reads them, edits of tokens.json
 * and the index as ordinary queued edits (so conflicts replay and undo works),
 * the project's binary assets, and the markup a component preview runs in.
 */

// store.ts tells registered handlers when a file changes; it no longer imports this module.
setAssetsChanged(assetsChanged);

const get = useStore.getState;

let tokensCache: { text: string | undefined; t: DsTokens } = { text: undefined, t: resolveTokens('') };
export function tokensOf(text: string | undefined): DsTokens {
  if (text !== tokensCache.text) tokensCache = { text, t: resolveTokens(text ?? '') };
  return tokensCache.t;
}

export function useTokens(): DsTokens {
  return useStore((s) => tokensOf(display(s, DS_TOKENS)));
}

let indexCache: { text: string | undefined; d: DsIndex } = { text: undefined, d: parseDsIndex(undefined) };
export function useDsIndex(): DsIndex {
  return useStore((s) => {
    const text = display(s, DS_INDEX);
    if (text !== indexCache.text) indexCache = { text, d: parseDsIndex(text) };
    return indexCache.d;
  });
}

/**
 * Why the open system is not edited here (its index's `editing`, `.design/design-system-editing.md`), or
 * undefined. A locked system is read like any other; every edit below refuses it with a toast, and the
 * page shows the banner that says why and how to edit it after all (`unlockDs`).
 */
export function dsLock(s: ReturnType<typeof get> = get()): DsEditing | undefined {
  return dsEditing(parseDsIndex(display(s, DS_INDEX)));
}

export function useDsLock(): DsEditing | undefined {
  return useStore((s) => dsLock(s));
}

/** The open system's editability: `read` while it is locked, else the window's own. */
export function useDsEditability(): Editability {
  const lock = useDsLock();
  return editability({ lock });
}

/** False, with a toast that says why, when the open system is locked. */
export function canEditDs(): boolean {
  const lock = dsLock();
  const ok = canChange(editability({ lock }));
  if (!ok && lock) toast(t(`ds.locked.refused.${lock}`), 'info');
  return ok;
}

/** Take the lock off: the index loses `editing`, every other key kept; one ordinary edit, so ⌘Z puts it back. */
export function unlockDs(): boolean {
  return editDsIndex((d) => void delete d.editing, 'editing allowed', { unlock: true });
}

/** Change tokens.json as data; the server rebuilds tokens.css from it. */
export function editTokens(fn: (json: Record<string, unknown>) => void, summary: string): boolean {
  if (!canEditDs()) return false;
  const done = edit(DS_TOKENS, (src) => editTokensJson(src, fn), { actor: 'human', summary });
  // nothing to follow the tokens yet in a system without components: Claude is told, but nothing is offered
  if (done) recordChange({ type: 'tokens', edits: [summary] }, Object.keys(useStore.getState().files).some((f) => /^components\/[^/]+\.html$/.test(f)));
  return done;
}

export function editDsIndex(fn: (d: DsIndex) => void, summary: string, opts: { unlock?: boolean } = {}): boolean {
  if (!opts.unlock && !canEditDs()) return false;
  return editParsed(
    DS_INDEX,
    (src) => structuredClone(parseDsIndex(src)),
    stringifyDsIndex,
    (d) => {
      fn(d);
      d.lastChange = { by: 'tingly-design', at: new Date().toISOString(), via: 'page', note: summary.slice(0, 280) };
    },
    { actor: 'human', summary },
  );
}

/** The list a token family keeps (creating it when absent). */
export function familyList(json: Record<string, unknown>, key: string): Record<string, unknown>[] {
  if (key === 'color') {
    const c = (json.color ??= { themes: [{ id: 'light', name: 'Light' }], tokens: [] }) as { tokens?: unknown };
    if (!Array.isArray(c.tokens)) c.tokens = [];
    return c.tokens as Record<string, unknown>[];
  }
  const f = (json[key] ??= { tokens: [] }) as { tokens?: unknown };
  if (!Array.isArray(f.tokens)) f.tokens = [];
  return f.tokens as Record<string, unknown>[];
}

// ------------------------------------------------------------------ assets

export interface AssetFile {
  path: string;
  size: number;
}

let assetsVersion = 0;
const assetListeners = new Set<() => void>();
/** Something added or removed images or fonts (an upload here, or the server said so). */
export function assetsChanged(): void {
  assetsVersion++;
  assetListeners.forEach((f) => f());
}

export function useAssets(): AssetFile[] {
  const project = useStore((s) => s.project);
  const [list, setList] = useState<AssetFile[]>([]);
  const [v, setV] = useState(assetsVersion);
  useEffect(() => {
    const f = () => setV(assetsVersion);
    assetListeners.add(f);
    return () => void assetListeners.delete(f);
  }, []);
  useEffect(() => {
    if (!project || !canCallApi('assets')) return;
    api.assets(project).then(setList, (e) => toast(e.message, 'error'));
  }, [project, v]);
  return list;
}

export async function uploadTo(dir: string, files: FileList | File[]): Promise<string[]> {
  const project = get().project;
  if (!project || !canEditDs()) return [];
  if (!canCallApi('upload')) throw new Error(t('ds.assets.unavailable'));
  const out: string[] = [];
  for (const f of Array.from(files)) {
    try {
      out.push((await api.upload(project, f, dir)).path);
    } catch (e) {
      toast(t('ds.import.uploadFailed', { name: f.name, error: (e as Error).message }), 'error');
    }
  }
  assetsChanged();
  return out;
}

export function rawUrl(path: string): string {
  return api.rawUrl(get().project ?? '', path);
}

export const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;
export const FONT_RE = /\.(woff2?|ttf|otf|ttc)$/i;

// ---------------------------------------------------------------- markdown

/** Markdown written by people: rendered, then sanitized (no scripts, handlers or frames). */
export function markdown(md: string): string {
  const html = marked.parse(md, { async: false, gfm: true }) as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input'] });
}

// ----------------------------------------------------------------- preview

/** A component preview of the open system (see `framePreview`). */
export function previewDoc(opts: Omit<PreviewDocOptions, 'raw'>): string {
  return framePreview({ ...opts, raw: api.rawBase(get().project ?? '') });
}

// --------------------------------------------------------------- consumers

export interface Installed {
  record: { title: string; namespace: string; artifact: string; version: string | null; copiedAt: string };
  tokens: DsTokens;
}

let installedCache: { key: string; list: Installed[] } = { key: '', list: [] };
/** The design systems installed into this canvas, deck or doc, with their copied tokens. */
const NONE: Installed[] = [];
const INDEX: Record<string, string> = { design: 'canvas.json', slides: 'deck.json', docs: 'doc.json' };
export function installedOf(s: ReturnType<typeof get>): Installed[] {
  const index = s.kind ? INDEX[s.kind] : undefined;
  if (!index) return NONE;
  const indexText = display(s, index);
  let records: Installed['record'][] = [];
  try {
    const raw = indexText ? JSON.parse(indexText).designSystems : [];
    records = Array.isArray(raw) ? raw.filter((r) => r && typeof r.namespace === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(r.namespace)) : [];
  } catch {
    records = [];
  }
  const texts = records.map((r) => display(s, `ds/${r.namespace}/tokens.json`) ?? '');
  if (!records.length) return NONE;
  const key = JSON.stringify(records) + '\0' + texts.join('\0');
  if (key !== installedCache.key) {
    installedCache = { key, list: records.map((record, i) => ({ record, tokens: resolveTokens(texts[i]) })) };
  }
  return installedCache.list;
}

export function useInstalled(): Installed[] {
  return useStore((s) => installedOf(s));
}

/**
 * The font faces of every installed system, as markup a canvas artboard frame loads
 * (`.design/design-system-unified.md`): the same `@font-face` / Google Fonts links a deck uses,
 * with their files under `ds/<namespace>/`. A canvas has no `tokens.css`; this is its one way to
 * draw a design system's type, and it follows every theme switch the files already carry.
 */
export function installedFaces(installed: Installed[], base: string): string {
  const faces: Record<string, DeckFace> = {};
  for (const { record, tokens } of installed) {
    for (const f of tokens.fonts) faces[`${record.namespace}/${f.file}`] = { family: f.family, src: `ds/${record.namespace}/${f.file}` };
    tokens.hosted.forEach((h, i) => (faces[`${record.namespace}/hosted-${i}`] = { family: h.family, href: h.href }));
  }
  return faceMarkup({ faces } as DeckJson, base);
}

/** Font files into fonts/, each registered in tokens.json with a family and weight read from its name. */
export type TypeJson = { fonts?: unknown[]; families?: Record<string, string>; groups?: { name: string; family?: string; styles: unknown[] }[] };

/** tokens.json's type section, created with every list it holds if it is missing. */
export function typeOf(json: Record<string, unknown>): TypeJson {
  const ty = (json.type ??= { fonts: [], families: {}, groups: [] }) as TypeJson;
  ty.fonts ??= [];
  ty.families ??= {};
  ty.groups ??= [];
  return ty;
}

export async function addFonts(files: FileList | File[]): Promise<string[]> {
  const paths = await uploadTo('fonts', files);
  if (paths.length)
    editTokens((json) => {
      const ty = typeOf(json);
      for (const p of paths) {
        const stem = p.replace(/^fonts\//, '').replace(/\.[^.]+$/, '');
        const family = stem.replace(/[-_](regular|bold|medium|light|semibold|black|italic|\d+)$/i, '').replace(/[-_]+/g, ' ');
        const weight = /bold/i.test(stem) ? '700' : /semibold/i.test(stem) ? '600' : /medium/i.test(stem) ? '500' : /light/i.test(stem) ? '300' : '400';
        ty.fonts!.push({ family, file: p, weight });
      }
    }, 'fonts added');
  return paths;
}

/**
 * What a design system takes: font files become its fonts (registered in
 * tokens.json, as the 字体 view's upload does), pictures and SVGs its assets
 * (assets/Other, as the 素材 view's drop zone does). These are the system's
 * own files, not material kept for reference, so they go where the system
 * keeps them rather than to uploads/.
 */
export const dsImport: ImportTarget = {
  accepts: ['font', 'image', 'drawing'],
  get what() {
    return t('ds.import.what');
  },
  run: async (picked) => {
    const asFile = (f: { path: string; type: string; bytes: Uint8Array }) => new File([f.bytes as Uint8Array<ArrayBuffer>], f.path.split('/').pop()!, { type: f.type });
    const fonts = await addFonts(filesOf(picked, 'font').map(asFile));
    const pics = await uploadTo('assets/Other', filesOf(picked, 'image', 'drawing').map(asFile));
    if (!fonts.length && !pics.length) throw new Error(t('ds.import.noneAdded'));
    const f = fonts.length ? t('ds.import.fonts', { count: fonts.length }) : '';
    const a = pics.length ? t('ds.import.assets', { count: pics.length }) : '';
    return f && a ? t('ds.import.addedBoth', { fonts: f, assets: a }) : t('ds.import.addedOne', { what: f || a });
  },
};

/**
 * The pages of a design system, in the original type's order (Overview, Colors, Typography,
 * Spacing, Corner radius, Shadows, a page per further token family, Components, Assets, Files)
 * plus our Doc and Issues. A further family is `f:<key>` (`f:opacity`).
 */
export const DS_VIEW_IDS = ['overview', 'colors', 'type', 'spacing', 'radius', 'shadow', 'doc', 'components', 'assets', 'files', 'issues'] as const;
export type DsViewId = (typeof DS_VIEW_IDS)[number] | `f:${string}`;

/** A page id from an address, the command line or search: the old `space` (spacing, radius and shadows on one page) is `spacing`. */
export function dsViewId(v: string | null | undefined): DsViewId | undefined {
  if (v === 'space') return 'spacing';
  if (v && /^f:[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(v)) return v as DsViewId;
  return (DS_VIEW_IDS as readonly string[]).includes(v ?? '') ? (v as DsViewId) : undefined;
}

/** Which page of the design system is showing (`?v=` in the address); the nav and `showView` both set it. */
export const useDsView = create<{ view: DsViewId }>(() => ({ view: dsViewFromUrl() }));

/** The page the address names, or the overview; read again each time a design system opens. */
export function dsViewFromUrl(): DsViewId {
  const v = editorQuery().get('v');
  return dsViewId(v) ?? 'overview';
}
