# SDK distribution
Status: HTTP client, React entry and assets implemented.

File reads are mandatory. `Health.backendCapabilities` describes optional HTTP operations, not iframe messages or authorization. An absent object preserves the original Node paths; an explicit object enables only keys set to true (`backendSupports` in core). Defaulting missing keys to true would send requests to endpoints a smaller backend never implemented. Servers must still enforce access themselves.

## One artifact

Keep the two existing npm names for the same CLI bundle. No workspace package is published. The HTTP build uses a separate esbuild graph with no Node, React or server dependencies. The TypeScript compiler emits the shared contract tree instead of publishing a second copy of the wire interfaces. Explicit ESM subpaths only: no root barrel or private source paths.

`tingly-design/client` exports `createDesignClient({baseUrl, token?})`. Use an absolute deployment root such as `https://example.org/design/` (or `/design` in a browser), before `api/`. Each client has its own ID. Fetch sends Bearer to this backend, EventSource uses `?token=` (protect access logs), raw and entry URLs carry no credentials. `tingly-design/contract` provides the route builders, capability helper and wire types.

## Project kinds without a session

`tingly-design/kinds` is for sidebars and project lists. It reuses core’s `PROJECT_KINDS` and `ProjectKind`, the launcher’s English and Chinese kind strings and editor-kit’s `ProjectKindIcon` and `getProjectKindInfo`. The portal consumes the same module rather than defining another icon table. Keep it separate from `/contract` (no React there) and `/react` (no editor here). The host supplies React, labels the surrounding control and chooses its own styles. No provider, CSS, browser globals or locale initialization. `scripts/check-sdk.mjs` compiles and renders all six from the installed tarball without a DOM and checks the import graph.

## Static project cards

`tingly-design/react/preview` is a separate browser graph. The host owns the card, visibility, requests and fallback; passing a client or a raw base would couple rendering to credentials and resource policy. `ProjectPreview` takes `kind`, a potentially incomplete `preview` list entry and an optional decorative `fallback`. For partial summaries the host can load `projectPreviewFromFiles(kind, files)` on demand: only then do the launcher parsers load. No new backend capability is required.

The live launcher's frames run project code. Instead, share `projectPagePreview`, `PreviewParts` and the deck stylesheet, not the frames. Canvas, deck and motion show filtered static markup in an empty-sandbox, no-referrer frame with restrictive CSP. No project scripts, navigation, external images, font downloads or embedded runtimes. This trades animation, dynamic templates and resource fidelity for isolation. A canvas can fall back to its map. Other cards show the doc outline/excerpt, dataset titles or system palette. No global CSS or provider.

After bundling, `SDK_CARDS_OUT="$TMPDIR/cards" node scripts/check-sdk.mjs` exports the installed browser fixture. `python -I apps/editor/test/preview_host.py "$TMPDIR/cards"` checks the six samples in Chromium, including host styles, lazy parsing, resource isolation and malformed data. Source tests: `TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx --test apps/editor/test/preview.test.tsx`.

## React host

The host supplies React and ReactDOM 19. They are optional peers so installing the CLI alone does not fetch them. `tingly-design/react` exports `DesignProvider`, `DesignEditor` and `DesignCreateProjectDialog`; import `tingly-design/styles.css` once. Copy the complete `node_modules/tingly-design/sandbox/` to a web root such as `public/design/sandbox/`, then pass `assetBase="/design"` to the provider. A bundler may also resolve individual files through `tingly-design/sandbox/*`.

Vite library mode keeps the six console imports lazy. CommonJS dependencies must also use the host's React through ESM imports: externalizing React alone leaves runtime require calls that build successfully and fail on first load. The SDK build scopes CSS to the editor and its portal container and namespaces fonts and animations. Host CSS can still affect descendants; see [React SDK](./react-sdk.md). The independent SPA is built separately.

`pnpm bundle` then `node scripts/check-sdk.mjs` packs the unscoped variant, installs it offline outside the workspace, exercises its CLI, checks authenticated reads, writes and stale versions against the installed server and compiles a strict NodeNext browser consumer without workspace aliases.

The installation check also compiles a React host with locked peers and verifies its dynamic imports and assets. Set `SDK_CHROME` to a working Chrome executable to run a Vite production preview and check that React mounts through the provider's health call. Pass an existing output folder to keep the packed file for host testing.

For a creation-only screen use the main package’s `tingly-design/react/create` entry and the same CSS. It needs neither the sandbox nor a provider. The offline check compiles a second consumer and inspects the actual dependency graph. Set `SDK_CREATE_SERVER` to the path of a built `td-server` (Go v0.1.0) for `apps/editor/test/create_dialog.py` to run this consumer in Chromium against six real creates; `SDK_CREATE_SHOTS` optionally names an existing screenshot directory.
