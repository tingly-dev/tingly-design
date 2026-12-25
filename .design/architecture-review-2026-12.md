# 架构梳理与重构讨论（2026-12 第二轮）

状态：**研究 + 讨论稿，部分已实施**（2026-12-23，基线 `origin/main@5ead6374`）。盘点与候选；各项进度见 §4.2。图：画布 [`projects/tingly-design-architecture-canvas`](../projects/tingly-design-architecture-canvas)（三块板：分层与依赖方向、运行形态与一次写入的数据流、问题热点与候选）。

相关：上一轮是 [refactor-2026-12.md](./refactor-2026-12.md)（仓库内整理，已完成）和 [core-refactor.md](./core-refactor.md)；契约层与产品面是 [suite-architecture.md](./suite-architecture.md)；Agent 分层是 [agent-host-integration.md](./agent-host-integration.md)、[go-agent.md](./go-agent.md)；Go 后端是 `go/README.md`。`docs/*/architecture.md` 讲"怎么工作"，这份讲"哪里不顺、要不要动"。

## 1. 原则（已定，不再讨论）

- **不为拆而拆**：大文件不是问题本身；只做收益明确、行为不变、总量增长有限（接口膨胀超过约 10% 就停）的重构，逐个 commit、可回退（[refactor-2026-12.md](./refactor-2026-12.md) §1）。
- **核心逻辑只有一份**：纯逻辑在 `packages/core`，Go 经 Goja 运行同一份（`go/core.go`、`go/script/core-entry.ts`），Node 与 Go 两个后端只做 I/O。同一件事在两个后端各写一遍，就是要被点名的重复。
- **Viewer 与 Editor 同一实现**，用参数控制可不可编辑，不另建 Viewer。
- **产品定位**：AI 干活、人掌控；只服务手工作图的打磨排在后面。
- 验证看本地检查（`script/check/*`、受影响的套件），不看陈旧的远端 CI。

## 2. 当前架构（要点）

完整的图在画布上，这里写文字版。

### 2.1 层与依赖方向（`pnpm depcheck` 守住，`no-circular` 是 error）

| 层 | 包 / 应用 | 职责 | 规模（非测试源码） |
|---|---|---|---|
| 纯逻辑 | `packages/core` | 六类格式的解析、回写引擎（`copy.ts` 最小补丁）、检查、导入导出的纯部分、Agent 会话引擎（`agentSession.ts`、`agentBrief.ts`）、API 契约（`apiContract.ts`、`apiTypes.ts`）。不碰 Node | 117 文件 / 33.9k 行，1 个入口（102 行 barrel）+ 6 个子路径（`kinds`、`launcher`、`contract`、`pptx`、`claudeDesign`、`markdownFile`） |
| 纯逻辑旁系 | `i18n`、`export`（浏览器导出）、`import`（HTML/SVG→画布）、`ui`（Tingly Box 主题与原语的拷贝） | 各自不引用其他包 | 9.5k / 3.2k / 3.8k / 2.6k |
| 运行时 | `packages/sandbox` | 画板、看板、动效的 iframe 运行时（IIFE，只以构建产物被用） | 6.2k |
| 契约客户端 | `packages/api-client` | `createApi` 套在 `Transport` 上；编辑器对服务端的每个操作 | 0.4k |
| 无 store 的壳 | `editor-kit`、`portal` | 菜单/对话框/图标；启动页（卡片、分组、回收站、导入） | 2.6k / 2.0k |
| 后端 A | `apps/server`（Node + Hono） | 文件与版本、SSE、journal、监听、委托 `claude`、Chrome/ffmpeg 渲染、PDF、git、zip、图像生成、连接器；`tingly-design` 命令与 MCP（`commands.ts` 一份数据，`cli.ts` / `mcp.ts` 两种呈现） | 12.6k |
| 后端 B | `go/`（Go + Goja） | 项目文件子集的 HTTP 实现，嵌进 Tingly Box；经 Goja 跑 core 的纯函数（`core.js` 882 KB）；`AgentRunner` 由宿主供给 | 9.2k |
| 前端 | `apps/editor` | React + zustand；6 个 kind 的编辑器；`sdk/`（`tingly-design/react/*` 入口）、`surface.ts`（产品面）、`headless.ts`（命令行导出用） | 43.0k / 302 文件 |

依赖只朝一个方向：旁系 → core → api-client/sandbox → editor-kit/portal → editor；后端只依赖 core / i18n / export。

### 2.2 一次写入的数据流（所有写入者同一条路）

界面操作 / 代码面板 jQuery / Claude Code / 终端 / 其他窗口 → 服务端文件（版本号 = 内容哈希，409 重放）→ 文件监听 → hub SSE（`by` = 参与者）→ journal / 实时指针 / 版本快照 / 编辑器 `events.ts` → 沙箱 iframe 重画。后端换成 Go，路径相同，只是 hub、journal、监听各写了一份。

### 2.3 扩展点（新增东西该动哪里）

| 要加的 | 动哪里 |
|---|---|
| 一种项目类型 | `Record<ProjectKind, …>` 表（32 处）逐个报编译错；`project-kinds.md` 矩阵 + `e2e/coverage.json` |
| 一个跨 kind 功能 | 共享部件（`RequestBar`、`TopBar`、`FileMenu`、`Menu`、`Dialog` …）；矩阵一行 |
| 一个新产品面（宿主） | `surface.ts` + `SurfaceDefinition`；只复用 Console / TopBar / RequestBar |
| 一个后端能力 | `apiContract.ts` 加路由与类型 → Node `routes/` → Go `*.go` → health 的 `backendCapabilities` 开关 |
| 一个 Agent 执行后端 | Go：`AgentRunner`；SDK：`agent.session` / `onOpenChat` / `agent.composer` |
| 命令行 / MCP 命令 | `commands.ts` 一条数据 |
| UI 文案 | `packages/i18n/src/locales/{en,zh}/<area>.ts` |

### 2.4 上一轮之后的变化（2026-12-07 → 12-23，main 上约 267 个提交）

| 变化 | 落点 | 架构含义 |
|---|---|---|
| Agent 交互层分离 | core `agentSession.ts`(532)、`agentBrief.ts`、`agentDecode.ts`、`agentScope.ts`、`agentLease.ts`、`conversation.ts`；Node `delegate.ts` 625→560；Go `agent.go` 经 Goja 跑同一份 | **做对了**：会话/提示词/租约只一份，两个后端只剩 I/O；SDK 有 `agent.session`、`agent.composer` 槽位 |
| 文件权限边界 | core `agentScope.ts`，Node `agentWorkspace.ts`，Go `goScope`；"委托运行不读 Claude Code 设置文件" | 规则在 core，落地在两处（`--add-dir`、Edit 拒绝规则的拼装） |
| Git 接入 | Node `git.ts` + `routes/git.ts`；Go `git.go`(546)；core `projectRepo.ts`(52) | 只有 52 行是共享的，其余两份（见 P-2） |
| 独立 Markdown / 复制为 Markdown | core `markdownFile.ts`、`*Markdown.ts`；Node `store/fileDocs.ts`；编辑器 `MarkdownDocument`/`MarkdownFileApp`、SDK `document.tsx` | 一个内容，三个入口（文档 tab、独立文件、宿主的 `MarkdownDocument`），editable 靠 `readOnly` 参数——方向对，但"可不可编辑"有多种拼写（见 P-4） |
| 多语言 | `packages/i18n` 9.5k 行，`pnpm test` 查缺 key；Go 经 Goja 用同一份 locale | 已收敛；core 里 6 处引用 `@dc/i18n`（`go/core.js` 因此带了 locale 表） |
| 每个项目一份仓库、阶段回退、版本历史 | Node `versions.ts`、Go `versions.go`(600)；core `versions.ts`(80) | 同上 |
| 链接页（linked pages） | core `linkedPage.ts`(235)；Node `linkedCopy.ts`+`linkedPage.ts`+`routes/linkPage.ts`(603)；Go `linked.go`(1192) | 本轮最大的 Node/Go 重复 |
| 动效继续长 | core `motion*.ts` 14 个文件 6.9k 行；`motion.ts` 885→1683 | 增长大，但内聚（一栈规划器 + 采样器，有 Chrome 一致性测试守着） |

整体体量：core 76→117 文件、22.5k→33.9k 行；沙箱 `runtime.tsx` 整理后 1454→1727；`commands.ts` 921→1188。同口径是 `find` 数非测试 `.ts/.tsx/.go`，与上一轮脚本不完全一致，只看量级。

## 3. 现状问题清单（带证据）

> 先说好消息：`depcheck` 0 违规，`no-circular` 是 error 且通过；上一轮的重复类型已收敛（`FileState`、`ServerEvent`、`StyleSet` 等现在只在 core `apiTypes.ts` 定义，`hub.ts:12` 是别名）；`store.ts` 是门面；Agent 会话只有一份。下面是**还剩的**。

### P-1 路由表手工三份，没有对账

`apiContract.ts` 的 `API_ROUTES` / `projectRoute` 只被客户端用（`packages/api-client`、测试）；`apps/server` 里 `grep API_ROUTES` 为空，Hono 路径是手写字符串（约 103 个路由注册），Go 是 `mux` 里手写的 88 处方法+路径。我按路径粗对（正则抽取，可能有误差）：Go 约 64 个不同的模式，Node 里没有 Go 对应的约 35 个，如 `ai-config`、`folders`、`links`、`render`/`pdf`、`images`、`motion/edit`、`convert-page`、`copy-assets`、`pptx-slides`、`content/*`、`trash`。其中一部分是有意不做（渲染要 Chrome），一部分是没人决定过（`content/*`、`motion/edit`、`convert-page` 是纯 core 逻辑 + 文件写，Go 能做）。**没有哪份清单说"哪些必须有、哪些宿主可选"**，只靠 `health.backendCapabilities` 和 `backend.py` 抽查。

### P-2 "项目里有哪些文件"的规则被各自手写了十处

规则：不含点开头、`node_modules`、`renders/`、嵌套子项目（目录里有任一 kind 的索引文件）。证据——Node：`archive.ts`、`serve.ts`、`versions.ts:62 scanPaths`、`store/dsAssets.ts`、`store/paths.ts`、`store/files.ts` 六处含 `'node_modules'`；Go：`versions.go:203 scanPaths`（注释写"versions.ts scanPaths"）、`files.go`、`asset_paths.go`、`claude_design.go` 四处。注释里互相指着"和那个一样"，没有测试把它们绑在一起。改一次规则（比如再加一个忽略目录）要改十处，漏一处就是版本快照、zip、文件面板各说各话。

### P-3 Go 后端的"编排"还是自己写的

Agent 那一层已经做对了（core `agentSession.ts` 一份）。其余模块，core 只有薄薄的纯函数，决定"做什么"的逻辑两边各写：

| 模块 | Go | Node | core 共享 |
|---|---|---|---|
| 版本历史 | `versions.go` 600 | `versions.ts` 418 | `versions.ts` 80（diff / prune） |
| git | `git.go` 546 | `git.ts` 284 | `projectRepo.ts` 52 |
| 链接页 | `linked.go` 1192 | 603 | `linkedPage.ts` 235 |
| zip | `archive*.go` 625 | `archive.ts` 325 | `projectArchive.ts` 156 |
| 回收站 / 复制 | 261 + 234 | 96 + 159 | — |

Go 行数更多有语言本身的原因（错误处理、`os.Root`），不能直接当重复量。真正的重复是**决策**：什么时候拍自动快照（`versions.go:346` vs `versions.ts` 定时器）、恢复要写哪些文件删哪些、git 的 pathspec（`:(exclude)<sub>`、`localSpecs`、`subProjects`、`here`）、阶段回退"写哪些/删哪些"（`stagePaths` vs `restoreStage`）、链接页要复制哪些依赖。这些是纯计算，可以由 core 给出"计划"（要写的文件、要删的文件、要跑的命令），后端只执行。**需要先逐块比对再动**（见 §6 开放问题 1）：有的块两边其实已经等价，只是写法不同。

### P-4 "能不能编辑"有五种拼写

`App.tsx:28` 的 `?readonly=1`；`sdk/runtime.ts` 的 `supports('write')`；`preview.ts` 的 `previewReadOnly()`（`!supports('write') || (!host && route.active)`）；`MarkdownFileApp` 的 `viewing || !writable`；`canEditDs()`（`design-system.json` 的 `editing`）；各组件自己的 `readOnly` 属性（`MarkdownDocument`、`ContentForm`、`RequestBar`）。含义不同：预览是"可在内存里改但不落盘"，只读是"不让改"，设计系统是"内容被代码同步锁定"。上一次定的原则是同一实现靠参数控制——参数现在有，但**没有一个类型把三种语义说清楚**，新组件只能再挑一种拼写。

### P-5 core 是个什么都放的包（但不是坏事，需要围栏）

117 文件 / 33.9k 行，304 处 `from '@dc/core'`（barrel）。内部家族清楚：`motion*`(14)、`pptx*`(4)、`ds*`、`doc*`、`agent*`、`slide*`、`canvas*`。没有环，也没有 Node 泄漏（`grep node:` 为空）。问题只在**家族之间没有规则**：`depcheck` 只管包与包，一个 `docs.ts` 引用 `motion*` 也不会报。不建议拆包（拆包违背"不为拆而拆"，且 SDK 的 `.d.ts` 把 `@dc/core` 映射到 `contract.js`，拆出去要重做导出检查，见 `sdk-contract-type-exports`）。

### P-6 Go 的 core 打包很大

`go/core.js` 882 KB（含 locale 表），启动时 Goja 编译一次（`sync.OnceValue`）。没有测量过冷启动、每次调用的开销和内存；`core-entry.ts` 在往里加（agent、linked、ds、git…）。**只是怀疑，需要先量。**

### P-7 大文件：只看增长，不看大小

`runtime.tsx` 1727（整理后 1454，涨了 273）、`core/motion.ts` 1683（885→1683）、`import/svg/convert.ts` 1454、`pptxChart.ts` 1336、`pptx.ts` 1217、`go/linked.go` 1192、`server/commands.ts` 1188、`motionEdit.ts` 1121、`pptxDom.ts` 1001。按原则**不动**；它们各自内聚（一个规划器、一个 OOXML 写手、一个 SVG 转换器）。需要的只是一个"涨得太快会被看见"的机制（P-7 的候选在下一节）。

### P-8 Node 独占的能力没有写成清单

渲染（`render.ts`、`chrome.ts`、`pdf.ts`、`pageExport.ts`）、图像生成、连接器（SQL、SQLite）、`cli.ts`/`mcp.ts` 总共约 1.7k+ 行只在 Node 里。这是合理的（要 Chrome/ffmpeg/SQLite），但宿主（Tingly Box）想知道"我拿 Go 后端缺什么"只能读 `docs/integration/backend-contract.md` 的 health 表。和 P-1 是同一件事的另一面。

## 4. 候选重构项

优先级：P0 = 有正确性风险，现在做；P1 = 收益明确且便宜，先做；P2 = 值得做，需要先比对或量；P3 = 观察，不主动做。行为保持：是 = 不改任何产品行为；仅测试 = 只加检查。

| # | 项 | 收益 | 风险 | 工作量 | 行为保持 | 建议 |
|---|---|---|---|---|---|---|
| R1 | **路由对账测试**（已实施：`apps/server/test/routeParity.test.ts` + `docs/integration/route-parity.json`，表在 `backend-contract.md`「Route parity」；实测 Node 105、Go 64、仅 Node 41）：用 `API_ROUTES`/`projectRoute` 列出契约路由，一个测试枚举 Hono 与 Go 各自实际注册的路由，和一张"必须 / 宿主可选 / 仅 Node"的清单对账，差异报错；清单写进 `backend-contract.md` | P-1、P-8：没人决定过的缺口显形，以后加路由漏一边会红 | 低：只加测试和一张表 | S（约 1–2 天） | 仅测试 | **P1** |
| R2 | **项目文件规则单一来源**：把"忽略名、嵌套子项目判定"做成 core 的一份数据（类似 `go/sizes.json` 的生成数据），Node 六处、Go 四处改读它；加一个跨两边的一致性测试（同一目录树，两边列出同一份文件） | P-2：改一次规则不再改十处；快照 / zip / 文件面板不会各说各话 | 低到中：Node 六处改动分散；Go 的遍历在 `os.Root`，不能每个文件都过 Goja（所以共享的是数据，不是函数） | M（约 3–4 天） | 是 | **P1** |
| R3 | **"可编辑性"一个类型**：在 SDK / 编辑器里定一个 `Editability`（`full` / `memory`（预览：改了不落盘）/ `off`）和一个解析函数，`previewReadOnly`、`supports('write')`、`?readonly=1`、`viewing||!writable`、`canEditDs` 都向它取值；组件只读这个值 | P-4：Viewer=Editor 原则有了落点；新组件不再自选拼写 | 中：触面广（26 个文件提到），需逐个对语义；预览的"内存编辑"别和只读混了 | M（约 1 周，可按 kind 分批） | 是 | **P1**（先做设计，按批实施） |
| R4 | **版本历史的"计划"进 core**：自动快照时机、恢复要写/删的文件列表、保留策略落到 core 纯函数（`versions.ts` 现 80 行），Node/Go 只执行；先逐块比对两边是否已等价 | P-3：消除版本这一块最大的"决策"重复；符合 Go via Goja | 中：恢复路径是破坏性的；现有 `versions` e2e 与 Go 测试是安全网 | M（约 1 周） | 是 | **已比对，结论：不做实现，降为观察**（见 §4.1） |
| R5 | **git 的 pathspec 与阶段回退计划进 core**：`localSpecs`/`subProjects`/`here`、`stagePaths`、`restoreStage` 的"写什么删什么"移入 `projectRepo.ts`，后端只跑 git 命令 | P-3：git 是刚进来的，趁形状没固化收 | 中：两边的 git 调用方式不同（Node `execFile`，Go `GitRunner`） | M | 是 | **P2** |
| R6 | **链接页的"依赖复制计划"进 core**：`linked.go` 1192 行是单个最大的重复；`linkedPage.ts`（235）已有 `pageDeps`，缺的是"复制/冻结哪些文件"的计划 | P-3 最大的一块 | 中到高：有 poster 渲染与 dashboard 冻结，Go 侧缺 Chrome，只能拿到一部分 | L（约 2 周） | 是 | **P2**（先看 R4 的效果再定） |
| R7 | **core 内部家族围栏**：给 `.dependency-cruiser.cjs` 加一组规则，规定 `motion* / pptx* / doc* / ds* / agent* / slide* / canvas*` 之间谁可以依赖谁（当前依赖图先量出来，规则以"现状 + 不加新边"为准） | P-5：防止 core 变成一团，不动代码 | 低：只加规则；初始规则按现状设，不会红 | S | 仅测试 | **P2** |
| R8 | **增长预算**：`script/check/architecture` 加一个只警告的检查：手写源码文件相对上次基线涨超 X%（或超过 Y 行）时在 PR 里提示，不挡合入 | P-7：把"涨得快"变成可见信号，而不是去拆文件 | 低 | S | 仅测试 | **P3**（先问是否有人想要这个噪声） |
| R9 | **量 Goja**：加一个基准（冷启动、一次 `runCore` 的耗时、内存），决定要不要把 `core.js` 按用途分包（agent / ds / linked / versions） | P-6：用数据决定，不凭感觉 | 无（只测量） | S | 仅测量 | **P3**，R4–R6 动手前先跑一次 |
| R10 | **Go 补齐"纯 core + 写文件"的路由**：`content/*`、`motion/edit`、`convert-page`、`copy-assets`，让宿主少一类"Node 才有"的功能 | P-1 的缺口里最便宜的一类（逻辑已在 core） | 低到中：是新增功能，不是整理；要产品决定 Tingly Box 是否需要 | M | 否（新增能力） | **P3**，等 R1 的清单出来、宿主提需求再定 |

### 4.1 R4 试点结论（已逐行比对 `apps/server/src/versions.ts` 与 `go/versions.go`）

**两边的"决策"其实已经在 core**：`sameFiles`（跳过相同快照）、`pruneVersions`（保留策略）、`versionDiff`（恢复差异）、页数（`outlineProject`）都是 core 的纯函数，Go 经 Goja 调同一份。剩下两边各写的只是"顺序与 I/O 胶水"，各约 25 行：自动节流（`everyMs` 比较）、快照时先写对象再判相同、恢复时"先写变更文件、再删多出的文件、最后记 journal"。若把它们收成 `planRestore` / `planSnapshot`，计划函数（含类型和 Goja 入口）会和被消除的重复一样大，且 Go 每次恢复多一次 Goja 往返；按停止条件**不实现**。

比对发现的**行为差异**（未改，留作观察 / 另议）：

| 项 | Node | Go |
|---|---|---|
| 保留与节流阈值 | 读 `CONFIG.versions.{keep,days,everyMs,debounceMs}` | 写死 30 / 30 天 / 5 分钟 / 1.5 秒，不读配置 |
| 恢复时磁盘上多出的文件是索引文件 | 删除 | 跳过（`rel == indexByKind[kind]`） |
| 恢复前校验清单里的路径与哈希 | 只靠 `entryRel`（隐藏名、`..`）；哈希只用于拼路径 | `validEntry` + `checkPath` + 哈希格式，失败回 `versionFormat` |
| 单独打开的 Markdown 文件（`FILE_TAB` 映射） | 计入快照 | 无此概念 |
| 备注截断 | UTF-16 单元 200 | rune 200 |
| 哈希大文件 | 无上限 | 单文件 64 MB 上限 |

其中第 1、2 项是真实的不一致（已修：#988 Go 经 `Options.Versions` 读同样四项；#989 两端恢复都保留索引文件）（Go 的版本设置不可调；索引文件在两边恢复结果不同），建议各开小 issue，而不是靠"计划进 core"来顺带解决。

**Goja 开销（R9，`go/core_bench_test.go`，`go test -run TestCoreCost -v`，本机 go1.27 / linux）**：`core.js` 861 KB；首次编译约 230 ms（进程内一次，`sync.OnceValue`）；每个新 VM 的初始化加首次调用约 70–77 ms（池里每个 VM 各付一次），堆约 +8 MB（含编译产物），之后每多一个 VM 约 +0.3 MB；热调用：`sameFiles`(300 文件) 3.7–6.5 ms，`versionDiff`(300) 10–12.5 ms，`pruneVersions`(40) 0.85–1.2 ms。结论：冷启动约 0.3 s，只在宿主第一次用到 core 时一次付清；每次调用毫秒级，对"一次恢复 / 一次快照"可接受，但**不适合逐文件调用**（R2 只共享数据的判断成立）。现阶段没有证据支持把 `core.js` 分包；若以后要分，先看冷启动是否出现在用户可感知路径上。

**对 R5、R6 的建议**：降为观察。版本这一块的结果说明，凡是"纯决策"已经靠 core 共享了，Node/Go 剩下的重复多是顺序和 I/O；R5（git）两边调用方式不同，R6（链接页）有 Chrome 渲染只在 Node，计划进 core 的收益预计同样小。仍值得做的是把上表第 1、2 项的不一致修掉。

### 4.2 各项进度（2026-12-23）

| # | 状态 | 说明 |
|---|---|---|
| R1 | 已完成 | 路由对账测试（#977，PR #982） |
| R2 | 进行中 | 项目文件规则单一来源；§4.1 的行为差异（版本设置可调、恢复时索引文件）由另一线程统一 |
| R3 | 进行中 | 可编辑性类型，另有线程 |
| R4 | 已结论：不实现 | 决策已在 core 共享，计划函数不会比被消除的重复小（§4.1，PR #987） |
| R5、R6 | 观察 | 随 R4 结论降级，不主动做 |
| R7 | 已完成 | core 家族围栏：`.dependency-cruiser.cjs` 的 `core-family-<家族>` 规则，见下 |
| R8 | 已完成（仅警告） | 增长预算：`script/check/arch/budget.json`，见下 |
| R9 | 已测 | Goja 开销见 §4.1（PR #987）；没有证据支持分包 |
| R10 | 滞后 | 等宿主提出需求；`route-parity.json` 的 `nodeOnly` 7 条保持"仅 Node"，登记为 P3 issue #992 |

**R7 围栏（现状）。** 家族按文件名分：motion（`motion*`、`deckToMotion`、`post`）、pptx、agent（`agent*`、`conversation`、`transcript`、`claude*`）、doc（`doc*`、`wechatHtml`、`markdownFile`）、ds（`ds*`、`designSystem`、`looks*`）、slide（`slide*`、`deck*`）、canvas（`canvas*`、`board*`、`noteMove`、`pictureSlot`）、dash（`dash*`、`drawnCheck`、`sql`、`tables`）。其余文件是 base（`parse`、`project`、`kinds`、`theme`、`index` 等共享枢纽），谁都可以引用，base 自己不受限。一个家族只可引用自己、base 和下表列出的家族——量出来的现状，零违规：

| 家族 | 可引用 |
|---|---|
| motion | canvas（`boardSizes`）、slide |
| pptx | slide |
| agent、dash | 无 |
| doc | dash、ds |
| ds | doc（与 doc 互相引用，文件层面无环） |
| slide | canvas、dash、motion |
| canvas | dash、motion、slide |

新增一条家族间的边会让 `pnpm depcheck` 失败；确有理由时在 `.dependency-cruiser.cjs` 的 `familyMayImport` 加一项并在此表说明。

**R8 预算（警告，不失败）。** `script/check/arch/budget.json` 给评审点名的 9 个大文件设行数上限（现状 +10%，`runtime.tsx` 1900、`motion.ts` 1850、`convert.ts` 1600、`pptxChart.ts` 1450、`pptx.ts` 1350、`linked.go` 与 `commands.ts` 1300、`motionEdit.ts` 1250、`pptxDom.ts` 1100）。`script/check/architecture` 只在**这次改动把文件从上限内带过上限**时输出一行 `[budget] …` 警告（与 merge-base 比较；已经超限的不再提示；没有 main 可比时静默）。

**前端的第三轮**（R11 起）在 [frontend-refactor-2026-12.md](./frontend-refactor-2026-12.md)。

**明确不做**：拆 `runtime.tsx`、`motion.ts`、`pptx*`、`convert.ts`、`commands.ts`（原则：大不是理由）；拆 core 成多个包（SDK 导出检查要重做，且无收益）；把 Node 的渲染搬进 Go（要 Chrome/ffmpeg，是有意的 Node 独占）；把 `cli.ts`/`mcp.ts` 合并（`commands.ts` 已经是共享的一份）；给 `Record<ProjectKind, …>` 的 32 张表再加一层抽象（它们是编译期穷尽检查，正是想要的）。

## 5. 建议顺序

1. **R1**（路由对账）— 最便宜，而且产出"必须 / 可选 / 仅 Node"的清单，R4–R6、R10 都要靠它判断；可以并行：
2. **R2**（项目文件规则）和 **R3 的设计**（`Editability` 的语义和接入清单，不写代码）。
3. 跑一次 **R9** 的测量；再做 **R4**（版本）作为"决策进 core"的试点，看实际减少多少代码、有没有行为差异。
4. 试点成功再按需做 R5、R6；失败（两边其实已等价或计划函数比重复本身还大）就停，把 P-3 降为"观察"。
5. **R7** 随时可插；R8、R10 等有人提出再做。

每一项走 issue-first：讨论定下来 → 登记 issue（带优先级和范围）→ 单独 PR，PR 里写"行为不变"和验证（`script/check/all`、受影响的 e2e，Go 的 `go test`、`backend.py`）。

## 6. 开放问题

1. **P-3 值不值得做？** Go 与 Node 的重复里，哪些是"决策重复"、哪些只是"两种语言写同一件事"，现在只看了文件头和函数名，没有逐行比对。建议先用 R4 试点，再决定 R5、R6；你是否同意先试点而不是一次排满？
2. **Go 后端要补到什么程度？** R10 把纯 core + 文件写的路由补进 Go 是新增能力。Tingly Box 实际会不会用 `content/*`、`motion/edit`、`convert-page`？没有需求就保持现状，只在 R1 的清单里写"仅 Node"。
3. **预览（内存可改、不落盘）是否保留为一等语义？** R3 把它定成 `Editability.memory`。如果预览以后只读，类型只剩两态，更简单；如果预览以后可以保存（`suite-architecture.md` 里还开着），`memory` 要再有一个"保存到哪"的维度。
4. **R2 共享"数据"还是"函数"？** Go 遍历用 `os.Root`，每个文件过 Goja 太慢，所以我倾向共享数据（忽略名、索引文件名）并用一致性测试守住判定逻辑；如果你更想要"一个函数"，就得接受 Go 里批量调用的写法。
5. **R8 要不要？** 增长警告会在 PR 里增加噪声；上一轮的结论是"大不是问题"，这里只是让增长可见。你想要吗？
6. **本文档的位置**：作为 `.design/` 的一篇和一块独立画布；如果你更想把"架构图"并进 `projects/tingly-design-ui-canvas`（那里现在只画 UI），请说。
