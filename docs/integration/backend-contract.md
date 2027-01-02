# Project console HTTP contract

A host that knows a project key can skip the Portal. For a text-only Canvas it needs **health, a file snapshot and one conditional PUT**. This is an HTTP profile, not a new iframe handshake, a Go storage layout or a guarantee that all editor tools will work. [OpenAPI 3.1](backend-openapi.yaml) describes the tested subset. [The probe](../../script/backend-contract.py) reads that document for routes, media types and JSON validation.

## Open, edit, reopen

`baseUrl` is the deployment root without a trailing slash or `/api` (e.g. `https://host.example/design`; browser clients can resolve `/design`). Preserve its prefix when appending paths. Encode the project as one path segment. Below, `P` means `/api/projects/{p}`. The host supplies the canonical key and keeps its own routing; no project list, creation, folder access, name lookup or Portal session is required.

1. `GET /api/health` → `200` JSON. Example for a minimal writable service under `/design`:

   ```json
   {"ok":true,"protocol":2,"basePath":"/design","projectsDir":"","claudeCli":false,"links":false,"backendCapabilities":{"write":true}}
   ```

   At root `basePath` is `""`. `projectsDir` can be empty; don't expose storage paths or credentials. `protocol` and `basePath` are optional in the wider TS `Health` type but required by this profile. A failed probe or 401 is **not** a successful legacy response.
2. `GET P/files` → `200 {"files":{"canvas.json":{"content":"…","version":"…"},"Main.dc.html":{"content":"…","version":"…"}}}`. Each key is a project-relative path, each content a full text string (including for JSON). Determine kind by index filename, not an extra kind request. Do not put binary resources in this map. The [fixture](../../script/fixtures/backend-canvas/) has a v3 index referencing one board with an editable `Before` heading.
3. Change that heading to `After` in the board source, not in the index. `PUT P/file?path=Main.dc.html`, JSON `{content: <entire edited source>, baseVersion: <board version>, actor: "human"}`. Encode the entire query value, including nested slashes. Return `200 {version}` with the saved version. The version is opaque to the client (Node uses a 12-hex content hash). An unchanged write with a matching base retains its version; Node also sends `unchanged:true`.
4. Compare and write **atomically**, before checking unchanged content. `baseVersion:null` means create only if absent. A stale base must not write: `409 {"error":"conflict","current":{"content":"…","version":"…"}}`, or `current:null` if absent. `requestWrite` maps this to `{conflict: current}`; the editor replays pending changes against the new state, not a blind overwrite. Other failures use non-2xx JSON `{error,code}` where possible (branch on code, not localized prose). Node rejects missing content and out-of-scope paths with 400. Check project access and allowed paths on every operation.
5. Reopen with a fresh `GET P/files`; the board must contain exactly the saved bytes and version and the index must be intact. No SSE acknowledgement required. Deletion is outside this example: Node `DELETE P/file?path=…&baseVersion=…` returns `{ok:true}` for success or already absent, 409 with current for a stale existing file.

## Capabilities and older clients

`Health.backendCapabilities` describes backend services, **not** protocol 2 `hello`/`ready` capabilities or permissions. Missing field on a successful response preserves legacy Node behavior and existing checks (including `claudeCli`, `imageGen`, `links`). With an object, only literal `true` opts in. `{}` means read-only, no optional services. Ignore unknown keys. A host may restrict this further, not grant server permissions. Don't infer support from a stub or probe optional operations by mutating data.

| Flag | What to depend on only if enabled |
| --- | --- |
| `write` | Versioned file changes. The minimal test covers PUT, not every operation such as deleting pages. |
| `assets` | Browser-readable project resources at `P/raw/…`, **not** upload, deletion, listing or Files pane support. |
| `projects` | List project cards and resolve a project key. No filesystem browsing. |
| `createProject` | With `write`, create a managed blank project, optional size. No path, look or Git initialization; a template needs `templates`. A size is `[w, h]` for a canvas, deck or motion piece, each side rounded to a whole pixel from 1 to 7680 (else 400 `badSize`); any other kind refuses one (400 `sizeNotForKind`). |
| `duplicateProject` | Requires `write` and an explicit grant. Never inferred from creation. See below for legacy health. |
| `renameProject` | With `write`, patch only `title`, never the folder name or group. |
| `trashProject` | With `write`, move a project to trash. No permanent deletion. |
| `trash` | List trashed projects. |
| `restoreTrashed` | With `write`, restore by id; use the returned name after a collision. |
| `entries` | Directory inventory and `entryBytes`; native `entryUrl` still needs browser access. |
| `assetList` | Asset inventory, not attachments under `uploads/`. Use `entries` for those. |
| `upload` | With `write`, POST file bytes to assets. No deletion. |
| `keepUpload` | With `write`, PUT bytes to a specified upload path. Independent of `upload`. |
| `discardUpload` | With `write`, `DELETE P/uploads?path=` takes back an attachment the request bar uploaded and never sent: `{removed: true}` only while it is still pending, `{removed: false}` for one sent or there before; 400 `notAssetPath` for a path that is not an attachment under `uploads/`. Without it a removed chip leaves its file. |
| `audio` | With `upload`, a motion piece's sound: `POST P/assets?dir=audio` keeps an mp3/m4a/wav/ogg/opus/flac file as `audio/<name>-<hash8>.<ext>` (up to 50 MB) and raw reads serve it (`.design/motion-audio.md`). Without it the Sound lane offers no add, and an empty lane is not shown. |
| `journal` | Read the change log. If omitted, inherits the old `history:true` grant for compatibility. Explicit false wins. |
| `events` | `GET P/events`, `text/event-stream`. Close on switch/unmount. Without it refresh explicitly; save and conflict handling still work. |
| `agent` | Agent requests, conversation, transcript and associated controls. `POST P/delegate` takes an optional `permissionMode` (`default`, `acceptEdits`, `auto`, `plan`, `dontAsk`, `bypassPermissions`; anything else or none is `auto`), passed to Claude Code as `--permission-mode` (`.design/agent-scope.md`). The controls include `POST P/delegate/{id}/respond` (`{requestId, allow, scope?, message?, answer?}`), which answers a request the agent made in a running turn (`request` / `decision` on the `delegate` event and in the transcript). No agent is needed to save by hand. |
| `references` | With `agent` and `write`, `PUT P/references` (`{paths: string[]}`) replaces the other work a run may read and never change, kept in the project's local `.references.json` as absolute folders. An entry is a folder (absolute or `~/…`) or a listed project's name; a backend that keeps its folder to itself (Go) takes names and answers each reference with `path` = the name, no `abs`. Errors: 400 `badRequest`, `badProjectName`, `badFolderPath` or `refSelf`; 404 `noProject` (`params.name`) or `noProjectInFolder` (`params.path`). Without it the request bar has no References chip. Go grants it with `Options.Agent`; legacy Node always has it. |
| `agentBrief` | `POST P/agent/brief` (an ask: `prompt`, `file`, `pointed`, `journal`, `context`, `attachments`) answers the brief a built-in run would get, for a host's own agent: `{dir, prompt, systemPrompt, permissionMode, addDirs}`; nothing runs (`.design/agent-host-integration.md`). The host starts Claude Code in `dir` with `--permission-mode <permissionMode>` and `--add-dir` for each of `addDirs`, as a Tingly Box Projects thread runs: the person's own settings, CLAUDE.md, plugins, hooks and MCP load, and no `--setting-sources`, `--safe-mode`, `--tools` or permission rules are added; what needs approval follows the mode (`.design/agent-scope.md`). Go grants it without `Options.Agent`; Go hosts can call `Handler.Brief` in process. |
| `agentLease` | A host's agent holds the project while it works: `POST P/agent/lease` (`{participant?: {id, name}, ttlMs?}`, 1 s–5 min, default 30 s) → `{id, participant, expiresAt}` or 409 `agentHeld` while anyone else works on it; `POST P/agent/lease/{id}` renews, `DELETE` releases (404 `leaseGone`). While held, the built-in agent answers 409 `agentHeld` and outside edits that wait for an agent wait for it. Go hosts can call `Handler.Lease` in process (no expiry). |
| `git` | Repository status, commits and stages (`P/git`, `P/commit`, `P/git/stages`, `P/git/restore`). With `write` for commit and restore. Go grants it only with a host Git runner (`Options.Git`) Both backends use only the project's own repository (core `projectRepo`): a repository around the folder is never used, and `P/git` names it as `outer`. |
| `archive` | Files-only project ZIP download, including on read-only backends. Independent of `archiveFull`. |
| `archiveFull` | Full project ZIP download (change log and installed systems), including on read-only backends. |
| `importArchive` | Import a project ZIP with `write`. Does not promise other file converters. |
| `importClaudeDesign` | With `importArchive`, the import route also reads a Claude Design package. A Portal gate, not a client method's. |
| `export` | Backend export/render jobs, not client-side drawing or project ZIPs. |
| `history` | History tools such as versions/restore and applicable tab history. A journal alone does not qualify. |
| `templates` | With `createProject`, the create request's `template` (a starter template of the kind, core `templates.ts`) writes that template's files instead of the blank. 400 `badTemplate` / `templateKind`. |
| `claudeDesign` | The project as a Claude Design package (`P/claude-design`, `.design/claude-design-format.md`), a read: canvas, slides, design system, dashboard (its SQLite queries as rows). Independent of `export`. |
| `convertMotion` | With `write`, convert a deck into a new motion project (`P/convert-motion`, `.design/deck-to-motion.md`); the answer names the new project. |
| `motionEffects` | A motion piece's effects catalog (`P/effects` list and search, `P/effects/save` "Save to my effects" and `P/effects/use`, `.design/motion-effects-catalog.md`); save and use also need `write`. Node only; the editor's Effects tab still lists the built-in recipes without it. |
| `designSystems` | Install a project system or built-in look into a canvas, deck or doc, remove it, check it against its source and read the source for Sync (`P/design-systems`). With `write` for install and removal. Theme switching itself is the editor's own file edit. |
| `linkedPages` | Pages of other projects linked in (`P/link-sources`, `P/link-page`, `P/link-check`, `P/link-refresh`, `P/link-poster`, `P/link-undo`, `P/link-unlink`, `.design/cross-kind-embedding.md`). With `write` for everything but sources and check. Go grants it only with a host page renderer (`Options.Pages`, `.design/go-linked-pages.md`). |
| `content` | An adopted work's `content.json` (copy, template values and embed values by key, `.design/content-i18n.md` §13) is a project file of every kind: listed, read and, with `write`, written like the kind's own files. Without it the editor leaves a work's keys read-only; a single-language work never has the file. |
| `query` | A dashboard's live queries (`POST P/query`) through the server's connectors: `sqlite` over databases under `data/`, read only, with core's SQL rules. Go grants it when its build can open SQLite (cgo). |

### Independent managed copies

`backendSupports(health.backendCapabilities, 'duplicateProject', health.duplicateProject)` requires both `write` and `duplicateProject` exactly true in an explicit allowlist. Only when the whole object is absent does the top-level `duplicateProject: true` opt in under legacy write rules. Older servers grant no copy. Adding a one-key allowlist to Node would unintentionally turn off folder links and legacy operations.

`duplicateProject(p, name?)` sends `POST /api/projects/{p}/duplicate`. An empty body or `{}` picks `-copy`, `-copy-2`, … truncating the source prefix to keep the key within 64 characters. Optional `{"name":"custom"}` selects a free managed key, never a path. Use the actual `200 {name}` to find the copy. Title: source title (or source key) plus ` (copy)` or `（副本）` per `x-dc-lang` / `Accept-Language`. Errors: 400 `badRequest` (including extra fields), `badProjectName` or `badIndex`; 404 `noProject` for missing, external or linked sources or symlink indexes; 409 `projectExists` on explicit collision; 500 `writeFailed` on unsafe tracked content or write failure. Failures clean up staging. Go retains its 512 KiB index limit; Node has no corresponding size cap.

All six kinds copy tracked text and supported ordinary files in `uploads/`, `assets/`, `fonts/`, dashboard `data/` and installed `ds/<id>/` (tokens.json, README.md, assets, fonts). Design-system root tokens.json and tokens.css are content. Skip restricted attachments, nested projects, symlinks, hidden paths, local configuration, history, sessions, Git, node_modules and renders. Credential filtering matches obvious path segments, **not file contents**.

## What a project needs

For **every** row, read = `health` + `files` including the index and referenced text; edit = read + `write` for conditional `put` of each changed file (also `remove` for file deletion). Without a usable snapshot the project cannot open; without write, use read-only. This describes persistence, not whether the UI offers a particular edit. Assets are conditional on the actual references. The host must also serve the editor and its sandbox separately. Node and Go both read and write all six kinds. Go creates managed blanks and starter templates, not linked projects.

| Kind | Index | Read from snapshot | Example edit | Additional dependencies / missing behavior |
| --- | --- | --- | --- | --- |
| `design` | `canvas.json` | Artboards (`*.dc.html`), notes in index | Retype board text; move a note in index | Artboard pictures use parent raw reads with `assets` or authenticated `entryBytes` with `entries` (the frame gets image data); fonts still need raw. Files needs entries separately. No inventory needed for text. |
| `slides` | `deck.json` | Slide HTML, referenced layouts | Change slide; reorder in index | SlideFrame pictures use parent raw reads with `assets` or authenticated `entryBytes` with `entries`. Fonts still need raw. Local PPTX append requires `write` and `keepUpload`, not project conversion. |
| `motion` | `motion.json` | Scene HTML, timing and formats | Edit a scene or adjust format in index | Raw for audio, pictures and fonts. Exact server output needs export and a working renderer; playback is not that job. |
| `docs` | `doc.json` | Markdown tabs, comments and installed look if used | Change tab Markdown or comments | Raw for pictures. Missing deleted-tab history falls back to an empty list; no recovery from that service. |
| `design-system` | `design-system.json` | Tokens, README and component files | Change token source | Raw for previews; listing and uploading are separate services (see SDK versions below). Generated derivatives require backend support beyond storing text. |
| `dashboard` | `dash.json` | `files/index.html` and dataset definitions | Update page or dataset text | File source needs browser fetch of raw `data/…`; connector source needs query even for viewing. Missing source means unavailable data, not a zero result. Replacing data also needs upload. |

## Operation inventory

Each [ApiClient](../../packages/core/src/apiContract.ts) member appears once, including URL builders. See [createApi](../../packages/api-client/src/api.ts) for verbs, parameters and bodies; [OpenAPI](backend-openapi.yaml) covers only the portable probe, **not** all rows. Node implements the server operations below (route presence, not unconditional availability). Go column = [registered routes](../../go/routes.go), not what the SDK necessarily calls. “No” means no such service. Go scopes text by [kind](../../go/kinds.go); [resource paths](../../go/asset_paths.go) cover allowed media, dashboard data and uploads.

**Gate** describes the mounted [editor client proxy](../../apps/editor/src/api.ts) and the SPA with an explicit capability object, not a permission check in the standalone HTTP client. `base` is mandatory, `+` requires both, `url` constructs a string without checking access, `extra` has no opt-in and the proxy rejects it **even with all flags true**. These labels are not new wire fields. The last column gives consequences, not a promise that every unsupported control is hidden.

| Group | Client members | Gate | Go | If unavailable / limits |
| --- | --- | --- | --- | --- |
| Open | `health` `files` | base | Yes | Stop on failure, including auth errors. |
| Discovery | `projects` `resolve` | `projects` | Six kinds and key lookup | Supply canonical key; no Portal needed. |
| Create | `createProject` | `createProject+write` | Yes | Managed blanks only. |
| Duplicate | `duplicateProject` | `duplicateProject+write` | Yes | Managed only; no fallback via export. |
| Rename | `patchProject` | `renameProject+write` | Yes | Title only. |
| Recycle | `trashProject` | `trashProject+write` | Yes | No permanent deletion. |
| Trash list | `trash` | `trash` | Yes | No Recently deleted view. |
| Restore | `restoreTrashed` | `restoreTrashed+write` | Yes | No Undo or restore. |
| Project ZIP | `archive` | `archive` / `archiveFull` | Both: full adds the change log as `.journal.jsonl` and installed system projects | `archive(p, false)` needs `archive`, `archive(p, true)` `archiveFull`. Never request the default (full) route on a files-only backend. |
| ZIP import | `importArchive` | `importArchive+write` | Yes | POST raw ZIP; use returned name, not the optional requested name. |
| Other lifecycle | `purgeTrashed` | extra | No | No purge. |
| Folders | `folder` `browse` `link` `unlink` `openFolder` `folders` `closeFolder` | extra | No | No built-in host filesystem management. |
| Files | `put` `remove` | `write` | Yes, cannot delete index | No persistence. A successful PUT probe does not test DELETE. |
| Resource addresses | `rawBase` `rawUrl` `frameBase` | url | Public or Bearer | `assets` describes browser reachability, not URL construction. Loads may still be attempted and fail. |
| Asset inventory | `assets` | `assetList` | Yes | No inventory. |
| Asset upload | `upload` | `upload+write` / `audio+upload+write` | Yes | No new attachments. Without `audio` (`dir=audio`), no add in the Sound lane and no sound offered by import; clips already in `motion.json` still play and export when raw reads serve them. |
| Keep original | `keepUpload` | `keepUpload+write` | Yes | No named originals. |
| Unsent attachment | `discardUpload` | `discardUpload+write` | Yes, pending only | Unsent uploads stay until removed by hand. |
| Asset deletion | `removeAsset` | extra | No | Never inferred from upload. |
| File tools | `entries` `entryBytes` | `entries` | Yes | No project folder inventory or byte copy through entry. |
| File address | `entryUrl` | url | Yes | Preview needs the separate entry route. |
| Events | `events` | `events` | Yes | No live updates; reopen for changes. CAS still applies. |
| Change log | `journal` | `journal` | Last 100 entries on disk | Required at open if enabled; see history fallback above. |
| Versions and tabs | `versions` `versionDetail` `history` `historyItem` `historyDeleted` | `history` | Yes, Node's layout and retention defaults | No earlier snapshots or tab history. |
| History changes | `createVersion` `restoreVersion` `keepVersion` `markTabDeleted` `forgetDeletedTab` | `history+write` | Yes; restore refused while the agent runs | No save/restore or deleted-tab tracking. |
| Git reads | `git` `stages` | `git` | With `Options.Git` ([go-git](../../.design/go-git.md)) | No built-in repository status or stages. |
| Git changes | `commit` `restoreStage` | `git+write` | With `Options.Git`; restore refused while the agent runs | No commit or stage restore (including planning through this method). |
| Agent reads | `conversation` `transcript` `imageState` `references` `aiConfig` | `agent` | With `Options.Agent`: `conversation` `transcript` `references` (projects in its own folder, by name); `imageState` answers off; no `aiConfig` | No built-in context; failed conversation/transcript reads at open fall back to null/empty. |
| Agent controls | `delegate` `delegateMessage` `respondDelegate` `stopDelegate` `forgetConversation` `setImageState` | `agent+write` | With `Options.Agent`: all but `setImageState` ([go-agent](../../.design/go-agent.md)) | No built-in run or context changes. Check CLI/image configuration separately; live progress needs events. |
| References | `setReferences` | `agent+write+references` | With `Options.Agent`: projects in its own folder, named by project name; what it cannot open is kept, not listed | No References chip in the request bar; a run reads only its own project. |
| AI administration | `saveAiConfig` `checkClaudeCommand` `testClaudeEndpoint` `resetClaudeEndpoint` | extra | No | No built-in connection management through these methods. |
| Claude Design package | `claudeDesign` | `claudeDesign` | Yes, Node's entries byte for byte; Go leaves credential-like files out as its project ZIP does | No package download. |
| Export | `renderCapabilities` `renderPdf` `renderMotion` `renderedBlob` `logExport` | `export` | No | No server render; logging becomes a no-op. Check Chrome/ffmpeg availability separately. |
| Output address | `renderedUrl` | url | No | String alone cannot retrieve a render. |
| Dashboard | `query` | `query` | `sqlite` connector (cgo builds) | No connector results: query datasets say live queries aren't available. |
| Run diagnostics | `writeRuns` `putSlidePicture` | extra | No | Cannot persist reports or slide checks; not a file-save acknowledgement. |
| System sources | `dsCheck` `dsSource` | `designSystems` | Yes | No update check or Sync; the panel still lists what the project holds. |
| System installation | `installDs` `uninstallDs` | `designSystems+write` | Yes, Node's files byte for byte | No install, removal or Theme tab. |
| Linked page reads | `linkSources` `linkCheck` | `linkedPages` | With `Options.Pages` (the host draws a page as a PNG; [go-linked-pages](../../.design/go-linked-pages.md)); no folder groups or `rel` | Existing copies may display; nothing says whether the original changed. |
| Linked page changes | `linkPage` `linkPoster` `linkRefresh` `linkUndo` `linkUnlink` | `linkedPages+write` | With `Options.Pages`, Node's records and files | No new links, update, undo or unlink. |
| Effects catalog | `effects` `effectSave` `effectUse` | `motionEffects` / `motionEffects+write` | No | Effects tab lists only the built-in recipes. |
| Deck to motion | `convertMotion` | `convertMotion+write` | Yes, Node's files byte for byte | No Convert to Motion. |
| Import and conversion | `pptxSlides` `convertPage` `copyAssets` | extra | No | No server conversion or copying across projects. |

Node also has routes outside this browser interface, e.g. connector discovery (`GET /api/connectors`), project creation by an agent (`POST P/new-project`), image generation (`POST P/images`). Pointer announcements (`POST P/pointer`, reads and writes) are a Go route too. None is a new capability.

### Route parity

[`route-parity.json`](route-parity.json) is the checked list of every HTTP route either backend registers (105 on Node, 66 on Go; every Go route also exists on Node). `apps/server/test/routeParity.test.ts` reads the Hono and `net/http` registrations from the source, the addresses of `API_ROUTES` / `projectRoute`, and fails when a route is missing from the list, listed in the wrong class, or when a contract address has no Node route. A new route is a decision: add it to the class it belongs to.

| Class | Routes | Meaning |
| --- | ---: | --- |
| `must` | 46 | Both sides, Go always registers it. |
| `hostOptional` | 22 | Both sides; Go registers it only when the host supplies `agent` (10), `git` (4), `links` (7, `Options.Pages`) or `scoreBank` (1, `Options.ScoreBank`: the score sound bank, which the module never carries). |
| `nodeOnly` | 42 | Node only, by reason: `chrome-or-ffmpeg` (8, rendering, PDF, PNG worker), `pure-core-write` (10: `content/*`, `motion/edit`, `effects/*`, `convert-page`, `copy-assets`, `pptx-slides`; logic already in core, the candidates if Go ever grows them), `ai-and-image-settings` (7), `local-machine` (11: folder groups, links, browsing, trash purge, asset removal, new sub-project) and `node-agent-and-editor-reports` (6: MCP, file agent, runs and look reports). |

The list records the gap; it does not decide to close it.

### Compatibility and host control

- **Legacy Node** omits the object. The SDK proxy then permits extras, and the [project loader](../../apps/editor/src/store/project.ts) awaits journal alongside files (`[]` suffices), attempts agent reads if enabled and opens SSE. The SPA waits for successful health before opening the Portal or editor. Both surfaces use the same allowlist. A successful explicit `{}` instead lets the mounted SDK open a snapshot without journal, conversation, transcript or SSE. Do not advertise history just to expose the journal: Go grants `history` because it keeps versions and tab history in Node's `.history/` layout.
- **Host actions** choose a destination, not server rights. [Action routing](../../apps/editor/src/sdk/actions.ts) can invoke host chat/Git without that backend service, subject to host feature switches. A failed callback is not replayed as a built-in action. A callback alone does not disable background reads. A read-only hint is not authorization.
- **Browser export** such as drawing a local PNG needs drawable content, not a server export job. Hiding an entry does not revoke access; showing one cannot authorize an archive or render.

### SDK versions and fallback behavior

Match the editor build, not the backend protocol. The right column describes specific source revisions only, not a release or a requirement to implement more HTTP flags.

| Surface | Baseline `45069104` | Builds containing the indicated change |
| --- | --- | --- |
| Host actions | Host callbacks and built-in surfaces can coexist. | `0ae9487c`: `features.builtinAgent:false` skips built-in chat restoration and conversation/transcript reads; `builtinGit:false` disables built-in Git. Host callbacks remain eligible unless `features.agent` or `features.git` respectively is false. |
| Export | Shared menu and palette follow backend `export`, even for local items. | `0ae9487c`: `features.export:true` can expose local formats without server export; false hides export controls. Current source also shows local formats by default in the shared menu and palette. Only `features.export:false` hides them. Server calls still require backend support. |
| Design system | A rejected inventory request can surface an error. | `698b3d6d`: without `assetList` on explicit backends, skip the inventory request and explain that listing and upload are unavailable. This does not block images served through an authorized same-origin proxy, even with `assets:false`. |
| Dashboard | File reads use raw URLs; the proxy rejects unsupported queries and reports. | `698b3d6d`: with explicit capabilities, require `assets:true` before fetching file datasets, report unavailable connectors without querying and skip run reports. Legacy Node retains these calls. A readable proxy image alone does not enable dataset reads. |

## Browser and authorization boundary

- Send `Authorization: Bearer …` if configured and `x-dc-client` (window ID, 1–40 ASCII letters, digits, `_` or `-`, not identity). Node `DC_API_TOKEN` protects API requests except the GETs below. Missing/wrong credentials return 401 with `code: unauthorized`. The deployment must enforce authorization; the flags are not access control.
- Browser EventSource cannot attach Bearer. Only events use `?token=` (percent-encoded). Use TLS outside loopback, redact queries in proxy logs, avoid caching/buffering the stream. Expect `event: hello` with `data: {}`, then default `message` frames with JSON `ServerEvent`, e.g. `{type:"file",path,content,version,actor:"human",by:<client ID>}`. Ignore `ping`. Re-read after a gap; no durable replay is assumed.
- Encode each `raw/` path segment separately. Image elements, fonts and frames do not add client headers. **Never put the API token in a resource URL.** Node keeps GET `P/raw/*` and `P/entry` public even with a token. `assetRel` admits allowed media/fonts, installed resources, dashboard data and uploads; `entryRel` covers broader project files excluding traversal, dot segments and `node_modules`. This is not private storage. Protect both at the gateway if needed. Go's protected profile instead requires Bearer for both raw and entry: advertise `assets:false` unless a host supplies browser access (e.g. an authenticated same-origin proxy). Text-only editing needs neither `raw` nor `entry`.
- Prefer same-origin hosting. Across origins, allow the host origin on actual responses including errors, SSE and needed resources; handle unauthenticated `OPTIONS` before API auth. Allow `GET, PUT` and headers `authorization, content-type, x-dc-client` (also `x-dc-lang` for the SPA); extend only for enabled operations. CORS does not grant project access. A protected Node reference preflight for PUT returned 401 without an allow-origin header: use a proxy, not an assumption that direct cross-origin fetch works.

## Run against a deployment

Python 3.10+ with PyYAML 6 and jsonschema 4.18+ in the interpreter environment. No Node, browser or local project directory is needed for remote reads. Use an absolute HTTP(S) root. Set `DC_API_TOKEN` in the environment only for a trusted target; the probe does not follow redirects or print URLs, bodies or tokens. A failure exits nonzero. No flags means only health. `--project` adds GETs only (Node itself may refresh a design system's generated README on read).

```sh
python3 -I script/backend-contract.py "$BASE_URL"
python3 -I script/backend-contract.py "$BASE_URL" --project "$PROJECT"
```

For writes, **before starting a separate disposable server**, in a fresh shell at the repository root:

```sh
work=$(mktemp -d)
export DC_PROJECTS="$work/projects" DC_CONFIG="$work/config.json"
mkdir "$DC_PROJECTS"
p=sdk-contract-$(openssl rand -hex 12)
cp -R script/fixtures/backend-canvas "$DC_PROJECTS/$p"
export DC_API_TOKEN=$(openssl rand -hex 24)  # omit and unset for anonymous mode
```

Start the implementation against that directory, not a real workspace. For example in the same shell with workspace dependencies installed:

```sh
PORT=14319 DC_HOST=127.0.0.1 DC_BASE_PATH=/sdk node --import tsx apps/server/src/index.ts &
pid=$!
# After TINGLY_DESIGN_READY:
BASE_URL=http://127.0.0.1:14319/sdk
python3 -I script/backend-contract.py "$BASE_URL" --write "$p" --auth --events --journal --assets
kill "$pid"
```

Stop only your own process and discard the temporary files. For each run use a fresh fixture. `--write` accepts only `sdk-contract-` plus 24 lowercase hex digits and checks **both** text files against the fixture before PUT. It leaves `After` for inspection. No project creation, deletion or cleanup API is called. On another machine provision the same isolated fixture there first. `--auth` asserts negative and positive authentication, `--journal` just checks the array, `--events` checks hello and (with write) the file event. For an anonymous service omit `--auth` and unset the token. For protected Go replace `--assets` with `--private-assets` to require anonymous 401 and authenticated PNG bytes. Neither profile sends tokens to raw via query.

## Evidence and limits

At `45069104`, the three profiles below were rechecked under `/sdk` on isolated fixtures (Node 22.23.2, Go 1.27.3). `go test -C go -count=1 ./...` separately covers access, scope, conditional writes, events, Goja and health. These implementation tests are not portable probes.

Original evidence: the same `--write "$p" --events --journal` run passed on each isolated target below. All three returned a file event with the client ID, rejected stale and missing-file bases with `current`, preserved the version on a no-op and returned the edited snapshot on reopen.

| Reference build | Base path and extra probe flags | Observed resource policy |
| --- | --- | --- |
| Node 22.23.2, `24308ddc` | `/sdk` `--auth --assets` | Legacy health, public PNG even with Bearer enabled |
| Go 1.27.3, `55962754` | root `--assets` | Declared capabilities, public PNG |
| Same Go build | `/td` `--auth --private-assets` | Anonymous 401, Bearer PNG, `assets:false` |

For Go, build with `go build -C go -o "$work/backend" ./cmd/td-server` and run `"$work/backend" -addr 127.0.0.1:14319` with the environment above and corresponding `DC_BASE_PATH`. Go keeps project versions and doc tab history in Node's on-disk layout (`.history/versions`, `.history/objects`, `.history/tabs__<id>.md`), so a project moved between the two keeps its history.

- `python3 -I script/backend-contract-test.py` additionally needs Node and workspace dependencies: it compares methods, paths and query names to real `createApi` calls, checks schema syntax and local references, and rejects incomplete 409 responses. It also checks the tables above against the core kind/index registry, capability interface, actual `backendSupports` behavior and both typed and runtime client inventories. Keep one member per group assignment, separated by spaces. This catches omissions, duplicates and unknown gate names; group semantics, Go support and UI behavior are source reviews, not inferred or certified by this check. It is not a full OpenAPI linter.
- `pnpm --filter @dc/server test test/contract.test.ts`: 36 Node reference tests, including broader project operations, file deletion, auth, assets/entry, SSE, journal, delegation, versions, git, conversions and AI settings. The suite owns its Node server and fixtures; it is **not** the portable test. Wire sources: `packages/core/src/{apiContract,apiTypes}.ts`, `packages/api-client/src/index.ts`, `apps/server/src/app.ts`, `routes/{assets,history,dashboards}.ts` and `store/paths.ts`.
- The black box checks a fresh HTTP read, not restart durability, browser rendering or mounted editor lifecycle. It does not exercise sandbox delivery, concurrent races, event replay, Goja evaluation, tenant isolation, full CORS, Portal CRUD, uploads, optional services or six-kind UI parity. A passing minimal profile does not certify these.

### Browser integration check

Build `pnpm --filter @dc/sandbox build` and run `python3 -I apps/editor/test/backend.py node` from the repository root with Playwright Chromium installed. The test starts its own Vite and API processes on loopback, edits disposable copies of all six kinds and checks collisions, localized copies, independent edits and persisted titles on disk. Set `BACKEND_NODE_ENTRY` for a candidate Node entry point, `DUPLICATE_SHOTS` for bilingual Portal screenshots. `go` instead of `node` selects the full six-kind profile (including managed creation, resources, events and persistent journal); use `BACKEND_GO_DIR` for a candidate module. With no arguments the test runs both profiles. The original Canvas-only handler cannot pass the Go profile. The test mounts a separate React host using `createDesignClient`, and supplies browser access to private raw images through an authenticated gateway after restart. A successful dashboard file read says nothing about connector query support.
