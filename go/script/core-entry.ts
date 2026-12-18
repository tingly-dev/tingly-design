// The pure core functions the Go backend runs in Goja, so a Go answer is Node's answer.
// Bundled into go/core.js by go/script/core.mjs; each entry takes and returns JSON-able values.
import { bindSql, cleanParams, fillArgs, isDatabasePath } from '../../packages/core/src/dash';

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
};
(globalThis as unknown as { TD: typeof TD }).TD = TD;
