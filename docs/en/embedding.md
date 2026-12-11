<p align="right"><b>English</b> · <a href="../zh/embedding.md">简体中文</a></p>

# Embedding

Tingly Design can run inside another app, the way Tingly Box mounts it as a page of its own console. The host ships a bundle, starts it as a child process, forwards a path prefix to it, and frames the editor. Nothing in the editor knows which host it is in: everything goes through the contract below.

```
 host (e.g. Tingly Box, :12580)                         tingly-design bundle (node server.mjs)
 ┌───────────────────────────────┐   /design/*  ──→    ┌───────────────────────────────────┐
 │ its own page with an <iframe  │                     │ editor, API and sandbox, all       │
 │ src="/design/?theme=…">       │ ←── postMessage ──→ │ under DC_BASE_PATH=/design         │
 └───────────────────────────────┘                     │ files in DC_PROJECTS               │
         model gateway  ←──── ANTHROPIC_BASE_URL ───── │ Claude Code                        │
                                                       └───────────────────────────────────┘
```

## 1. The bundle

```bash
pnpm bundle        # builds, then writes dist/tingly-design/
```

| Path | What it is |
|---|---|
| `cli.mjs` | The `tingly-design` command with every dependency bundled in (the npm package's `bin`; see [command line](./cli.md)). Needs only Node (see `node` in the manifest). |
| `server.mjs` | `tingly-design serve`: the server alone, for a host. |
| `tingly-design.json` | `{ name, version, protocol, entry, node }`: check `protocol` before launching. |
| `editor/`, `sandbox/` | The built editor and the artboard runtime. |
| `scripts/`, `.claude/skills/` | What Claude Code reads and runs when work is handed to it. |

The bundle carries no sample projects, and the server never adds projects of its own: the projects folder holds exactly what the host or the person put there.

Copy the folder anywhere; it does not need this repository or `node_modules`.

Released versions come ready-made: `tingly-design-<ver>.tgz` and its `.sha256` on the GitHub release, or the same contents as the npm package `@tingly-dev/tingly-design` (also published as `tingly-design`). It unpacks into `package/`, which is this folder, plus `LICENSE` (Apache-2.0), `NOTICE` and `THIRD_PARTY_LICENSES.txt` (the notices of the dependencies bundled in).

The examples are a download of their own on the same release: `tingly-design-examples-<ver>.tar.gz` and its `.sha256`, built from the repository's `projects/` by `pnpm examples`. Unpack it and copy the projects you want into `DC_PROJECTS` (the archive's `examples/` folder holds them); the server does not install them itself. See `.design/packaging-examples.md`.

## 2. Launching it

Run `node <bundle>/server.mjs` with these variables:

| Variable | Host sets it to |
|---|---|
| `PORT` | `0` to let the server pick a free port (read it from the ready line), or a fixed port. |
| `DC_HOST` | Leave unset: the server listens on `127.0.0.1`. The host is what people reach. |
| `DC_BASE_PATH` | The prefix it is mounted under, such as `/design`. One or more segments work (`/apps/design/<key>`); every route, the editor and its assets move below the whole prefix, and the bare prefix redirects to `prefix/`. Forward the path unchanged. |
| `DC_PROJECTS` | A folder in the host's data directory, such as `~/.tingly-box/design/projects`. A missing folder is created empty; the server never seeds projects. Unset, the bundle keeps projects in `~/.tingly-design/projects`, never inside its own folder, which an upgrade replaces. While it runs, the server keeps a `.server.json` there, so `tingly-design open` and `new` on the same folder go through it ([command line](./cli.md#with-the-editor-open)). |
| `DC_LINKS` | `0` to keep every project in `DC_PROJECTS`. Otherwise people can open a project folder anywhere on the machine, or create one there, from the launcher; such folders are listed in `DC_PROJECTS/.links.json` and stay where they are. |
| `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` | The host's model gateway and a token for it. When the gateway is Tingly Box, "hand to Claude Code" starts `claude` on Box's `claude_code` routing (`<box>/tingly/claude_code`) with the same token, so Box's profile, usage and limits apply. A person's saved choice in **AI model settings** wins over this. |
| `DC_CLAUDE_BASE_URL`, `DC_CLAUDE_API_KEY` (`DC_CLAUDE_AUTH_TOKEN` works too) | A Claude Code endpoint of its own, when it should not be the host's gateway or Box's routing; it wins over the gateway above and loses to a saved choice. |
| `DC_DELEGATE_MODEL` | The model name the gateway understands for Claude Code. |
| `DC_CLAUDE_COMMAND` | Where the `claude` command is (a path, or a name); `DC_CLAUDE_BIN` is an alias. Without it the server looks on its PATH (with `PATHEXT` on Windows) and in the usual install folders. |
| `DC_IMAGE_BASE_URL`, `DC_IMAGE_MODEL`, `DC_IMAGE_API_KEY`, `DC_IMAGE_ENABLED` | Optional: an OpenAI-style image gateway (`<base>/images/generations`, `<base>/images/edits`), its model name and key. Tingly Box's is `http://localhost:12580/tingly/imagegen/v1`. Unset, the ImageGen card has its own address and key like Claude Code's, except that a host whose `ANTHROPIC_BASE_URL` is Tingly Box gets Box's image address with `ANTHROPIC_AUTH_TOKEN`. `DC_IMAGE_ENABLED=0` switches image generation off for every project while keeping the settings. |
| `DC_LOG_LEVEL`, `DC_LOG_FORMAT` | Server log: `error`, `warn`, `info` (default), `debug` or `silent`; `json` for one object per line on stderr. See [development](./development.md#server-log). |
| `DC_CONFIG` | Where the editor's AI model settings are saved (default: `.tingly-design/ai.json` beside `DC_PROJECTS`, or `~/.tingly-design/ai.json` when `DC_PROJECTS` is unset). Anything the host sets above wins over it, and the settings dialog shows that field as set by the host and read-only. |
| `DC_THEME` | The default look when the person has not picked one (a preset name or JSON, see [Themes](theming.md)). |
| `DC_LANG` | The UI language when neither the link nor the person chose one (`en` or `zh`; tags such as `zh-CN` work too). Unset, it follows the browser, then English. |
| `DC_EXIT_WITH_STDIN` | `1`, with stdin a pipe the host holds open: the server exits when the pipe closes, so it never outlives a host that crashed. |
| `DC_FRAME_ANCESTORS` | Optional: a CSP `frame-ancestors` list, such as `'self' https://box.example`. Set it to refuse framers you did not name; unset, no header is sent. |

When it is listening it prints one line:

```
TINGLY_DESIGN_READY {"port":41873,"basePath":"/design","version":"0.1.0","protocol":2}
```

`GET <prefix>/api/health` answers with the same `version`, `protocol` and `basePath`, plus whether the `claude` CLI is available. `SIGTERM` (or closing stdin) stops it and any Claude Code run it started.

Claude Code runs in the bundle folder, where it finds its format references, and gets `--add-dir` for a projects folder outside it, and for a project opened from elsewhere. Committing works when the projects folder is inside a git repository and says why not otherwise.

## 3. Forwarding requests

Forward `<prefix>/*` to `http://127.0.0.1:<port><prefix>/*` with the path, query and body unchanged, and without buffering responses: `<prefix>/api/projects/<p>/events` is a server-sent event stream.

The server has no login of its own. If the host has one, check it in the forwarding layer. Artboards run in sandboxed frames with an opaque origin, so their requests carry no cookies: let `GET <prefix>/sandbox/*` (the open-source runtime) and `GET <prefix>/api/projects/<p>/raw/*` (a project's images and fonts) through without it, or the canvas cannot draw.

## 4. Talking to the framed editor

Frame `<prefix>/` (or `<prefix>/?p=<project>` to open one). Messages are plain objects with a `type`; the editor only listens to its parent (or the window that opened it).

From the host:

| Message | Does |
|---|---|
| `{ type: 'tingly-design:open', project: 'tingly-box-console-canvas', surface: 'console' }` | Opens a project; `project: null` goes back to the launcher. The optional `surface` (`portal`, `console`, `preview`) names the product surface the host means; a full `search` wins, a named `project` opens its console, and no project opens the portal. A surface this build cannot show (`console` without a project, `preview` until the preview route exists) is left alone; an unknown value is ignored. |
| `{ type: 'tingly-design:open', search: '?p=tingly-design-intro-slides&s=box' }` | Restores a full address the host mirrored (see `location` below). |
| `{ type: 'tingly-design:set-theme', theme }` | Applies a theme until the page reloads; `theme` is a preset name, tokens or a Tingly Box palette ([Themes](theming.md)). |
| `{ type: 'tingly-design:set-language', language: 'zh' }` | Switches the UI language until the page reloads; tags such as `zh-CN` or `en-US` work, unknown languages are ignored. `?lang=zh` on the framed address does the same at load. |
| `{ type: 'tingly-design:hello', protocol, capabilities }` | Sent as soon as the frame loads: the contract version and what the host offers to do instead of the browser (`saveFile`, `openExternal`, `notify`, `selection`, `runState`, `theme`, `language`). Unknown capabilities are ignored; without a `hello` the editor keeps its browser behavior. |

From the editor:

| Message | When |
|---|---|
| `{ type: 'tingly-design:ready', version, protocol, project, search, language, capabilities, surface, kind? }` | Every page load: the portal (`project: null`, `surface: 'portal'`) or a project (`surface: 'console'`, with `kind` when the project's files name one); `language` is the UI language, `capabilities` the host capabilities this editor understands. |
| `{ type: 'tingly-design:location', project, search }` | The address changed inside a project (a slide, a tab, a view). |
| `{ type: 'tingly-design:theme-changed', theme: { id, mode, scheme, name } }` | Any theme change, including the person's own pick. |
| `{ type: 'tingly-design:language-changed', language }` | Any language change, including the person's pick in the appearance menu. |

`ready.surface` says which product surface the frame shows: `portal` (the home page), `console` (one project in its editor), or `preview` (reserved for the preview route, which this version does not have, so it never sends it). `kind` is one of `design`, `slides`, `design-system`, `dashboard`, `docs` or `motion`; it is left out when no project is open or its files name no known kind. A console sends its `ready` once the project's kind is known, or once opening failed, so one `ready` per page load still carries the whole picture. Old hosts that ignore these fields behave exactly as before.

A host that keeps `search` in its own URL (`/design?p=tingly-design-intro-slides&s=box`) gives people working back buttons, reloads and links: on load, frame `<prefix>/` + that search.

Opening a project is a page load inside the frame, so a `ready` follows every `open`.

Messages from the editor are addressed to the parent's origin when the browser exposes it (`location.ancestorOrigins`, else the referrer); when it does not (`wails://`, `file://`, a stripped referrer), they use `'*'`. Incoming messages are accepted only from the parent, or the window that opened the editor, and from that origin when it is known.

## 5. What the host must provide

- **Frame the editor directly.** Its artboards sandbox themselves; do not put the editor's frame in a `sandbox` with an opaque origin. If you must sandbox it, keep `allow-same-origin allow-scripts allow-downloads allow-popups allow-modals allow-forms`.
- **Allow browser features.** `allow="clipboard-write; fullscreen"`. Presenter view and the print fallback open popups: they need user activation, and `allow-popups` under a sandbox.
- **Keyboard.** Focus the frame after opening a project; while it has focus, do not handle global shortcuts (the editor listens on its own window only).
- **Secure context.** Serve it over HTTPS or localhost: clipboard and fullscreen need it.
- **Storage.** A third-party frame may have its storage partitioned or blocked; the editor keeps working and remembers less.
- **Streaming.** Forward `<prefix>/api/projects/<p>/events` without buffering.
- **Framing policy.** Set `DC_FRAME_ANCESTORS` to your origin(s); unset, no CSP header is sent.
- **One server per projects folder.** Two servers on one `DC_PROJECTS` race on the watcher and `.server.json`.

## 6. Standalone and embedded

The same bundle runs both ways; `window.parent !== window` is the only switch.

| | Standalone | Embedded |
|---|---|---|
| Messages | none | Sends `ready`, `location`, `theme-changed`, `language-changed`; accepts `hello`, `open`, `set-theme`, `set-language`. |
| Theme and language | the editor's own appearance menu | the host may send them; the editor's entry stays unless a later version hides it. |
| Save and external links | `<a download>` and `window.open` | the same, until a host capability for them is implemented. |
| Address | `?p=` and the editor's own `replaceState` | the host mirrors `search` from `ready` and `location`. |
| Storage | this origin's `localStorage` / `sessionStorage` | the same, possibly partitioned by the top-level site. |

Each frame has its own window and store. Frames that share an origin share local storage, and `sessionStorage` is shared within a tab. The presentation channel is keyed by project, so two frames showing the same project can sync a presentation.

## Versioning

`protocol` (in the manifest, the ready line and `/api/health`) is **2** since the `hello` handshake and `capabilities` on `ready` were added. A host that sends no `hello` still works and gets the browser behavior, but a host should refuse a bundle whose `protocol` it does not know. Additions that old hosts can ignore keep the number: that is how `surface` and `kind` on `ready` and the optional `surface` on `open` were added.

---

Back to the [README](../../README.md)
