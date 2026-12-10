/**
 * Table-shaped data: CSV / TSV text, a tool answer's rows, and CSV back out.
 * These are ordinary data utilities shared by dashboards, docs and importers,
 * not dashboard file format; `dash.ts` re-exports every name so existing
 * imports keep working.
 */

export type Cell = string | number | boolean | null;
export type Row = Record<string, unknown>;

export interface Table {
  columns: string[];
  rows: Row[];
  cut?: boolean;
  meta?: MetaItem[];
}

export interface MetaItem {
  label: string;
  value: string;
  type?: 'text' | 'code';
  lang?: string;
}

/** CSV or TSV: a BOM stripped, quoted cells, the first row names the columns, empty cells are null. */
export function parseDelimited(text: string, sep = ','): Table {
  let s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!s.endsWith('\n')) s += '\n';
  const records: (string | null)[][] = [];
  let row: (string | null)[] = [];
  let i = 0;
  while (i < s.length) {
    let cell: string;
    let quoted = false;
    if (s[i] === '"') {
      quoted = true;
      let out = '';
      i++;
      while (i < s.length) {
        if (s[i] === '"') {
          if (s[i + 1] === '"') {
            out += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        out += s[i++];
      }
      // anything up to the separator after a closing quote is kept
      while (i < s.length && s[i] !== sep && s[i] !== '\n' && s[i] !== '\r') out += s[i++];
      cell = out;
    } else {
      const start = i;
      while (i < s.length && s[i] !== sep && s[i] !== '\n' && s[i] !== '\r') i++;
      cell = s.slice(start, i);
    }
    row.push(cell === '' && !quoted ? null : cell);
    if (s[i] === sep) {
      i++;
      continue;
    }
    if (s[i] === '\r') i++;
    if (s[i] === '\n') i++;
    if (!(row.length === 1 && row[0] === null)) records.push(row);
    row = [];
  }
  const head = records.shift() ?? [];
  const columns: string[] = [];
  head.forEach((h, n) => {
    let name = (h ?? '').trim() || `column_${n + 1}`;
    while (columns.includes(name)) name += '_';
    columns.push(name);
  });
  const rows = records.map((r) => Object.fromEntries(columns.map((c, n) => [c, r[n] ?? null])));
  return { columns, rows };
}

function isPlainRow(x: unknown): x is Row {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

/** Row objects, bare or under rows/data/results, as a table; anything else is not one. */
export function toTable(answer: unknown): Table | null {
  let list: unknown = answer;
  let columns: string[] | undefined;
  let meta: MetaItem[] | undefined;
  let cut: boolean | undefined;
  if (isPlainRow(answer)) {
    const key = ['rows', 'data', 'results'].find((k) => Array.isArray((answer as Row)[k]));
    if (!key) return null;
    list = (answer as Row)[key];
    const c = (answer as Row).columns;
    if (Array.isArray(c) && c.every((x) => typeof x === 'string')) columns = c as string[];
    else if (Array.isArray(c) && c.every((x) => isPlainRow(x) && typeof x.name === 'string')) columns = (c as Row[]).map((x) => x.name as string);
    const m = (answer as Row).meta;
    if (Array.isArray(m)) meta = m.filter((x): x is MetaItem => isPlainRow(x) && typeof x.label === 'string' && typeof x.value === 'string');
    if ((answer as Row).cut === true) cut = true;
  }
  if (!Array.isArray(list) || !list.every(isPlainRow)) return null;
  if (!columns) {
    const seen = new Set<string>();
    for (const r of list) for (const k of Object.keys(r)) seen.add(k);
    columns = [...seen];
  }
  const t: Table = { columns, rows: list as Row[] };
  if (meta?.length) t.meta = meta;
  if (cut) t.cut = cut;
  return t;
}

/** An attached file's data: a table, or (JSON that is not rows) the value as it came. */
export function parseDataFile(text: string, format: 'csv' | 'tsv' | 'json'): { table: Table | null; value: unknown } {
  if (format === 'json') {
    const value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return { table: toTable(value), value };
  }
  const table = parseDelimited(text, format === 'tsv' ? '\t' : ',');
  return { table, value: table.rows };
}

export function tableToCsv(t: Table): string {
  const q = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.columns.map(q).join(','), ...t.rows.map((r) => t.columns.map((c) => q(r[c])).join(','))].join('\n') + '\n';
}
