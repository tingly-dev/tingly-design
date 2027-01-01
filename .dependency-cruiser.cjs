/**
 * Which package may import which (docs/en/architecture.md): the arrows only go one way.
 *   export, i18n      import no other package
 *   core              imports no other package
 *   export, i18n      import no other package
 *   api-client        core, export
 *   editor-kit        core, i18n, import, tingly-ui, tingly-composer, tingly-transcript
 *   portal            core, editor-kit, i18n
 *   import            core, i18n
 *   sandbox           core, export
 *   server            core, export, i18n
 *   editor            core, export, i18n, import, ui, tingly-ui, tingly-composer, tingly-transcript, api-client, editor-kit, portal
 *   ui                tingly-ui (TD's own extensions of Tingly Box's UI)
 *   tingly-ui         no other package (MUI, emotion, Tabler only); copied from Tingly Box
 *   tingly-composer   tingly-ui; copied from Tingly Box
 *   tingly-transcript tingly-ui; copied from Tingly Box
 * Nothing imports sandbox: it is used as its built IIFEs. Tests are not checked.
 * `pnpm depcheck` runs it; CI fails on a new arrow or a new cycle (see .design/import-cycles.md).
 */
const sources = ['apps/editor', 'apps/server', 'packages/core', 'packages/export', 'packages/i18n', 'packages/import', 'packages/sandbox', 'packages/ui', 'packages/tingly-ui', 'packages/tingly-composer', 'packages/tingly-transcript', 'packages/api-client', 'packages/editor-kit', 'packages/portal'];
const allowed = {
  'apps/editor': ['packages/core', 'packages/export', 'packages/i18n', 'packages/import', 'packages/ui', 'packages/tingly-ui', 'packages/tingly-composer', 'packages/tingly-transcript', 'packages/api-client', 'packages/editor-kit', 'packages/portal'],
  'apps/server': ['packages/core', 'packages/export', 'packages/i18n'],
  'packages/core': [],
  'packages/export': [],
  'packages/i18n': [],
  'packages/import': ['packages/core', 'packages/i18n'],
  'packages/sandbox': ['packages/core', 'packages/export'],
  'packages/ui': ['packages/tingly-ui'],
  'packages/tingly-ui': [],
  'packages/tingly-composer': ['packages/tingly-ui'],
  'packages/tingly-transcript': ['packages/tingly-ui'],
  'packages/api-client': ['packages/core', 'packages/export'],
  'packages/editor-kit': ['packages/core', 'packages/i18n', 'packages/import', 'packages/tingly-ui', 'packages/tingly-composer', 'packages/tingly-transcript'],
  'packages/portal': ['packages/core', 'packages/editor-kit', 'packages/i18n'],
};

/**
 * Families inside packages/core (.design/architecture-review-2026-12.md R7). Files are grouped by name; everything
 * that matches no family is "base" (parse, project, kinds, copy, theme, index … the shared hubs) and may be imported
 * by anyone. A family may import itself, base and the families listed for it: the current graph, so a new edge between
 * families fails. To allow one, add it here and say why in the review note.
 */
const coreDir = 'packages/core/src/';
const families = {
  motion: '(motion[A-Za-z]*|deckToMotion|post)',
  pptx: 'pptx[A-Za-z.]*',
  agent: '(agent[A-Za-z]*|conversation|transcript|claudeLocate|claudeSettings)',
  doc: '(doc[A-Za-z]*|wechatHtml|markdownFile)',
  ds: '(ds[A-Za-z]*|designSystem|looks[A-Za-z.]*)',
  slide: '(slide[A-Za-z]*|deck|deckCheck)',
  canvas: '(canvas[A-Za-z]*|board[A-Za-z]*|noteMove|pictureSlot)',
  dash: '(dash[A-Za-z]*|drawnCheck|sql|tables)',
};
const familyMayImport = {
  motion: ['canvas', 'slide'],
  pptx: ['slide'],
  agent: [],
  doc: ['dash', 'ds'],
  ds: ['doc'],
  slide: ['canvas', 'dash', 'motion'],
  canvas: ['dash', 'motion', 'slide'],
  dash: [],
};
const inFamily = (names) => `^${coreDir}(${names.map((n) => families[n]).join('|')})\\.tsx?$`;

module.exports = {
  forbidden: [
    ...Object.keys(families).map((f) => {
      const others = Object.keys(families).filter((o) => o !== f && !familyMayImport[f].includes(o));
      return {
        name: `core-family-${f}`,
        severity: 'error',
        comment: `core's ${f} files may import only base files, themselves and: ${familyMayImport[f].join(', ') || 'no other family'} (review R7)`,
        from: { path: inFamily([f]) },
        to: { path: inFamily(others) },
      };
    }),
    ...sources.map((from) => ({
      name: `${from.replace('/', '-')}-imports`,
      severity: 'error',
      comment: `${from} may import only: ${allowed[from].join(', ') || 'no other package'}`,
      from: { path: `^${from}/` },
      // a package that is not declared does not resolve (pnpm), so its `@dc/…` name is matched too
      to: {
        path: `^((${sources.filter((s) => s !== from && !allowed[from].includes(s)).join('|')})/|@dc/(${sources
          .filter((s) => s !== from && !allowed[from].includes(s) && s.startsWith('packages/'))
          .map((s) => s.slice('packages/'.length))
          .join('|') || '-'})(/|$))`,
      },
    })),
    // Imports must stay one-way: a cycle is an error and the count is 0 (see .design/import-cycles.md).
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    exclude: { path: ['/node_modules/', '/dist/', '/test/', '\\.test\\.ts$'] },
  },
};
