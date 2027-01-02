# Project HTTP backend (Go + Goja)

An independent, single-process implementation of the project file subset of
`packages/core/src/apiContract.ts` and `apiTypes.ts`. No Node, Hono, npm build,
Box service or JS installation is needed. It does not serve the editor itself.

## Import from another Go module

The module root is package `design`, not a command. For a local checkout add
these lines to the consumer's go.mod (adjust the relative path), import
`"github.com/tingly-dev/tingly-design/go"` and run `go mod tidy`:

```go
require github.com/tingly-dev/tingly-design/go v0.0.0
replace github.com/tingly-dev/tingly-design/go => ../tingly-design/go
```

```go
h, err := design.NewHandler(design.Options{ProjectsDir: root, BasePath: "/design"})
if err != nil { return err }
defer h.Close() // in the server lifetime, not the route registration function
mux := http.NewServeMux()
mux.Handle("/design/", auth(h)) // your session middleware
return http.ListenAndServe("127.0.0.1:4320", mux)
```

Pass the full path: the handler alone removes `/design`. For Gin use a group
`g := router.Group("/design")`, `g.Use(authMiddleware)` and
`g.Any("/*path", gin.WrapH(h))`. Protect **all** routes including events and raw;
keep streaming flushes and request cancellation intact. `Options.APIToken` adds
an independent Bearer check; omit it when host middleware handles access.
The library reads no environment variables. Use separate project roots for
independent writers. On shutdown stop accepting work, call `Close` to signal
streams and release the root, and drain the host server. Close is idempotent.

The [standalone consumer](../examples/go-host/) has its own go.mod. From the
repository root run `go test -C examples/go-host -race ./...` separately and
`go run -C examples/go-host . -projects "$DC_PROJECTS"` for the public loopback
demo at `http://127.0.0.1:4320/design`.

## Run

Migration: replace `go run .` in `apps/server-go` with
`go run -C go ./cmd/td-server` from the repository root. The old directory is
removed. The environment and `-addr` are unchanged; use an absolute project path.

From `go/` with Go 1.26+ (dependencies pinned in go.mod/go.sum):

```sh
go test ./...  # uses the repository samples of all six kinds
go test -race ./... && go vet ./...
export DC_PROJECTS="$(mktemp -d)"
cp -R ../projects/tingly-box-console-canvas "$DC_PROJECTS/demo"
go run ./cmd/td-server -addr 127.0.0.1:4319
```

Point the host at `http://127.0.0.1:4319` and project `demo`. Set
`DC_BASE_PATH=/td` to mount under `/td` (also append it to the host URL,
not `/api`). `DC_PROJECTS` must be an existing directory of existing project
folders. Writes are real; use disposable copies. Stop with Ctrl+C.

`DC_API_TOKEN` is optional. When set, all endpoints require `Authorization:
Bearer …`, except EventSource can instead supply `?token=…` on `/events`.
Never put it in resource URLs. Keep access logs free of query strings.
Browser assets are advertised only without a token. In private mode use a
same-origin host adapter that authorizes resource requests and adds the header
server-side; this binary neither trusts proxy headers nor detects that setup.
Use loopback and a trusted projects tree. For a remote deployment put TLS,
origin checks, user authorization and quotas at the host. This is one shared
credential, not per-project access control. No general cross-origin API access.

## Agent

Set `Options.Agent` to turn on the editor's built-in agent (request bar,
conversation column, run card): health says `agent:true`, `claudeCli:true`
and the handler serves `delegate`, `delegate/{id}` (stop), `delegate/{id}/message`,
`transcript` and `conversation` as Node does. Nil changes nothing.

The `AgentRunner` only executes one Claude Code turn: run it in `AgentRun.Dir`
(the project folder) like `claude -p --output-format stream-json --verbose
--input-format stream-json --replay-user-messages --include-partial-messages
--permission-mode <PermissionMode> --append-system-prompt … [--resume …]
--add-dir <AddDirs>`, as a Tingly Box Projects thread runs: the person's own
Claude Code settings, CLAUDE.md, plugins, hooks and MCP load, and the runner adds
no `--setting-sources`, `--safe-mode`, `--tools` or permission rules (see
[.design/agent-scope.md](../.design/agent-scope.md)). The runner supplies the
address, key and model itself; when its gateway must win over the person's own
`settings.json` `env`, it passes that env with `--settings`. It should yield every stdout line from `Messages()`, take
`Send` as a stream-json user message while the turn runs, end the turn after
the final `result` (or on `Stop` / ctx), and report how it ended from `Wait()`.
The handler writes the prompts, `.claude-session.json`, `.transcript.jsonl`
and the SSE `delegate` events in Node's format, so either server continues the
same conversation. Go has no `check` command, image generation or reference
folders; see [.design/go-agent.md](../.design/go-agent.md).

`go/agentfake` is a scripted runner for tests (no model): `go run ./cmd/td-server
-fake-agent` serves it. The prompts and the turn's rules are core's
(`packages/core/src/agentBrief.ts`, `agentSession.ts`), run in Goja: after changing
them regenerate `core.js` with `node --import tsx go/script/core.mjs`; after changing
a skill regenerate `skills/` and `testdata/agent.json` with
`node --import tsx go/script/agent.mjs` (both take `--check`). The browser check is
`python3 -I apps/editor/test/backend_agent.py` after building the sandbox.

## Linked pages

Set `Options.Pages` to turn on linked pages ("A page from another project…" in
canvas, slides, motion and docs): health says `linkedPages:true` and the
handler serves `link-sources`, `link-page`, `link-check`, `link-refresh`,
`link-poster`, `link-undo` and `link-unlink` as Node does, with Node's records
and file layout. Nil changes nothing.

The `PageRenderer` only draws one page as a PNG: open your own editor at
`<editor>?p=<Project>&lang=<Lang>` in a browser that carries the person's
session (a cookie for the editor's address, never an extra header), wait for
`window.tinglyDesign`, call `pick(Pick)` when Pick is set, then `run(Item)`,
and return the `image/png` file it gave back. Keep the browser's sandbox on.
The handler checks the bytes are a PNG, draws one page at a time, and holds no
lock while you draw (the editor calls this API back). `examples/go-host`'s
`ChromeRenderer` is a standard-library reference over
`--remote-debugging-pipe`; see [.design/go-linked-pages.md](../.design/go-linked-pages.md).

## Score sound bank

The module never carries the soundtrack score's sound bank (about 9 MB): it is
the private workspace package `packages/score-bank`, which the npm bundle also
leaves out unless built with `--with-score-bank`
([.design/optional-features.md](../.design/optional-features.md)). A host that
wants scores to sound sets `Options.ScoreBank` to the paths of its
`score-bank.sf3` and, optionally, `score-piano.sf3`. The handler then serves
`GET /api/score-bank` (`?pack=piano`), and health says
`addons: {scoreBank: "ready"}`. Nil leaves the route out. The editor still
shows scores only where they are switched on (`?score=1` for a Go host).
A host that embeds the React SDK rather than the standalone editor serves the
renderer a route that mounts `DesignEditor` with `features.headless` (see
"React editor as a page renderer" in `docs/en/embedding.md`); there is no need
to ship the standalone editor for it.
The browser check is `RENDER_CHROME=<chrome> python3 -I apps/editor/test/backend_linked.py`
(`LINKED_EDITOR=sdk` for the SDK page).

## Dashboard queries

Health grants `query` when this build can open SQLite (`mattn/go-sqlite3`
needs cgo; a `CGO_ENABLED=0` build leaves `query` false and the editor says
live queries aren't available). `POST /api/projects/{p}/query` runs the
`sqlite` connector's `query` and `schema` tools over databases under `data/`,
opened read only, and answers as Node's `apps/server/src/connectors.ts` does.
The SQL rules and filter binding are core's own code run in Goja: `go/core.js`,
generated by `node --import tsx go/script/core.mjs` (`--check` fails when it or
`testdata/query.json`, Node's answers to the sample queries, is stale).

## Version history

Health grants `history`: `versions` (list, save with a note, diff, restore)
and doc tab history (`history`, `history/item`, `history/deleted`) on disk in
Node's layout under `.history/` (`versions/<id>.json` manifests by SHA-256,
`objects/<hash>` once per content, `tabs__<id>.md/` tab texts), so a project
keeps its history between the two servers. A write is followed by an automatic
version once the burst is quiet (1.5 s), at most one per 5 minutes; Node's
retention defaults apply (newest 30 automatic versions, 30 days; manual and
restore points stay). Diff, sameness, retention and the page count are core's
code in `go/core.js`. A restore keeps the current state as a version first,
writes the files with the usual events and journal line, and is refused (409
`delegateRunning`) while the host agent runs on the project.

## Design systems

Health grants `designSystems`: install a project design system or a built-in
look into a canvas, deck or doc (`POST /api/projects/{p}/design-systems` with
`{from}` or `{look}`), remove it (`DELETE …?namespace=`), check installed
copies against their sources (`POST …/check`) and read a source for Sync
(`GET …/source?namespace=`). The copy, the index record, a deck's typefaces and
the painted starter cover are core's code (`dsCopy`, `dsRecord`, `dsRemove`
in `go/core.js`); `testdata/ds.json` holds Node's files and answers, which Go
reproduces byte for byte (times aside).

A design-system project's generated files (`tokens.css`, `manifest.json`, the
`api/` cards and the README's "Consuming this system" appendix) are rebuilt as
Node's `regenDs` does, by core's code (`dsRegenReads`, `dsRegen`) and at the
same moments: when its files are read (opening), after a write, delete or
upload of a source (`tokens.json`, `design-system.json`, `components/`,
`assets/`, `fonts/`, a section `*.md`) and when the watcher sees an outside
change to one. Each rebuilt file is published as a `file` (or `delete`) event
and not journaled. `testdata/regen.json` holds Node's files and events after
each kind of change, which `regen_test.go` reproduces byte for byte.

## Git

`Options.Git` (a `GitRunner`; `design.CommandGit()` runs the git on PATH, or
pass the host's own) turns on the `git` capability and the routes Node serves
for the change log's Commit and Stages (`GET /api/projects/{p}/git`,
`POST …/commit`, `GET …/git/stages`, `POST …/git/restore`), in Node's shapes
(`.design/project-git.md`, `.design/project-stages.md`). Nil leaves them off
(404, `git:false`); `td-server -git` uses the git on PATH.

- A commit takes the project's folder only, without its sub-projects or the
  local state (`.history/`, the journal, sessions, transcript, `renders/`, …).
  With no repository the commit dialog's `init` gives the project one of its
  own in its folder, with a `.gitignore` of that local state.
- Only the project's own repository is used: its work tree's top is the
  project's real folder and its git folder lies inside it (core's
  `projectRepo`, the rule Node runs, called through Goja). A repository around
  it (the projects folder, a home folder kept in git, the code repository a
  linked folder sits in) or a `.git` file pointing elsewhere is never touched:
  the project reads as having none and `GET …/git` names it as `outer`.
- A jump back writes, through the project's session as a normal change (file
  events, one journal entry, Undo in the editor), only regular files the
  backend itself keeps (no symbolic links, submodules, hidden paths, local
  state or sub-projects); refused while the agent works on the project (409
  `delegateRunning`); git history is untouched.
- Hooks and fsmonitor never run (`-c core.hooksPath=<null>`), and nothing
  reaches a remote, so no credential is asked for.
- A project made with `createProject` still takes no `git: true`
  (`unsupportedGit`); the first confirmed commit makes the repository.

## Boundaries

Like Box's `internal/server/server_webui_api.go` and `internal/middleware/auth.go`,
configuration enters at startup, routes share authentication and failures carry
stable codes. Go's standard HTTP mux suffices here; no Box-specific JWT, Gin
or global config. Handler → project session → scoped filesystem. No alternate
wire protocol: compare `apps/server/test/contract.test.ts` and the shared
backend verifier. Unsupported routes return 404, not fake successes.

- Health advertises the [operation matrix](../docs/integration/backend-contract.md):
  project discovery, managed blank creation, duplication, title changes, trash and restore,
  file writes, events, journal, entries, asset inventory, uploads and dashboard queries. Browser
  raw access (`assets`) is separate and off with a token. No purge, aliases,
  linked folders or general export. The agent is the host's
  (`Options.Agent`), and so are drawing linked pages (`Options.Pages`) and
  running git (`Options.Git`, below) and the score sound bank (`Options.ScoreBank`); version history is below.
- Project ZIP is separate: `archive:true`, `archiveFull:true`,
  `importArchive:true`, `claudeDesign:true`, `export:false`. Hosts must authorize the source for
  reads and require creation/write permission on import. Both use the normal
  Bearer middleware, not the EventSource query-token exception.
  - `GET /api/projects/{p}/archive?journal=0&systems=0` returns a format-1
    `application/zip` (`archive(p,false)`). The default (`archive(p,true)`)
    adds the change log as Node's `.journal.jsonl` (a Node log first, then
    Go's entries) and, for a canvas or deck, each installed design system
    project as a folder beside it, named in the manifest. Only managed folders,
    with the duplication allowlist and credential-name filter below. No
    content-level secret scanning; review user-authored text and uploads.
  - `POST /api/archive?file=example.zip` takes raw ZIP bytes. Optional
    `&projectName=<managed-id>` requires exactly that unused name (409 if
    taken, including links); otherwise the name comes from the manifest,
    single enclosing folder or file name, adding `-2`, `-3`, … as needed.
    Six kinds, one project only. Returns `{name,systems:[],notes}`. A Node
    full archive retains installed `ds/` snapshots but not standalone systems
    or journals: notes have `key` `archiveSystemsSkipped`, `archiveJournalSkipped`
    or `archiveFilesSkipped` (with `params.count` for filtered files). No
    Office, Markdown or Claude Design conversion. Index must be a JSON object;
    HTML, scripts and project semantics are not validated or executed here.
  - `GET /api/projects/{p}/claude-design` is the project as a Claude Design
    package (canvas, slides, design system, dashboard with its SQLite queries
    as rows; 400 `noClaudeDesign` otherwise), core's `toClaudeDesign` run in
    Goja, matching Node's entries byte for byte (`testdata/claude-design.json`)
    except that credential-like files stay out as in the project ZIP.
  - `POST /api/projects/{p}/convert-motion` makes a new motion project from a
    deck (`convertMotion`), and `POST /api/projects` takes a starter
    `template` (`templates`); both write Node's files byte for byte
    (`testdata/convert.json`, `testdata/templates.json`).
  - A motion piece's sound (`audio`): `POST …/assets?dir=audio` keeps an
    mp3/m4a/wav/ogg/opus/flac file as `audio/<name>-<hash8>.<ext>` (50 MiB,
    Node's name) and raw reads serve it with its audio type.
  - Two archive requests at once per handler; 128 MiB ZIP, 256 MiB expanded,
    10,000 entries, 8 MiB directory read budget; 512 KiB index/manifest,
    8 MiB text, 20 MiB per resource (50 MiB for `audio/`). Reject unsafe paths, links, ambiguous
    names and conflicting file trees. Temporary ZIPs are private; extract
    into a new hidden directory and publish under the lifecycle lock only
    after all writes succeed. Same trusted, single-writer root as duplication.
    Run `node --import tsx go/script/archive-roundtrip.mjs` from the repo
    root with dependencies installed for Node → Go → Node sample checks.
- `POST /api/projects/{p}/duplicate` requires its own `duplicateProject` grant
  plus `write`. Empty body or `{}` allocates `name-copy`, `name-copy-2`, …;
  `{"name":"target"}` chooses a free managed name (409 if taken). The response
  is `{name}`. The title uses `x-dc-lang` or `Accept-Language`; refresh the
  embedded strings from the i18n bundles with `node --import tsx go/script/blank.mjs`.
  Copies retain kind-specific text, allowed assets, uploads, installed system
  files and dashboard data. No links, nested projects, local state, Git, history
  or sessions. Obvious credential names are filtered, not the contents of
  arbitrary files. Restricted project text aborts the copy instead of silently
  dropping a document. An exclusive lifecycle lock and hidden staging folder
  protect publication within this single writer. The 512 KiB index limit still
  applies; other files stream without an aggregate quota. A design system's
  generated files are rebuilt for the copy's title when it is first opened.
- List and resolve recognize existing project folders by regular index file,
  in core priority order. `files` and writes share a per-kind allowlist:

  | Kind | Index | Additional text |
  | --- | --- | --- |
  | slides | deck.json | slides, layouts, imported boards, frozen dashboards, installed tokens and README |
  | dashboard | dash.json | datasets and page files (not raw data) |
  | docs | doc.json | Markdown tabs, comments, installed tokens and README |
  | motion | motion.json | scenes and imported boards |
  | design | canvas.json | board sources, installed tokens and README |
  | design-system | design-system.json | tokens, CSS, Markdown, component previews, bundles and declarations |

  Project JS is stored as text only. Token edits do not regenerate CSS or documentation.
  Cards summarize title and count, not full source thumbnails, timestamps,
  theme swatches or document excerpts. Dataset titles and component headers use
  the first 64 KiB; motion timing uses section tags in the first 4 KiB per scene.
- PUT creates with null or
  replaces with the current SHA-256 prefix; stale writes return 409 and current
  state (null if absent). DELETE excludes the index. A project
  mutex covers check, atomic rename and publication. Use a single writer
  process: no cross-process locking, multi-file transaction or crash-durability guarantee.
- SSE sends hello, file/delete and journal events without replay. Only projects
  with subscribers poll the `files` snapshot (one shared 400 ms ticker). The
  first snapshot is silent. External text edits use `actor: external`; changes
  between scans can coalesce. Slow subscribers disconnect. Reread on reconnect;
  changes while disconnected, raw assets and untracked files are not monitored.
- GET journal returns the latest 100 changes, oldest first. Go atomically
  replaces `.history/go-journal.json` (1 MiB limit), separate from Node's
  `.journal.jsonl`. Summaries are visible to project readers; never include
  secrets. No prompts, file bodies, credentials or client IDs are recorded.
  A journal failure does not roll back a completed save (`journalSaved:false`);
  the file event still goes out but no journal frame is sent. Not restorable history.
- `os.Root` scopes paths. Symlinks inside a project, nested projects and hidden
  paths are excluded. A symbolic link directly in `ProjectsDir` that points at a
  project folder is a project named by the link, followed one hop only (a link to
  a link is skipped) and opened as an `os.Root` on its target's real path; trash and restore move only the link
  (`.design/project-folders.md` §6). Raw supports allowed media, dashboard data and uploads, with ETag and
  conditional reads. Limits: 20 MiB per upload, 32 MiB per raw read, 8 MiB per text file,
  12 MiB JSON request and 512 KiB for index writes and card projection.
- `card.js` adapts the pure ordering and minimap portion of core `parseCanvas`
  and `CARD.design`, plus motion formats and overlapping scene durations.
  `card.go` loads `card.js` via `//go:embed`, not a JavaScript import, so
  the root Knip workspace lists this file explicitly as an entry point.
  Only this embedded program is compiled. A fresh Goja VM gets JSON text, never executable input, no host functions, filesystem or network.
  Two active VMs per handler maximum, stack 64, 100 ms interrupt. This is not a hard heap
  quota or preemption of native builtins. An unreadable or over-budget card is skipped, not a failure for other projects; no VM is involved in saves.

## Shared HTTP acceptance

With the shared `script/backend-contract.py` and its Python dependencies in
place, copy `../script/fixtures/backend-canvas` into a fresh `DC_PROJECTS`
as `p=sdk-contract-$(openssl rand -hex 12)` (use `"$DC_PROJECTS/$p"`). Run
one command per **fresh** copy and matching server configuration, using the
same token environment as the private server:

```sh
python3 -I ../script/backend-contract.py http://127.0.0.1:4319 --write "$p" --events --journal --assets
python3 -I ../script/backend-contract.py http://127.0.0.1:4319/td --write "$p" --events --journal --auth --private-assets
```
