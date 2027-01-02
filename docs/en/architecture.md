<p align="right"><b>English</b> · <a href="../zh/architecture.md">简体中文</a></p>

# How it works

```
            ┌──────── single source of truth: the files under projects/<name>/ (each with a version) ────────┐
            │                                                                                                │
  Direct edits (seconds)     jQuery in the Files tab (seconds)    Claude Code (minutes)      Terminal / git
  DOM ops → write-back       jQuery on a sandboxed copy → write-back  edits files                edits files
            │                                                           │                          │
            └──────────── shared journal: who changed what, when ←── file watcher ─────────────────────┘
```

## 1. A constrained source file

A `.dc.html` file is a self-contained HTML page: the template inside `<x-dc>` (`{{path}}`, `<sc-for>`, `<sc-if>`, `<dc-import>`) and a `class Component extends DCLogic` in `<script data-dc-script>`. By convention, visual properties are inline `style`, copy is literal text, and layout is flex or grid with `gap`. These constraints give every on-screen operation one definite place in the source. Slides work the same way with a stricter HTML/CSS subset.

## 2. One write-back engine (`packages/core/src/copy.ts`)

Every editor works on the same thing: parse5 parses the template with source locations, and a DOM copy is built in which each element remembers the span of source it came from and carries a temporary handle id (`#dc12`, numbered depth-first, never written to disk).

When an edit finishes, the copy is compared with the original syntax tree to produce a **minimal text patch**:

- only an attribute changed: replace that one attribute;
- only text changed: replace that text;
- children were added, removed or reordered: rewrite the parent's inside, copying untouched children from the original text instead of re-serializing them;
- styles are edited as text rather than through the CSSOM, so a declaration with a hole such as `background:{{r.bg}}` is never lost.

Human operations (`applyHumanOps`), jQuery typed in the Files tab (`JQuerySession`) and replays after a conflict all go through this one engine.

## 3. Claude Code writes the files, and one dialog says through which connection

Which model answers, and through which gateway, is set in **AI model settings** (see `.design/ai-settings.md`): two cards, one for Claude Code (its own sign-in, Tingly Box or a custom address) and one for ImageGen, each with its own address, key and model, Tingly Box suggested in both. Environment variables a host sets win over what is saved there.

A request from the request bar, the command line or MCP becomes a `claude -p` run: the prompt carries the project's settings, the file and element the person is pointing at, the journal, any referenced folders, and their words. Claude Code edits the files directly, so its changes arrive through the same file watcher, journal and live pointers as a hand edit; a run can be stopped, a message sent into it, and undone as a whole.

- **Attachments**: images, PDFs and text files pasted, dropped or picked into the request are kept in the project's `uploads/` (named by content, so a file sent twice is kept once). Claude Code is told each one's path and reads it. Later requests can use them again, and a slide can show a kept image by its path (`uploads/…`), a doc tab by `../uploads/…`.
- **Folders and references**: *Open a folder…* on the launcher accepts a folder that holds projects side by side and lists them together under its name (new ones appear by themselves; closing the folder forgets the folder, never a file). A project's *Other work to consult…* menu item picks projects or opened folders Claude Code may read while it works on that project: each is added as a folder it can read, and closed to edits (`.design/folder-groups.md`). The choice is kept in the project's `.references.json`, local to this machine like `.image.json`.
- **Symbolic links**: a symbolic link directly in the projects folder that points at a project folder (`ln -s ~/work/site ~/.tingly-design/projects/site`) is a project named by the link, on the Node server and the Go backend alike. Its card shows a small link mark and the real path; it opens, saves and is watched in the target folder. Moving it to the trash, restoring it and deleting it forever act on the link only, never on the folder it points at; duplicating it copies the content into the projects folder. The link is followed one hop only: a link to another link, a broken link, a link to a file or a looping link is skipped (`.design/project-folders.md` §6).
- **Project actions without the launcher**: import `projectActions` from `tingly-design/contract`. After a successful health check, `const actions = projectActions(api, health)` exposes `trash()` and `restore(id)` independently. Pass the original card (including `path`) to `actions.forProject(card)` for `rename(title)`, `duplicate()` and `remove()`. Unavailable functions are `undefined`. Use the returned `name` for copies and restores, and `id` for undo. The host handles confirmation, navigation, errors and refresh; a failed refresh must not repeat a successful write.
- **Duplicate project**: the launcher card menu creates an independent managed copy and focuses its returned key. Both write and explicit copy permission are required; external folders are excluded. See [copy scope](../integration/backend-contract.md#independent-managed-copies).
- **Sub-projects**: a project can hold projects of its own. A project made at a path inside another project's folder (*New sub-project…* in the project menu or a card's menu is the usual New dialog with the location preset) is an ordinary project, and the project that holds it leaves it out of its own files, file watching, git changes and Claude Code request; the holder's .zip carries it, a sub-project's own .zip holds only itself. It is listed flat in the launcher for now (`.design/sub-projects.md`). Claude Code can make a project while it works, in a folder inside the open project's (a script it is allowed, `scripts/new-project.mjs`; the skills and the request say when).
- **A hand edit still goes through the editor's own write-back**: the DOM copy, the minimal patch and the shared journal are the same for every writer.

## 4. Collaboration: versions, replay and a journal

- Each file's version is a hash of its content. A save names the version it was based on; if that no longer matches, the server answers 409 with the current content.
- Every edit in the editor is queued as a function from source to new source and shown optimistically; on a 409 the function runs again on the new version and saves. Two people editing the same file at once both keep their changes.
- Undo locates your own change by its context, so you can undo it even after someone else changed other parts of the same file.
- The journal records every editor's changes (direct, jQuery, Claude, outside, undo), pushes them live to every open editor, and is part of Claude Code's context, so "one more" or "a bit less" is understood.
- Live edit pointers show who is changing what. When Claude Code, a program outside the editor or another editor window changes an artboard, a slide, a motion scene or a doc tab, a mouse cursor in that participant's colour, with its name, rests at the corner of the element or block it changed (which keeps a faint frame) (the editor compares the file before and after the write: `changedSpan` and `pointerTid` in `packages/core/src/pointer.ts`), glides to the next spot it changes and fades a few seconds after it stops. Your own changes in this window show none. Any participant can also announce where it is working with `POST /api/projects/:p/pointer` (`{participant: {id, name?, color?}, file, tid? or block?}`, `file: null` to take it away); every open editor shows it. See `.design/live-pointers.md`.

## 5. Sandboxing

Artboards and AI code run in `sandbox="allow-scripts"` iframes (a different origin, with no access to the editor's cookies or storage), and a CSP blocks network requests (artboards may load only Google Fonts and images). The editor talks to them only through `postMessage`; the protocol is defined in `packages/core/src/protocol.ts`.

## Repository layout

```
packages/core       format parsing, the DOM copy, minimal write-back, human operations, the jQuery session, statement splitting, launcher cards, the 36 design-system looks, project archives and the Claude Design format, PowerPoint import;
                    deck.json, the slide subset check, shapes/icons/connectors; design-system tokens grammar and tokens.css;
                    dashboard datasets, CSV parsing, SQL checks and parameter binding, mark checking; docs block merge and replay, comment anchoring
packages/export     exporting from the browser with nothing to install: a DOM tree to a picture, MP4 or WebM and GIF from frames, mixed audio, inlined web fonts, native-object PowerPoint, Word (.docx) from Markdown, and what each browser can write (.design/export.md)
packages/i18n       the UI strings in English and Chinese (locales/<lang>/<area>.ts), language matching, the translator the server and importer use (.design/i18n.md)
packages/api-client the contract client over one `Transport` (`createApi`): every operation the editor performs against a server, grouped by resource; the browser's fetch / EventSource wiring and its headers stay in `apps/editor/src/api.ts` (contract in `packages/core/src/apiContract.ts`, .design/suite-architecture.md §2.4)
packages/editor-kit store-free editor primitives every surface shares: menus, dialogs, icons, toasts, appearance, storage, import and project-archive helpers; the contract client and the result dialog are passed in, so it never imports the editor or its store
packages/portal the launcher page every surface can mount: project discovery, cards, groups, trash and imports, plus `blocks/`, the store-free list, trash, new menu and archive helper that `tingly-design/react/portal` publishes; the api client, kind previews, the New dialog and the material import dialog are passed in, so it never imports the editor or its store
packages/sandbox    the artboard runtime (template → React, selection, in-place text), the dashboard runtime (dash API + d3) and the jQuery executor, bundled as IIFEs with esbuild
packages/tingly-*  Tingly Box's `@tingly/ui` (MUI theme, icons, primitives), `@tingly/composer` (the request bar's core) and `@tingly/transcript` (the conversation record), copied unchanged under their own names and refreshed by `scripts/sync-tingly-box.mjs` (MPL-2.0 files, .design/design-ui.md)
packages/ui         `@dc/ui`: Tingly Design's own extensions on top of `@tingly/ui` (the CSS size scales, the permission mode picker)
packages/score-bank `@dc/score-bank`: the soundtrack score's sound bank (two SoundFont files, MIT), private; the bundle carries it only when built with `pnpm bundle --with-score-bank`, otherwise the server reads `tools.scoreBank` (.design/optional-features.md)
go                  HTTP handler for existing projects of all six kinds (Go + Goja); cmd/td-server runs it standalone, examples/go-host imports it as a separate module.
apps/server         Hono: file reads and writes with versions, SSE, journal, file watching, delegation to the claude CLI (one conversation per project), exact motion rendering with the machine's own Chrome and ffmpeg, one-click PDF, git commits, project .zip in and out, image generation, dashboard connectors; the `tingly-design` command (cli.ts, commands.ts) and the same commands as MCP tools (mcp.ts)
apps/editor         React + Vite + zustand editors: what every kind shares sits at the root of components/; each kind's app and its state sit in components/<kind>/ (canvas, slides, ds, dash, docs, motion)
projects/           sample projects: tingly-box-console-canvas (canvas), tingly-design-intro-slides (slides), tingly-design-system (design system), tingly-box-usage-dashboard (dashboard), tingly-design-guide-doc (docs, with an Architecture tab), tingly-design-wechat-doc (a doc with every element, for checking the WeChat export), tingly-design-motion (motion); tingly-design-ui-canvas is the editor's own design canvas
scripts/            dash-query.mjs: read-only queries against a dashboard's SQLite databases (for Claude Code); bundle.mjs: the folder a host ships (docs/en/embedding.md); sync-tingly-box.mjs: copies Tingly Box's UI packages into packages/tingly-* (.design/design-ui.md)
.claude/skills/     format references for Claude Code: dc-canvas, slides, design-system, dashboard, docs, motion (read before every delegated task); issue-resolve is the maintainer's issue sweep
artifact/           reference material for the original five types (Design, Slides, Dashboard, Docs, Design System), private
docs/               guides and how-it-works pages: docs/en/ in English, docs/zh/ in Chinese; docs/images/ holds the screenshots
.design/            design notes: why each feature is built the way it is, and what every project kind must support (index in .design/README.md)
e2e/                Playwright end-to-end tests and a mock endpoint for the AI settings test
```

Packages depend on each other in one direction only: `core`, `export`, `i18n` and `ui` import no other package; `api-client` uses `core` and `export`; `editor-kit` uses `core`, `i18n`, `import` and `ui`; `portal` uses `core`, `editor-kit` and `i18n`; `import` uses `core` and `i18n`; `sandbox` uses `core` and `export`; the server uses `core`, `export` and `i18n`; the editor uses those, `import`, `ui`, `api-client`, `editor-kit` and `portal`. `pnpm depcheck` (`.dependency-cruiser.cjs`) fails CI on any other arrow in source code and, inside `core`, between its families (motion, pptx, agent, doc, ds, slide, canvas, dash; `.design/architecture-review-2026-12.md` §4.2) (tests are not checked, and `sandbox` is consumed only as its built IIFEs, never imported). In the server, `app.ts` holds the core routes and mounts one file per area under `routes/`, and `chrome.ts` is the one place that starts the machine's Chrome (render, PDF, page exports).

---

Back to the [README](../../README.md)
