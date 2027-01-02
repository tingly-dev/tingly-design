# 发布包体积

已实施（构建配置与包声明）；“还开着的”一节是方案。

`pnpm bundle` 产出的 `dist/tingly-design/` 就是 npm 包和 GitHub release 的内容（[release.md](./release.md)）。它由四块组成，每块的体积来源不同，所以压缩的手段也不同：

| 部分 | 是什么 | 谁加载 |
|---|---|---|
| `cli.mjs` | 命令行和服务端，esbuild 打成一个文件 | Node，启动时一次读完 |
| `editor/` | 独立页面的壳：`index.html`、样式与字体、React 的 ES 模块；脚本是 `sdk/spa.js` | 浏览器，首屏只拿入口和共享块 |
| `sandbox/` | 画板、看板、动效等运行时，各是一个 IIFE | 每个 iframe 各拿一个 |
| `sdk/` | 编辑器唯一的一份构建（Vite 库模式：SDK 入口加独立页面的 `spa` 入口）加 esbuild 打的 client / portal / preview | 宿主的打包器；独立页面经服务端的 `<base>/sdk/` |

## 规则

1. **纯模块的工作区包声明 `"sideEffects": false`**：`@dc/core`、`@dc/i18n`、`@dc/import`、`@dc/api-client`。这些包的入口是 `export *` 的大桶，模块顶层只有声明。不声明时，打包器只要看到一个模块顶层有调用（`looks.ts` 由 `looks.data.ts` 算出的表、`wechatHtml.ts` 引入的 `marked` 顶层的 `new Marked()`、`pptx.ts` 引入的 `saxes`），就得把整个模块和它的依赖留下，哪怕入口一个导出都没用。sandbox 的 executor 只用 core 的解析和执行，却带着 36 套外观数据、marked 和 saxes。声明后，没用到导出的模块整个被略过。
   - 新加的 core / i18n / import / api-client 模块不能靠“被 import 就生效”做事（注册表、改全局）；需要副作用的放进入口显式调用的函数里。
   - 从 Tingly Box 同步的 `@tingly/ui`、`@tingly/composer`、`@tingly/transcript` 沿用 TB 的 `package.json`，也声明了无副作用。
   - `@dc/editor-kit`、`@dc/ui`、`@dc/portal` 没有声明：editor-kit 的 `i18n.ts` 在模块顶层初始化 i18next，`Dialog.tsx` 在顶层挂 focusin 监听，别处依赖这些已经发生。
2. **字体只留 woff2**：`apps/editor/vite.config.ts` 的 `woff2Only` 在 `@font-face` 给了 woff2 时删掉其余格式。KaTeX 的 20 个字形各带 woff2、woff、ttf；编辑器支持的浏览器都读 woff2，另两种在 SPA 里从不被请求，却占包体；在 SDK 的库模式里（Vite 库模式把所有资源内联成 base64），它们原样进了 `styles.css`，每个宿主都得下载。SPA 与 SDK 用同一个插件。
3. **都压缩**：`cli.mjs` 用 esbuild `minify` 加 `keepNames`（服务端的错误栈还能读出函数和类名）；SDK 的 Vite 库模式默认只改名不去空白，用 `rolldownOptions.output.minify: { codegen: true }` 补上，和 SDK 其余 esbuild 入口一致，`/*#__PURE__*/` 注释仍保留给宿主打包器摇树。sandbox 和 SPA 本来就压缩。
4. **重复依赖靠覆盖收拢，只在同一大版本内**：需要时在 `pnpm-workspace.yaml` 的 `overrides` 把一个被钉死的旧补丁版本指向同大版本的新版（mermaid 11 时代的 `lodash-es` 就是这样，mermaid 13 后已不需要）。跨大版本的重复不靠覆盖解决（见下）。

5. **只读的地方不带 HTML 解析器**：parse5（连同 entities，约 170 KB）是写回引擎要的，因为它给出源码位置；只读一个画板的 `data-props`（尺寸、默认值）用 core 的 `parseDcProps`，它只扫开标签、不解析模板，结果和 `parseDc(source).props` 相同。动效播放器和幻灯片运行时都这样读嵌入画板的尺寸，动效播放器因此不再带 parse5（`motion.js` 297→121 KB）。parse5 与 entities 的 `package.json` 没有声明无副作用，sandbox 的 `build.mjs` 用一个小插件替它们声明，否则没用到它们导出的包仍留着约 24 KB 的表。画板运行时（`runtime.js`）要 tid 和源码范围，executor 要写回，二者都留着 parse5；换成 DOMParser 拿不到位置，tid 编号也可能和 parse5 不同（隐含的 `tbody`、`<template>`、外来内容），所以没有做。把公共部分拆成共享脚本也没有做：单文件导出和渲染都内联这些运行时，每条路径都得跟着改，只省磁盘不省运行时内存。

## 数字

同一提交前后，`pnpm bundle` 的产物：

| | 之前 | 之后 |
|---|---|---|
| npm 包（压缩 / 解压） | 8.1 MB / 24.4 MB | 6.2 MB / 19.0 MB |
| `cli.mjs` | 2.61 MB | 1.66 MB |
| `sandbox/` | 2.63 MB | 1.82 MB（executor 406→248 KB，dash 515→339 KB，motion 421→275 KB，export 525→342 KB，runtime 749→606 KB） |
| `editor/` | 7.75 MB | 6.90 MB |
| `editor/` 首屏 JS+CSS | 2030 KB（gzip 651 KB） | 1847 KB（gzip 585 KB） |
| `sdk/` | 10.7 MB | 7.8 MB（`styles.css` 2.04→0.95 MB） |

测法：`npm pack --dry-run` 看包；首屏是 `editor/index.html` 引用的文件加上它们静态 import 的块（动态 import 不算）。

## 一份编辑器构建

独立页面和 React SDK 曾由同一套源码各打一遍，core、i18n、mermaid、tiptap、pptxgenjs、katex 都各占一份（`editor/` 与 `sdk/` 的 JS 各约 7 MB）。现在只有 `apps/editor/vite.sdk.config.ts` 这一份库构建：入口是 SDK 的 `react`、`create`、`document`，再加一个不导出的 `spa`（`src/spa.tsx`：路由、启动页、`?kind=…&preview=1`、协议 2 适配、`window.tinglyDesign`），rolldown 让它们共享全部块。`apps/editor/vite.config.ts` 的生产构建只做壳：`index.html`、独立页面自己的样式（`src/shell.ts`）和 React 的四个 ES 模块（`react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`，各自原样导出 React 的全部名字），页面用 import map 把这四个裸名指过去，再运行 `./sdk/spa.js`。

- **产物位置**：库构建写进 `apps/editor/dist/sdk/`，从源码跑的服务端就地伺服；`pnpm bundle` 把它复制成 `sdk/`（`editor/` 里不留第二份），服务端用 `SDK_DIST` 在 `<base>/sdk/` 伺服，缺文件回 404，不回页面。`base.ts` 的 `BASE` 仍是块所在目录的上一级，块在 `<base>/sdk/`，所以前缀（包括多段的 `DC_BASE_PATH`）照旧。
- **样式不共用**：SDK 的 `styles.css` 把选择器限定在 `[data-design-editor]` 下、把 `body` 的规则搬到编辑器元素上，独立页面的主题、拖拽状态等写在 `<html>`/`<body>` 上，套不进这个作用域；所以独立页面另有一份不加作用域的样式（约 210 KB）。两边共用字体：SDK 的 `styles.css` 把字体写成 `sdk/fonts/` 下按内容取哈希的文件，独立页面的构建把同样的字体按同样的名字指向 `../sdk/fonts/`（`assetFileNames`，字体不内联），自己不留副本；SDK 构建（在壳之后跑）检查壳引用的每个字体文件都由它写出。字体名也一致：SDK 的脚本把 `@dc/ui` 的字体栈写成 `TD-Inter Variable`，独立页面的样式也用 `renameFonts` 改名（只在构建时；开发时脚本和样式都还是原名）。KaTeX 的样式在库构建里本就并进全部样式，独立页面也就在壳里一并加载（字体仍按需取）。
- **开发不变**：`pnpm dev` 仍从 `index.html` 加载 `src/main.tsx`（样式加 `spa.tsx`），没有 import map 和库构建。
- **数字**（同一提交，`pnpm bundle` 后 `npm pack`，基线是字体已改为文件的 main）：压缩 15.32 → 12.96 MB，解开 32.33 → 24.60 MB；`editor/` 8.23 → 0.43 MB（字体与 SDK 共用 `sdk/fonts/`），`sdk/` 9.32 → 9.39 MB（多了 `spa` 入口和它独有的块）。SDK 三个入口的静态依赖几乎不变（`react.js` 首屏多约 4 KB），`styles.css` 不变。

## 依赖版本

- **marked 与 DOMPurify 跟随 x-markdown**：core、export 与编辑器用 marked 16、DOMPurify 3.5.1，和 x-markdown 2.10 同一份；剩下的 marked 17 是 tiptap 的，不在我们手里。DOMPurify 3.3 起经 `Node.prototype` 的 `nodeName` 读节点名以防覆盖，happy-dom 只在子类上给出名字，所以 `chatMarkdown.test.ts` 让 happy-dom 的 Node 照浏览器那样回答；真 Chromium 里结果本来就对。
- **mermaid 13**：13 把每种图拆成单独的包（`@mermaid-js/diagram-*`），`mermaid` 的默认入口按需加载，文档里出现哪种图才取那一块；cytoscape、langium、chevrotain、lodash-es 和 marked 13 都不再进来。代价是图种比 11 多（zenuml、wardley、json 等），包体（不是首屏）比 11.4 多约 0.4 MB。只装用得到的图（`mermaid/slim` 加 `registerPlugins`）可以再小，但会少支持图种，没做。
- **SDK 的字体是文件**：库模式本会把字体内联成 base64；现在 `?no-inline` 让它们成为 `sdk/fonts/` 下的文件，宿主的打包器要复制它们（[sdk-package.md](./sdk-package.md)）。

## 还开着的

- **界面文案按语言懒加载**：`@dc/i18n` 把中英两套文案都打进首屏（未压缩约 300 KB）。只加载当前语言、切换时再取另一套，首屏还能少一截；要动 i18next 的同步初始化和服务端的 `trOf`。
- **KaTeX 样式随公式懒加载**：库构建把所有 CSS 并进 `styles.css`，独立页面的壳也一并加载 KaTeX 的样式（约 23 KB）；字体已是文件，只在有公式时取。
- **mermaid 的图种**：要不要只注册文档里常用的几种图，换更小的包体。还没做的候选和实测收益统一在 [bundle-size-options.md](./bundle-size-options.md)。
