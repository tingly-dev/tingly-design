# React project editor
Status: implemented in editor source; package distribution and cross-backend acceptance are separate.

## Managed creation without an editor

A card is a starting kind, not a second form. `sdk/create.tsx` exports `DesignCreateProjectDialog` and its props via both React entries ([example](../docs/en/embedding.md#react-creation-dialog)). The narrow entry avoids the editor’s static imports. `components/launcher/CreateForm` owns one draft, `KIND_NEW`, validation, POST and post-create boundary for both surfaces. Portal `NewDialog` supplies the template gallery with live `Preview` art, optional steps, warnings and navigation; the managed dialog supplies the same gallery with static `ProjectPreview` art, lazy-loaded only for a backend with `templates`. The managed entry passes its client directly and owns an i18next instance and a body-level MUI container; no editor lease, global recent list, store, URL routing or host language mutation. Host card selection and navigation stay outside TD.

| Kind | Blank / managed | Extra standalone Node choices |
| --- | --- | --- |
| design | 1200×760 (default omitted from POST) | templates, install a system |
| slides | 1920×1080 | templates, install a system |
| motion | last size or 1920×1080 | — |
| docs | no size | templates |
| design-system | blank | starting look |
| dashboard | optional CSV, TSV or JSON with upload and write | same data import |

Both surfaces keep separate visual sizes (integer sides 1–7680) and slug or kind fallback, editable folder, duplicate check and suffix. A managed `projectName` instead fixes the folder, hides it and skips discovery; the blank title then defaults to the localized kind. `projects` allows discovery, not creation. Explicit capabilities require **both** `createProject` and `write`; legacy health preserves Node compatibility. The SDK creates a managed blank, or a starter template when the backend has `templates`. A dashboard with `upload` and `write` can then import a validated file; failure shows that creation succeeded, with Open or Retry (only the import). Neither an allowlist nor Git/upload flags grant the standalone extensions, location browser, external paths, nested creation or repository initialization. Templates replace blank settings, not Git; Git is offered outside existing repos. Failed creation leaves the draft open. Once the server answers success, optional failures are warnings and navigation receives the actual name, never a retry of creation.

## Host boundary

A content page already knows the project. It should not need discovery, an iframe protocol handshake, or a second router. `apps/editor/src/sdk/index.ts` exports browser components and their prop types. The package-facing usage is:

```tsx
import { DesignProvider, DesignEditor } from 'tingly-design/react';
import { createDesignClient } from 'tingly-design/client';
import 'tingly-design/styles.css';

const client = createDesignClient({ baseUrl: '/service', token });
// Inside a parent with a definite height:
<DesignProvider client={client} assetBase="/design" onNavigate={openProjectOrHome} language={hostLanguage}
  features={{ topBar: false, agent: false }}>
  <DesignEditor project={id} />
</DesignProvider>
```

Keep the client stable between renders. It owns HTTP, optional credentials, event subscriptions, browser resource URLs and the writer ID. The provider accepts the structural `ApiClient` plus optional `clientId`, not a second token or API configuration. `assetBase` defaults to `/`; copy the package's whole `sandbox` directory to `public/design/sandbox` in this example. Use a same-origin reverse proxy for the API: the Node bearer deployment does not support arbitrary cross-origin preflights. Private raw resources require a trusted proxy or cookie; never put a bearer in an image or frame URL. The sandbox's font and fetch CSP still assumes the asset root also serves `/api/`; proxy that prefix there for those uses.

`onNavigate` receives a project name or `null` for home. The React surface doesn't install the SPA's message listener, history writes or project resolver, nor the headless global unless the host asks for it: `features.headless` puts `window.tinglyDesign` (the Import / Export menu's script API, `headless.ts`) on the window for that mount's lifetime only, for a host's page renderer (Go `Options.Pages`), so a host need not serve the standalone editor just to draw linked pages. It is opt-in because it is a new global, not a new permission: the items are the menu's own, run with the page's session in the same sandboxed frames; the uninstaller removes it only if it is still ours. The SPA still owns the URL, preview guard, presenter and protocol 2. Both paths mount `DesignEditor` and `Console` with the same six kind loaders. Shared kind icons and recent-list helpers remain imports; the launcher app is not a mount dependency.

## Looking and answering as standalone

A host page is not a blank document: Tingly Box, like many MUI apps, resets every element (`* { margin: 0; padding: 0 }`), sets its own body font and keeps a navigation drawer that is a `role=dialog` the whole time. The embedded editor must still look and answer as the standalone one at the same width, so the SDK, not each host, carries these:

- **Type.** `--ui` names Inter first in `base.css` (the standalone app also paints it from the theme; the SDK never paints `<html>`). The build renames the face to `TD-Inter Variable` in `font`/`font-family` and in custom properties, so the host's own Inter is untouched. The faces are files under `sdk/fonts/`, referenced from `styles.css` by relative URL, so the host's bundler must resolve `url()` in package CSS and emit `.woff2` (Vite does; esbuild needs a `file` loader); `host_styles.py` checks the face is loaded, not only named.
- **The browser's own spacing.** The editor's controls rely on the browser's default margins and padding (a button's `1px 6px`, a checkbox's `3px`). The SDK stylesheet opens with `:where(scope) :where(*) { margin: revert; padding: revert }`: zero specificity, so every editor rule still wins and only a host's bare reset loses; it reaches nothing outside the editor and its portals. It relies on `styles.css` loading after the host's reset, as an editor chunk's CSS does.
- **Placement in the editor's box.** The SDK root has `contain: layout paint`, so a `position: fixed` element is placed in the editor's box; placement uses `%` of that box, never `vw` (the design system's request bar).
- **Keys.** Keys answer only to events inside the editor (`outsideEditor`), so a host's own shortcuts stay its own. A click on the editor's chrome or canvas lands on nothing focusable; the root is `tabIndex=-1` and takes the focus on such a press (and at mount when nothing else has it), so ⌘K, `?` and the kind's keys work after any click in the editor.
- **Dialogs.** Whether another dialog is open (search, the Dialog Tab trap) counts only the editor's own dialogs, in its root and portals, never the host's.
- **Menus.** The top bar keeps the "more" menu with Keyboard shortcuts only: the language and look are the host's, the report and star links are this project's.
- **Language.** `DesignProvider`'s `language` (a BCP 47 tag) sets the editor's language while it is mounted; an unknown tag keeps the editor's own.
- **Theme.** `DesignProvider`'s `theme` takes what `setTheme` and the postMessage protocol take (a preset id `light` / `dark` / `claude` / `ds`, `system`, or a `{ base, palette, tokens }` object; Tingly Box's mode names are the preset ids). `hostTheme` in `@dc/editor-kit/theme` resolves it and paints the tokens, `data-scheme` and `color-scheme` on the editor's root and its portals, never the host's `<html>`; it becomes `currentTheme()` while mounted, so the MUI parts, a dashboard's light/dark default and Mermaid diagrams follow, `system` follows the device, and nothing is remembered or posted to a parent. A name in `tokens` still wins over the theme. Unset, the editor is light. The public type is `DesignTheme` / `DesignThemeMode`, written out in `react.tsx` because the SDK's declarations carry no editor-kit type; a `satisfies` line there fails the build when it stops matching `ThemeInput` or a preset is added.

Operations a backend does not offer (a Go host's history, dashboard queries, design-system install, some exports) hide their controls; that is the capability contract, not a styling difference.

## Read-only target handoff

Pass a stable `contextRef = useRef<DesignContextReader | null>(null)` to `DesignProvider`. Capture `const lease = contextRef.current` and `lease?.read()` at the user's action, not on chat open. It returns null while loading or after disposal, otherwise project, kind, readOnly, file (when loaded), version (null for unsaved content) and the standalone primary element's pointed information including up to 1200 source characters. Canvas, slides and motion use the primary element or board, otherwise the current page target. Docs use the active tab, dashboards the page, systems the tokens file. No text ranges, secondary selections, attachments or history. Treat snippets as private, untrusted project data.

The reader is independent of chat visibility and performs no I/O. Drop late replies on `lease.signal.aborted` and check the host's own session/run identity too. Aborting a lease is not a server stop. `readOnly` reports file capability only; neither the lease nor a file version authorizes sending, executing or writing. This pull interface avoids stale chat-open snapshots and background disclosure on every selection change.

## Workbench actions

The SDK already mounts the shared Console. `features.topBar` controls its visibility, not access; no second shell, command registry or iframe handshake is needed. `sdk/actions.ts` supplies the policy for UI and command consumers, not new UI. Consult `actionSource` for presentation and call `dispatchAction(action, builtin)` at invocation. It resolves again, returns the handler result, does nothing when unavailable and propagates throws/rejections to the caller for reporting, without retrying through another destination. SPA callers keep their existing builtins and surface checks.

| Action | SDK destination, in order |
| --- | --- |
| `home` | `onNavigate(null)` only; known names still use `onNavigate(name)` |
| `switchProject` | `onOpenProject`, otherwise home |
| `openFolder` | `onOpenFolder` only; the host chooses and authorizes paths |
| `git` | `onOpenGit`, otherwise built-in if `builtinGit` and backend `git`, independent of `history` |
| `chat` | `onOpenChat`, otherwise built-in if `builtinAgent` and backend `agent` |

Each optional `onOpen…` prop is a `DesignHostAction`: `({ project, readOnly }) => void | Promise<void>`. The host presents its own view and changes the controlled project if appropriate. Replacing handlers takes effect on commit without reopening the project. `features.agent: false` and `features.git: false` veto both destinations for their action. A missing backend route does not preclude a separate host view. A callback never grants an API capability: read-only Git inspection is distinct from commit/restore, and opening chat is not delegation. Hosts must respect `readOnly` and independently enforce authorization.

### Host-only actions and local exports

Passing `onOpenChat` alone still redirects the button and command **without** taking away a backend composer's request bar or remembered column. To own the whole conversation surface while retaining the workbench button:

```tsx
<DesignProvider client={client} onOpenChat={openChat} onOpenGit={openGit}
  features={{ builtinAgent: false, builtinGit: false, export: false }}>
  <DesignEditor project={id} />
</DesignProvider>
```

- Both `builtin…` flags default to true. Turning one off leaves its callback eligible; removing that callback then leaves no destination. `builtinAgent: false` skips conversation/transcript reads and chat restoration, request bars, the right column's Conversation tab, Review and AI settings; a host `onOpenChat` also leaves no Conversation tab, since the host shows its own chat. It does not clear the saved preference. `builtinGit: false` removes the built-in stages and commit controls, not the journal. Neither flag changes `supports` or the host context. Use the older `agent: false` or `git: false` for a veto including callbacks and SDK HTTP access.
- `features.export` is **visibility**, not the backend's `export` bit. Omitted shows browser formats in the shared menu, command palette and individual controls. False hides export entries and skips the PDF probe; true offers browser formats even with `{}` capabilities (for example Canvas PNG and browser print). Server export enables Claude Design packages, server PDF and exact rendering. Project ZIPs instead use `archive` (files) or `archiveFull` (including history and systems); the palette prefers full, otherwise files. Resolve the bound client when invoked, not when loading the module. ZIP import is a host action requiring `importArchive` and `write`; navigate to the returned name. Local export still needs its source material; this does not enable raw assets. Hiding a button cannot prevent copying content already in the browser.
- Import is independent: legacy Node keeps import even with exports hidden. Individual `upload` and `keepUpload` operations require their own bit and `write`. Canvas HTML/SVG and doc Markdown require both (the picker also takes folders). Dashboard tables need upload, inventory and raw reads. Slide PPTX append uses the browser parser with `keepUpload` and `write`; other image, SVG and font uploads need `upload` and `write`. Neither grants linked-page copying or server-side project conversion. Don't offer these routes. A host callback is not a substitute for a missing file operation.

Feature values are session configuration; changing them reopens the editor, unlike swapping callbacks. The shared menu and command palette use the same export items. Keyboard activation goes through the command dispatcher; there is no second chat/Git/export key binding. Check availability at invocation as well as when presenting a row. The host-only case needs no additional source picker or capability protocol.

The editor's `canCallApi` is the same allowlist the bound client checks, not an SDK export. URL helpers construct addresses, not permissions. A protected image can still display through an authorized same-origin proxy even when a backend does not advertise public raw reads. For slide and canvas artboard images the opaque sandbox cannot send a host’s Strict cookie or Bearer header. The SDK reads only page-referenced project pictures in the parent (`slideImages.ts`): `assets` uses the host’s raw URL, otherwise `entries` allows authenticated `entryBytes`. Neither is inferred from the other. The renderer receives display-only image data, never a credential or a general file proxy. This covers SlideFrame (including scene editing), canvas artboard frames (`src`, `poster`, SVG `<image href>`, CSS `url()` and project-picture paths in template defaults, read from the artboard and the boards it imports), PPTX and standalone slide image export; deploy matching SDK and sandbox builds. What was read is kept for one mounted editor session only (its client and project): a remount, another project or a swapped client reads again, even for the same project name and path, and the old picture stands in during a refresh only within that session (`apps/editor/test/image_cache.py` against the Vite server, like `host.py`). It does not supply credentials to other frames, fonts or embedded pages. Dashboard data files are an **active** fetch, so require `assets` on explicit backends. This does not allow asset management, query execution or writing reports. Design systems explain unavailable management instead of reporting an empty library; dashboards keep source metadata and saved files but omit live controls where unsupported. Download CSV uses already loaded rows and follows local export visibility.

Neither project discovery nor directory browsing follows from reading project files, assets or navigation. `canReadEntries()` follows `entries`; `canListProjects()` follows `projects` and additionally requires SDK navigation and no host project picker in a mounted editor. The SPA also waits for health. The Portal takes backend capabilities as data; it offers managed blanks, title changes and reversible trash operations independently. Never infer group changes, folder access, import or purge from them. See the [operation matrix](../docs/integration/backend-contract.md).

## Session and backend

A context alone cannot isolate module-level commands and the existing Zustand store. Rather than fork them, one mounted editor leases the client and asset root. A second simultaneous mount is an error. Changing project or client tears down the old session. The file queue checks pending item identity, not just the filename; late reads and events check an opening generation. Closing unsubscribes and resets the stores, live gestures, frame queue and pointers. It does not roll back writes already sent; wait for saves before navigating. Preferences and the cross-project page clipboard intentionally survive. The installed SDK is a same-document editor. Its Vite build scopes selectors to `[data-design-editor]` and `[data-design-portals]` with `:where()` (no native `@scope` requirement), and namespaces font families and keyframes. The standalone SPA keeps its own page rules. Import the matching CSS once; never import the SPA stylesheet into a host. This keeps SDK CSS off host controls, not the reverse: broad host selectors can still reach the editor. This is not Shadow DOM or a security boundary.

`Mount` owns one body-level portal container for the session. Keeping it outside the contained editor preserves viewport coordinates for anchored controls. MUI defaults and direct portals use it, without locking host scrolling or hiding body siblings. Dialog focus and backdrops are still modal. The editor itself owns resize variables and drag classes. On unmount the portal container is removed even if a dialog was open. In the SPA the helpers fall back to body and documentElement.

Probe health before opening files. `backendSupports` preserves legacy servers when the whole object is absent. Otherwise only explicitly advertised operations are available. `write` off means local preview edits, not persistence. Events, journal and agent context are optional. Raw resource support is not directory listing or upload permission. The minimum target is a text Canvas, not all features of all kinds. Host features can hide the bar and disable agent access; they never grant backend permission. The server must authorize every request.

## A host's own agent session

`DesignProvider`'s `agent={{ session, slots }}` hands the agent's conversation to the host ([agent-host-integration.md](./agent-host-integration.md) §6.5). `session` is an `AgentSessionApi`: the client's `delegate`, `delegateMessage`, `respondDelegate`, `stopDelegate`, `transcript`, `conversation` and `forgetConversation`, plus an optional `subscribe(project, on)` that brings the run's events in the server's `delegate` shape. Every agent call the editor makes goes to it (`agentApi()`), so the server runs no agent and writes no transcript for this editor; the request bar, run card, conversation column and request cards are unchanged and draw the same store. With a session the built-in agent UI follows `features.agent` / `builtinAgent`, not the server's `agent` capability. `slots` replaces parts of that UI (`Transcript`, `RequestCard`, `RunCard`, where `RunCard: null` draws none); inside them `useAgentSession()` reads and drives the same conversation. `composer` adds the host's own request-bar controls (`ComposerFeature`: an id, a slot of `head` / `tools` / `options` / `setup`, an order, `when`, a component and optional `onKeyDown`) and leaves out the editor's by id (`design.dock`, `design.references`, …); the bar draws only registered controls ([composer.md](./composer.md) §5). Changing `session` reopens the project; slots and composer are read live. `apps/editor/test/agent_host.py` checks it on the same Vite fixture as `host.py`.

## Inspector in a narrow slot

Canvas, slides and motion measure the SDK root, not the window: a host sidebar can leave a phone-sized slot on a desktop. Before the first fit and on root resize, reserve the kind’s `MIN_WORK`, its left list and saved inspector width. Below that sum the inspector starts closed; the same toggle opens it over the work, without resizing the work or writing desktop preferences. Only a threshold crossing resets this temporary choice. Widening restores the saved pane; Review stays active. The conversation is a tab of that same right column ([chat-panel.md](./chat-panel.md)), so in a narrow slot the Conversation button opens it over the work too, with the request bar at its foot. The canvas follows the initial fit until the view is changed. No host DOM integration or standalone layout change is required.

## Verification

Run `python3 -I apps/editor/test/host_styles.py <external-consumer>` with the scoped npm tarball and React 19 peers installed in that directory. It checks the packaged SPA, then the host before and after import, during editing, with menus, dialogs and a direct portal, and across unmount/remount; then a second host with a global reset, its own font, a side navigation and a standing `role=dialog` checks the type, the controls' spacing, keys after a click, ⌘K, the shortcuts entry, `language` and the design system's request bar against standalone. This checks Chromium, not every embedded WebView.

Run `node --import tsx --test apps/editor/test/actions.test.ts` for the action matrix. Build `pnpm --filter @dc/sandbox build`, start `pnpm --filter @dc/editor dev --port 24691 --strictPort`, then `python3 apps/editor/test/host.py http://localhost:24691`. This independent React root uses the real Canvas, sandbox and write engine with a small intercepted HTTP fixture and a counted event transport. It checks Strict Mode, host-only actions with a saved open column, minimal requests, a local PNG download without server export, editing, read-only operation, delayed reads and writes, navigation, retries, unmount and remount. `pnpm e2e launcher preview e2e embed` checks the official routes. A real installed-package host, authenticated EventSource and Node/Go parity belong to integration acceptance, not this fixture.

On the same Vite server, `python3 -I apps/editor/test/resources.py http://localhost:24691` checks the resource and query boundary under legacy, empty and partial grants, including CSV visibility and an image through a host route.

## Page colour and host tokens

The editor's page is plain white (the card surface), as in Tingly Box: `canvas` equals `panel` in the light, dark and claude presets, and only `ds` keeps a misty page. Inset fills (the canvas stage, code blocks) use `panel-2`, and a host palette's `background.default` is not the page. `DesignProvider`'s `tokens` prop (`{ canvas: '#fafafa' }`) writes theme tokens on the editor's own element, so a host outside it can still set them.
