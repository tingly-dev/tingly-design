# React host outside the workspace

This example owns `/content#cover`, `/content#poster` and `/content#content`. The last route unmounts the editor. No Portal, source aliases or editor server are needed in Go mode. Node runs the front-end build and preview in both modes.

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

# Go: set GO_SERVER to the standalone executable built from apps/server-go.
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

The check writes to `cover`. It verifies the browser path only. For a separate persistence check, switch to Content, restart Go with the same projects and reopen Cover. For a stale-write check, retain the initial board version before editing, then PUT with that version after saving: expect 409 and the current board, not a second save.
