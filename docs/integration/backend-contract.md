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
| `events` | `GET P/events`, `text/event-stream`. Close on switch/unmount. Without it refresh explicitly; save and conflict handling still work. |
| `agent` | Agent requests, conversation, transcript and associated controls. No agent is needed to save by hand. |
| `git` | Repository status, commits and stages. |
| `export` | Backend export/render jobs, not client-side drawing. |
| `history` | History tools such as versions/restore and applicable tab history. A journal alone does not qualify. |

**Compatibility with the original SPA:** `apps/editor/src/store/project.ts` (`openProjectIn`, baseline `24308ddc`) awaits both `files` and `GET P/journal` (array, `[]` suffices); it tolerates failures of `GET /api/resolve/{p}`, `P/conversation` and `P/transcript`, then opens events unconditionally. Provide a journal shim to that client. A capability-aware host can skip these extras. References, image settings and linked pages can trigger further background reads. A missing optional service should disable its action rather than turn a saved document into an error. The preview route is intentionally not the writable console.

All six kinds share the snapshot and conditional writes. These are **additional paths by content/action**, not a claim that a Canvas-only server supports six kinds:

| Kind / index | Evidence in `apps/editor/src/components` and requests beyond plain text |
| --- | --- |
| Canvas `design` / `canvas.json` | `canvas/boardView.tsx`, `Item.tsx`: frame base, pictures and fonts use `raw/`; `FilesPane.tsx` uses `entries` and `entry?path=…` only for file tools. |
| Slides / `deck.json` | `slides/` stage reads slide HTML from files; media and installed fonts use `raw/`. PPTX import, conversion and `selfCheck.ts` run reports are separate actions. |
| Motion / `motion.json` | Scene HTML and formats in files, media under `raw/`; `motion/useMotionExport.ts` checks render capabilities for exact output. |
| Docs / `doc.json` | Markdown tabs and comments in files; `docs/docEditing.ts` uses `raw/`; `DocsApp.tsx` tolerates missing `history/deleted`, `Versions.tsx` reads `history` and `history/item`. |
| Design system / `design-system.json` | Tokens, README and components in files; `ds/ds.ts` uses `GET P/assets` for inventory, `POST P/assets` to upload, `raw/` for previews. Inventory is not guaranteed by `assets:true`. |
| Dashboard / `dash.json` | `dash/dash.ts` loads dataset definitions from files; file sources require `raw/data/…`, query sources `POST P/query`. Run reports use `PUT P/runs`. Without the relevant source the data cannot render. |

## Browser and authorization boundary

- Send `Authorization: Bearer …` if configured and `x-dc-client` (window ID, 1–40 ASCII letters, digits, `_` or `-`, not identity). Node `DC_API_TOKEN` protects API requests except the GETs below. Missing/wrong credentials return 401 with `code: unauthorized`. The deployment must enforce authorization; the flags are not access control.
- Browser EventSource cannot attach Bearer. Only events use `?token=` (percent-encoded). Use TLS outside loopback, redact queries in proxy logs, avoid caching/buffering the stream. Expect `event: hello` with `data: {}`, then default `message` frames with JSON `ServerEvent`, e.g. `{type:"file",path,content,version,actor:"human",by:<client ID>}`. Ignore `ping`. Re-read after a gap; no durable replay is assumed.
- Encode each `raw/` path segment separately. Image elements, fonts and frames do not add client headers. **Never put the API token in a resource URL.** Node keeps GET `P/raw/*` and `P/entry` public even with a token. `assetRel` admits allowed media/fonts, installed resources, dashboard data and uploads; `entryRel` covers broader project files excluding traversal, dot segments and `node_modules`. This is not private storage. Protect both at the gateway if needed. Go's protected profile instead rejects anonymous raw and serves it with Bearer: advertise `assets:false` unless a host supplies browser access (e.g. an authenticated same-origin proxy). Text-only editing needs neither `raw` nor `entry`.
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

The same `--write "$p" --events --journal` run passed on each isolated target below. All three returned a file event with the client ID, rejected stale and missing-file bases with `current`, preserved the version on a no-op and returned the edited snapshot on reopen.

| Reference build | Base path and extra probe flags | Observed resource policy |
| --- | --- | --- |
| Node 22.23.2, `24308ddc` | `/sdk` `--auth --assets` | Legacy health, public PNG even with Bearer enabled |
| Go 1.27.3, `55962754` | root `--assets` | Declared capabilities, public PNG |
| Same Go build | `/td` `--auth --private-assets` | Anonymous 401, Bearer PNG, `assets:false` |

For Go, build with `go build -C apps/server-go -o "$work/backend" .` and run `"$work/backend" -addr 127.0.0.1:14319` with the environment above and corresponding `DC_BASE_PATH`. The Go journal is in memory; `history:false` is intentional.

- `python3 -I script/backend-contract-test.py` additionally needs Node and workspace dependencies: it compares methods, paths and query names to real `createApi` calls, checks schema syntax and local references, and rejects incomplete 409 responses. It is not a full OpenAPI linter.
- `pnpm --filter @dc/server test test/contract.test.ts`: 36 Node reference tests, including broader project operations, file deletion, auth, assets/entry, SSE, journal, delegation, versions, git, conversions and AI settings. The suite owns its Node server and fixtures; it is **not** the portable test. Wire sources: `packages/core/src/{apiContract,apiTypes}.ts`, `packages/api-client/src/index.ts`, `apps/server/src/app.ts`, `routes/{assets,history,dashboards}.ts` and `store/paths.ts`.
- The black box checks a fresh HTTP read, not restart durability, browser rendering or mounted editor lifecycle. It does not exercise sandbox delivery, concurrent races, event replay, Goja evaluation, tenant isolation, full CORS, Portal CRUD, uploads, optional services or six-kind UI parity. A passing minimal profile does not certify these.
