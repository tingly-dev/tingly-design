# React host outside the workspace

This example owns `/content#cover`, `/content#poster` and `/content#content`. The last route unmounts the editor. No Portal, source aliases or editor server are needed in Go mode. Node runs the front-end build and preview in both modes.

## Repeatable acceptance from a checkout

Use Node 22.12+, npm, the repository's pnpm and Go versions, and Python 3 with Playwright and Chromium installed. Run from the repository root after `pnpm install --frozen-lockfile`:

```sh
out=$(mktemp -d)
pnpm bundle
node scripts/check-sdk.mjs "$out"  # npm pack the unscoped variant; no publish
go build -C go -o "$out/td-server" ./cmd/td-server
python3 -I examples/sdk-host/script/accept.py "$out"/tingly-design-*.tgz \
  "$out/td-server" script/fixtures/backend-canvas "$out/shots"
```

Keep the system temporary directory outside the checkout. The runner installs the tarball and host dependencies via npm (set `npm_config_offline=true` with a primed npm cache), checks the dependency tree, then builds **one** production preview. It runs Go and the installed Node server in succession on loopback with separate tokens and fresh copies of the two projects. It prints the package hash, versions, health capabilities and browser API requests per scenario. The last argument is an optional directory for light screenshots. Only the temporary installations, projects and server processes created by the runner are cleaned up.

## What to open

| Route | Expected behavior |
| --- | --- |
| `/content#cover` | Original editor only, below Studio navigation. |
| `/content?workspace=host#cover` | Shared top bar. Home uses `onNavigate(null)` to return to Content. Switch project uses `onOpenProject` to choose a known Studio project without listing server projects. Open folder shows the host's fixed collection, not the machine's filesystem. |
| `/content?workspace=host&deny#cover` | Studio rejects Git. No retry through the server. |
| `/content?workspace=disabled#cover` | `git: false` and `agent: false` veto the supplied handlers and server actions. |
| `/content?workspace=backend#cover` | No action handlers. On Go there is no Git or conversation; on Node the editor can use its own services. |

Two focused checks omit `onNavigate` so there is no switch action. `?workspace=folder#cover` on Go shows only Open a folder; `?workspace=versions#cover` on Node shows only Version history in that menu. The latter checks the built-in Git commit preview from the change log on a writable disposable project, reads status and stages, then cancels. Neither server supplies a Git-enabled read-only profile in this run.

The Git and conversation dialogs demonstrate **host callbacks only**: they show the current project and access context, never commit, run an agent or give Go new capabilities. Their counter uses fresh host state without reopening the editor. The query string is for comparing integrations, not an authorization boundary. Studio owns the URL and the two project IDs. Wait for saves before leaving; unmounting is not a save.

`onOpenChat` handles **opening** the conversation, not sending requests. On the legacy Node server the built-in request bar remains visible, reads conversation and transcript on mount, and would send to the server's `POST /api/projects/:project/delegate`, not to Studio. The check never submits a prompt. Go advertises no agent: no request bar or conversation prefetch. `agent: false` suppresses both the built-in bar and the host conversation action. The runner compares requests before and after the toolbar, menu and Ctrl+K commands: Node may refresh file entries for search; no action should fetch the project list, Git or agent data. This is separate from background requests when loading a project.

## Manual setup

Copy this directory outside the repository. Supply an **unscoped** SDK tarball with React, CSS and sandbox exports. Use Node 22.12+ and npm. In the copy:

```sh
cp /absolute/path/to/tingly-design-0.1.0.tgz sdk.tgz
npm install --ignore-scripts
npm run build
```

The build copies the installed sandbox to `public/design/sandbox` before Vite copies public files to `dist`. The browser requests `/design/api/...` via a loopback preview proxy that adds Bearer server-side, including for EventSource and images. **Use only disposable fixtures and a temporary token.** Anyone reaching the preview can use the proxy. For production, replace it with an authenticated, origin-checked gateway enforcing project permissions.

## Run against one backend at a time

In the copy, point `FIXTURE` to a standalone copy of `script/fixtures/backend-canvas` from the HTTP contract. Start fresh for each backend. Use available loopback ports.

```sh
export DC_PROJECTS="$(mktemp -d)"
cp -R "$FIXTURE" "$DC_PROJECTS/cover"
cp -R "$FIXTURE" "$DC_PROJECTS/poster"
python3 -I - <<'PY'
import os
from pathlib import Path
p = Path(os.environ['DC_PROJECTS']) / 'poster/Main.dc.html'
p.write_text(p.read_text().replace('Before</h1>', 'Poster</h1><img src="assets/pixel.png" width="80" height="80" alt="Sample">'))
PY
export DC_API_TOKEN="$(openssl rand -hex 32)"

# Go: set GO_SERVER to the standalone executable built from go/cmd/td-server.
export BACKEND=http://127.0.0.1:48319/td
DC_BASE_PATH=/td "$GO_SERVER" -addr 127.0.0.1:48319 &
backend_pid=$!

# For Node instead, replace the three Go lines above with:
# export BACKEND=http://127.0.0.1:48319/sdk
# DC_BASE_PATH=/sdk PORT=48319 node node_modules/tingly-design/server.mjs &
# backend_pid=$!

npm start -- --port 48320
# After stopping preview:
kill "$backend_pid"
unset DC_API_TOKEN
```

Open `http://127.0.0.1:48320/content#cover`. Double-click **Before**, type **After**, press Ctrl+Enter and refresh. Check **Poster** for the enlarged black pixel, **Content** for the host page alone, then **Cover** for the saved heading. Or, with Python Playwright and Chromium installed, run this in a second terminal **instead of** editing manually:

```sh
python3 -I script/check.py http://127.0.0.1:48320
```

The check edits `cover` from Before to After in bare mode and to Saved in Studio with the top bar, reloading after each save. The full runner also checks the final file on disk. For a separate persistence check, switch to Content, restart Go with the same projects and reopen Cover. For a stale-write check, retain the initial board version before editing, then PUT with that version after saving: expect 409 and the current board, not a second save.
