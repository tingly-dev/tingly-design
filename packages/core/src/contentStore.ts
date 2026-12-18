/**
 * `content.json`: a work's copy, template values and embed values in one file, by stable key, with a
 * field per language (`.design/content-i18n.md` §13). Only a work that was adopted (on demand: the
 * person or Claude Code asked for it, or added a language) has one; a single-language work never
 * does and keeps its words and `data-props` where they are written.
 *
 * One rule reads a key: the language asked for, else the language-free `value`, else the source
 * language. Pages refer to keys (`data-t`, `data-t-<attr>`, `"key"` in `data-props`), never values.
 */
import { parseDc } from './parse';
import { editTag } from './tagEdit';

export const CONTENT_FILE = 'content.json';

/** One key: text by language (`"en": "Hi"`), a language-free `value`, or both (a language's field wins). */
export type ContentEntry = { value?: unknown } & Record<string, unknown>;

export interface ContentDoc {
  v: 1;
  /** the language the work is written in */
  source: string;
  /** the languages it has, the source first */
  locales: string[];
  /** a note per language for whoever translates (Claude Code reads it) */
  guide?: Record<string, string>;
  keys: Record<string, ContentEntry>;
  /** written by tools only: per language and key, what a translation was made from */
  state?: Record<string, Record<string, { from?: string; by?: string; ok?: boolean }>>;
}

const KEY_RE = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$/;
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** Is this a key a page may name: lowercase dot-separated words (`cover.title`, `pricing.plan-2.name`)? */
export function isContentKey(key: string): boolean {
  return KEY_RE.test(key);
}

/** The file as data; a missing or unreadable one is an empty store in English. */
export function parseContent(text: string | undefined): ContentDoc {
  let raw: Record<string, unknown> = {};
  try {
    const v = text ? JSON.parse(text) : {};
    if (v && typeof v === 'object' && !Array.isArray(v)) raw = v;
  } catch {
    raw = {};
  }
  const source = typeof raw.source === 'string' && LANG_RE.test(raw.source) ? raw.source : 'en';
  const locales = Array.isArray(raw.locales) ? raw.locales.filter((l): l is string => typeof l === 'string' && LANG_RE.test(l)) : [];
  const keys: Record<string, ContentEntry> = {};
  if (raw.keys && typeof raw.keys === 'object' && !Array.isArray(raw.keys))
    for (const [k, e] of Object.entries(raw.keys as Record<string, unknown>)) if (isContentKey(k) && e && typeof e === 'object' && !Array.isArray(e)) keys[k] = e as ContentEntry;
  const doc: ContentDoc = { v: 1, source, locales: [source, ...locales.filter((l) => l !== source)], keys };
  if (raw.guide && typeof raw.guide === 'object') doc.guide = raw.guide as Record<string, string>;
  if (raw.state && typeof raw.state === 'object') doc.state = raw.state as ContentDoc['state'];
  return doc;
}

/** The file as text: keys sorted, `value` then the languages in the work's order, one per line, so a diff names the key and language that changed. */
export function stringifyContent(doc: ContentDoc): string {
  const order = (e: ContentEntry): ContentEntry => {
    const out: ContentEntry = {};
    if ('value' in e) out.value = e.value;
    for (const l of doc.locales) if (l in e) out[l] = e[l];
    for (const k of Object.keys(e).sort()) if (!(k in out)) out[k] = e[k];
    return out;
  };
  const keys: Record<string, ContentEntry> = {};
  for (const k of Object.keys(doc.keys).sort()) keys[k] = order(doc.keys[k]);
  const out: Record<string, unknown> = { v: 1, source: doc.source, locales: doc.locales };
  if (doc.guide && Object.keys(doc.guide).length) out.guide = doc.guide;
  out.keys = keys;
  if (doc.state && Object.keys(doc.state).length) out.state = doc.state;
  return JSON.stringify(out, null, 2) + '\n';
}

/** A key's value in a language: that language's field, else `value`, else the source language's. */
export function resolveContentKey(doc: ContentDoc, key: string, lang?: string): unknown {
  const e = doc.keys[key];
  if (!e) return undefined;
  if (lang && lang in e) return e[lang];
  if ('value' in e) return e.value;
  return e[doc.source];
}

/** Every key's value in one language: what a page is drawn with. */
export function contentValues(doc: ContentDoc, lang?: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(doc.keys)) out[k] = resolveContentKey(doc, k, lang);
  return out;
}

/**
 * A page with its bound words written in, for readers that take plain HTML rather than the editor's
 * runtime (the motion player and its exports): each `data-t` element gets its key's text as its
 * content and each `data-t-<attr>` its attribute. A key with no value leaves the element as it is.
 */
export function fillContent(source: string, values: Record<string, unknown>): string {
  if (!source.includes('data-t')) return source;
  const doc = parseDc(source);
  const edits: { start: number; end: number; text: string }[] = [];
  for (const el of doc.elements) {
    const set: Record<string, string> = {};
    let text: string | undefined;
    for (const a of el.attrs) {
      if (a.name === 'data-t') {
        const v = values[a.value];
        if (v !== undefined && v !== null && el.inner) text = String(v);
      } else if (a.name.startsWith('data-t-')) {
        const v = values[a.value];
        if (v !== undefined && v !== null) set[a.name.slice(7)] = String(v);
      }
    }
    if (Object.keys(set).length) {
      const tag = source.slice(el.startTag.start, el.startTag.end);
      // editTag escapes quotes only; the rest of an attribute value is taken as written
      edits.push({ start: el.startTag.start, end: el.startTag.end, text: editTag(tag, Object.fromEntries(Object.entries(set).map(([k, v]) => [k, v.replace(/&/g, '&amp;')]))) });
    }
    if (text !== undefined && el.inner) edits.push({ start: el.inner.start, end: el.inner.end, text });
  }
  // an element whose content is replaced takes everything inside it with it
  const kept = edits.filter((e) => !edits.some((o) => o !== e && o.start <= e.start && e.end <= o.end && (o.start < e.start || e.end < o.end)));
  kept.sort((a, b) => b.start - a.start);
  let out = source;
  for (const e of kept) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}
