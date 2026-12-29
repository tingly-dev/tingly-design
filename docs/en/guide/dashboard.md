<p align="right"><b>English</b> · <a href="../../zh/guide/dashboard.md">简体中文</a></p>

# Dashboard

The sample [`?p=tingly-box-usage-dashboard`](http://localhost:5173/?p=tingly-box-usage-dashboard) is a team's Tingly Box gateway usage for Q3 (generated demo data): requests, tokens, cache hit rate, cost by provider, budgets and per-member usage, built from two live SQLite queries, a CSV and a JSON file, four calculations and a provider filter.

![Dashboard in data mode: a table cell clicked, its source open on the right](../../images/dashboard.png)

```
projects/<name>/
  dash.json               the title, the page's language (lang) and filter defaults
  datasets/<id>.json      where each dataset comes from: a file under data/, or a live query (connector + arguments)
  files/index.html        the page: plain HTML, CSS and script, reading data through the dash API and drawing with d3
  data/                   CSV, TSV and JSON files and SQLite databases
  .runs.json              what the open page reported: datasets that failed, code that threw, numbers that disagree with their data, what each marked figure shows (not in git)
```

- **Data**: file datasets are read directly; query datasets run through a server connector (today `sqlite`, which opens databases under `data/` read-only; see `apps/server/src/connectors.ts` to add others). SQL follows the original's rules: one SELECT or WITH statement, no writing keywords, and each `{{name}}` filter bound as a single literal.
- **Page**: runs in a `sandbox="allow-scripts"` iframe with no network. `dash.data / onData / calc / loader / params / setParams / setLink / colors / refresh` match the original, plus light and dark theme tokens.
- **Checked marks**: every number marked with `data-source` / `data-field` / `data-where` is compared with the cell it points to (understanding thousands separators, K/M/B and 万/亿, percentages and the precision shown), and tables are checked row by row through `data-row-key`. Disagreements are listed under 数据来源 → 问题 (sources → issues) and written to `.runs.json` for Claude Code.
- **Checked drawing**: once the data is in, the page is also looked at as drawn: a number that shows `NaN`, `Infinity` or `undefined`, a chart or table with nothing in it, axis labels lying on top of each other or cut off by their chart. Each is listed in the same place and under `drawn` in `.runs.json`, naming the element and the dataset, so Claude Code fixes it before it says it is done; `tingly-design check --snapshots` reports the same as layout warnings. Loading, refreshing, failed and empty states are stamped on the elements, so the page can style them.
- **Sources panel**: each dataset's state, row count, update time and whether anything uses it; open one for its description, its query (with `{{params}}` shown at their current values), the result table and the formulas of calculations; edit a query, test it and save it, download CSV, pause a query (its rows are kept as `data/<id>.json`) and resume it.
- **Import / Export**: the “Import / Export” button in the top bar brings data in (CSV, TSV, JSON) and saves the whole page, as it looks now (theme, filters and loaded data included), as a PDF or a PNG, or copies that picture to the clipboard (“Copy as PNG”). The PDF is the page as drawn, not a reflow: pages as wide as the page is now and as tall as an A4 sheet of that width, cut between cards, chart rows and table rows rather than through them, text and charts kept as text and vector; it is made by the Chrome on the machine running the server, and with none it opens the print dialog. A dashboard has one page, so there is no choice of pages: it prints what is showing (the light or dark of Preview as, the filters, and any view the page itself has switched to). At the end of the same menu, “Whole project (.zip)” saves the project itself: every file and its change log; “Project files only (.zip)” leaves the change log out. “Import a project package (.zip)…” in the home page's New menu opens it again (a name already taken gets `-2`), and so does a project folder you zipped yourself.
- **A dashboard that plays**: ask Claude Code for a “visual short” and the page becomes one stage that tells one finding in a few chapters, each a drawing that builds while a caption says what it shows, with Play, back and next, chapter marks and captions you can turn off. It rests on its title until someone presses Play, honours reduced motion, and is still a dashboard: every figure, captions included, is filled from the data and checked. While Sources or Files is open, in data mode, and while it is saved as a PNG or PDF, it holds still with the chapter showing whole; a source you open or point at in Sources turns it to the chapter that shows it. The PDF puts each chapter on its own page with its whole caption under it. Recipe: [`reference/visual-short.md`](../../../.claude/skills/dashboard/reference/visual-short.md).
- **Language and links**: `lang` in `dash.json` says what language the page is written in (set on the page, read by Claude Code); a dataset's `link` (an `https://` address of the sheet or table its rows come from) shows in Sources as “Open where it comes from”.
- **Data mode**: click any number, chart or table cell on the page to open its source with that cell highlighted.
- **Files**: the right panel's Files tab is the project folder and opens on the page's source; the page, `dash.json` and the dataset descriptions are editable there (the original lets only Claude write them), ⌘S or Save reloads the page, and **‹ Files** goes back to the tree.
- **AI**: hand it to Claude Code. It can query the databases read-only with `node scripts/dash-query.mjs`, and reads `.runs.json` first, whose `figures` list what each marked number shows, so after a change it can tell you which figures moved, old value and new. It keeps query results as live queries rather than copying them into files, titles any made-up rows "Sample…", rereads the page's report after its edits (when the dashboard is open) and ends by saying where the numbers come from.
- **Starting from a table**: on the home page, drop a CSV or TSV onto the launcher, or choose New project → “Import a table (.csv)…”. It becomes a new dashboard named after the file, the table kept in `data/` with a dataset over it. A project package (.zip) can be dropped there too.
- **Importing data**: Import in the top bar, or drop CSV, TSV or JSON tables. Each file becomes a dataset, its file stored in `data/` and opened in Sources; a file that is not a table is refused with the reason.

Format reference: [`.claude/skills/dashboard/SKILL.md`](../../../.claude/skills/dashboard/SKILL.md)

---

Back to the [README](../../../README.md)
