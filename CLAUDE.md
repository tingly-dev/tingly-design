# Tingly Design

A design editor with two-way editing: canvases, slides, design systems, dashboards, docs and motion pieces are plain files under `projects/<name>/`, edited by hand in the editor, by Claude Code, or in a terminal, all through one write-back engine. It runs alone or embedded in Tingly Box.

Start with `docs/en/architecture.md` for how it works and the repository layout.

# Guideline

Tingly Design ships inside Tingly Box and follows the same working conventions as the Tingly Box repository (its `CLAUDE.md` and `.design/`). When this file is silent, do what Tingly Box does.

## UX-First (highest priority)

The product is the core; **UX always comes first**. When UX conflicts with implementation convenience, push UX further rather than diluting it.

**Before building a new feature or changing an existing one, read this repository's [`.design/ux-principles.md`](.design/ux-principles.md).** Its 12 criteria (organize around the user's question; eliminate mode pickers; one word, one meaning; separate orthogonal axes; concrete values over aliases; smart defaults over toggles; diagnostics on the real path; education inside the product; less visual noise; done ≠ locked; hand over the artifact for the next action; scope side effects to the current surface) end in a checklist. Check new features and PRs against it; a deviation needs a stated reason.

## Frontend

- Icons are Tabler (`@tabler/icons-react`); prefer the shared set in `apps/editor/src/components/icons.tsx` and add new ones there when they are reused.
- No UI text in code. Every string a person sees (labels, `aria-label`, `title`, placeholders, toasts, empty states, server errors, starter copy written into new projects) is a key in `packages/i18n/src/locales/en/<area>.ts` with its twin in `zh/<area>.ts`. Components use `useTranslation()`; other editor code imports `t` from `apps/editor/src/i18n.ts`; the server uses `trOf(c)` / `HttpError(status, key, params)`. English is the default and fallback, Chinese is the other shipped language. Write the English and the Chinese together; keep core free of wording (return data such as `AgentStep.op`, let the editor say it). Model-facing prompts and `.claude/skills/` stay English. `pnpm test` fails on a missing key, a mismatched placeholder, or a Chinese string outside the bundles. See `.design/i18n.md`.
- The editor's look is theme tokens (`apps/editor/src/theme.ts`), built from the palettes in `@dc/ui`; use tokens, not raw colours, in editor chrome. Work inside canvases, slides and dashboards keeps its own colours. `packages/ui` (`@dc/ui`, private, source-exported) is Tingly Box's UI layer copied on demand: its whole theme (`theme/base.ts`, `tokens.ts`, `components/factory.ts`, the palettes' token tables), the icons and the primitives ported from `@tingly/ui` and the Projects transcript. Copied files keep Tingly Box's layout and a header naming their source and commit; refresh them with `packages/ui/scripts/sync-tingly-box.mjs`, never edit them here, and put our extensions in `packages/ui/src/session/` (`.design/design-ui.md`). `apps/editor/src/ui/muiTheme.ts` builds the MUI theme from `@dc/ui/theme` under one `MuiProvider` (`StyledEngineProvider injectFirst`, no CssBaseline) — MUI components look like Tingly Box's, not like a re-invention; existing panels stay plain CSS. The editor never imports MUI directly. The request bar is a faithful port of Tingly Box's Composer (`.design/composer.md`), down to its 12px/10-14-6 card and 30px round buttons. A component that moves to MUI keeps its class names (`.prompt`, `.send`, `.attach-chip`, …), which e2e selects by.
- Styles are plain CSS, one file per area under `apps/editor/src/styles/`, pulled in by `styles.css` in cascade order (a later file wins at equal specificity). Put a rule in its area's file; add a file at the position where its rules must win, and keep `agent-dock.css` last. MUI's emotion styles are injected before these files, so an area rule still wins.
- Every side column (the right panel, the slide strip, a doc's tabs and comments, a design system's navigation, a dashboard's data sources, a design system's conversation tab) is resized by dragging its edge and remembers its width: put a `SideResizer` in a new column and a width variable in its CSS, with the old width as the fallback (`apps/editor/src/sideWidth.ts`, `.design/side-columns.md`). A horizontal band whose content varies (motion's element rows, folded by default) has a fixed, draggable height that does not follow its content: a `BandResizer` and an entry in `BANDS` (`apps/editor/src/bandHeight.ts`, side-columns.md §6). The request bar's input box has one too (`BANDS.request`, `BandResizer edge="top"` on its top line): unset it grows with the text, dragged it keeps that height and scrolls inside; the same for every kind and for the conversation column's composer.
- Buttons come in three families: `btn` (text, with `primary` / `outline` / `ghost` / `danger` / `sm`), `tb` (the top bar) and `ib` (an icon button, `ib sm` at 24px). A new icon button is `ib` plus an area class that only states what differs; don't restyle a bare button from scratch.

## AI model settings

Which model answers is set in one dialog (`AiSettings.tsx`); a new model-using feature joins this dialog, not a new place. See [AI model settings](.design/feature-map.md#ai-model-settings), `.design/ai-settings.md` and `.design/image-generation.md`. A delegated run loads no Claude Code settings file (`--setting-sources ""`, so nobody's allow rules or hooks widen its file boundary); what the person set there to connect (`env`, `model`, the credential helpers) is handed back explicitly by core's `userClaudeCarry` (`.design/agent-scope.md`).

## Frontend changes come back with screenshots

A PR that changes anything a person sees (the editor, the launcher, the homepage in `site/`) carries screenshots of the result, in light and dark and in both languages where they differ. They go to the `pr-assets` branch and are embedded in the PR description as images (a table: language by light and dark) from `https://raw.githubusercontent.com/tingly-dev/tingly-design/pr-assets/<path>` (the repository is public, so the link renders in place), and the thread that did the work attaches them to its reply. Run `scripts/compress-pngs.sh <dir>` (pngquant, then oxipng) on the pictures before pushing them, and keep each picture's path and `.png` extension: descriptions link by branch and path, and the branch was flattened to one compressed commit once, so don't grow it with uncompressed files.

## Design the editor in itself

`projects/tingly-design-ui-canvas` is a canvas that draws Tingly Design's own UI: how the pieces fit, the shell every kind shares, the launcher, the top bar and menus, one board per kind (a numbered wireframe with notes and its open questions), the agent bar's states and the theme tokens. Before changing anything a person sees in the editor, find its board and draw the change there first; when a PR changes the UI, it redraws the board in the same PR. Boards use the editor's light token values, real UI wording, and placeholders for content. See `.design/self-design.md`.

# Feature map

Every feature that spans files has a section in [`.design/feature-map.md`](.design/feature-map.md): where it lives, what it promises and the notes that explain it. **Before changing a feature, read its section and the notes it names.**

- **Projects and files**: [Files people bring in](.design/feature-map.md#files-people-bring-in) · [Starter templates](.design/feature-map.md#starter-templates) · [Projects anywhere on disk, git and stages](.design/feature-map.md#projects-anywhere-on-disk-git-and-stages) · [Folder groups and references](.design/feature-map.md#folder-groups-and-references) · [Sub-projects](.design/feature-map.md#sub-projects) · [Project ZIPs and SDK archive gates](.design/feature-map.md#project-zips-and-sdk-archive-gates) · [Trash and deleting pages](.design/feature-map.md#trash-and-deleting-pages) · [Version history](.design/feature-map.md#version-history) · [Claude Design packages and launcher imports](.design/feature-map.md#claude-design-packages-and-launcher-imports)
- **AI and Claude Code**: [AI model settings](.design/feature-map.md#ai-model-settings) · [What Claude Code knows about settings](.design/feature-map.md#what-claude-code-knows-about-settings) · [Messages into a running turn](.design/feature-map.md#messages-into-a-running-turn)
- **Canvas**: [A size change adapts the content](.design/feature-map.md#a-size-change-adapts-the-content) · [Scale content](.design/feature-map.md#scale-content) · [Template values](.design/feature-map.md#template-values) · [Editing template text and line breaks](.design/feature-map.md#editing-template-text-and-line-breaks) · [Expand to edit](.design/feature-map.md#expand-to-edit) · [Moving elements, reordering lists, adding artboards](.design/feature-map.md#moving-elements-reordering-lists-adding-artboards) · [Sections, link cards and picture slots](.design/feature-map.md#sections-link-cards-and-picture-slots) · [Picture crop](.design/feature-map.md#picture-crop) · [The Files tab](.design/feature-map.md#the-files-tab)
- **Slides**: [Presenting and the presenter view](.design/feature-map.md#presenting-and-the-presenter-view) · [PowerPoint exchange](.design/feature-map.md#powerpoint-exchange) · [Slide layouts](.design/feature-map.md#slide-layouts) · [HTML decks and deck.css](.design/feature-map.md#html-decks-and-deckcss) · [The single-file HTML](.design/feature-map.md#the-single-file-html)
- **Docs**: [WeChat Official Account export](.design/feature-map.md#wechat-official-account-export) · [A doc wears a design system](.design/feature-map.md#a-doc-wears-a-design-system) · [Doc picture captions](.design/feature-map.md#doc-picture-captions) · [Markdown without a project](.design/feature-map.md#markdown-without-a-project)
- **Design systems**: [Read-only design systems](.design/feature-map.md#read-only-design-systems) · [Generated files and the system page](.design/feature-map.md#generated-files-and-the-system-page) · [Theme switch and design-system sync](.design/feature-map.md#theme-switch-and-design-system-sync)
- **Dashboards**: [What a dashboard or deck drew wrong](.design/feature-map.md#what-a-dashboard-or-deck-drew-wrong) · [Visual shorts](.design/feature-map.md#visual-shorts)
- **Motion**: [Animated GIFs](.design/feature-map.md#animated-gifs) · [Deck to motion](.design/feature-map.md#deck-to-motion) · [Narration and captions after the video](.design/feature-map.md#narration-and-captions-after-the-video) · [Soundtrack scores (in trial)](.design/feature-map.md#soundtrack-scores-in-trial) · [Typed motion tools for agents](.design/feature-map.md#typed-motion-tools-for-agents) · [The motion stack](.design/feature-map.md#the-motion-stack) · [One continuous shot](.design/feature-map.md#one-continuous-shot) · [Scrolled long page](.design/feature-map.md#scrolled-long-page) · [Recipes, flat 3D and generated effects](.design/feature-map.md#recipes-flat-3d-and-generated-effects)
- **Across kinds**: [Importing from a project](.design/feature-map.md#importing-from-a-project) · [Pages across kinds](.design/feature-map.md#pages-across-kinds) · [Linked pages](.design/feature-map.md#linked-pages) · [Prototype links](.design/feature-map.md#prototype-links) · [Review remarks](.design/feature-map.md#review-remarks) · [Page links](.design/feature-map.md#page-links) · [Project-wide search](.design/feature-map.md#project-wide-search) · [Multi-select and batch editing](.design/feature-map.md#multi-select-and-batch-editing) · [Move and resize modifiers](.design/feature-map.md#move-and-resize-modifiers) · [Live edit pointers](.design/feature-map.md#live-edit-pointers) · [Copy as Markdown](.design/feature-map.md#copy-as-markdown)
- **Hosts, SDK and exports**: [Embedding, the SDK and capability gates](.design/feature-map.md#embedding-the-sdk-and-capability-gates)
- **Build, command line and release**: [CI and releases](.design/feature-map.md#ci-and-releases) · [The command line](.design/feature-map.md#the-command-line) · [Repository layout in detail](.design/feature-map.md#repository-layout-in-detail)

## Rules that hold everywhere

These come from the feature map's sections; they apply to every change, whatever feature it touches.

- What a person brings in (attachments, an imported page, picture or Markdown file) is kept under `uploads/` and referenced from there, never copied; the exceptions are a dashboard's `data/` and a design system's own fonts and assets.
- Reach a project's folder through `projectDir(name)` (it also resolves a symbolic link in the projects folder to its target's real path); never build a project or sub-project path by joining `PROJECTS_DIR` or the parent's path.
- Local state (`.git`, `renders/`, `.runs.json`, `.claude-session.json`, `.transcript.jsonl`, `.image.json`, `.history/`) never goes into a project `.zip`.
- A design system's generated files (`tokens.css`, `manifest.json`, `api/`, the README's appendix) are written by `regenDs`, never by hand.
- A theme switch writes plain values into files, never `var()`; a doc keeps only `designSystems` and `theme`, never colours.
- Claude Code reads referenced projects and linked-page copies and never edits them; a delegated motion run may outline and sample, never edit through the typed tools.
- An agent run's file access is core's `AgentScope` (`.design/agent-scope.md`): `default` permission mode, edit rules only for the project folder, never a bare `Read` / `Edit` / `Write` / `Glob` / `Grep` or `acceptEdits`; `AgentSession` refuses a request outside the scope, or one whose reach on files cannot be told (a shell, an unknown tool), before anyone is asked. A new agent path or host goes through `agentBrief`'s scope, not its own options.
- Motion timing has one planner and one sampler (`.design/motion-stack.md`); read it before touching motion timing, and keep the sandbox's `sceneAnim.ts` the only player copy.
- Modules of `@dc/core`, `@dc/i18n`, `@dc/import` and `@dc/api-client` must not act on being imported (`"sideEffects": false`).
- `editEngine.ts` imports the store, never the reverse; `@dc/portal` and `@dc/editor-kit` never import the editor or its store.
- Never infer a backend operation from a browser export being visible; capabilities come from the host and `Health`.

# Keep these in sync (read this before every change)

Three things drift silently when a session forgets them. Each PR that touches one of them updates it in the same PR, not in a follow-up.

## 1. This file

Update `CLAUDE.md` when a PR adds a project kind, a package or app, a cross-kind feature, a convention, a test suite, or a doc that future sessions must read first. If you had to discover something by reading code that a new session would need on day one, it belongs here or in a doc linked from here. Keep this file to rules and pointers: a feature's paragraph goes into its section of `.design/feature-map.md`, with one link in the feature map above, and a rule every change must follow goes under “Rules that hold everywhere”.

## 2. `.design/`

`.design/` holds the design notes: why a subsystem looks the way it is, the options weighed, what was decided and what is still open. `.design/README.md` is the index, with a row per note grouped by topic.

- **Before** building a feature or changing a subsystem, read the index and the notes it points to.
- The conversation record's presentation is `.design/chat-transcript.md`; its board is “Conversation transcript” in `projects/tingly-design-ui-canvas`.
- **With** each PR whose core is a new feature, a new project kind, a new file format, a protocol or a non-obvious trade-off, write a note or update the existing one, and its row in the index. A bug fix, a rename or copy change usually needs none; say so in the PR if you skip it.
- Follow the maintenance rules at the top of `.design/README.md` (the same as Tingly Box's): current contract, implementation status, history and proposals kept apart; diagrams in a separate `<topic>.pencil.md`; renames update every reference.
- A note describes the design and the reasoning: the problem, the options weighed, what was decided and why, what is still open. It is not a changelog: no PR numbers, commit hashes or "in this PR we…"; that belongs in git history and the PR description. When the design changes, rewrite the note to the current design instead of appending an entry.
- A note says its status on the first line after the title (`方案` / `研究` / `已实施` …). Keep implemented facts, proposals and history apart.
- `docs/` is the other half: user guides (`docs/*/guide/`) and how-it-works pages (`architecture`, `theming`, `embedding`, `development`). Those are written in both `docs/en/` and `docs/zh/`; change both. `.design/` notes are written once, in either language.

## 3. Features that span project kinds

Most editor features are not "canvas features": the prompt bar, attachments, themes, the UI language, the journal and undo, host messages, export, the launcher card, Claude Code delegation (a project keeps one Claude Code conversation on the server, `.claude-session.json`, which every request continues unless it asks for a new one, `.design/agent-panel.md`) all have to work in every kind. Every kind, motion included, has to plug into every one of them, and so does any kind added later.

**Read `.design/project-kinds.md` before adding a kind or a feature that any kind can reach.** Most per-kind differences are `Record<ProjectKind, …>` tables (`KIND_TRAITS` in core's `kinds.ts` for yes/no questions such as `isPageKind` / `isDsKind`, `OUTLINE`, `CHECK`, `CARD`, `STARTER`, `DELEGATE`, `KIND_CLI` (the command line's sizes, export formats and pick), `Console.tsx`’s lazy `KIND_LOADERS`, portal `META`, `PREVIEW`, `KIND_NEW` (the New dialog's questions); `.design/kind-registry.md`), so a new kind fails to compile until each has an entry; don't add another `kind ===` chain where a table fits. It lists every place a kind is registered (core, server, editor, launcher, skills, samples, docs, e2e) and a matrix of which cross-kind features each kind supports, with the known gaps. When you change either, update the matrix in the same PR, and give every ✓ its suites (or the reason none checks it yet) in `e2e/coverage.json`; `pnpm test` fails when the two disagree. When a feature deliberately skips a kind, write that down in the matrix with the reason, so the next session knows it is a choice and not an omission.

Rules of thumb:

- Build a cross-kind feature once, in a shared component or module (`RequestBar` (the one request bar, a card of three rows: head, box, toolbar, `.design/composer.md`; `PromptBar` adds the pointed-at target for canvas, slides and motion, `AskClaude` serves the kinds without one), `RunFeed` (the floating bar's run card is compact — the request in one ellipsised line above the state line, then one summary line of totals and time plus single-line records; clicking the summary, a record or "open in the conversation" opens the conversation column at that turn, and nothing expands in place; failure keeps one readable line; `.design/composer.md`, `.design/agent-feedback.md`), `ChatMarkdown` (an answer read as GitHub-flavoured Markdown with x-markdown, sanitized: raw HTML in an answer is shown as text, never markup (`rawHtmlAsText`, `CHAT_MARKDOWN` in `chatMarkdown.ts`), code frames with a language and Copy, links only http/https/mailto, only http(s) pictures loaded, streaming chunks drawn in place; falls back to the older marked + DOMPurify renderer when x-markdown cannot load; `.design/conversation-markdown.md`), `AgentBar` (the prompt at the bottom by default, or at the foot of the conversation, which is one tab of the right column in every kind while the built-in agent is there (`pane: 'chat'`, `paneIds`; first in every tab strip: before the inspector's tabs in canvas, slides and motion, before Comments in docs and Sources / Code in dashboards, alone in a design system's own right column; no tab and no placeholder when a host turns the agent off, keeps its own chat or the backend has none): the shared tab strip is `panel/SideTabs.tsx`, `ChatBody` draws the transcript and the bar's input at its foot, `ChatSlotsProvider` only holds that slot, the record keeps every turn, which the server stores in `.transcript.jsonl`; the kind's own left list stays where it is; `.design/agent-panel.md`, `.design/chat-panel.md`), `LayerTree`, `attachments.ts`, `NoteBox`, `ImportHere`, `Dialog` (every modal: backdrop, Esc, focus in and back, Tab kept inside, `.design/dialog.md`), `Menu` (the one popover menu every context menu, row menu and bar menu draws, MUI-drawn: the first item takes focus at open but no row is painted until the arrows, Tab or the pointer, and the pointer's and keyboard's rows never light together; `.design/menu.md`), `TopBar` (the one top bar of every kind: `ProjectMenu`, the name, `SyncStatus`, the kind's own actions, then one "more" menu with report an issue, star, language and look; floating bars keep only tools, `.design/top-bar.md`), `FileMenu` (the one Import / Export menu each kind hands its export list to, placed in the `TopBar`), `Search` (the one Cmd/Ctrl+K dialog: project-wide search plus the command palette; core `palette.ts` holds the command registry and matching, the editor's `palette.ts` enables each command from the kind and state and runs it, and export commands reuse the items `FileMenu` offers through `headless.ts`; `.design/search.md`, `.design/command-palette.md`), `SyncStatus`, `PreviewAs` (the top bar's "Preview as" menu for a work's own look: a dashboard's light / dark page, a design system's theme; the editor's own look stays under "more"), `shortcutHelp.ts` (`KIND_SHORTCUTS`, the keys of each kind as data behind the "Keyboard shortcuts" dialog (the "more" menu or `?`) and the inspectors' key lines; a key added to a handler gets its row there and its words in `common.shortcut.<id>`), `SHOW_VIEW` in `views.ts` (the `Record<ProjectKind, …>` table of how a board, slide, tab or design-system page is shown by id or name: the command line's `--board` / `--slide` / `--tab` / `--view`, `check --snapshots` and the export menu go through it, so a kind never hands its own `pick` to `FileMenu`), `PaneToggles` (the conversation button first, then a kind's right-hand panes: `KIND_PANE_IDS` in `panes.ts` lists a kind's own panes and `paneIds(kind)` adds `chat` while the built-in agent is there, the store holds the one open `pane`, `togglePane` / `openPane` / `toggleChat` change it, and `TopBar` draws the buttons; never a per-kind `side` / `rail` flag or button), `ProjectMenu`, `InlineRename` (renaming in place), `Segmented` (joined choice buttons), `RowMenu` (a list row's ⋯ menu), `ItemMenuItems` (what a slide, scene or tab's menu offers, in one order), `insertPageAfter` (core `deck.ts`, new and duplicated slides and scenes; paste shares `pageInsertIndex` but not replay order; only slides reconcile missing entries, `.design/cross-kind-consistency.md` §4.2), `offerUndo` in `undoRemove.ts` (removing a slide, scene, tab, artboard or thread is not asked about: the toast carries Undo; only what cannot be restored, a design system's binary assets, asks, through `askConfirm`; never `confirm()`), `LOCATE` in `locate.ts` (the `Record<ProjectKind, …>` table of how a file a run changed is shown in each kind; no per-kind `onOpen`), `imageExportItems` (the save / copy PNG pair), `host.ts`, `theme.ts`, `local.ts` (what the browser remembers, and files handed to the person), `hooks.ts` (an element's size)), and wire it into every kind's app. Don't copy it per kind.
- Anything a feature tells Claude Code about a kind (paths, what a file may reference) also goes into that kind's skill under `.claude/skills/<kind>/SKILL.md` and its system prompt in `packages/core/src/agentBrief.ts` (the one copy Node and Go both use).
- Test it in each kind it claims to support, or say in the PR which kinds were not tested.

A deck's downloaded HTML has a paged and a long view (`packages/core/src/deckPlayer.ts`, `.design/single-page-html.md` §9–§10): `deck.json` `longStyle` (`clean` | `story` | `cinematic`) dresses the long view — section label from `sections`, scroll-driven entrances (`data-long` per page; Firefox falls back to a trigger), `data-depth` drift in cinematic — and the player marks the pages on screen (`data-vis`) so imported moving artboards play only there. `pnpm e2e slide_player`.

# Layout

```
packages/core       formats, write-back, prompts and per-kind logic; pure, `sideEffects: false`
packages/export     exporting from the browser with nothing to install (pictures, video, GIF, audio, fonts, Word, PowerPoint)
packages/i18n       UI strings for every language and the translator the server and importer use
packages/api-client the contract client (`createApi`) over one `Transport`; contract in core's `apiContract.ts`
packages/editor-kit store-free editor primitives every surface shares (menus, dialogs, icons, toasts, appearance, storage)
packages/portal     the launcher page every surface can mount; never imports the editor or its store
packages/sandbox    artboard, dashboard and motion runtimes and the jQuery executor, as IIFEs
packages/import     HTML and SVG → canvas importer
packages/ui         Tingly Box's UI layer copied on demand (`@dc/ui`); never edit the copied files
go/                 the Go project backend (`NewHandler`), `go run -C go ./cmd/td-server` standalone; rules Go must share with Node run as core's own code in Goja (`go/core.js` from `go/script/core-entry.ts`, regenerated and checked by `node --import tsx go/script/core.mjs [--check]`, which also records Node's answers in `go/testdata/*.json` that Go tests must match); a new Go operation gets a `BackendCapabilities` key, never `legacyBackend()`; what needs a browser is the host's, like `Options.Agent`: `Options.Pages` (a `PageRenderer`) draws a page as a PNG for linked pages (`linkedPages`, `.design/go-linked-pages.md`, reference `examples/go-host/render.go`, browser check `apps/editor/test/backend_linked.py`); `Options.Git` (a `GitRunner`, `CommandGit()` or the host's) turns on Commit and Stages with Node's routes, only the project's own repository, by core's `projectRepo` as Node (`.design/go-git.md`, `.design/project-git.md`)
apps/server         Hono server and the `tingly-design` command (CLI and MCP)
apps/editor         React editors: one Zustand store (`store/`), shared components at `components/`, one kind per `components/<kind>/`
projects/           sample projects, one per kind; `tingly-design-ui-canvas` is the editor's own design canvas `tingly-design-architecture-canvas` draws the code's own architecture (layers, runtime topology, refactor hotspots; development only; `.design/architecture-review-2026-12.md`).
.claude/skills/     format references Claude Code reads before every delegated task, one per kind; plus issue-resolve
.design/            design notes (index in .design/README.md, feature map in .design/feature-map.md)
docs/en, docs/zh    guides and how-it-works pages, both languages
e2e/                Playwright suites per kind and per cross-kind feature, a mock model
evals/              agent evaluation (`pnpm eval`, not in CI)
artifact/           private reference material; never publish
```

Each package's details, and what to know about it on day one, are in [Repository layout in detail](.design/feature-map.md#repository-layout-in-detail).

# Embedding

Before changing the SDK, the backend capability contract, package exports or the host messages, read [Embedding, the SDK and capability gates](.design/feature-map.md#embedding-the-sdk-and-capability-gates) and the notes it names (`.design/design-sdk.md`, `.design/suite-architecture.md`, `.design/react-sdk.md`, `.design/sdk-package.md`). Keep workspace packages private; a proposed subpath is not a shipped API.

# Build and test

```bash
pnpm dev            # server + editor
script/check/all    # local CI: the same commands GitHub CI runs (typecheck, tests + coverage, knip, depcheck, architecture, bundle, host start); see docs/en|zh/development.md
pnpm test           # core, import and i18n unit tests, and the matrix's e2e coverage (e2e/coverage.json)
pnpm eval           # agent evaluation: the same design tasks by skill + command line, by MCP, and by the editor's own delegate route, with a comparison table (costs money; not in CI)
pnpm e2e            # every e2e suite with what each needs started, one table and e2e/out/report.md (--smoke, --list, names, --shard I/N, --jobs N)
pnpm verify --changed # smoke ∪ impact suites for this diff, why and the budget (--dry-run, --json, --list-suites, --all; `baseline-debt` lists the screenshot debt read-only; .design/verification-baseline.md, e2e/impact.json)
pnpm perf           # large-project benchmark: 40 doc tabs, 80 slides, 300 canvas items; e2e/out/perf/report.{json,md} (also `pnpm e2e perf`; guards in e2e/perf.py, design in .design/performance.md)
pnpm typecheck
pnpm knip           # dead code: unused files, exports and dependencies (knip.json; CI fails on new ones)
script/check/architecture # source boundaries: Portal, lazy kind entries, browser, workspace and SDK names (script/check/arch, .design/harness.md)
pnpm depcheck       # which package may import which (.dependency-cruiser.cjs; the same table as docs/en/architecture.md)
pnpm build
node scripts/check-sdk.mjs # after bundle: offline tarball install, CLI, HTTP, React, types and browser build; SDK_CHROME runs production preview (.design/sdk-package.md)
pnpm bundle         # dist/tingly-design/, the folder a host ships (and the npm package)
pnpm tingly-design  # the command line from source; the bundle's cli.mjs is the npm `bin`, server.mjs is `serve`
```

CI runs the unit tests, typecheck and the bundle on every PR; e2e runs nightly, on release tags, and on PRs as the smoke subset plus what `pnpm verify --changed` derives. Releases are tag-driven. **Never publish or push a release tag without a maintainer asking.** Anything added to the bundle ships to npm, so keep `scripts/bundle.mjs` naming only what it needs and keep the bundle small (`.design/bundle-size.md`). Details: [CI and releases](.design/feature-map.md#ci-and-releases).

The command line names each command after the editor's word for the same action; a new command goes into `commands.ts`, gets its CLI output and, when an agent needs it, an MCP tool. Details: [The command line](.design/feature-map.md#the-command-line), `docs/en/cli.md`.

Server events go through `apps/server/src/log.ts` (`log.level`, `log.format: "json"` in the `DC_CONFIG` file), never bare `console.*`; a new delegation path logs its start and outcome there (`.design/server-log.md`).

End-to-end suites are listed in `docs/en/development.md` (one per kind, plus `launcher`, `dialogs`, `templates`, `search`, `palette`, `folders`, `git`, `versions`, `theme`, `i18n`, `layers`, `embed`, `attach`, `import_here`, `import_board`, `prototype`, `run_feed`, `external_edit`, `pointer`, `tweak_text`, `template_values`, `content_values`, `theme_switch`, `chat_panel`, `chat_copy`, `chat_interject`, `agent_requests`, `side_resize`, `follow_up`, `review`, `delegate`, `export_image`, `export`, `export_menu`, `image_gen`, `archive`, `claude_design`, `pptx`, `pptx_edit`, `slide_to_motion`, `check_snapshots`, `baseline` (the editor's screenshots against the `e2e-baselines` branch; a picture that differs is a `WARN` that `e2e/run.py` reports, annotates and uploads as `e2e-baseline-diffs-<slice>` without failing the run or a release, the nightly patrol keeps an `e2e-baseline` issue open meanwhile; re-recorded by hand from the E2E patrol workflow), `perf` (the large-project benchmark; its own fixtures and servers, see `.design/performance.md`)); add new suites to both language versions of that table, and to the `SUITES` table in `e2e/run.py` (`pnpm e2e`), which names what each suite needs started. A suite that fails with `net::ERR_NETWORK_CHANGED` (the machine's network interfaces changing) opens its browser contexts with `shielded_context` from `e2e/common.py`; `DC_E2E_SHIELD=1` does it for every suite (slower, so off by default). A suite that works only on projects it makes itself, reads nothing server-wide and times nothing is listed in `PARALLEL` in `e2e/run.py`, so `--parallel N` runs it beside others on one server. The browser checks in `apps/editor/test/` run as the suites `editor_host`, `backend_node` and `backend_go` (`e2e/editor_checks.py`, about 2, 4 and 6 minutes); a script that loads pages from a server calls `shield(page, base)` (`apps/editor/test/stable.py`), because Chrome fails requests with `ERR_NETWORK_CHANGED` on a machine whose network interfaces come and go.

# Issues

A scheduled sweep every 5 hours runs `.claude/skills/issue-resolve/SKILL.md` over this repository's issues: team issues (owners, members, collaborators) go to analysis and a draft PR, external issues get one short evaluation comment and wait for a maintainer. Its stage lives in a hidden `<!-- issue-resolve stage=… -->` marker on its comments. Issues come in through the forms in `.github/ISSUE_TEMPLATE` (Feature / Bug / Feedback / Other plus an area); `issue-area.yml` turns the area into an `area/<name>` label and a `feat(motion):` title, and the sweep reads those labels. See `.design/issue-resolve.md`.

The homepage on GitHub Pages is `site/`, built and deployed by `.github/workflows/pages.yml`; the tingly-design-motion promo on it is rendered in CI by `scripts/build-site.sh`, not committed. See `.design/release.md`.

# Pull requests

Follow `.github/pull_request_template.md` (the same as Tingly Box's) for PR title and description. The title is `type(scope): what changed`. The description starts at `## Summary` with no header above it, then `## Key Changes`, within the template's length caps. Everything that is not about the change (requester, thread / session links, hidden markers) goes in a short, plain footer after a `---` rule; no badges, banners or "Generated with" lines.

- Screenshots go to the `pr-assets` branch, not into the feature branch.
- Say in the description which `.design/` note and which `CLAUDE.md` section the PR updated, or why none was needed.
