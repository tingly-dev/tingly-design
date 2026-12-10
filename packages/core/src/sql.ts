/**
 * The read-only SQL a dashboard query may run: tokenize it, refuse anything
 * but one SELECT / WITH statement, and bind `{{filters}}` as parameters.
 * These are query rules shared by the server and the editor, not dashboard
 * file format; `dash.ts` re-exports every name so existing imports keep working.
 */

/** A filter value: one scalar, or a list for `IN {{names}}`. */
export type ParamValue = string | number | boolean | null | (string | number | boolean | null)[];

export type Params = Record<string, ParamValue>;

/** The longest SQL a dashboard query may carry. */
export const SQL_MAX = 16000;

export interface SqlToken {
  kind: 'space' | 'comment' | 'string' | 'name' | 'word' | 'number' | 'placeholder' | 'punct';
  text: string;
  open?: boolean;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}/y;

/** Strings, quoted names, comments, words, numbers and {{placeholders}}, in order. */
export function tokenizeSql(sql: string): SqlToken[] {
  const out: SqlToken[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    let kind: SqlToken['kind'] = 'punct';
    let j = i + 1;
    let open = false;
    if (/\s/.test(c)) {
      kind = 'space';
      while (j < n && /\s/.test(sql[j])) j++;
    } else if ((c === '-' && sql[i + 1] === '-') || c === '#') {
      kind = 'comment';
      while (j < n && sql[j] !== '\n') j++;
    } else if (c === '/' && sql[i + 1] === '*') {
      kind = 'comment';
      const e = sql.indexOf('*/', i + 2);
      open = e < 0;
      j = open ? n : e + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      kind = c === "'" ? 'string' : 'name';
      j = -1;
      for (let k = i + 1; k < n; k++) {
        if (sql[k] === '\\' && c !== '`') {
          k++;
          continue;
        }
        if (sql[k] === c) {
          if (sql[k + 1] === c) {
            k++;
            continue;
          }
          j = k + 1;
          break;
        }
      }
      open = j < 0;
      if (open) j = n;
    } else if (/[A-Za-z_]/.test(c)) {
      kind = 'word';
      while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
    } else if (/[0-9.]/.test(c) && /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)/.test(sql.slice(i, i + 64))) {
      kind = 'number';
      j = i + /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(sql.slice(i, i + 256))![0].length;
    } else if (c === '{') {
      PLACEHOLDER.lastIndex = i;
      if (PLACEHOLDER.test(sql)) {
        kind = 'placeholder';
        j = PLACEHOLDER.lastIndex;
      }
    }
    out.push(open ? { kind, text: sql.slice(i, j), open } : { kind, text: sql.slice(i, j) });
    i = j;
  }
  return out;
}

export const SQL_FORBIDDEN = 'INSERT UPDATE DELETE MERGE DROP ALTER CREATE TRUNCATE GRANT REVOKE CALL EXEC EXECUTE COPY EXPORT LOAD INTO RETURNING DECLARE SET BEGIN COMMIT ATTACH DETACH PRAGMA VACUUM REINDEX REPLACE'.split(' ');
const FORBIDDEN = new Set(SQL_FORBIDDEN);

/** Why the page refuses this SQL, or null: one SELECT or WITH statement, read only. */
export function checkSql(sql: unknown): string | null {
  if (typeof sql !== 'string' || !sql.trim()) return 'the query has no SQL';
  if (sql.length > SQL_MAX) return `the SQL is over ${SQL_MAX} characters`;
  const toks = tokenizeSql(sql);
  const open = toks.find((t) => t.open);
  if (open) return `an unclosed ${open.kind === 'comment' ? 'comment' : 'quote'}`;
  const code = toks.filter((t) => t.kind !== 'space' && t.kind !== 'comment');
  const first = code[0];
  if (!first || first.kind !== 'word' || !/^(SELECT|WITH)$/i.test(first.text)) return 'the query is one SELECT or WITH statement';
  const semi = code.findIndex((t) => t.text === ';');
  if (semi >= 0 && semi !== code.length - 1) return 'one statement only';
  const bad = code.find((t) => t.kind === 'word' && FORBIDDEN.has(t.text.toUpperCase()));
  if (bad) return `${bad.text.toUpperCase()} is not allowed in a dashboard query (backtick a column so named)`;
  for (const t of toks) if (t.kind === 'string' && /\{\{\s*[A-Za-z_]/.test(t.text)) return `a {{filter}} fills one whole literal: CONCAT('%', {{q}}, '%'), not ${t.text}`;
  return null;
}

/** The filter names a call uses, in any argument. */
export function paramsIn(args: unknown): string[] {
  const out = new Set<string>();
  const visit = (v: unknown) => {
    if (typeof v === 'string') for (const m of v.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}/g)) out.add(m[1]);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(args);
  return [...out];
}

/**
 * SQL with its {{filters}} as bound parameters: each fills ONE literal
 * (a list fills `(?, ?)`, an empty one `(NULL)`, which matches nothing).
 * An unset filter is NULL.
 */
export function bindSql(sql: string, params: Params): { sql: string; values: (string | number | null)[] } | { error: string } {
  const why = checkSql(sql);
  if (why) return { error: why };
  const values: (string | number | null)[] = [];
  const lit = (v: string | number | boolean | null) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
  let out = '';
  for (const t of tokenizeSql(sql)) {
    if (t.kind !== 'placeholder') {
      out += t.text;
      continue;
    }
    const name = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(t.text)![1];
    const v = params[name] ?? null;
    if (Array.isArray(v)) {
      out += v.length ? `(${v.map(() => '?').join(', ')})` : '(NULL)';
      values.push(...v.map(lit));
    } else {
      out += '?';
      values.push(lit(v));
    }
  }
  return { sql: out, values };
}

/** Any other argument: a whole "{{x}}" is the typed value; inside other text, plain text. */
export function fillArgs(args: Record<string, unknown>, params: Params, skip: string[] = ['sql']): Record<string, unknown> {
  const fill = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const whole = /^\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}$/.exec(v);
      if (whole) return params[whole[1]] ?? null;
      return v.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*\}\}/g, (_, k: string) => {
        const p = params[k];
        return p === null || p === undefined ? '' : Array.isArray(p) ? p.join(',') : String(p);
      });
    }
    if (Array.isArray(v)) return v.map(fill);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    return v;
  };
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, skip.includes(k) ? v : fill(v)]));
}
