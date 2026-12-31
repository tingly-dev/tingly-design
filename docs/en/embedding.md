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

## React editor file transfers

Browser exports are visible by default. `features={{ export: false }}` hides them without disabling imports. With npm `0.261214.1700`, explicitly set `export: true` to show local exports on a backend without server export. This does not enable server PDF, project archives or exact video rendering. PDF falls back to browser print.

With the updated editor, an open project accepts local files according to its storage permissions. In particular, PowerPoint can be appended to an open deck with `write` and `keepUpload` alone (Go v0.1.0 limits each upload, including the original, to 20 MiB). This does not add a project importer to a host’s own launcher.

## React editor as a page renderer

The Go server's linked pages (`Options.Pages`, `go/README.md`) need a page that opens a project and offers the Import / Export menu as `window.tinglyDesign` (`exports()`, `pick(what)`, `run(id)`). A host that embeds the React SDK does not need to serve the standalone editor for this: give its renderer a route of its own that mounts the SDK editor with `features.headless`:

```tsx
// e.g. /design/render?p=<project>&lang=<lang>, opened only by your renderer's browser
const q = new URLSearchParams(location.search);
<DesignProvider client={client} language={q.get('lang') ?? undefined} features={{ headless: true, agent: false, git: false }}>
  <DesignEditor project={q.get('p')!} />
</DesignProvider>
```

Point the renderer at that route (the reference `ChromeRenderer`'s `Editor`); it adds `?p=` and `&lang=`, waits for `window.tinglyDesign` and runs the item. Keep the top bar on (it holds the menu) and leave `export` unset. `headless` is off by default: the script API exists only while a mount that asked for it is open and goes away when it unmounts. It grants nothing new: the items are the menu's own, they call the API with the session the page already has, and the work is still drawn in the sandboxed frames. Serve the route behind the same session as your editor; there is no reason to put it in your navigation. `apps/editor/test/render-host.tsx` is such a page, and `LINKED_EDITOR=sdk python3 -I apps/editor/test/backend_linked.py` checks it against the Go server.

## React editor language and page styles

Pass the console's language as `language` (a BCP 47 tag such as `zh-CN`) on `DesignProvider`; the editor follows it while mounted, and an unknown tag keeps its own. Pass your light/dark mode as `theme` (a preset id such as `light`, `dark`, `claude` or `ds`, or `system`): the editor draws in it on its own element and portals, without touching your page. Import `styles.css` after your global reset (a lazily loaded editor chunk does this by itself): the editor gives its controls back the browser's own margins and padding inside its box, uses its own copy of Inter (woff2 files in `sdk/fonts/` that `styles.css` names by relative URL: Vite copies them as it builds, esbuild needs `loader: { '.woff2': 'file' }`), and keeps its keys and dialogs to itself, so it looks and answers as the standalone editor beside your navigation.

## React creation dialog

React 19 hosts can open the native dialog directly from their cards. Use a stable client. No iframe, sandbox files, editor or provider are needed. The same component and props are also available from `tingly-design/react`.

```tsx
import { useState } from 'react';
import { createDesignClient } from 'tingly-design/client';
import { DesignCreateProjectDialog, type DesignCreateProjectDialogProps } from 'tingly-design/react/create';
import 'tingly-design/styles.css';

const client = createDesignClient({ baseUrl: '/design' });
type Kind = NonNullable<DesignCreateProjectDialogProps['initialKind']>;

function Cards({ cards, open }: { cards: { kind: Kind; label: string }[]; open(name: string): void }) {
  const [draft, setDraft] = useState<{ kind: Kind; id: string }>();
  return <>
    {cards.map(({ kind, label }) => <button key={kind} type="button"
      onClick={() => setDraft({ kind, id: crypto.randomUUID() })}>{label}</button>)}
    {draft && <DesignCreateProjectDialog client={client} initialKind={draft.kind}
      projectName={draft.id} language="en" onCancel={() => setDraft(undefined)}
      onCreated={name => { setDraft(undefined); open(name); }} />}
  </>;
}
```

`initialKind` defaults to `design`; other values are `slides`, `motion`, `docs`, `dashboard`, `design-system`. `language` controls the dialog (`en` by default or `zh`), not HTTP localization. Omit `projectName` for the editable native folder field and duplicate checks when listing is allowed. A fixed name uses 1–64 ASCII letters, digits, hyphens or underscores, starting with a letter or digit. It stays independent of the title.

The dialog checks health, submits a managed blank and keeps input on failure. With a capability list, `createProject` and `write` must both be true. Only canvas, slides and motion have size controls (integer pixels 1–7680). With upload and write permission a dashboard can import CSV, TSV or JSON. If that fails after creation, Retry repeats the import only; Open continues with the created dashboard. When health grants `templates` (or advertises no list), canvas, slides and docs also offer the starter templates, drawn as static previews; picking one fills the title and hides the size. Paths, Git, looks and system installation are standalone options. Unmount on cancel or success. Use the **returned** name; never submit again to navigate.

## 1. The bundle

```bash
pnpm bundle        # builds, then writes dist/tingly-design/
```

| Path | What it is |
|---|---|
| `cli.mjs` | The `tingly-design` command with every dependency bundled in (the npm package's `bin`; see [command line](./cli.md)). Needs only Node (see `node` in the manifest). |
| `server.mjs` | `tingly-design serve`: the server alone, for a host. |
| `tingly-design.json` | `{ name, version, protocol, entry, node }`: check `protocol` before launching. |
| `editor/`, `sdk/`, `sandbox/` | The standalone editor page (a shell that runs `sdk/spa.js`), the editor's one build (also the React SDK) and the artboard runtime. |
| `scripts/`, `.claude/skills/` | What Claude Code reads and runs when work is handed to it. |

The bundle carries no sample projects, and the server never adds projects of its own: the projects folder holds exactly what the host or the person put there.

Copy the folder anywhere; it does not need this repository or `node_modules`.

Released versions come ready-made: `tingly-design-<ver>.tgz` and its `.sha256` on the GitHub release, or the same contents as the npm package `@tingly-dev/tingly-design` (also published as `tingly-design`). It unpacks into `package/`, which is this folder, plus `LICENSE` (Apache-2.0), `NOTICE` and `THIRD_PARTY_LICENSES.txt` (the notices of the dependencies bundled in).

The examples are a download of their own on the same release: `tingly-design-examples-<ver>.tar.gz` and its `.sha256`, built from the repository's `projects/` by `pnpm examples`. Unpack it and copy the projects you want into `DC_PROJECTS` (the archive's `examples/` folder holds them); the server does not install them itself. See `.design/packaging-examples.md`.

## 2. Launching it

Run `node <bundle>/server.mjs` with these variables:

| Variable | Host sets it to |
|---|---|
| `PORT` | `0` to let the server pick a free port (read it from the ready line), or a fixed port; `server.port` in the config is the default. |
| `DC_HOST` | Leave unset: the server listens on `127.0.0.1` (or `server.host`). The host is what people reach. |
| `DC_BASE_PATH` | The prefix it is mounted under, such as `/design`. One or more segments work (`/apps/design/<key>`); every route, the editor and its assets move below the whole prefix, and the bare prefix redirects to `prefix/`. Forward the path unchanged. |
| `DC_PROJECTS` | A folder in the host's data directory, such as `~/.tingly-box/design/projects`. A missing folder is created empty; the server never seeds projects. Unset, the bundle keeps projects in `~/.tingly-design/projects`, never inside its own folder, which an upgrade replaces. While it runs, the server keeps a `.server.json` there, so `tingly-design open` and `new` on the same folder go through it ([command line](./cli.md#with-the-editor-open)). |
| `DC_CONFIG` | The one configuration file (see below). Default: `.tingly-design/config.json` beside `DC_PROJECTS`, or `~/.tingly-design/config.json` when `DC_PROJECTS` is unset. |
| `DC_EXIT_WITH_STDIN` | `1`, with stdin a pipe the host holds open: the server exits when the pipe closes, so it never outlives a host that crashed (`server.exitWithStdin` in the config is the default). |
| `DC_ROOT` | Rarely: the bundle folder, when it is not where `server.mjs` sits. |
| `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` | The host's model gateway and a token for it. When the gateway is Tingly Box, "hand to Claude Code" starts `claude` on Box's `claude_code` routing with the same token, so Box's profile, usage and limits apply. |
| `DC_CLAUDE_API_KEY`, `DC_IMAGE_API_KEY` | The keys a deployment injects for Claude Code's own endpoint and ImageGen; the config's `ai` section can hold them too, and these win. |
| `DC_API_TOKEN` | Optional. When set, every API request must carry it as `Authorization: Bearer <token>`; unset, requests are exactly as before. See [the token](#the-api-token). |

Everything else — the editor's theme and language, the log, Chrome and ffmpeg, version-history retention, the AI connection and models — lives in `DC_CONFIG`. The old `DC_THEME`, `DC_LANG`, `DC_LINKS`, `DC_FRAME_ANCESTORS`, `DC_LOG_*`, `DC_CHROME*`, `DC_FFMPEG`, `DC_VERSIONS_*`, `DC_CLAUDE_*` (except the key) and `DC_IMAGE_*` (except the key) variables are no longer read: set them in the file instead.

## Configuration file

`DC_CONFIG` is one JSON file. The environment wins for the launch-contract fields (`PORT`, `DC_HOST`, `DC_BASE_PATH`, `DC_EXIT_WITH_STDIN`) and for the injected keys; everything else comes from the file.

```json
{
  "version": 1,
  "editor": { "theme": "dark", "lang": "zh" },
  "server": {
    "links": true,
    "frameAncestors": "'self' https://box.example",
    "port": 8787,
    "host": "127.0.0.1",
    "basePath": "/design",
    "exitWithStdin": true
  },
  "log": { "level": "info", "format": "text" },
  "tools": { "chrome": "/usr/bin/chromium", "chromeSandbox": true, "ffmpeg": "ffmpeg" },
  "versions": { "everyMs": 300000, "debounceMs": 1500, "keep": 30, "days": 30 },
  "ai": {
    "claudeMode": "box",
    "claudeBoxKey": "…",
    "claudeBoxModel": "cc",
    "claudeProfile": "",
    "claudeCommand": "/usr/local/bin/claude",
    "imageBaseUrl": "http://localhost:12580/tingly/imagegen/v1",
    "imageKey": "…",
    "imageModel": "tingly",
    "imageEnabled": true,
    "delegateModel": "cc"
  }
}
```

- **`editor`**: `theme` is a preset name, inline JSON or a path to a `.json` file; `lang` is `en`, `zh` or a tag such as `zh-CN`.
- **`server`**: `links: false` keeps every project in `DC_PROJECTS`; `frameAncestors` is the CSP list; the other four are launch defaults, overridden by the environment.
- **`log`**: `level` is `error`, `warn`, `info` (default), `debug` or `silent`; `format: "json"` prints one object per line on stderr. See [development](./development.md#server-log).
- **`tools`**: Chrome or Edge, whether its sandbox may be used, and ffmpeg; each falls back to the usual places and PATH.
- **`versions`**: project version-history retention; the defaults are five minutes, 1.5 s, 30 versions and 30 days.
- **`ai`**: the AI model settings (the same values the settings dialog writes), plus `delegateModel`, a model every Claude Code tab uses when it has none. A deployment's `ANTHROPIC_*` and key variables win.

A first start writes a default file with every section (an empty `ai`) when `DC_CONFIG` does not exist, and a flat `ai.json` from an earlier version is migrated once into `ai` and rewritten; the settings dialog writes only `ai`, keeping every other section. The file is owner-only because it can hold keys. A host that mounts it read-only still serves; the keys then come from the environment.

When it is listening it prints one line:

```
TINGLY_DESIGN_READY {"port":41873,"basePath":"/design","version":"0.1.0","protocol":2}
```

`GET <prefix>/api/health` answers with the same `version`, `protocol` and `basePath`, plus whether the `claude` CLI is available. `SIGTERM` (or closing stdin) stops it and any Claude Code run it started.

Claude Code runs in the bundle folder, where it finds its format references, and gets `--add-dir` for a projects folder outside it, and for a project opened from elsewhere. Committing works when the projects folder is inside a git repository and says why not otherwise.

## 3. Forwarding requests

Forward `<prefix>/*` to `http://127.0.0.1:<port><prefix>/*` with the path, query and body unchanged, and without buffering responses: `<prefix>/api/projects/<p>/events` is a server-sent event stream.

The server has no login of its own. If the host has one, check it in the forwarding layer. Artboards run in sandboxed frames with an opaque origin, so their requests carry no cookies: let `GET <prefix>/sandbox/*` (the open-source runtime) and `GET <prefix>/api/projects/<p>/raw/*` (a project's images and fonts) through without it, or the canvas cannot draw.

### The API token

`DC_API_TOKEN` is an optional guard for a deployment that wants one, not a login: there are no sessions, accounts or pages behind it. Unset (the default), nothing changes — the editor sends no token header and every address is what it was. Set, every `/api/*` request and `/mcp` must carry it:

```http
Authorization: Bearer <token>
```

A missing or wrong token is `401` with a stable `code` and a readable message, in the same shape as every other refusal:

```json
{ "error": "This server needs its API token. Send it as the Authorization: Bearer header.", "code": "unauthorized" }
```

Two GET addresses stay open, because the browser loads them without being able to add a header: `GET <prefix>/api/projects/<p>/raw/*` (pictures, fonts, sandboxed frames) and `GET <prefix>/api/projects/<p>/entry` (the files pane's preview and thumbnails). `GET <prefix>/sandbox/*` is static and open as before. The project event stream (`…/events`) accepts the token as `?token=<token>` as well, because `EventSource` cannot set a header; the editor appends it only when it has a token.

On the client side the token is optional data, never a constant: `browserTransport({ token })` in `apps/editor/src/api.ts` adds it to every request (the contract client, `createApi(transport, server)` in `@dc/api-client`, stays transport-agnostic), and a host that builds its own bundle sets `apiAuth.token` (read before the first request). With no token the header is simply absent. The command line and MCP over stdio talk to the server in-process and do not go through this check; MCP over HTTP takes the header like any other request.

## 4. Talking to the framed editor

Frame `<prefix>/` (or `<prefix>/?p=<project>` to open one). Messages are plain objects with a `type`; the editor only listens to its parent (or the window that opened it).

From the host:

| Message | Does |
|---|---|
| `{ type: 'tingly-design:open', project: 'tingly-box-console-canvas', surface: 'console' }` | Opens a project; `project: null` goes back to the launcher. The optional `surface` (`portal`, `console`, `preview`) names the product surface the host means; a full `search` wins, a named `project` opens its console, and no project opens the portal. A surface this build cannot show (`console` without a project, `preview` without a preview address) is left alone; an unknown value is ignored. |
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

`ready.surface` says which product surface the frame shows: `portal` (the home page), `console` (one project in its editor), or `preview` (`?kind=<kind>&preview=1`). `kind` is one of `design`, `slides`, `design-system`, `dashboard`, `docs` or `motion`; it is left out when no project is open or its files name no known kind. A console sends its `ready` once the project's kind is known, or once opening failed, so one `ready` per page load still carries the whole picture. Old hosts that ignore these fields behave exactly as before.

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
- **Framing policy.** Set `server.frameAncestors` in the config to your origin(s); unset, no CSP header is sent.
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

## Project types without the editor

A sidebar can use `tingly-design/kinds` with React alone, without mounting an editor or importing its styles. `PROJECT_KINDS` follows the launcher order and `ProjectKind` is the client’s type. `getProjectKindInfo(kind, { locale, label, description })` returns `kind`, `label`, `description` and a semantic `tone`. All options are optional: Chinese locales use Chinese, others default to English. Override the text per call or supply your own `icon` component accepting `size`, `className` and `aria-hidden`. Label the surrounding control.

```tsx
import { PROJECT_KINDS, ProjectKindIcon, getProjectKindInfo } from 'tingly-design/kinds';

const rows = PROJECT_KINDS.map(kind => (
  <li key={kind}><ProjectKindIcon kind={kind} /> {getProjectKindInfo(kind).label}</li>
));
```

## A Markdown document without a project (`tingly-design/react/document`)

For a host that owns one Markdown value (a README, a note, a field in its own database), `DesignDocument` is the doc editor on its own: the same editor a doc project's tab uses, with no project, backend, client, provider or Portal. The host passes the text in and takes it back; nothing is stored or requested.

```tsx
import { useState } from 'react';
import { DesignDocument } from 'tingly-design/react/document';
import 'tingly-design/styles.css';

function Note({ initial, save }: { initial: string; save(text: string): void }) {
  const [text, setText] = useState(initial);
  return <DesignDocument value={text} onChange={setText} onSave={save}
    readOnly={false} language="en" theme="light" style={{ height: 600 }}
    resolveAsset={(src) => `/files/notes/${src}`}
    uploadImage={async (file) => (await myUpload(file)).path} />;
}
```

- `value` / `onChange`: controlled. A `value` other than the last one `onChange` reported loads in place; your own echo does not reset the cursor. Front matter at the top stays out of the editor and comes back unchanged in every `onChange`.
- `onSave`: ⌘S / Ctrl+S, with the Markdown as it is now. Saving, conflicts and leaving with unsaved edits are the host's.
- `readOnly`: the same component as a viewer: no typing, toolbar, menus or picture form.
- `resolveAsset(src)`: the address a picture written relative to the text (`img/a.png`) is drawn from; web, `data:` and `blob:` addresses are drawn as written. Without it, relative pictures are drawn as written.
- `uploadImage(file)`: keeps a picture the person drops, pastes or picks and answers the address to write. Without it, pictures cannot be added.
- `language` (`en` / `zh`), `theme` (`light` / `dark`), `toolbar` (default on), `className`, `style`, `onError`.

Give the element a height (it fills it and scrolls inside). Diagrams (`mermaid`) and formulas (`latex`) load on first use. Comments, tabs, history, linked pages and Claude Code belong to a doc project and are not part of this entry. `apps/editor/test/document-host.tsx` is a complete host; `scripts/check-sdk.mjs` installs the packed SDK beside it, type-checks and builds it, and draws it in Chrome.

## Static project cards

For host-owned project cards, import `ProjectPreview` and `projectPreviewFromFiles` from `tingly-design/react/preview`. Mount `<ProjectPreview kind={card.kind} preview={card.preview} fallback={icon} />` in a sized container when visible. For incomplete summaries, pass the result of `await projectPreviewFromFiles(card.kind, (await client.files(card.name)).files)` instead, keeping the list preview on failure. No provider, editor stylesheet or sandbox files are needed. Static previews omit scripts, animation and external resources.

## Project list, trash, new menu and ZIPs (`tingly-design/react/portal`)

A host that keeps its own page can mount the portal's parts without the launcher shell, the editor, a provider or `styles.css`: `import { ProjectList, ProjectToolbar, ProjectTrash, NewProjectMenu, createArchiveHelper, isPreviewComplete } from 'tingly-design/react/portal'`. React and `react-dom` are the only peers; the entry loads no editor chunk (`scripts/check-sdk.mjs` checks the import graph). The standalone launcher shares the same row, card and menu code (`packages/portal`).

- **Permissions come only from what you pass.** Bind `projectActions(client, { backendCapabilities: caps ?? {} })` and hand the result to `actions`: a missing action is a missing ⋯ entry (a project outside the managed folder only renames), and a missing map grants nothing. `NewProjectMenu` needs `write` and `createProject`; `canCreateProject(caps)` says so.
- **`ProjectList`** (`projects`, `view: 'list' | 'grid'`, `onOpen`, `actions`, `newName`, `confirm`, `onChanged`, `onError`, `disabled`, `busy`). The row shows the title, `Untitled` when it has none (a generated id as title reads as untitled), and never a name or path unless `showPath`; `renderMeta(card)` adds a line, and `extraActions(card)` adds your own entries (`{ id, label, danger?, disabled?, onSelect(card) }`, for a download or a share) after the built-in ones; a project with only host entries still gets its ⋯. `previews`: `'hover'` (a floating preview on mouse hover or keyboard focus), `'visible'` (a thumbnail once the row nears the viewport; works on touch) or `'none'`; `renderPreview(card, width)` draws it, for example `ProjectPreview`. The ⋯ button is always shown and 44 px; the menu is a popover kept inside the viewport. `onChanged` fires once per success with the real result (`renamed {name, title}` (only the title changes), `duplicated {source, name}`, `trashed {name, id}`) and the list never refetches; `onError({ action, status, error, name })` separates 401, 403 and 409. `confirm({ action: 'trash', project })` is asked only if you pass it (otherwise nothing is asked and your Undo is the way back). `newName()` supplies the folder name of a copy (a UUID, say); no name is derived from a title.
- **`ProjectToolbar`** is the launcher's own bar, controlled: type tabs with counts (`kinds`, `tab` / `onTab`, `counts`, `onNew(kind | undefined)` adds a "+" after the tabs), the search box (`query` / `onQuery`, `onSubmitQuery` for Enter, Escape clears, the `/` key focuses it unless `shortcut={false}`, `searchRef`), `sort` / `onSort` (`parseProjectSort` and `PROJECT_SORTS` are exported with it), `view` / `onView` (`'list' | 'grid'`) and the recently-deleted button (drawn when `onOpenTrash` is given and `trashCount` is above 0). It holds no state, address or storage: keep `tab`, `q` and `sort` in your own router and filter with `filterProjects({ kind, query, sort })`. Words come from `locale` and `labels`, the look from the `--tdp-*` variables. Put it above a `ProjectList`.
- **`ProjectTrash`** takes `trash()` as it is and `actions.restore`; `onChanged({ type: 'restored', id, name })` carries the name the server gave. Deleting for good is left to the host.
- **`NewProjectMenu`** (`capabilities`, `variant: 'menu' | 'cards' | 'chips'` (`chips` is icon and name only, two columns on a phone), `kinds`, `onSelect(kind)`): six kinds; pass the kind to `DesignCreateProjectDialog` as `initialKind`.
- **`createArchiveHelper(client, { capabilities, newName })`** (`newName()` is the imported project's folder name; the Go server honours it, the Node server names the import itself) returns `can` (`exportZip` needs `archive`, `exportFull` also `archiveFull`, `exportClaudeDesign` needs `claudeDesign` (a map without that flag falls back to `archive` and `export`), `import` needs `importArchive`, `write` and `createProject`, and `importClaudeDesign` also the server's `importClaudeDesign` flag, which a server that reads only project ZIPs leaves out), `accept`, `exportZip(name, { full, title, filename })` (the saved file is named after `title`, else the folder name), `exportClaudeDesign(name, { title, filename })` and `importFile(file)` for a project ZIP, a Claude Design package or a PowerPoint deck. A `.pptx` is converted in the page (the converter loads on first use) and imported as a project ZIP, so any server that imports project ZIPs takes it, the Go server included; `pptx: 'server'` sends the file as it is instead. It shows nothing and notifies nothing: `importFile` resolves with `{ name, source, systems, notes, pptx? }`, where `notes` are `{ key, params }` for you to say in your own words (the keys are `ARCHIVE_NOTE_KEYS`: `archiveJournalSkipped`, `archiveSystemsSkipped`, `archiveFilesSkipped {count}`, and the Claude Design ones) and `pptx` is the report with its diagnostics; failures reject with `ArchiveError` (`status`, a PowerPoint's `diagnostics`, and a `key` when the refusal is the helper's own: `unavailable`, `pptxRefused`, and `claudeDesignUnsupported` when the server cannot take a Claude Design package — the helper recognises one from its files and turns it away before uploading (`ARCHIVE_ERROR_KEYS`).
- **Look.** The one stylesheet is injected once (`nonce` option) and every rule starts at the component's `.tdp` root, so nothing outside is restyled. The colours, radius, font and menu `z-index` are CSS variables with defaults, set on any ancestor or through `tokens`, so a theme switch needs no remount: `--tdp-bg`, `-paper`, `-hover`, `-text`, `-text-2`, `-text-3`, `-line`, `-primary`, `-danger`, `-focus`, `-radius`, `-font`, `-mono`, `-font-size`, `-z`. Map your MUI palette onto them (`background.default`, `background.paper`, `action.hover`, `text.primary`, `text.secondary`, `divider`, `primary.main`, `error.main`, `shape.borderRadius`, `typography.fontFamily`, `zIndex.modal + 1`). The size roles carry Tingly Box's scale names and values as defaults: `--tdp-radius-card` (12px: grid cards, the search box), `-radius-row` (8px: rows, buttons, tabs; falls back to `-radius`), `-radius-chip` (6px: thumbnails, menu items, inputs, keys), `-font-size-micro` / `-sm` / `-md` / `-base` (11 / 12 / 13 / 14px), `-motion-fast` (120ms) and `-ease`; a host on that scale passes `radiusPx`, `fontSizes` and `motion` through. `icon(kind, size)` replaces the kind icons. Hover styles apply to a real pointer only, so a tap on a touch screen leaves nothing lit.
- **Words.** `locale` (`en`, `zh`, `ru`) and `labels` replace any built-in word; `getProjectKindInfo(kind, { locale: 'ru' })` answers in Russian too.
- **Partial previews.** A server that only lists projects (Go v0.2.0 gives no slide cover, motion still, design-system colours or board source, no `updatedAt`) answers cards that are not complete: `isPreviewComplete(card)` says so (`previewCompleteness(card).missing` says what) and `loadProjectPreview(client, card)` from `tingly-design/react/preview` reads the files and returns the preview to draw.

## Project ZIPs

Use `backendSupports(health.backendCapabilities, key)` from `tingly-design/contract`. An absent capability object keeps legacy Node behavior; an explicit object grants each operation separately. Set `features.export: true` on the React provider to show the shared menu without enabling backend `export`.

- `archive`: `client.archive(name, false)` downloads project files only. `archiveFull`: `client.archive(name, true)` also includes history and design systems. The palette uses full when available, otherwise files only.
- `importArchive` requires `write`. Send `client.importArchive(file, uuid)` (omit `uuid` for automatic naming). Open the returned `name`, not the requested one. Show `notes` for skipped history (`archiveJournalSkipped`), separate systems (`archiveSystemsSkipped`) and files (`archiveFilesSkipped`, `params.count`). Keep handling existing Claude Design notes.
