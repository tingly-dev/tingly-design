/**
 * A dashboard: datasets the page reads, and the page that reads them. The
 * original Dashboard type keeps these as documents in the artifact's own
 * store (`dash/meta`, `dash/params`, `datasets/<id>`, `files/<name>`); here
 * they are files of the project, one per document:
 *
 *   dash.json            {title, params}
 *   datasets/<id>.json   {title, description, source, updated, …}
 *   files/<name>         the page: files/index.html, and what it links
 *   data/<name>          attached data files (csv, tsv, json) and SQLite
 *                        databases a query reads
 */

import type { DrawnFinding } from './drawnCheck';
import type { ParamValue, Params } from './sql';
import type { MetaItem, Row, Table } from './tables';

export { type Cell, type MetaItem, type Row, type Table, parseDataFile, parseDelimited, tableToCsv, toTable } from './tables';
export { type ParamValue, type Params, SQL_FORBIDDEN, SQL_MAX, type SqlToken, bindSql, checkSql, fillArgs, paramsIn, tokenizeSql } from './sql';

export const DASH_INDEX = 'dash.json';
export const DASH_PAGE = 'files/index.html';
/** The latest report from an open page: what failed, threw or is mis-marked (not tracked). */
export const DASH_RUNS = '.runs.json';

export const DATASET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const DASH_FILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/;
/** The store refuses a document over 256 KB; so do we, for a page file. */
export const DASH_FILE_MAX = 256 * 1024;
/** A dataset's data: an attached file or a query's answer. */
export const DASH_DATA_MAX = 8 * 1024 * 1024;
export interface DashJson {
  title: string;
  params: Params;
  /** the page's own language, a BCP 47 tag (`"en"`, `"zh-CN"`): what its words are written in, set as `lang` on `#dash-root` */
  lang?: string;
  [k: string]: unknown;
}

export interface FileSource {
  kind: 'file';
  /** a path under data/ in this project */
  url: string;
  name?: string;
  format?: 'csv' | 'tsv' | 'json';
}

export interface QuerySource {
  kind: 'query';
  connector: string;
  tool: string;
  args: Record<string, unknown>;
}

export interface DatasetJson {
  title: string;
  description?: string;
  /** the https address of the sheet, file or table the data comes from, when the person or the source gave it; Sources links to it */
  link?: string;
  source: FileSource | QuerySource | { kind: string; [k: string]: unknown };
  updated?: { at: string; by?: string };
  schedule?: string;
  staleAfterHours?: number;
  /** a paused query: the call this file holds the rows of */
  request?: { connector: string; tool: string; args: Record<string, unknown> };
  lastAttempt?: { at: string; ok: boolean; error?: string; by?: string };
  pausedBy?: string;
  [k: string]: unknown;
}

export function isDatasetId(id: string): boolean {
  return DATASET_ID_RE.test(id);
}

export function datasetFile(id: string): string {
  return `datasets/${id}.json`;
}

export function datasetIdOf(path: string): string | null {
  const m = /^datasets\/([A-Za-z0-9_-]{1,64})\.json$/.exec(path);
  return m ? m[1] : null;
}

/** A text file of a dashboard the editor reads and writes. */
export function isDashFile(path: string): boolean {
  if (path === DASH_INDEX || datasetIdOf(path)) return true;
  const m = /^files\/(.+)$/.exec(path);
  return !!m && DASH_FILE_RE.test(m[1]) && /\.(html|css|js|json|md|txt)$/.test(m[1]);
}

export const DASH_DATA_TYPES: Record<string, string> = {
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  tab: 'text/tab-separated-values; charset=utf-8',
  json: 'application/json; charset=utf-8',
  db: 'application/vnd.sqlite3',
  sqlite: 'application/vnd.sqlite3',
  sqlite3: 'application/vnd.sqlite3',
};

/** An attached data file: data/<name>, read by a file dataset or a query. */
export function isDataPath(path: string): boolean {
  const m = /^data\/([A-Za-z0-9_-][A-Za-z0-9_.-]{0,120})\.([a-z0-9]+)$/i.exec(path);
  return !!m && !path.includes('..') && !!DASH_DATA_TYPES[m[2].toLowerCase()];
}

export function isDatabasePath(path: string): boolean {
  return isDataPath(path) && /\.(db|sqlite3?)$/i.test(path);
}

// ------------------------------------------------------------- dash.json

export function parseDash(text: string | undefined): DashJson {
  let raw: Record<string, unknown> = {};
  try {
    const j = JSON.parse(text ?? '{}');
    if (j && typeof j === 'object' && !Array.isArray(j)) raw = j;
  } catch {
    // an unreadable index reads as an empty one
  }
  return { ...raw, title: typeof raw.title === 'string' && raw.title.trim() ? raw.title : 'Dashboard', params: cleanParams(raw.params) ?? {} };
}

const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/;

/** dash.json's `lang` when it is a language tag, else undefined (the page then says nothing about its language). */
export function dashLang(d: { lang?: unknown }): string | undefined {
  return typeof d.lang === 'string' && LANG_RE.test(d.lang.trim()) ? d.lang.trim() : undefined;
}

/** A dataset's `link` when it is an http(s) address a reader may open, else undefined. */
export function datasetLink(d: { link?: unknown } | null | undefined): string | undefined {
  if (!d || typeof d.link !== 'string') return undefined;
  try {
    const u = new URL(d.link.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export function stringifyDash(d: DashJson): string {
  return JSON.stringify(d, null, 2) + '\n';
}

export function newDash(title: string): DashJson {
  return { title, params: {} };
}

function cleanValue(v: unknown): ParamValue | undefined {
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') return /[\r\n]/.test(v) || v.length > 1000 ? undefined : v;
  return undefined;
}

/** Filter values as the original keeps them: text on one line, a number, a boolean, null, or a list of them. */
export function cleanParams(p: unknown): Params | null {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const out: Params = {};
  for (const [k, v] of Object.entries(p)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k)) continue;
    if (Array.isArray(v)) {
      const list = v.map(cleanValue);
      if (list.length <= 1000 && list.every((x) => x !== undefined && !Array.isArray(x))) out[k] = list as (string | number | boolean | null)[];
      continue;
    }
    const c = cleanValue(v);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

// ---------------------------------------------------------------- datasets

export interface DatasetIssue {
  message: string;
}

export function parseDataset(text: string | undefined): { dataset: DatasetJson | null; error?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? '');
  } catch {
    return { dataset: null, error: 'not valid JSON' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { dataset: null, error: 'not an object' };
  const d = raw as DatasetJson;
  const src = d.source as Record<string, unknown> | undefined;
  if (!src || typeof src !== 'object') return { dataset: null, error: 'no source' };
  const title = typeof d.title === 'string' && d.title.trim() ? d.title : '';
  if (src.kind === 'file') {
    if (typeof src.url !== 'string' || !isDataPath(src.url.replace(/^\.?\//, ''))) return { dataset: { ...d, title }, error: `a file source's url is a path under data/ (csv, tsv or json), not ${JSON.stringify(src.url)}` };
    if (isDatabasePath(src.url.replace(/^\.?\//, ''))) return { dataset: { ...d, title }, error: 'a database is read by a query, not as a file' };
  } else if (src.kind === 'query') {
    if (typeof src.connector !== 'string' || !src.connector) return { dataset: { ...d, title }, error: 'a query names its connector' };
    if (typeof src.tool !== 'string' || !src.tool) return { dataset: { ...d, title }, error: 'a query names its tool' };
    if (!src.args || typeof src.args !== 'object' || Array.isArray(src.args)) return { dataset: { ...d, title }, error: 'a query has args' };
  } else if (src.kind === 'rows') {
    return { dataset: { ...d, title }, error: 'an old rows dataset: make its rows a JSON file under data/' };
  } else {
    return { dataset: { ...d, title }, error: `unknown source kind ${JSON.stringify(src.kind)}` };
  }
  return { dataset: { ...d, title } };
}

export function formatOf(src: FileSource): 'csv' | 'tsv' | 'json' {
  if (src.format === 'csv' || src.format === 'tsv' || src.format === 'json') return src.format;
  const name = (src.name || src.url).toLowerCase();
  if (/\.(tsv|tab)$/.test(name)) return 'tsv';
  if (/\.json$/.test(name)) return 'json';
  return 'csv';
}

/** A file dataset older than its staleAfterHours. */
export function isStale(d: DatasetJson, now = Date.now()): boolean {
  if (!d.updated?.at || typeof d.staleAfterHours !== 'number' || !(d.staleAfterHours > 0)) return false;
  const at = Date.parse(d.updated.at);
  return Number.isFinite(at) && now - at > d.staleAfterHours * 3600000;
}

// ------------------------------------------------------------------- marks

export interface Mark {
  source: string;
  field?: string;
  where?: { column: string; value: string }[];
  row?: number;
}

export function parseWhere(s: string): { column: string; value: string }[] {
  const dec = (x: string) => {
    try {
      return decodeURIComponent(x);
    } catch {
      return x;
    }
  };
  const out: { column: string; value: string }[] = [];
  for (const part of s.split('&')) {
    const at = part.indexOf('=');
    const column = at <= 0 ? '' : dec(part.slice(0, at)).trim();
    if (!column) continue;
    out.push({ column, value: dec(part.slice(at + 1)) });
  }
  return out;
}

/** A mark from an element's data-source / data-field / data-where / data-row. */
export function markOf(attrs: { source: string | null; field?: string | null; where?: string | null; row?: string | null }, source?: string): Mark {
  const m: Mark = { source: source ?? (attrs.source ?? '').split(/\s+/).filter(Boolean)[0] ?? '' };
  const f = attrs.field?.trim();
  if (f) m.field = f;
  if (attrs.where != null) m.where = parseWhere(attrs.where);
  else if (attrs.row != null) m.row = /^\d+$/.test(attrs.row.trim()) ? Number(attrs.row.trim()) : -1;
  return m;
}

export function isCellMark(m: Mark): boolean {
  return m.field !== undefined || m.where !== undefined || m.row !== undefined;
}

/** A cell as text, the way data-where compares it. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** The rows a mark names, or why it names none. */
export function resolveMark(m: Mark, t: Table): number[] | string {
  if (m.field !== undefined && !t.columns.includes(m.field)) return `no column “${m.field}”`;
  if (m.where !== undefined) {
    if (!m.where.length) return 'data-where isn’t col=value';
    const missing = m.where.find((w) => !t.columns.includes(w.column));
    if (missing) return `no column “${missing.column}”`;
    const rows: number[] = [];
    t.rows.forEach((r, i) => {
      if (m.where!.every((w) => cellText(r[w.column]) === w.value)) rows.push(i);
    });
    return rows.length ? rows : 'no matching row';
  }
  if (m.row !== undefined) return m.row >= 0 && m.row < t.rows.length ? [m.row] : `no row ${m.row < 0 ? 'by that number' : m.row}`;
  return t.rows.map((_, i) => i);
}

const SUFFIX: Record<string, number> = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, b: 1e9, B: 1e9, 万: 1e4, 亿: 1e8 };

/**
 * The number a mark shows, read as people write numbers: group and decimal
 * separators of either kind, a K/M/B (or 万/亿) suffix, a percent sign, a
 * sign (also − and +). `step` is what the shown precision allows.
 */
export function readShownNumber(text: string): { value: number; step: number; percent: boolean } | null {
  const s = text.replace(/−/g, '-').replace(/[   ]/g, ' ').trim();
  const nums = s.match(/\d[\d,.' ]*\d|\d/g);
  if (!nums || nums.length !== 1) return null;
  const m = /([+-]?)\s*([^\d+-]{0,3}?)\s*(\d[\d,.' ]*\d|\d)\s*([kKmMbB万亿](?![A-Za-z]))?\s*(%?)/.exec(s);
  if (!m) return null;
  let body = m[3].replace(/[ ']/g, '');
  const lastDot = body.lastIndexOf('.');
  const lastComma = body.lastIndexOf(',');
  let decimals = 0;
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ',';
    const grp = dec === '.' ? ',' : '.';
    body = body.split(grp).join('');
    decimals = body.length - body.indexOf(dec) - 1;
    body = body.replace(dec, '.');
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sep = lastComma >= 0 ? ',' : '.';
    const parts = body.split(sep);
    const grouped = parts.length > 2 || (parts[parts.length - 1].length === 3 && parts[0].length <= 3 && sep === ',');
    if (grouped && parts.slice(1).every((p) => p.length === 3)) body = parts.join('');
    else if (parts.length === 2) {
      decimals = parts[1].length;
      body = parts.join('.');
    } else return null;
  }
  const n = Number(body);
  if (!Number.isFinite(n)) return null;
  const mult = m[4] ? SUFFIX[m[4]] : 1;
  const sign = m[1] === '-' || /^\(.*\)$/.test(s) ? -1 : 1;
  return { value: sign * n * mult, step: Math.pow(10, -decimals) * mult, percent: m[5] === '%' };
}

export type MarkVerdict =
  | { status: 'match'; rows: number[] }
  | { status: 'mismatch'; rows: number[]; shown: string; inData: string }
  | { status: 'unresolved'; reason: string }
  | { status: 'plain' | 'resolves'; rows: number[] };

function asNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v)) return Number(v);
  return null;
}

/** Does a shown number agree with the cell, at the precision it is shown, in the cell's own unit or a scaled one? */
export function numberAgrees(shown: { value: number; step: number; percent: boolean }, cell: number): boolean {
  const tol = shown.step / 2 + 1e-9 * Math.max(1, Math.abs(shown.value));
  const scales = shown.percent ? [100, 1] : [1, 1e-3, 1e3, 1e-6, 1e6, 1e-9, 1e9];
  return scales.some((k) => Math.abs(cell * k - shown.value) <= tol || Math.abs(Math.abs(cell * k) - Math.abs(shown.value)) <= tol);
}

/** Check one mark of one cell against the table it names. */
export function checkMark(m: Mark, t: Table, shownText: string): MarkVerdict {
  const rows = resolveMark(m, t);
  if (typeof rows === 'string') return { status: 'unresolved', reason: rows };
  const shown = shownText.trim();
  if (m.field === undefined || rows.length !== 1) return { status: 'plain', rows };
  const cell = t.rows[rows[0]][m.field];
  if (!shown || /^[—–-]$/.test(shown)) return { status: cell === null || cell === undefined || cell === '' ? 'resolves' : 'mismatch', rows, ...(cell === null || cell === undefined || cell === '' ? {} : { shown, inData: cellText(cell) }) } as MarkVerdict;
  const num = asNumber(cell);
  if (num === null) {
    if (typeof cell === 'string' && cell.trim() && shown === cell.trim()) return { status: 'match', rows };
    return { status: 'plain', rows };
  }
  const s = readShownNumber(shown);
  if (!s) return { status: 'plain', rows };
  return numberAgrees(s, num) ? { status: 'match', rows } : { status: 'mismatch', rows, shown, inData: cellText(cell) };
}

// -------------------------------------------------------- what a page reports

export type SourceStatus = 'missing' | 'error' | 'loading' | 'connect' | 'declined' | 'ok';

/** One dataset as the page sees it: `dash.data(id)`. */
export interface DataState {
  status: SourceStatus;
  data: unknown;
  columns: string[];
  rows: Row[];
  message?: string;
  refreshing: boolean;
  meta: MetaItem[];
  cut?: boolean;
  /** when the data was read (ms) */
  at?: number;
  ms?: number;
}

export interface MarkProblem {
  mark: string;
  source: string;
  field?: string;
  where?: string;
  row?: number;
  shown?: string;
  inData?: string;
  reason?: string;
}

export interface PageError {
  kind: 'error' | 'rejection' | 'stopped';
  name: string;
  message: string;
  file?: string;
  count: number;
}

export interface CalcInfo {
  id: string;
  title?: string;
  description?: string;
  inputs: string[];
  fn: string;
}

/** What an open page tells the editor after each draw (the original's runs document, and Sources' calc views). */
export interface DashReport {
  /** datasets and calcs the page read */
  read: string[];
  /** datasets and calcs some mark names */
  marked: string[];
  marks: MarkProblem[];
  /** what the page drew that looks wrong: NaN, an empty chart, labels over each other or cut off */
  drawn: DrawnFinding[];
  flagged: number;
  errors: PageError[];
  calcs: CalcInfo[];
  loaders: { id: string; description?: string; fn: string }[];
  /** what each marked figure shows now (the original's `page` document, cut to its figures): read before and after a change to say which figures moved */
  figures?: ShownFigure[];
}

/** One marked figure as the page shows it. `at` is the nearest id around it. */
export interface ShownFigure {
  source: string;
  field?: string;
  where?: string;
  row?: number;
  at?: string;
  text: string;
}

/** How many figures a report carries at most. */
export const FIGURES_MAX = 300;

export const EMPTY_STATE: DataState = { status: 'missing', data: [], columns: [], rows: [], refreshing: false, meta: [] };

/** A new dashboard's page; TITLE and HINT are filled in by whoever creates it. */
export const DASH_STARTER_PAGE = `<style>
.st { font-family: var(--font-anthropic-sans); color: var(--color-fg); }
.st h1 { font-family: var(--font-anthropic-serif); font-weight: 400; font-size: var(--cds-font-size-title); margin: 0 0 var(--cds-gap-xs); }
.st p { color: var(--color-fg-muted); margin: 0; }
</style>
<div class="st">
  <h1>TITLE</h1>
  <p>HINT</p>
</div>
`;
