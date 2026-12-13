# React project editor
Status: implemented in editor source; package distribution and cross-backend acceptance are separate.

## Host boundary

A content page already knows the project. It should not need discovery, an iframe protocol handshake, or a second router. `apps/editor/src/sdk/index.ts` exports two browser components and their prop types. The package-facing usage is:

```tsx
import { DesignProvider, DesignEditor } from 'tingly-design/react';
import { createDesignClient } from 'tingly-design/client';
import 'tingly-design/styles.css';

const client = createDesignClient({ baseUrl: '/service', token });
// Inside a parent with a definite height:
<DesignProvider client={client} assetBase="/design" onNavigate={openProjectOrHome}
  features={{ topBar: false, agent: false }}>
  <DesignEditor project={id} />
</DesignProvider>
```

Keep the client stable between renders. It owns HTTP, optional credentials, event subscriptions, browser resource URLs and the writer ID. The provider accepts the structural `ApiClient` plus optional `clientId`, not a second token or API configuration. `assetBase` defaults to `/`; copy the package's whole `sandbox` directory to `public/design/sandbox` in this example. Use a same-origin reverse proxy for the API: the Node bearer deployment does not support arbitrary cross-origin preflights. Private raw resources require a trusted proxy or cookie; never put a bearer in an image or frame URL. The sandbox's font and fetch CSP still assumes the asset root also serves `/api/`; proxy that prefix there for those uses.

`onNavigate` receives a project name or `null` for home. The React surface doesn't install the SPA's message listener, headless global, history writes or project resolver. The SPA still owns the URL, preview guard, presenter and protocol 2. Both paths mount `DesignEditor` and `Console` with the same six kind loaders. Shared kind icons and recent-list helpers remain imports; the launcher app is not a mount dependency.

## Workbench actions

The SDK already mounts the shared Console. `features.topBar` controls its visibility, not access; no second shell, command registry or iframe handshake is needed. `sdk/actions.ts` supplies the policy for UI and command consumers, not new UI. Consult `actionSource` for presentation and call `dispatchAction(action, builtin)` at invocation. It resolves again, returns the handler result, does nothing when unavailable and propagates throws/rejections to the caller for reporting, without retrying through another destination. SPA callers keep their existing builtins and surface checks.

| Action | SDK destination, in order |
| --- | --- |
| `home` | `onNavigate(null)` only; known names still use `onNavigate(name)` |
| `switchProject` | `onOpenProject`, otherwise home |
| `openFolder` | `onOpenFolder` only; the host chooses and authorizes paths |
| `git` | `onOpenGit`, otherwise backend `git`, independent of `history` |
| `chat` | `onOpenChat`, otherwise backend `agent` |

Each optional `onOpen…` prop is a `DesignHostAction`: `({ project, readOnly }) => void | Promise<void>`. The host presents its own view and changes the controlled project if appropriate. Replacing handlers takes effect on commit without reopening the project. `features.agent: false` and `features.git: false` veto both destinations for their action. A missing backend route does not preclude a separate host view. A callback never grants an API capability: read-only Git inspection is distinct from commit/restore, and opening chat is not delegation. Hosts must respect `readOnly` and independently enforce authorization.

Neither project discovery nor directory browsing follows from reading project files, assets or navigation. `canReadEntries()` permits the SPA and legacy Node only; `canListProjects()` additionally requires SDK navigation and no host project picker for legacy Node. An explicit capability object advertises neither endpoint today.

## Session and backend

A context alone cannot isolate module-level commands and the existing Zustand store. Rather than fork them, one mounted editor leases the client and asset root. A second simultaneous mount is an error. Changing project or client tears down the old session. The file queue checks pending item identity, not just the filename; late reads and events check an opening generation. Closing unsubscribes and resets the stores, live gestures, frame queue and pointers. It does not roll back writes already sent; wait for saves before navigating. Preferences and the cross-project page clipboard intentionally survive. The stylesheet and body portals are shared document resources, not Shadow DOM isolation.

Probe health before opening files. `backendSupports` preserves legacy servers when the whole object is absent. Otherwise only explicitly advertised operations are available. `write` off means local preview edits, not persistence. Events, journal and agent context are optional. Raw resource support is not directory listing or upload permission. The minimum target is a text Canvas, not all features of all kinds. Host features can hide the bar and disable agent access; they never grant backend permission. The server must authorize every request.

## Verification

Run `node --import tsx --test apps/editor/test/actions.test.ts` for the action matrix. Build `pnpm --filter @dc/sandbox build`, start `pnpm --filter @dc/editor dev --port 24691 --strictPort`, then `python3 apps/editor/test/host.py http://localhost:24691`. This independent React root uses the real Canvas, sandbox and write engine with a small intercepted HTTP fixture and a counted event transport. It checks Strict Mode, minimal requests, editing, read-only operation, delayed reads and writes, navigation, retries, unmount and remount. `pnpm e2e launcher preview e2e embed` checks the official routes. A real installed-package host, authenticated EventSource and Node/Go parity belong to integration acceptance, not this fixture.
