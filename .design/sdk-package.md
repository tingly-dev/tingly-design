# SDK distribution
Status: HTTP capability contract and client package implemented.

File reads are mandatory. `Health.backendCapabilities` describes optional HTTP operations, not iframe messages or authorization. An absent object preserves the original Node paths; an explicit object enables only keys set to true (`backendSupports` in core). Defaulting missing keys to true would send requests to endpoints a smaller backend never implemented. Servers must still enforce access themselves.

## One artifact

Keep the two existing npm names for the same CLI bundle. No workspace package is published. The browser build uses a separate esbuild graph with no Node, React or server dependencies. The TypeScript compiler emits the shared contract tree instead of publishing a second copy of the wire interfaces. Explicit ESM subpaths only: no root barrel, editor or private source paths.

`tingly-design/client` exports `createDesignClient({baseUrl, token?})`. Use an absolute deployment root such as `https://example.org/design/` (or `/design` in a browser), before `api/`. Each client has its own ID. Fetch sends Bearer to this backend, EventSource uses `?token=` (protect access logs), raw and entry URLs carry no credentials. `tingly-design/contract` provides the route builders, capability helper and wire types. React, styles and sandbox exports await the editor entry.

`pnpm bundle` then `node scripts/check-sdk.mjs` packs the unscoped variant, installs it offline outside the workspace, exercises its CLI, checks authenticated reads, writes and stale versions against the installed server and compiles a strict NodeNext browser consumer without workspace aliases.
