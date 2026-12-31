# SDK distribution
Status: HTTP client, React entry and assets implemented.

File reads are mandatory. `Health.backendCapabilities` describes optional HTTP operations, not iframe messages or authorization. An absent object preserves the original Node paths; an explicit object enables only keys set to true (`backendSupports` in core). Defaulting missing keys to true would send requests to endpoints a smaller backend never implemented. Servers must still enforce access themselves.

## One artifact

Keep the two existing npm names for the same CLI bundle. No workspace package is published. The HTTP build uses a separate esbuild graph with no Node, React or server dependencies. The TypeScript compiler emits the shared contract tree instead of publishing a second copy of the wire interfaces. Explicit ESM subpaths only: no root barrel or private source paths.

`tingly-design/client` exports `createDesignClient({baseUrl, token?})`. Use an absolute deployment root such as `https://example.org/design/` (or `/design` in a browser), before `api/`. Each client has its own ID. Fetch sends Bearer to this backend, EventSource uses `?token=` (protect access logs), raw and entry URLs carry no credentials. `tingly-design/contract` provides the route builders, capability helper and wire types.

## One editor build

The standalone page runs the SDK's own build: `apps/editor/vite.sdk.config.ts` has a private `spa` entry beside `react`, `create` and `document`, so the page and the SDK share every chunk, and `editor/` is only a shell (`index.html`, an unscoped stylesheet, React as ES modules named by an import map) that loads `<base>/sdk/spa.js`. `spa.js` is not in the exports map. The public entries, `styles.css` and the declarations are unchanged by it; a change to the library build now reaches the standalone page as well. See `.design/bundle-size.md` (“一份编辑器构建”).

## Project kinds without a session

`tingly-design/kinds` is for sidebars and project lists. It reuses core’s `PROJECT_KINDS` and `ProjectKind`, the launcher’s English and Chinese kind strings and editor-kit’s `ProjectKindIcon` and `getProjectKindInfo`. The portal consumes the same module rather than defining another icon table. Keep it separate from `/contract` (no React there) and `/react` (no editor here). The host supplies React, labels the surrounding control and chooses its own styles. No provider, CSS, browser globals or locale initialization. `scripts/check-sdk.mjs` compiles and renders all six from the installed tarball without a DOM and checks the import graph.

## Static project cards

`tingly-design/react/preview` is a separate browser graph. The host owns the card, visibility, requests and fallback; passing a client or a raw base would couple rendering to credentials and resource policy. `ProjectPreview` takes `kind`, a potentially incomplete `preview` list entry and an optional decorative `fallback`. For partial summaries the host can load `projectPreviewFromFiles(kind, files)` on demand: only then do the launcher parsers load. No new backend capability is required.

The live launcher's frames run project code. Instead, share `projectPagePreview`, `PreviewParts` and the deck stylesheet, not the frames. Canvas, deck and motion show filtered static markup in an empty-sandbox, no-referrer frame with restrictive CSP. No project scripts, navigation, external images, font downloads or embedded runtimes. This trades animation, dynamic templates and resource fidelity for isolation. A canvas can fall back to its map. Other cards show the doc outline/excerpt, dataset titles or system palette. No global CSS or provider.

After bundling, `SDK_CARDS_OUT="$TMPDIR/cards" node scripts/check-sdk.mjs` exports the installed browser fixture. `python -I apps/editor/test/preview_host.py "$TMPDIR/cards"` checks the six samples in Chromium, including host styles, lazy parsing, resource isolation and malformed data. Source tests: `TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx --test apps/editor/test/preview.test.tsx`.

## Portal blocks

状态：已实施（`tingly-design/react/portal`，用户文档见 `docs/*/embedding.md`）。

TB 想复用门户的项目列表、回收站、新建菜单和项目包导入导出，但不要整个启动页外壳。公开的是**部件**，不是 `Launcher`：`packages/portal/src/blocks/` 里的 `ProjectList`、`ProjectToolbar`、`ProjectTrash`、`NewProjectMenu`、`createArchiveHelper`、`previewCompleteness`，其中 `ProjectToolbar` 是启动页自己的工具栏（类型页签带数量、`/` 聚焦的搜索、排序、列表/卡片、回收站按钮）：受控、不碰地址和存储，启动页用的就是它，类名（`ltabs`、`lsearch`、`lsort`、`lview`、`ltrash`）沿用，样式随块注入并由 `--tdp-*`（含 `text-3`、`mono`）驱动；入口 `apps/editor/src/sdk/portal.ts`（esbuild 单独打包，React 与 react-dom 外置，不含编辑器、store、MUI 或 editor-kit 的菜单）。

- **权限只看宿主传入的 `actions` / `capabilities`。** 启动页用 `can.legacy`（没有能力表即全放行）；部件不继承这一点：⋯ 菜单只由 `actions.forProject(card)` 生成，新建要 `write` 与 `createProject` 都明示，归档三个门（`exportZip` / `exportFull` / `import`）分开，`exportClaudeDesign` 看 `claudeDesign`（与编辑器 FileMenu 的 `supports('claudeDesign')` 一致：包是一次读取，与渲染 `export` 无关，Go 声明 `claudeDesign: true, export: false`）；能力表里没有 `claudeDesign` 这一位（早于它写成的 Node 宿主表）时沿用旧规则 `archive` 加 `export`，明示 `false` 则关闭。
- **和独立版共用什么。** 独立启动页的 `Row`、`Card`、`ProjectActions` 现在只收 props（`ProjectHost`、`MenuKit`），不再读 `PortalProvider`；`projectActions` 是两边同一个。SDK 的部件另有一份自带的样式与轻量菜单：独立版的 `launcher.css` 依赖 `.launcher` 祖先和编辑器令牌，无法安全地搬进宿主页面。取舍：行为和动作契约共用，样式各一份；以后再合并，需要先让 `launcher.css` 的行/卡片规则脱离 `.launcher`。
- **样式隔离。** 一份样式表只注入一次（可带 `nonce`），所有规则都从 `.tdp` 根开始，重置用 `:where(.tdp)` 保持零优先级；外观是 `--tdp-*` 变量（有默认值，随祖先元素变化，不需重挂载），宿主用自己的 MUI 调色板映射；尺寸角色（`radius-card` / `radius-row` / `radius-chip`、`font-size-micro` / `sm` / `md` / `base`、`motion-fast`、`ease`）按 Tingly Box 的档位命名、以它的数值为默认，`radius-row` 未设时退回旧的 `radius`。没有依赖 MUI 的运行时，所以也没有「接受宿主 MUI 主题」的 ThemeProvider，只接受值。
- **文案不走全局 i18next。** 部件自带 en / zh / ru 的小词表（`portalLabels.ts`，宿主可用 `labels` 覆盖），相对时间用 `Intl.RelativeTimeFormat`；`getProjectKindInfo` 增加俄语名称与说明（`packages/i18n/src/kindNames/ru.ts`），其余 UI 仍只有 en / zh。
- **PowerPoint 在浏览器里转。** Go 只导入项目 ZIP，把 `.pptx` 当 ZIP 会因找不到项目索引而 400；服务端也没有逐格式的能力位。所以 `createArchiveHelper` 默认（`pptx: 'browser'`）用 core 的 `importPptx` 在页面里把 `.pptx` 转成项目文件（与服务端同一个转换器，含媒体、`source.pptx`、`report.json`），再打成项目 ZIP 走 `importArchive`；转换器是动态加载的块，只有导入 `.pptx` 时才下载。转换器拒收时以带 `key: 'pptxRefused'` 与 `diagnostics` 的 `ArchiveError` 拒绝，不会上传。Claude Design 包在 Go 上仍然不行（服务端识别），暂无浏览器转换。
- **逐格式的导入能力。** `import` 只说“能导入项目 ZIP”；Claude Design 包要服务端另有 `importClaudeDesign` 位，缺失时助手在浏览器里认出这种包（解出文件名单交给 `detectClaudeDesign`；带 `tingly-design.json` 的是我们的项目 ZIP）并以上传前的 `claudeDesignUnsupported` 拒绝，而不是让服务端回 400。项目 ZIP 与 PowerPoint 不受这一位影响（PowerPoint 在浏览器里转，见上）。
- **导出文件的名字。** `exportZip(name, { full, title, filename })`：给了 `filename` 用它（没有 `.zip` 就补上），否则按 `title` 清洗成文件名（分隔符与保留字符变 `-`），再不然才用文件夹名——宿主用 UUID 作项目名时，保存下来的文件不会露出 UUID。`exportClaudeDesign` 同样接受 `title` / `filename`。
- **宿主菜单项与紧凑新建。** `extraActions(card)` 让宿主在 ⋯ 菜单里、重命名与副本之后、「移入回收站」之前加项（TB 用它放「下载 ZIP」；删除类项保持最后，因为它是红的分隔项），宿主负责动作与文案；`NewProjectMenu` 的 `chips` 变体只画图标和名称。悬停样式放在 `(hover:hover) and (pointer:fine)` 里：触屏点按后 `:hover` 会残留，按钮不能一直亮着。
- **没有 UI 副作用。** 归档 helper 不弹提示、不画 PowerPoint 结果，返回数据（`notes` 的 key 供宿主翻译，`pptx` 报告，`ArchiveError`）；列表只在成功后触发一次 `onChanged` 并带真实名称，从不自己重新拉取；名称由宿主的 `newName()` 给，从不由标题推导。UUID 文件夹名不显示：没有标题时读作「未命名」，标题等于生成 id 时也一样。
- **预览是否完整。** `previewCompleteness(card)` 按 kind 看卡片是否带了绘制所需的内容（幻灯片封面、动效静帧、设计系统色板、有画板时的画板源码…）。Go v0.2.0 的列表缺这些（见下），宿主改用 `loadProjectPreview(client, card)`（`react/preview`）读文件。Go 要补的：幻灯片 `cover`（`source`、`head`、`size`）、`design` 的 `board.source`、动效 `still`、设计系统 `colors` / `fonts` / `hosted`、文档 `excerpt`、卡片 `updatedAt`；补上以后 Go 才能不靠文件回退；升级后 `previewCompleteness` 自然变为完整，无需改 SDK。
- **验证。** `scripts/check-sdk.mjs` 在装好的 tgz 上编译宿主、服务端渲染、检查依赖图只有 `portal.js`；`SDK_PORTAL_PY=1` 再用 `apps/editor/test/portal_host.py` 在真实浏览器里对 tgz 里的服务端跑一遍（390×844、样式隔离、一次成功只报告一次、权限）；同一个脚本也可指向 Go 服务端（`SDK_PORTAL_OUT=<dir>` 留下宿主包）。单元测试 `apps/editor/test/portal.test.tsx`。

## React host

The host supplies React and ReactDOM 19. They are optional peers so installing the CLI alone does not fetch them. `tingly-design/react` exports `DesignProvider`, `DesignEditor` and `DesignCreateProjectDialog`; import `tingly-design/styles.css` once. Its fonts (Inter's subsets and KaTeX's faces) are woff2 files in `sdk/fonts/`, named by relative `url(./fonts/…)` rather than inlined: a host's bundler must resolve and copy them (Vite does by default; esbuild needs `loader: { '.woff2': 'file' }`), or serve `sdk/` as it is. Library mode would otherwise inline every face as base64, about 640 KB of the stylesheet every host loads up front; as files the browser fetches only the faces a page draws (`unicode-range`, KaTeX only with a formula). `scripts/check-sdk.mjs` holds it: no `data:font` in `styles.css`, every named file present and copied by an esbuild host. Copy the complete `node_modules/tingly-design/sandbox/` to a web root such as `public/design/sandbox/`, then pass `assetBase="/design"` to the provider. A bundler may also resolve individual files through `tingly-design/sandbox/*`.

Vite library mode keeps the six console imports lazy. CommonJS dependencies must also use the host's React through ESM imports: externalizing React alone leaves runtime require calls that build successfully and fail on first load. The SDK build scopes CSS to the editor and its portal container and namespaces fonts and animations. Host CSS can still affect descendants; see [React SDK](./react-sdk.md). The independent SPA is built separately.

`pnpm bundle` then `node scripts/check-sdk.mjs` packs the unscoped variant, installs it offline outside the workspace, exercises its CLI, checks authenticated reads, writes and stale versions against the installed server and compiles a strict NodeNext browser consumer without workspace aliases.

The installation check also compiles a React host with locked peers and verifies its dynamic imports and assets. Set `SDK_CHROME` to a working Chrome executable to run a Vite production preview and check that React mounts through the provider's health call. Pass an existing output folder to keep the packed file for host testing.

For a creation-only screen use the main package’s `tingly-design/react/create` entry and the same CSS. It needs neither the sandbox nor a provider. The offline check compiles a second consumer and inspects the actual dependency graph. When the backend advertises `templates`, the dialog lazy-loads `sdk/createTemplates` (the native `TemplatePicker` with the static `ProjectPreview` as card art, `.design/templates.md`); without it that chunk is never fetched. Set `SDK_CREATE_SERVER` to the path of a built `td-server`, or `node` for the bundle's own `server.mjs` (several separated by `:`), for `apps/editor/test/create_dialog.py` to run this consumer in Chromium against six real creates, plus three from templates when the server takes them; `SDK_CREATE_SHOTS` optionally names an existing screenshot directory.

For one Markdown value the host owns, `tingly-design/react/document` (`DesignDocument`) is the doc editor with no project, client, provider or Portal; the same CSS. The Vite library build walks the document entry's static chunks and refuses the editor store, `api.ts`, Portal or MUI; the offline check type-checks and builds `apps/editor/test/document-host.tsx` against the installed tarball, asserts it loads `document.js` but not `react.js`, `create`, `portal`, `client` or any kind chunk, and with `SDK_CHROME` draws it editable and read-only. See `.design/standalone-markdown.md`.
