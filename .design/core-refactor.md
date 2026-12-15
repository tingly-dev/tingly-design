# `packages/core` 重构方案：盘点、目标 API 与分批计划

方案（未实施）。基线：main `679ab734`，本线程 worktree `tp/refactor-the-core-package-2cfc2f`，2026-12-10 实测。本文只描述设计，不改任何实现代码；确认后按 §4 分批落地。

## 0. 结论先行

1. **core 的健康度比体量看起来好。** 76 个源文件、22,523 行，但 `no-circular` 为 0、`knip` 无未使用导出、`depcheck` 0 越界依赖、没有 `node:` 内置模块、没有 `process.env` 读取、没有模块顶层 DOM 访问。今天不需要推倒重来。
2. **真正可收的不是“重复代码”，而是三处边界**：未测试的沙箱协议（`protocol.ts` 的 CSP / sandbox 页面）、放错位置的跨类型词汇（`ProjectKind` 住在 `deck.ts`）、以及 `dash.ts` 把“通用表格/SQL 工具”和“看板文件格式”混在一起（导致 `docs.ts` 为了一个 `tableToCsv` 依赖 `dash.ts`）。
3. **大文件不拆。** `pptx.ts` / `pptxChart.ts` 对保真敏感，`motion.ts` / `designSystem.ts` / `crossKind.ts` / `theme.ts` 各自内聚；按现有原则（不为了拆而拆），拆它们只会增加跨文件跳转和中风险回归。
4. **本方案只做两类动作**：补“契约测试”（零行为变化、零接口增长），以及把两处放错位置的纯函数/类型搬回合适的模块（旧路径全部 re-export，公共 API 不变）。公共导出净增长上限 **0**。
5. **不加 subpath exports。** 仓库内没有任何 `@dc/core/...` 深导入，209 个文件都从唯一的 `@dc/core` 入口取 639 个符号；现在加子路径只会扩大契约面，没有消费者。

## 1. 现状盘点

### 1.1 规模与导出面

| 项 | 实测 | 说明 |
|---|---|---|
| 源文件 | 76 个 `.ts`，22,523 行 | `packages/core/src` |
| 公共入口 | `index.ts`，68 行 `export *` | `package.json` 只有 `"." -> ./src/index.ts` |
| 运行时导出 | **599** 个 | `tsx` 直接 `import * as core` 计数 |
| 导出声明（含类型） | 约 930 个 | 76 个模块的 `export` 声明合计；类型在运行时擦除 |
| 消费方 | **209 个文件**：editor 155、server 39、sandbox 13、import 2 | 全部 `from '@dc/core'`，无深导入 |
| 被导入符号 | **639** 个（apps 606、packages 97，含重叠） | 具名导入计数 |
| 运行时依赖 | `parse5`、`marked`、`fflate`、`saxes` | 全部纯 JS，无原生模块 |
| 测试 | 55 个 `.test.ts`，7,356 行；2026-12-10 全绿 | `pnpm --filter @dc/core test` |

手写大文件（排除生成文件）：

| 行数 | 文件 | 角色 |
|---:|---|---|
| 1,336 | `pptxChart.ts` | PPTX 图表 → SVG 绘制 |
| 1,190 | `pptx.ts` | PPTX → 可编辑幻灯片 |
| 880 | `motion.ts` | 动效文件格式、时间线、检查 |
| 879 | `designSystem.ts` | 设计系统索引、tokens 语法、组件/Bundle |
| 749 | `motionFx.ts` | 内置 WebGL 特效（JS 源字符串） |
| 725 | `crossKind.ts` | 页面跨类型转换 |
| 690 | `dash.ts` | 看板文件、表格、SQL、标记 |
| 620 | `theme.ts` | 主题读取、计划与应用 |
| 596 | `docs.ts` | 文档索引、块合并、批注、大纲 |
| 575 | `slideLayouts.ts` | 版式骨架、套用、reflow |

生成文件（不动）：`looks.data.ts` 2,110 行、`pptxTableStyles.data.ts` 101 行。

### 1.2 依赖方向与运行环境

- **core 不依赖仓库内任何其他包**（`.dependency-cruiser.cjs` 的 `packages/core: []` 仍成立，`pnpm depcheck` 519 模块 / 2,138 条依赖 0 违规）。
- **core 内部 0 环**：按 `from './x'` 建图 DFS，未发现环；`no-circular` 仍为 error 且全仓 0 违规。
- **没有 Node 泄漏**：`grep 'node:'` 为空；无 `process.env`（`aiConfig.ts` 的 env 是调用方传入的普通对象，`claudeLocate.ts` 只在注释里提到 `process.platform`）。
- **DOM 用法是“函数内的、可选的”**：`ops.ts`、`copy.ts`、`exec.ts` 在函数体里用 `document`/`window`；`drawnCheck.ts`、`layoutProbe.ts` 返回/执行只在真实页面里跑的源码；`motionFx.ts`、`looks.ts` 的 DOM 出现在生成的 JS/HTML 字符串里。模块顶层没有 DOM 访问，所以 Node 侧（server、CLI）import 这个 barrel 是安全的，只是不能调用那几个浏览器函数。**这个边界是对的，应保持，并用测试钉住。**
- **内部枢纽（fan-in）**：`parse.ts` 24、`deck.ts` 17、`canvas.ts` 12、`style.ts` 11、`designSystem.ts` 11、`dash.ts` 10、`ops.ts` 10、`docs.ts` 9。`parse` 是地基，`deck` 的高 fan-in 有一部分是“类型借住”（见 1.3）。

### 1.3 重复与散落：结论是“几乎没有值得合并的重复”

- **跨模块 12 行重复块扫描：0 个**（排除 `looks.data.ts`、`pptxChart.ts`、`pptxTableStyles.data.ts`）。也就是说，不存在 10 行以上逐字相同的实现可以安全合并且明显减少维护面。
- **同名小工具大多语义不同，不能按名字合并**：

| 同名 | 位置 | 实际差异 |
|---|---|---|
| `escapeText` / `escapeAttr` | `copy.ts` vs `crossKind.ts` | `copy.ts` 还转义不换行空格；`crossKind.ts` 不转 |
| `localRef` | `crossKind.ts` vs `deckToMotion.ts` | 前者拒绝含 `..` 的路径，后者保留 |
| `sceneIdFor` | `crossKind.ts` vs `deckToMotion.ts` | 参数与截断长度不同（60 vs 56），生成规则不同 |
| `clamp` / `num` | `pptx.ts` vs `pptxChart.ts` | `clamp` 默认参数不同；`num` 舍入位数不同（1000 vs 100） |
| `cell` / `table` | `dsGenerated.ts` vs `slidesMarkdown.ts` | 一个生成 Markdown 表，一个把 `<table>` 读成 Markdown；`cell` 一个处理换行 |
| `tidy` | `docMarkdown.ts` vs `search.ts` | 一个是图片路径整理，一个是空白折叠 |

  唯一逐字相同的是 `contentScale.ts` 与 `sizeAdapt.ts` 的 `fmt`（3 行四舍五入）。为 3 行增加一个共享模块是负收益，**不做**。
- **真正散落的是“跨类型词汇”**：
  - `PROJECT_KINDS` / `ProjectKind` 定义在 `deck.ts`，共 9 个模块 import 该类型；其中 `apiTypes.ts`、`palette.ts`、`templates.ts`、`projectArchive.ts`、`claudeDesign.ts` 在 `deck` 里只用到它，另外 4 个（`search`、`launcher`、`linkedPage`、`project`）本来也用到 deck 的函数。类型在运行时擦除，不影响包体，但让 `deck.ts` 承担了不属于它的词汇表。
  - `PageKind`（`design` / `slides` / `motion`）住在 `crossKind.ts`；`DeckFace` 住在 `deck.ts` 但被 `motion.ts` 与 `crossKind.ts` 共用。
  - 线上 DTO（`FileState`、`ServerEvent`、`VersionDetail` 等）已经在 `apiTypes.ts`，这部分是对的，不再搬。
- **跨格式的真实耦合只有三条**：
  - `docs.ts` → `dash.ts`，只为一个 `tableToCsv`（`gridToCsv` 也复用它）。`tableToCsv` 是通用表格工具，不是看板格式。
  - `motion.ts` → `slides.ts` 的 `checkSlide` / `SlideIssue`：动效场景就是幻灯片子集，检查规则共用是合理的，但让“动效”依赖“幻灯片格式模块”不够干净。
  - `motion.ts` → `deck.ts` 的 `DeckFace`（类型）。
- **公共入口是扁平的 68 行 barrel**，没有分组注释；没有子路径。这既是兼容性的来源，也是发现成本的来源。

### 1.4 测试覆盖：格式强、契约弱

- 55 个测试文件覆盖了主要格式：`pptx`（612 行）、`motion`（380）、`core`（319）、`theme`（291）、`wechatHtml`（241）、`project`/`designSystem`（各 231）、`slides`（230）、`docs`/`claudeDesign`（各 215）等。
- 直接测试缺失且风险较高的模块：
  - `protocol.ts`：`cspFor`、`sandboxDoc`、`EMBED_CSP` 是编辑器 ↔ 沙箱的安全契约（CSP、脚本来源、`lang` 转义），没有直接测试。
  - `slideArt.ts`：`shapeArt` / `iconArt` / `connectorArt` / `drawSlideArt` 输出的 SVG 是沙箱 `<x-shape>` / `<x-icon>` 的契约，没有直接测试（只能靠 e2e 间接发现）。
  - `tagEdit.ts`：`editTag` / `applyTagEdits` 是页面转换与 deck→motion 共用的属性编辑规则，没有直接测试；引号、裸属性、大小写、插入位置都是容易回归的边界。
  - `pptxXml.ts`：`key` / `at` / `child` / `kids` / `path` / `walk` 被 PPTX 解析大量使用，只有间接覆盖。
  - `drawnCheck.ts` / `layoutProbe.ts`：在真实页面里执行，单元测试只能做“语法/执行冒烟”，不能做版式正确性判断（happy-dom 没有布局引擎）。
  - `rebase.ts` 只有 `core.test.ts` 里两条用例；`apiTypes.ts` / `looks.data.ts` / `pptxTableStyles.data.ts` 是纯类型或生成数据，不需要测试。

### 1.5 按风险排序的问题

| 优先级 | 问题 | 证据 | 处理 |
|---|---|---|---|
| P1 | 沙箱协议与共享编辑规则没有契约测试 | `protocol` / `tagEdit` / `pptxXml` / `slideArt` 0 直接测试 | 第 1 批补测试 |
| P1 | `ProjectKind` 住在 `deck.ts` | 9 个模块 import 该类型，其中 5 个在 `deck` 里只用到它 | 第 1 批搬到 `kinds.ts`，`deck` re-export |
| P2 | `dash.ts` 混合看板格式与通用表格/SQL；`docs → dash` 为 CSV 耦合 | §1.3 | 第 2 批拆 `tables.ts` / `sql.ts` |
| P2 | `motion → slides` 为检查函数耦合 | §1.3 | 第 3 批（可选）拆 `slideCheck.ts` |
| P3 | 大文件行数 | §1.1 | **不拆**，理由见 §5 |
| P3 | 同名小工具漂移 | §1.3 | 只记录语义、补测试；**不按名字合并** |
| — | 死导出、环、Node 泄漏、跨模块重复块 | 全部为 0 | 无需动作，加守护测试 |

## 2. 目标 API 形态

### 2.1 公共入口：保持一个 `@dc/core`

- **唯一公共入口仍是 `@dc/core` → `src/index.ts`。** 本仓库 core 是 `private: true` 的内部包，209 个消费文件、639 个符号都从 barrel 取；编辑器/服务端/沙箱/导入器与另一条 UI 线程（#94）都依赖这个名字。
- **不新增 subpath exports。** 没有深导入需求；增加 `@dc/core/canvas` 之类的子路径会把“内部文件布局”变成第二套公共契约，并让 tree-shaking/打包配置更复杂。若将来真的出现“只想要纯数据、不要浏览器函数”的外部宿主，再按真实需求单独设计入口，不在本轮预抽象。
- **公共 API 在本次重构中冻结**：不重命名、不改变语义、不删除；搬家的符号在旧模块 re-export，`index.ts` 的导出名集合保持不变。新增公共符号上限 **0**；唯一可能的登记例外是下面的宿主握手模块，需用户单独拍板。

**与平台化线程的边界（待用户拍板）。** 平台化方案第 1 步希望在 core 新增 `embed.ts`（`parseHello`、能力名、消息类型判断），用于宿主握手的纯函数与单测。这会打破上面的“公共导出净增长 0”。

- **若采纳**：把它作为本轮**唯一登记在案的例外**，排在第 1 批（契约测试 + `ProjectKind` 归位）合入之后，单独一个小 commit；新模块只导出这三个握手 API，宿主逻辑仍留在编辑器侧，现有符号不动。这样例外有名字、有批次、可单独回滚，不会变成“顺手再加一个”。
- **若不采纳**：握手解析继续留在 `apps/editor/src/host.ts`（该文件已经持有 `ToHost` / `FromHost` 与 `announceReady`）。core 保持零增长，代价是这段解析依赖 `window` / `location`，只有编辑器侧调用，**没有 core 的纯函数单测**，只能靠 e2e 或集成测试覆盖。

### 2.2 内部布局：格式子模块已经存在，只补一个共享词汇模块

core 现在的事实分层是清楚的，不需要新的目录树：

```
叶子工具        parse / style / copy / ops / stream / boardSizes / layers / tagEdit / motionTime / winCmd
格式模块        canvas / deck / slides / slideLayouts / motion / docs / designSystem / dash / looks / wechatHtml / doc*
跨格式转换      crossKind / deckToMotion / sizeAdapt / contentScale / draw*Check / layoutProbe
项目级聚合      project / launcher / templates / search / palette / projectArchive / versions / links
协议与 DTO      protocol / apiTypes / activity / conversation / transcript
```

计划只加一个 **`kinds.ts`**：`PROJECT_KINDS` 与 `ProjectKind` 的单一来源。`PageKind` 留在 `crossKind.ts`（它本来就是跨格式“页面类型”的词汇），`DeckFace` 留在 `deck.ts`（改名会动公共 API，不在本轮）。

### 2.3 DTO 策略

- **线上 DTO 继续集中在 `apiTypes.ts`**：只有“服务端与编辑器共享的 HTTP / 事件类型”放这里；新增条件仍是“第二个消费方开始重复声明”。
- **格式 DTO 留在格式模块**（`DeckJson`、`MotionJson`、`DocJson`、`Table`、`DsTokens`…）。它们与解析/序列化函数同住，拆出去会增加跳转。
- **共享词汇放 `kinds.ts`**，不再造一个中央 `types.ts` 垃圾桶。
- 纯函数保持纯：core 不读环境、不碰文件系统；浏览器函数接受 `Document`/`Window` 或返回源码字符串，不做隐式全局读取。

### 2.4 依赖方向规则

保持并（可选）声明：**格式模块不得 import 项目级聚合模块**（`project`、`launcher`、`search`、`palette`、`templates`、`projectArchive`），也不能 import `sandbox`/编辑器。当前代码满足这条；可以在 `.dependency-cruiser.cjs` 加一条规则固化，或先在 core 测试里做一个轻量 import 扫描。二选一，避免测试与 depcruise 两套重复。

## 3. 值得做的 5–8 项（按成本 / 收益排序）

| # | 事项 | 收益 | 风险 | 成本 | 接口增长 |
|---|---|---|---|---|---|
| 1 | 沙箱协议契约测试（`protocol`） | 高：CSP/沙箱页面是安全边界，目前 0 测试 | 近 0：只加测试 | S | 0 |
| 2 | 共享编辑规则测试（`tagEdit` / `pptxXml`） | 中高：两处被多格式复用的字符串编辑 | 近 0 | S | 0 |
| 3 | 幻灯片图形输出 golden 测试（`slideArt`） | 中高：沙箱契约，0 直接测试 | 0 | S | 0 |
| 4 | 公共入口 + 环境纯净度守护测试 | 中：钉住 599 个运行时导出的关键子集与“无 Node 依赖” | 0 | XS | 0 |
| 5 | `ProjectKind` 搬到 `kinds.ts` | 中：消除 9 处“为类型 import deck”的假依赖 | 低：纯类型/常量移动 + re-export | S | 0 |
| 6 | `dash.ts` 拆出 `tables.ts` / `sql.ts` | 中：去掉 `docs → dash`，让通用表格/SQL 有明确归属，`dash` 690 → 约 360 行 | 低–中：纯函数移动，现有测试覆盖 | M | 0 |
| 7 | 拆 `slideCheck.ts`（可选） | 中低：`motion → slides` 变为 `motion → slideCheck`，检查模块与 `deckCheck`/`canvasCheck` 对齐 | 低–中：移动 + re-export | M | 0 |
| 8 | barrel 按领域加分组注释（可选） | 低：发现成本 | 0 | XS | 0 |

**明确不列入**：拆 `pptx.ts` / `pptxChart.ts` / `motion.ts` / `designSystem.ts` / `crossKind.ts` / `theme.ts` / `docs.ts`。它们要么对保真敏感，要么内聚且测试充分；没有“减少重复 / 稳定 API / 隔离风险”的明确收益。

## 4. 分批计划

每批 1–3 个自包含 commit，可单独回滚；每个 commit 行为不变。

### 第 0 批（本文件）：方案评审

| Commit | 内容 |
|---|---|
| `docs(core): plan the core package refactor` | 新增本文件、`.design/README.md` 索引行；不改代码 |

验证：文档链接正确、索引行存在；代码零变更，无需跑测试。

### 第 1 批：契约测试 + 词汇归位（低风险）

| Commit | 内容 | 规模估计 |
|---|---|---|
| `test(core): pin the sandbox protocol` | 新增 `test/protocol.test.ts`：`cspFor` 四种 kind（dash/executor 不放开网络、runtime/motion 的脚本与字体来源）、`EMBED_CSP`、`sandboxDoc` 的脚本选择与 `lang` 转义（含非法 lang 被丢弃） | +90 行测试 |
| `test(core): pin shared edit rules and XML helpers` | 新增 `test/tagEdit.test.ts`（设置/替换/删除、单引号、裸属性、大小写、引号转义、`/>` 插入、从尾部应用）与 `test/pptxXml.test.ts`（命名空间、`at`/`child`/`kids`/`path`/`walk`） | +130 行测试 |
| `refactor(core): home the project-kind vocabulary` | 新建 `kinds.ts`（`PROJECT_KINDS`、`ProjectKind`）；`deck.ts` 改为 re-export；9 个内部模块改为从 `./kinds` import。公共导出名与语义不变 | +15 / −8 |

验证：`pnpm typecheck`、`pnpm --filter @dc/core test`、`pnpm knip`、`pnpm depcheck`（`no-circular` 必须 0）；`pnpm e2e --smoke`（覆盖六种 kind 的打开/编辑/保存）。类型搬家用例不需要额外全量 e2e。

### 第 2 批：把通用表格 / SQL 从看板格式里拿出来（低–中风险）

| Commit | 内容 | 规模估计 |
|---|---|---|
| `refactor(core): move tables and SQL out of dash` | 新建 `tables.ts`（`Cell`/`Row`/`Table`/`MetaItem`、`parseDelimited`、`toTable`、`parseDataFile`、`tableToCsv`）与 `sql.ts`（`ParamValue`/`Params`、`SQL_MAX`、`SqlToken`、`tokenizeSql`、`SQL_FORBIDDEN`、`checkSql`、`paramsIn`、`bindSql`、`fillArgs`）；`dash.ts` re-export 全部旧名；`docs.ts` 改为从 `./tables` import `tableToCsv`，`protocol.ts` 从 `./sql` import `Params`。`dash.ts` 约 690 → 360 行，公共符号 0 变化 | +290 / −300（移动为主） |
| `test(core): pin slide art output` | 新增 `test/slideArt.test.ts`：几种形状 / 图标 / 连接线的 golden SVG、样式合并、`drawSlideArt` 对 `<x-shape>`/`<x-icon>`/`<x-connector>` 的替换 | +80 行测试 |

验证：上列四项检查；`DC_E2E_OFFSET`（唯一值）跑 `pnpm e2e dash docs export`；涉及 PPTX 图表数据的 `pnpm e2e pptx` 可选（chart 模块不动，但 `dash`/`tables` 被导入器使用）。

### 第 3 批（可选，第 1–2 批合入后按需）：

| Commit | 内容 | 说明 |
|---|---|---|
| `refactor(core): give slide checks their own module` | `slides.ts` 的 `checkSlide` / `SlideIssue` 移到 `slideCheck.ts`，`slides.ts` re-export；`motion.ts` 改 import | 与 `deckCheck` / `canvasCheck` 命名对齐；不改变任何检查规则 |
| `test(core): smoke the page-run check sources` | 在 happy-dom 里 `new Function(DRAWN_CHECK)` / `layoutProbe(...)` 并跑一个简单 DOM，只断言“能解析、不抛错”；**不做版式正确性断言** | 防止字符串里的语法错误只能在真实浏览器 e2e 才暴露 |

验证：`pnpm e2e slides motion pptx_edit`（第 1 个）；`pnpm e2e check_snapshots` 视本机 Chrome 情况（已知 “No usable sandbox” 时跳过并记录）。

### 第 4 批（本轮不做，留作以后按真实需求评估）

- 拆 `motion.ts`（时间线 vs 检查）、`designSystem.ts`（tokens vs 索引/组件）、`pptx.ts`（关系/XML vs 对象映射）。
- subpath exports。
- 公共 API 全量快照（599 个运行时名）；本轮只钉“最常用的稳定子集”。

## 5. 明确不做 / 保持现状

| 项 | 理由 |
|---|---|
| 重写 `parse.ts` 或换成另一个 HTML 解析器 | 它是所有编辑回写的锚点（24 个模块依赖），行为与 source range 已经稳定；重写没有收益、风险最高 |
| 拆 `pptx.ts` / `pptxChart.ts` | 对 OOXML 保真敏感，现有测试最多；拆文件只增加跨文件跳转，接口增长会超过收益 |
| 拆 `motion.ts` / `designSystem.ts` / `crossKind.ts` / `theme.ts` / `docs.ts` | 各自内聚、按领域分节；没有“重复 / 不稳定 API / 风险隔离”之一作为理由 |
| 按名字合并 `localRef` / `escapeText` / `clamp` / `num` / `sceneIdFor` / `cell` / `tidy` | 语义不同（§1.3）；合并会悄悄改变输出。只补测试，不合并 |
| 为 3 行 `fmt` 建共享模块 | 抽象成本大于收益 |
| 加 subpath exports | 无消费者、无深导入；会制造第二套公共契约 |
| 预抽象 Go / 跨语言端口 | 已定范围：后端保持 Node，不做端口隔离层 |
| 把 core 改成“完全无 DOM” | 编辑器侧函数本来就需要 DOM；模块顶层无 DOM 已经足够。改成注入会重写大量调用方 |
| 动生成文件 `looks.data.ts` / `pptxTableStyles.data.ts` | 由脚本生成 / 保真数据；改它们要同步生成器 |
| 批量重命名公共导出 | 另一条 UI 线程（#94）与 209 个文件依赖现有名字；重命名必须单独确认 |
| 升依赖版本 | 不属于重构范围 |
| 把 `protocol.ts` 搬进 sandbox | 它是 editor + sandbox 共同遵守的契约，放在 core 是正确的 |

## 6. 验证与回滚

每个 commit 都跑：

```bash
pnpm typecheck
pnpm --filter @dc/core test
pnpm knip
pnpm depcheck          # no-circular 必须 0 error
```

e2e 按批次：

| 批次 | 套件 |
|---|---|
| 第 1 批 | `pnpm e2e --smoke`（六种 kind 的打开/编辑/保存） |
| 第 2 批 | `pnpm e2e dash docs export` |
| 第 3 批 | `pnpm e2e slides motion pptx_edit` |

约定：每个线程用唯一 `DC_E2E_OFFSET`，不杀别人的进程；新 worktree 先 `pnpm install`；浏览器缓存指向项目库（`PLAYWRIGHT_BROWSERS_PATH`）；宿主 busy 时 `CHOKIDAR_USEPOLLING=true`。

回滚：每个 commit 自包含；搬家类改动在旧模块保留 re-export，调用方 import 路径未变，`git revert` 单个 commit 不会留下半套 API。

## 7. 需要确认的问题

1. **第 1、2 批是否按上述执行？** 第 3 批（`slideCheck` 拆分、check 源码冒烟）是否现在就做，还是等第 1–2 批结果？**选另一项的代价**：暂不执行第 1、2 批，协议/CSP 与共享编辑规则继续没有直接测试、`ProjectKind` 继续借住 `deck.ts`；第 3 批一并做，则在第 1–2 批验证前先引入 `slideCheck` 的文件移动，回归时更难判断是搬家还是规则变化。
2. **守护测试的粒度**：公共入口钉“最常用的稳定子集”（约 40 个符号，推荐），还是钉全部 599 个运行时导出（更严格但每次新增导出都要改测试）？**选另一项的代价**：钉全部会在每次新增导出时逼所有并行线程改同一份快照，冲突和噪声大；钉子集则允许一个较少使用的导出被移除而不触发测试失败（仓库内消费方仍由 typecheck 保护）。
3. **依赖方向规则放哪**：`.dependency-cruiser.cjs` 新增一条 layering 规则（配置变更、全仓生效），还是只在 core 测试里扫描 import（不碰共享配置）？**选另一项的代价**：放 depcruise 会让规则对全仓生效，可能拦住其他线程原本合法的 import；放 core 测试则只保护 core，规则与仓库的依赖策略分家，也不会覆盖 core 之外的层次。
4. **`ProjectKind` 的旧路径保留多久**：本轮在 `deck.ts` re-export；是否约定下个大版本再移除，还是长期保留？**选另一项的代价**：长期保留会让同一个名字有两个住处，读者继续从 `deck` 导入，搬家等于没完成；下个大版本移除则是一次对 9 个仓库内模块与 #94 线程的破坏性改动，需要提前公告和过渡期。

## 附录：盘点命令

```bash
find packages/core/src -name '*.ts' | xargs wc -l | sort -rn
npx tsx -e "import * as c from './packages/core/src/index.ts'; console.log(Object.keys(c).length)"
grep -rl "from '@dc/core'" apps packages --include='*.ts' --include='*.tsx' | wc -l
pnpm --filter @dc/core test
pnpm knip
pnpm depcheck
# 内部环与 12 行重复块：脚本遍历 packages/core/src 的 from './x'（本方案实测 0 环、0 重复块）
```
