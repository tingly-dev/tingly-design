# 2026-12 重构月：重复与散落盘点、分批计划

状态：**阶段完成；第 1–8 批与收尾整理已实施；`server/store.ts` 已是 11 行门面（paths / state / refs / samples / dsAssets / write / create / files）；`DocEditor.tsx` 874 → 394 行，`sandbox/runtime.tsx` 1819 → 1454 行（types / geometry / overlay / text / export，messages 评估后暂缓）；低风险清单做完，完整总结与中风险建议见 §19；第 9 批（共享更新 badge、文档 transaction 监听、`applyTagEdits`）已实施；`LayerTree` 四步全部完成（770 → 25 行入口 + names / rows / treeState / treeDrag / containers）；`Board.tsx` 四步方案已列，第 1 步（纯读取 `boardRead.ts`，788 → 765 行）与第 2 步（iframe 注册 / 就绪 / 挂载队列 `boardFrames.ts`，765 → 703 行）与第 3 步（导出 / 快照 `boardExport.tsx`，703 → 545 行）与第 4 步（组件体 `boardView.tsx`，`Board.tsx` 最终 9 行入口）已实施，四步合计 856 行（+8.6%）；六种 App 外壳第 1–3 步（覆盖层、`KindTopBar`、请求栏公共接线）已实施；剩余大件方案见 §20**。范围是仓库内的整理；产品行为、公开 API、文件格式、DOM 结构 / 类名 / 文案都不变。每批 1–3 个自包含 commit，可单独回滚。

## 1. 规则

- 只做"低风险、可回滚、行为零变化"的整理；`refactor(area): …` 提交。
- 不改公开 API、不改 DOM / 类名 / 文案、不改文件格式、不改依赖版本。
- 不顺手加功能；不动 `.claude/skills/` 和 PR #471；不重命名公共导出。
- 每批：`pnpm test`、`pnpm typecheck`、`pnpm knip`、`pnpm depcheck`，再跑相关 e2e（本机唯一 `DC_E2E_OFFSET`，新 worktree 先 `pnpm install`）。
- 界面有变化才带截图；纯内部整理在 PR 里写"无可见变化"并给出验证结果。
- 六种类型之间"内容决定"的差异不强行合并，见 [cross-kind-consistency.md](./cross-kind-consistency.md) §3.10；这份计划只收"内容不决定、纯属各写各的"那一层。

## 2. 盘点方法与基线（2026-12-07）

在本 worktree（`tp/start-monthly-refactor-program-c5be55`，从 main@81650cc5）执行：

| 检查 | 结果 |
|---|---|
| `pnpm knip` | 无输出、退出 0：没有未使用的文件 / 导出 / 依赖 |
| `pnpm depcheck`（依赖边界） | 0 违规（451 模块、1849 条依赖） |
| `pnpm typecheck` | 7 个 workspace 全部通过 |
| `pnpm test` | 通过；e2e 覆盖 290 格，242 有套件、48 写明原因 |
| 循环依赖（dependency-cruiser `no-circular` 临时配置） | **66 条 warning、0 error**（见 §3.6） |
| 重复块扫描（自写脚本，10 行窗口 + difflib 合并） | 96 个重复窗口，合并后 11 个最大重复块（不含 i18n 双语索引与主题调色板） |
| 大文件（手写源码，行数） | `sandbox/runtime.tsx` 1819、`server/store.ts` 1201、`import/svg/convert.ts` 1454、`core/pptxChart.ts` 1336、`core/pptx.ts` 1190、`export/pptxDom.ts` 1001、`server/commands.ts` 921、`core/motion.ts` 885、`core/designSystem.ts` 879、`docs/DocEditor.tsx` 874、`canvas/Board.tsx` 826、`panel/LayerTree.tsx` 769、`sandbox/dash.ts` 768、`core/motionFx.ts` 749、`actions.ts` 714、`core/dash.ts` 690、`AiSettings.tsx` 645、`server/delegate.ts` 625、`core/theme.ts` 620 |

结论：仓库卫生本身是好的（没有死代码、没有越界依赖、没有循环 error）。可收的是**同一件事写了两三遍**和**几个"什么都往里放"的大文件**，不是推倒重来。

## 3. 问题清单

### 3.1 跨包重复的 API / 协议类型

服务端和编辑器各自声明同一份线上类型，靠人肉同步：

| 类型 | 位置 | 差异 |
|---|---|---|
| `FileState` | `apps/editor/src/api.ts:40` / `apps/server/src/store.ts:77` | 完全相同 |
| `VersionDetail` | `apps/editor/src/api.ts:86` / `apps/server/src/versions.ts:257` | 只差 `export` |
| `ClaudeEndpointTest` | `apps/editor/src/api.ts:184` / `apps/server/src/claudeBin.ts:133` | 只差注释 |
| `ClaudeFoundSource` | `apps/editor/src/api.ts:170` / `packages/core/src/claudeLocate.ts:13` | 完全相同，编辑器重复声明了 core 已有类型 |
| `StyleSet` | `apps/editor/src/selection.ts:124` / `packages/core/src/protocol.ts:41` | 完全相同，编辑器重复声明了 core 已有类型 |
| `ServerEvent` / `HubEvent` | `apps/editor/src/api.ts:209` / `apps/server/src/hub.ts:14` | 16 行事件联合完全相同 |
| `FolderGroup` / `Reference` | `apps/editor/src/api.ts:116,122` / `apps/server/src/store.ts:405,461` | 只差注释 |

`GitState` 不是重复：编辑器的线上类型有 `folder`（`routes/git.ts` 补的），服务端内部类型没有（`git.ts:108`）；这是两层不同的类型，**保持现状**，以后需要时改内部名而不是合并。

### 3.2 重复的小工具

| 工具 | 证据 | 说明 |
|---|---|---|
| `rawUrl` | `components/ds/ds.ts:132`、`components/dash/dash.ts:419` | 函数体相同；另有三处内联同一拼接：`dash.ts:181`、`docs/markdownExport.ts:26`、`ProjectImportResult.tsx:21` |
| `fmtSize` | `VersionHistory.tsx:13`、`canvas/FilesPane.tsx:28` | 4 行函数逐字相同 |
| `within` | `packages/core/src/motion.ts:845`、`motion/ElementLanes.tsx:39` | 5 行函数逐字相同；core 的版本未导出 |
| 日期格式化 | `VersionHistory.tsx:159,175`、`LinkedPanel.tsx:28,32`、`docs/Comments.tsx:12`、`Versions.tsx:60`、`Overlays.tsx:325`、`AgentBar.tsx:151`、`dash.ts:340`、`cli.ts:237` | 8 处各自 `toLocale*`，语义（日期 / 时间 / 相对时间 / 时区）不完全相同。**只收真正相同的两条**，其余保持 |
| `new Date().toISOString()` | 服务端 20+ 处 | 太薄，抽 `nowIso()` 只增加间接层，**不做** |

### 3.3 同构组件 / 片段

| 片段 | 证据 | 能否抽 |
|---|---|---|
| 问题列表 | `slides/SlidePanel.tsx:87`、`motion/MotionPanel.tsx:194`，10 行 DOM 相同 | 可以：`IssueList`，类名 `.issue-list` 不变；现有的 `cross-kind-consistency.md` P1 把 `IssueRow` 留到"用得上的一期"，现在正是 |
| 改动文件 chips | `RunFeed.tsx:240`、`Transcript.tsx:137`，13 行 JSX 相同 | 可以：`RunFileChips`，DOM 不变 |
| 运行轮次里插入消息的列表 | `RunFeed.tsx:226`、`Transcript.tsx:120` | 与 `Entry` 组件绑定，两个容器语境不同，**保持现状**（只抽 chips） |
| 帧消息的公共分支 | `canvas/Board.tsx:432` / `slides/SlideFrame.tsx:162`，`expand` / `move` / `resize` 等 14 行相同 | 可以，但两边 switch 还各自带类型特有分支；放第 3 批 |
| 动效拖拽监听骨架 | `motion/Timeline.tsx:100,132`、`motion/ElementLanes.tsx:237,268`，4 份 `pointermove` / `pointerup` / `Escape` 监听 | 可以：一个 `listenDrag` 小工具；事件时序需 motion e2e |
| `editX` 编辑包装 | `docs.ts:107`、`dash.ts:134,146`、`ds.ts:54,61`、`motion.ts:24` | 结构同构（parse → mutate → stringify → `edit`）；可抽 `editParsed`，但要保留各类型自己的 parse/stringify 与副作用，放第 2 批 |
| 六种类型的 App 外壳 | `SlidesApp` / `Canvas` / `MotionApp` / `DocsApp` / `DsApp` / `DashApp` 里 `ChatPane` + `PromptBar/AskClaude` + `RightPanel` + `JournalPopover` + `ContextMenu` 的重复接线 | 中风险（DOM 顺序、类名），且与 `cross-kind-consistency.md` 的面板计划重叠；**本月只评估，不动** |

### 3.4 e2e 的重复 helper

- 17,111 行、70 个套件，每个文件自成一个脚本（`run.py` 逐个进程启动）。
- `wait_for`：27 份，分布在 25 个文件；`restore`：21 个文件各一份；`read` / `src`：26 份；`shot`：6 份；`check`：70 份同名实现（语义相同）。
- 选择器以 aria / 文案为主（`data-testid` 只有 7 处），共用 helper 不能改变等待与失败语义。
- 可以做 `e2e/common.py`（`wait_for`、`restore(project)`、`read(rel)`、`check`），每处保留自己的 timeout 默认值；**不动断言本身**。

### 3.5 大文件与目录

- `apps/server/src/store.ts` 1201 行，内部已有 8 个明确分节：项目与链接（`:82`）、目录组（`:312`）、引用（`:451`）、资产路径（`:533`）、类型探测与遍历（`:592`）、样例（`:677`）、分组（`:754`）、读文件与锁（`:835`）。可按分节拆，但被几乎所有 route 引用，放第 3 批且一次只拆一两个分节。
- `packages/sandbox/src/runtime.tsx` 1819 → 1454 行（见 §14）：host / motion / inspect / gestures / resize 仍在同一个 IIFE 作用域里；纯几何、overlay、文本、导出与类型已拆出，消息路由评估后暂缓。
- `apps/editor/src` 根目录 48 个平铺文件、`components/` 根目录 42 个平铺文件；`components/panel` 19 个文件混着检查器、图层树、主题、批注、模板值。目录整理只能"移动 + 改 import"，会产生较大 diff；放最后一批，且只做 `panel/` 一层。
- `looks.data.ts` 是生成文件，**不动**；`pptxChart.ts` 与 `import/svg/convert.ts` 是手写但保真敏感的大文件，拆分方案见 §20，未动代码。

### 3.6 循环依赖（66 条 warning）

主要来自几个"枢纽"模块：

- `store.ts` ↔ `local.ts` / `headless.ts` / `turns.ts` / `panes.ts` / `store/agent.ts` / `store/review.ts`（5 条以 `store.ts` 开头）；
- `actions.ts` ↔ `slides.ts` / `motion.ts` / `canvas/view.ts` / `store.ts`（7 条）；
- `Board.tsx` / `shortcuts.ts` / `selectionCommands.ts` / `expand.ts` 之间（4 条）；
- 简单环：`core/looks.data.ts` ↔ `core/looks.ts`、`export/pptx.ts` ↔ `pptxTheme.ts` / `pptxNormalize.ts`、`server/history.ts` ↔ `store.ts`、`sandbox/motion.ts` ↔ `motionExport.ts`。

本月只修**三条最简单的环**，其余记录不碰：大枢纽的环要靠拆模块，属于下一轮。

### 3.7 i18n 与 CSS（只记录，不动）

- 英文值跨 area 重复 189 处（`Title` ×9、`Name` ×8、`None` ×6、`All projects` ×6 …）。按 area 分开是有意的：同一个英文词在不同界面里中文可能不同，也是翻译上下文。**不合并 key**。
- CSS 重复选择器约 45 处，多数是媒体查询 / 后置覆盖 / 有意层叠（`styles.css` 的 cascade 顺序）。**不合并**，避免改变优先级。

## 4. 前 10 项（按"低风险高收益"排序）

| # | 事项 | 证据 | 动作 | 风险 | 预估 diff | 验证 |
|---|---|---|---|---|---|---|
| 1 | 跨包 API / 协议类型收到 core | §3.1，7 组类型 | 新建 `packages/core/src/apiTypes.ts`，editor / server 改为 import（editor `api.ts` re-export 保持旧导入路径） | 极低（纯类型） | ~80 行 | typecheck、test |
| 2 | 小型重复工具 | `rawUrl` ×2 + 内联 ×3；`fmtSize` ×2；`within` ×2 | `api.rawUrl(project, path)`；`apps/editor/src/format.ts` 放 `fmtSize`；core 导出 `within` | 低 | ~30 行 | typecheck、test、ds/dash/docs e2e |
| 3 | `IssueList` 共用 | SlidePanel / MotionPanel 10 行 DOM 相同 | 抽 `components/IssueList.tsx`，类名不变 | 低 | ~30 行 | slide_layouts / motion |
| 4 | `RunFileChips` 共用 | RunFeed / Transcript 13 行 JSX 相同 | 抽 `components/RunFileChips.tsx`，DOM 不变 | 低 | ~40 行 | run_feed / chat_panel |
| 5 | e2e 公共 helper | `wait_for` 27、`restore` 21、`read/src` 26、`shot` 6 | `e2e/common.py`，逐套件替换，timeout 保持各自默认 | 低–中（70 文件） | ~350 行 | 受影响套件全跑 + `--smoke` |
| 6 | 动效拖拽监听骨架 | Timeline ×2、ElementLanes ×2，各 11 行 | `listenDrag({ onMove, onEnd })` | 中低（事件时序） | ~50 行 | motion e2e |
| 7 | `editParsed` 包装 | docs / dash / ds / motion 共 5 处同构 | `editEngine` 加 `editParsed(path, parse, stringify, mutate, opts)` | 中低 | ~40 行 | docs / dash / ds / motion e2e |
| 8 | 帧消息公共分支 | Board / SlideFrame 14 行相同 | 抽 `applyFrameMessage` 的公共 case | 中 | ~60 行 | e2e / slides / motion |
| 9 | 拆分 `server/store.ts` | 1201 行、8 个分节 | 第 3 批起，一次拆 1–2 节到 `store/` 子模块并 re-export | 中（route 全面引用） | 每次移动 ~150–300 行 | typecheck、test、server 相关 e2e |
| 10 | 三条简单循环依赖 | `looks.data`/`looks`、`pptx`/`pptxTheme`+`pptxNormalize`、`history`/`store` | 把共享类型 / 常量移到第三文件 | 中低 | ~50 行 | depcheck(no-circular)、test |

排在 10 名之后、本月后段再评估：`components/panel` 目录归位（移动 + import 改写）、六种类型 App 外壳抽取（与 `cross-kind-consistency.md` 一起做，需六种截图）。

## 5. 本月批次计划

| 批次 | Commit | 内容 | 依赖 |
|---|---|---|---|
| **第 1 批（本次）** | `refactor(core): share API DTO types between editor and server` | 第 1 项 | 无 |
| | `refactor(editor): one helper for project raw URLs and small shared utils` | 第 2 项 | 无 |
| | `refactor(editor): share issue list and run file chips` | 第 3 + 4 项（两个独立小部件，同一个可回滚 commit） | 无 |
| **第 2 批** | `refactor(e2e): one module for the suites' common helpers` | 第 5 项 | 第 1 批合入 |
| | `refactor(motion): one drag-listener helper` | 第 6 项 | 第 1 批 |
| | `refactor(editor): one edit wrapper for parsed files` | 第 7 项 | 第 1 批 |
| **第 3 批** | `refactor(editor): share the frame message's common cases` | 第 8 项 | 第 2 批 |
| | `refactor(core): untangle three simple import cycles` | 第 10 项 | 无 |
| | `refactor(server): split store.ts by its sections (1/2)` | 第 9 项前半 | 第 2 批 |
| **第 4 批** | `refactor(server): split store.ts by its sections (2/2)` | 第 9 项后半 | 第 3 批 |
| | `refactor(editor): group panel components by concern`（只移动 + 改 import） | 目录整理 | 第 3 批 |

每批结束都跑：`pnpm test`、`pnpm typecheck`、`pnpm knip`、`pnpm depcheck`，以及该批涉及的 e2e（见上表）。第 2 批 e2e 改动本身要用 `pnpm e2e --smoke` 加受影响套件回归。

## 6. 明确不做

- 大爆炸重写、换状态管理（继续 zustand）、换构建工具（继续 Vite / esbuild）、全仓格式化。
- 批量重命名公共导出、批量合并 i18n key、合并 CSS 重复选择器。
- 把六种类型的条目行 / 作品设置 / 外观合并成一个通用抽象（[cross-kind-consistency.md](./cross-kind-consistency.md) 已说明行不共用）。
- 动 `packages/sandbox/src/runtime.tsx` 的 IIFE 结构、生成或半生成的数据文件（`looks.data.ts`、`pptxChart.ts`、`import/svg/convert.ts`）。
- 改依赖版本、动 `.claude/skills/`、动 PR #471；e2e 只抽 helper，不改断言与等待语义。
- 为循环依赖做大范围模块迁移（本月只修三条最简单的环）。

## 7. 保持现状及理由

| 项 | 理由 |
|---|---|
| `GitState` 两份 | 线上类型（含 `folder`）与服务端内部类型（不含）是两层；合并会逼服务端造一个它不用的字段，改名留待讨论 |
| 六种类型的列表行、删除、面板、快捷键 | 内容决定差异，已有 [cross-kind-consistency.md](./cross-kind-consistency.md) 的分期；重复做会冲突 |
| i18n 英文值重复 189 处 | 按 area 分 key 是翻译上下文，不是疏漏 |
| CSS 重复选择器 | 多用于媒体查询和有意层叠，合并会改优先级 |
| `rawUrl` 之后仍保留 `ds.rawUrl` / `dash.rawUrl` 两个名字？ | 不保留；改为共用后删除本地实现，调用方直接 import |
| 日期格式化各处 | 日期 / 时间 / 相对时间的语义不同，只收逐字相同的部分 |
| `new Date().toISOString()` | 太薄，抽 helper 只增加间接层 |

## 8. 每批的验收模板

```bash
pnpm typecheck
pnpm test
pnpm knip
pnpm depcheck
DC_E2E_OFFSET=<本线程唯一值> pnpm e2e <受影响的套件...>
```

- 纯类型 / 纯内部：typecheck + test + knip + depcheck。
- 碰界面代码：加相关 e2e；DOM 与类名应逐字不变，PR 描述写"无可见变化"并附验证命令输出。
- 碰服务端：加 `pnpm e2e` 中依赖 server 的套件（`versions`、`git`、`folders`、`launcher` 等）。

## 9. 第 1 批结果

三个 commit 都是类型 / 工具 / 无样式组件级别的整理，行为与 DOM 不变：

| Commit | 内容 | 文件 |
|---|---|---|
| `refactor(core): share API DTO types between editor and server` | `FileState`、`FolderGroup`、`Reference`、`VersionDetail`、`ClaudeEndpointTest`、`ClaudeFoundSource`、`ServerEvent` 收进 `packages/core/src/apiTypes.ts`；editor `api.ts` 保留同名 re-export，server 改为 import；`StyleSet` 直接用 core 的 | +88 core，−~90 重复声明 |
| `refactor(editor): one helper for project raw URLs and small shared utils` | `api.rawUrl` 取代 ds / dash 的 `rawUrl` 与三处内联拼接；`format.ts` 的 `fmtSize`；core 导出 `within` 给 `ElementLanes` | 约 −25 行重复 |
| `refactor(editor): share issue list and run file chips` | `IssueList`（幻灯片 / 动效检查面板）、`RunFiles`（请求栏历史 / 对话记录）；DOM 与类名逐字不变 | +39 组件，−~50 行重复 |

验证（本 worktree，`DC_E2E_OFFSET=6417`）：

- `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 全部通过；
- `pnpm e2e slides motion`：25/25、72/72 通过；
- `pnpm e2e run_feed chat_panel`：48/48、89/89 通过；
- `pnpm e2e ds dash docs`：验证 `rawUrl` 的三处使用（设计系统素材、看板数据、文档图片）。


## 10. 第 2 批结果

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(e2e): one module for the suites' common helpers` | 新增 `e2e/common.py`：`wait_for`（可选 sleep / 是否吞异常）、`restore_project`、`read_text` / `read_project`、`checker()`；66 个套件改为导入，保留各自 timeout 与特殊语义（`gif` 的定次数轮询、`chat_copy` 不吞异常等仍留在原处） | 67 文件，+266 / −547 |
| `refactor(motion): one drag-listener helper` | `components/motion/drag.ts` 的 `listenDrag` 取代 Timeline ×2、ElementLanes ×2 的 pointermove / pointerup / Escape 监听骨架；事件语义不变 | +24 / −64 |
| `refactor(editor): one edit wrapper for parsed files` | `editEngine` 的 `editParsed` 统一 docs（index + comments）、dash（index + dataset）、设计系统 index、motion.json 的 parse → mutate → stringify → edit；`editDataset` 显式要求 replace。发现并修正了一个真实陷阱：`(d) => (d.title = v)` 会返回 `v`，所以默认忽略回调返回值 | +40 / −55 |

验证（`DC_E2E_OFFSET=6417`）：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；e2e `e2e` 47/47、`slides` 25/25、`docs` 65/65、`files` 13/13、`run_feed` 48/48、`fast_motion` 7/7、`dash` 34/34、`ds` 41/41。

一个环境 / 既有问题（与这批改动无关，记录备查）：

- `check_snapshots` 在本机因 Chrome 的 “No usable sandbox” 起不来（宿主 userns/AppArmor），套件 0 检查退出。

`motion` 当时整包红是 main 上的既有回归（#576 让“复制”同时命中“复制这一页”），已由 PR #584 修复；本分支 rebase 到含 #584 的 main 后，`motion` 与 `chat_panel` 作为 state 步骤的回归验证重跑通过（见 §11）。

## 11. 拆分 `server/store.ts`：方案与实施进度

现状 1217 行、9 个自然分节，route 和 server 模块几乎都从 `./store` 导入。只拆**无模块级可变状态**的纯函数最安全；`links` / `aliases` / `memberNames` / `folders` / `locks` / `ownWrites` 这些 Map 必须留在同一模块，拆开会让多个副本各自持有状态。

### 依赖方向

现在的 `store.ts` 同时是"状态容器"和"门面"。拆完后的方向只允许一条：

```
store/state.ts（唯一的可变 Map + 读它们的 projectDir / linkedProjects / folderGroups）
store/paths.ts（HttpError、safeRel、asset* / entry*，纯函数）
        ↑                         ↑
store/refs.ts  store/samples.ts  store/dsAssets.ts  store/create.ts
        ↑
store.ts（薄 barrel：import + re-export 上述模块）
        ↑
routes/*、serve.ts、delegate.ts 等调用方（零改动）
```

约束：**任何子模块都不 import `store.ts`**，只 import `state.ts` / `paths.ts`。`store.ts` 不定义实现，只 `export * from './store/…'`。若 `depcheck` 的 `no-circular` 出现新环，立即停止该步并回退。

### 迁移顺序（每步一个 commit，可独立回退）

| 步 | 新文件 | 搬什么 | 依赖 | 风险 |
|---|---|---|---|---|
| 0 | `store/state.ts` | `links` / `aliases` / `memberNames` / `folders` / `locks` / `ownWrites` 等 Map，以及 `projectDir`、`projectNameTaken`、`linkedProjects`、`resolveKey`、`refreshMembers`、`folderGroups` | `./layout` | 中（所有路径的入口；先只移动定义，`store.ts` 立即 re-export） |
| 1 | `store/paths.ts` | `HttpError`、`safeRel`、`ASSET_TYPES`、`assetType`、`assetRel`、`entryRel`、`entryType`、`kindOf` / `kindOfSync` | fs、`./layout` | 低（纯函数） |
| 2 | `store/refs.ts` | `readRefs`、`describeRef`、`writeRefs` | `state.ts`、`paths.ts` | 低 |
| 3 | `store/samples.ts` | `seedSamples`、`isOldSample`、`renameSamples`、`readGroups`、`setGroup`、`listProjects` | `state.ts`、`paths.ts`、模板 | 中低（启动与首页列表） |
| 4 | `store/dsAssets.ts` | `lookDescription`、`lookReadme`、`regenTokensCss`、`regenGuide`、`listAssets`、`removeAsset` | `state.ts`、`paths.ts`、core 的 looks | 中低 |
| 5 | `store/create.ts` | `writeTemplateFiles`、`createProject`、`createProjectIn` | `state.ts`、`paths.ts`、模板 | 中（新建项目路径） |

第 0 步是地基：之后每一步只是从 `store.ts` 挪走实现并在原处 `export *`。如果第 0 步发现可变状态被路由直接读写（而不是只经由函数），就停在这里，先补访问器，不继续。

**暂不拆**：linked projects 与 folder groups（共享 `links`/`memberNames`/`folders` 状态；第 0 步后可以再评估）、read/write 与锁（`ownWrites`、`withLock` 是并发核心），以及 design-system 之外的 `listProjectEntries` / `removeFile`。

### 风险与回滚

- 每步只移动代码 + 在原文件 re-export，调用方 import 不变；单个 commit `git revert` 即可回到上一步。
- 主要风险是**模块级可变状态被复制**，会让链接、锁或写入去重失效；所以第 0 步只移动定义，不放新状态，并在 PR 描述里点名哪些 Map 仍是单例。
- 次要风险是循环依赖：子模块不得 import `store.ts`；`pnpm depcheck` 的临时 `no-circular` 配置作为一个手工检查（非 CI 规则）。
- 验证：每步 `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`，以及 `pnpm e2e versions files folders launcher nested archive`；第 5 步加 `templates`。改动不碰 DOM，不需要截图。
- 预计总 diff：`store.ts` 减少约 600 行，新增 6 个 50–250 行文件；每步 diff 60–300 行。

### 实施进度

- **第 1 步已实施**：`store/paths.ts` 收 `HttpError`、`safeRel`、`ASSET_TYPES`、`assetType` / `assetRel`、`entryRel` / `entryType`、`kindOf` / `kindOfSync`、`isSubSkipped`、`inNestedProject`、`isTracked`、`walk`。`store.ts` 从 1217 行降到 1047 行，新增 197 行；`store.ts` 立即 re-export，调用方零改动。验证：typecheck/test/knip/depcheck、`no-circular` 仍 65 条（无新环），e2e `versions` 61/61、`files` 13/13、`folders` 58/58、`launcher` 121/121、`nested` 25/25、`archive` 28/28。
- **第 0 步已实施（state）**：`store/state.ts` 收 `links` / `aliases` / `memberNames` / `folders` / `memberOf` / `locks` / `ownWrites` 七个单例及其初始化，以及 `projectDir`、`projectNameTaken`、链接与目录组的读写、`resolveKey`、`readLinks`、`linkedProjects`、`refreshMembers`、`folderGroups`、`withLock` / `onProjectWrite`。`store.ts` 从 1047 行降到 644 行，新增 433 行；仍立即 re-export，调用方零改动。为让状态只有一个入口，新增访问器 `linkedDir` / `isLinked` / `linkedEntries` / `aliasesOfDir` / `notifyProjectWritten`，替代 `store.ts` 里对 `links` / `aliasesOf` / `projectWritten` 的直接读写；`isGone` 从 `paths.ts` 归位 `state.ts`。新增 `apps/server/test/state.test.ts`，静态断言七个单例只在 `state.ts` 声明，防止以后拆出第二个副本。
- **第 2 步已实施（refs）**：`store/refs.ts` 收 `.references.json` 的 `readRefs` / `describeRef` / `writeRefs`，只依赖 `state.ts`（`projectDir`、`nameOfFolder`、`projectsIn`、`withLock`）与 `paths.ts`（`HttpError`、`folderPath`、`kindOf`、`kindOfSync`、`showPath`），不 import `store.ts`，无环。`store.ts` 644 → 590 行，新增 59 行，仍立即 re-export；验证：typecheck/test/knip/depcheck、`no-circular` 仍 65 条，e2e `versions` 61/61、`files` 13/13、`folders` 58/58、`launcher` 121/121、`nested` 25/25、`archive` 28/28。

### `state.ts` 的切口（已实施）

第 0 步只做"把单例状态与读它的最小函数搬走"，不改变任何行为：

- **已搬入 `store/state.ts`**：`links` / `aliases` / `memberNames` / `folders` / `memberOf` / `locks` / `ownWrites` 及其顶层初始化；`idFor`、`aliasesOf`、`readLinks` / `saveLinks`、`linkedProjects`、`resolveKey`、`projectDir`、`projectNameTaken`、`nameOfFolder`、`linkedNameOf`、`onLinksChange`、`projectsIn` / `subsIn`、`refreshMembers`、`groupIdOf`、`folderGroups`、`folderGroupOf`、`saveFolders`、`withLock`、`onProjectWrite`。链接与目录组的动作（`inspectFolder` / `browseFolder` / `linkFolder` / `unlinkProject` / `openFolderGroup` / `closeFolderGroup` / `visitFolder`）也随状态一起搬入，因为它们都要读写这些 Map。
- **已顺手进 `paths.ts`**（纯函数，无状态）：`folderPath`、`showPath`；`isGone` 最终归位 `state.ts`（`inspectFolder` 使用）。
- **留在 `store.ts`**：`readRefs` / `describeRef` / `writeRefs`、样例与文件读写、新建项目，后续按 §11 的步序再拆。
- **依赖方向**：`state.ts` → `paths.ts`；`refs.ts` / `samples.ts` / … → `state.ts` + `paths.ts`；`store.ts` → 全部并 re-export。任何子模块不 import `store.ts`。
- **访问器**：`linkedDir` / `isLinked` / `linkedEntries` / `aliasesOfDir` / `notifyProjectWritten` 让 `store.ts` 不再直接读写 `links` / `aliases` / `projectWritten`；路由仍只经 `store.ts` 的 re-export。
- **验证（rebase 到含 #584 的 main 后）**：`pnpm typecheck`、`pnpm test`（server 2 文件 9 测试，含新增的单例静态检查）、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` 仍 65 条（无新环）；e2e `versions` 61/61、`files` 13/13、`folders` 58/58、`launcher` 121/121、`nested` 25/25、`archive` 28/28、`git`、`templates` 全部通过，`motion` 72/72、`chat_panel` 89/89。`store.ts` 再减 403 行（1047 → 644），新增 `state.ts` 433 行。回滚：单 commit revert。

第 0 步与 refs 完成后，`store.ts` 只余样例、文件读写、分组与新建项目；按约定暂停，samples / dsAssets / create 等后续步骤留待确认。


## 12. 第 3 批结果

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(editor): share the frame message's common cases` | 新增 `components/frameMessage.ts`：画板 `Board` 与幻灯片 `SlideFrame` 相同的 `inspect` / `counts` / `expand` / `move` / `resize` 五个分支和 `follow` 收在一处；各自的 `select` / `text` / `contextmenu` / `dragout` 等仍留在原文件 | +58 / −70 |
| `refactor(core): untangle three simple import cycles` | `pptx` 的绘制类型与 `bytesEqual` 移到 `export/pptxShared.ts`；沙箱的 `MotionStage` / `ExportRequest` / `CoverSource` / `ExportOutcome` 移到 `sandbox/motionTypes.ts`；`LookData` / `LookGroup` 移到 `core/looks.types.ts`（生成脚本同步） | +230 / −215（移动为主） |

验证（`DC_E2E_OFFSET=6417`）：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`、`pnpm --filter @dc/sandbox build` 通过；e2e `e2e` 47/47、`slides` 25/25、`ds` 41/41、`pptx_edit` 29/29。

循环依赖：`looks.data ↔ looks`、`export/pptx ↔ pptxTheme/pptxNormalize`、`sandbox/motion ↔ motionExport` 三处已从 `no-circular` 输出消失（当前 65 条 warning；月初基线 66 条，期间 main 合并了其他 PR，模块数由 451 变为 467，总数只作参考）。

## 13. 第 4 批：panel 目录归位（已实施）

`apps/editor/src/components/panel/` 原来 19 个文件平铺。按"谁被谁用"分成四个子目录，`panel/` 根只留门面与共享字段：

| Commit | 移动 | 结果 |
|---|---|---|
| `refactor(editor): move the layer tree under panel/layers` | `LayerTree.tsx` | `panel/layers/` |
| `refactor(editor): group design-system theme files under panel/theme` | `ThemeTab.tsx`、`themeApply.ts`、`dsSync.ts`、`DsInstall.tsx` | `panel/theme/` |
| `refactor(editor): group side panes under panel/panes` | `ReviewPane.tsx`、`LinkedPanel.tsx`、`CodeTab.tsx` | `panel/panes/` |
| `refactor(editor): move the jQuery box beside the code pane` | `JQueryBox.tsx` | `panel/panes/` |
| `refactor(editor): group element property forms under panel/props` | `ElementProps.tsx`、`MultiProps.tsx`、`OtherProps.tsx`、`BoardEmbedProps.tsx`、`PrototypeLinkRow.tsx`、`TemplateValues.tsx` | `panel/props/` |

根目录剩 `RightPanel.tsx`（门面）、`fields.tsx` / `SizeRows.tsx`（各面板共用字段）、`LockNotice.tsx`。全部是 `git mv` + 相对 import 重写，没有改函数、DOM、类名或文案；每步 `pnpm typecheck` + `pnpm test` 通过。整批另跑 `e2e` 47/47、`slides` 25/25、`ds` 41/41、`docs` 65/65、`fast_motion` 7/7。

## 14. 第 5 批结果与两个大文件的拆分

### 第 5 批（已实施）

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(core): one list of project kinds` | `PROJECT_KINDS` 成为唯一的六种类型列表（`ProjectKind` 由它推导）；`apps/server/src/app.ts`、`core/linkedPage.ts` 与 `core/test/palette.test.ts` 改用它 | +10 / −11 |
| `refactor(editor): one formatter for the dates versions and linked pages show` | `format.ts` 增 `fmtDateTime` / `fmtDate`，替换版本历史两处与关联页面两处逐字相同的 `toLocale*`；其余日期语义不同，保持原样 | +18 / −6 |
| `refactor(editor): share the new-project name field between the convert dialogs` | `ProjectNameField` 收 Send to… 与 Convert to Motion… 相同的“projects/<name>”输入、`aria-label` 与名字校验提示；DOM 与类名逐字不变 | +29 / −38 |
| `docs(design): point panel references at their new folders` | 第 4 批移动后遗留的 `.design/` 路径与一处代码注释改到 `panel/layers`、`panel/theme`、`panel/panes`、`panel/props` | 9 文件，各 1 行 |

验证（`DC_E2E_OFFSET=6417`）：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` 仍 65 条（0 error，无新环）；e2e `templates` 29/29、`palette` 34/34、`versions` 61/61、`slide_to_motion` 26/26、`cross_kind_pages` 45/45、`embed` 30/30。`launcher` 在整组连跑时一次在“切换项目”的等待上超时（116 项检查全部通过后），单独重跑 121/121 通过，判为加载抖动；没有改动断言。

### `sandbox/runtime.tsx`（1819 行）的拆分（已实施 1–4，第 5 步暂缓）

它是画板 / 幻灯片 / 动效运行时的一个 IIFE，顶部持有 `current`、`drag`、`resize`、`review`、`pointers` 等可变状态，事件监听、DOM 查询和消息处理都在同一作用域。不能按“一个函数一个文件”拆；按“纯函数 → 有注入的渲染 → 有注入的行为”三步走：

| 步 | 新模块 | 内容 | 风险 |
|---|---|---|---|
| 1 | `runtime/geometry.ts` | `rectOf`、`outSet` / `moveSets` / `placeSets` / `alignSets` / `distributeSets`、`marqueeHits`、`box`、`handleSpots` / `spotAt` 等不写共享状态的几何与 `StyleSet` 计算；只接收参数 | 低；纯计算，可用现有 `fast` / `motion` e2e 覆盖 |
| 2 | `runtime/overlay.ts` | `drawPins`、`drawBoxes`、`linkBadge`、`drawPointers`；把 `current` / 指针列表作为参数传入，模块不持有副本 | 中低；DOM 字符串生成必须逐字不变，`pointer` / `review` e2e 覆盖 |
| 3 | `runtime/text.ts` | `textUnder`、`beginText`、`commitText`、`editableTids`；`post` 与选中状态由调用方注入 | 中；文本编辑的焦点与撤销时序，`tweak_text` / `docs` e2e 覆盖 |
| 4 | `runtime/export.ts` | `exportPng`、`snapshot`、`exportError`；挂载点与 `current` 作为参数 | 中低；`export_image` e2e 覆盖 |
| 5（可选，**评估后暂缓**） | `runtime/messages.ts` | `onMessage` 的路由；只有在各 handler 已按第 1–4 步拆出、以注入方式接线后才做 | 高；消息顺序与未识别消息的忽略行为，`e2e` / `slides` / `motion` 全跑 |

规则：共享状态只留在 IIFE 一处，不建第二个副本；事件监听与初始化顺序保持在入口；每步都跑 `pnpm --filter @dc/sandbox build` 与对应套件。第 5 步可以不做，前四步已能把文件降到约 1200 行。

**已实施 1a（纯类型）**：`runtime/types.ts` 收 `MoveEntry` / `Handle` / `Drag` / `Resize`，运行时只 import type；`runtime.tsx` 1819 → 1765 行。typecheck/build/e2e `e2e` 47/47、`slides` 25/25、`motion` 72/72 通过。**已实施 1b**：`runtime/geometry.ts`（180 行）收 `rectOf`、`outSet`、`moveSets` / `placeSets` / `alignSets` / `distributeSets`、`marqueeHits`、`box`、`handleSpots`、`spotAt`；模块不持有状态，`GeometryCtx` 的 `source` / `mount` / `instances` / `isLocked` / `entryOf` 由 runtime 的适配对象显式传入，`entryOf` 留在 runtime。`runtime.tsx` 1765 → **1616 行**。验证：typecheck / test / knip / depcheck / sandbox build、`no-circular` 64 条 / 0 error、`e2e` 47/47、`slides` 25/25、`motion` 72/72、`fast_motion` 7/7、`canvas_scale` 20/20。

**已实施 2（overlay）**：`runtime/overlay.ts`（194 行）收 `drawPins`、`linkBadge`、`drawBoxes`、`drawPointers` 与 `BLUE` / `AMBER` / 光标与滑行常量，字符串构造逐字照搬；`drawBoxes` 读的状态由 `OverlayCtx` 显式传入（`mode` / `editing` / `hover` / `externalHover` / `selected` / `selection` / `reviewOn` / `pins` / `reviewUnit` / `marquee` / `indicator` / `dragActive` / `groupDragActive` / `resize`，以及 `instances` / `resizable` / `linkTarget` / `isLocked`），唯一写回是 `setSpots` 与 `overlay` 元素；`drawPointers` 的指针表、层与节点缓存由运行时传入，模块不缓存任何状态。入口每帧仍只调 `drawBoxes(overlayCtx)` 与 `drawPointers(...)`，初始化顺序与 `pointerLayer` 在 `overlay` 之下的层叠不变。`runtime.tsx` 1616 → **1531 行**。验证：typecheck / test / knip / depcheck / sandbox build、`no-circular` 64 条 / 0 error、`e2e` 47/47、`slides` 25/25、`motion` 72/72、`pointer` 38/38、`review` 32/32。

**已实施 3（text）**：`runtime/text.ts`（87 行）收 `editableTids`、`textUnder`、`beginText`、`commitText`；编辑会话（`current.editing`、编辑前的 `innerText`）和提交后的重绘 / 待处理消息仍留在 runtime，由 `TextCtx` 显式传入（`source` / `editing` / `original` 的读写、`commit`、`refresh`、`flushPending`），模块不持有状态。焦点、`contentEditable`、选区范围、blur 监听和 `post` 的 `text` / `noedit` 分支与顺序逐字不变。`runtime.tsx` 1531 → **1491 行**。验证：typecheck / test / knip / depcheck / sandbox build、`no-circular` 64 条 / 0 error、`e2e` 47/47、`slides` 25/25、`motion` 72/72、`tweak_text` 22/22、`docs` 65/65。

**已实施 4（export）**：`runtime/export.ts`（68 行）收 `exportError`、`exportPng`、`snapshot`；`mount`、元素查找、导出时临时清空的选中项与 overlay 由 `ExportCtx` 显式传入，模块不持有状态。错误文案、`pixelRatio` / `skipFonts` / `cacheBust`、等待单帧的时机、`exported` / `snapshotted` 消息与尺寸计算逐字不变。`runtime.tsx` 1491 → **1454 行**。验证：typecheck / test / knip / depcheck / sandbox build、`no-circular` 64 条 / 0 error、`e2e` 47/47、`slides` 25/25、`motion` 72/72、`export_image` 9/9、`image_crop` 15/15。

**第 5 步（messages）评估后暂缓**：`onMessage` 约 110 行，且每个分支都很薄；搬出去要把 `current`、`render` / `showTime` / `inspect`、`geometry`、`textCtx`、`exportCtx`、`beginText`、`showSteps` 等几乎整个 runtime 作为 context 传入，同时触碰消息协议、同步顺序与 iframe 生命周期（编辑期间的 `current.pending` 只留最后一个 `render`、提交后在 `text` 消息之后同一调用栈重放、`ready` 的先后、父窗口来源与未知 `dc` 的静默忽略）。风险与收益不匹配，本轮不做。若以后要做，先建旧/新转录对照 harness：同一伪造状态、同一消息序列，比较全部 `post` 数组、`render` / `showTime` / `inspect` 调用与关键状态快照；再跑 `e2e`、`slides`、`motion`、`pointer`、`review`、`tweak_text`、`export_image`、`image_crop`、`fast_motion`、`canvas_scale`，逐项相等才合并。

**并发、锁与回滚**：运行时没有服务端那种跨进程锁，风险在同一个窗口里的手势与消息交错。拆出的模块只能通过调用方传入的同一个 context（`current`、进行中的 drag/resize、`review`、指针表）读写，不得各自缓存；`pointerdown` / `pointermove` / `pointerup` 仍只在入口注册一次，模块只提供处理函数；`onMessage` 的分支顺序与“未知消息忽略”的行为不变。每一步一个 commit，`git revert` 即回到上一步；回滚后重跑 `pnpm --filter @dc/sandbox build` 与 `e2e` / `slides` / `motion`。第 2 步起另跑 `pointer` 与 `review`，第 3 步起加 `tweak_text`，第 4 步加 `export_image`。

### `docs/DocEditor.tsx`（874 行）的拆分（已实施 1–5）

文件由“工具栏控件 + 图片节点视图 + `/` 菜单 + 文本工具 + 主组件”组成，彼此通过 `Editor` 与少量 store 读取连接：

| 步 | 新模块 | 内容 | 风险 |
|---|---|---|---|
| 1 | `docs/docEditing.ts` | `blockRange`、`sliceMarkdown`、`revealInEditor`、`fence`、`imageSrc`；纯 ProseMirror / 字符串函数（`docText.ts` 已被评论偏移模块占用） | 低 |
| 2 | `docs/FormatControls.tsx` | `OpenLink`、`TextColorPicker` 两个工具栏控件；DOM 与 i18n key 不变 | 低 |
| 3 | `docs/imageNode.tsx` | `pickImage`、`ProjectImage`、`imageNodeView`、`EditorWithImageControls`；上传与图片地址仍经现有 `upload` / `imageSrc` | 中；ProseMirror 节点视图注册顺序与 `.docfig` DOM，`docs` / `gif` e2e |
| 4 | `docs/SlashMenu.tsx` | `BlockKey` / `SlashItem` / `SlashAt`、`SlashMenu`、`SPARKS`、`matches` 与 `choose` 的纯部分；`choose` 的插入动作由主组件回调传入 | 中；`/` 菜单键盘与插入结果，`docs` e2e |
| 5（可选） | `docs/useDocTab.ts` | 主组件里的 tab 状态、保存、选中同步收成一个 hook | 中低；只在需要时做 |

优先级：1、2 可先做，3、4 需要 docs e2e 详细回归；每一步一个 commit，DOM / 类名 / 文案不变。

**已实施第 1–2 步**：`docs/docEditing.ts`（83 行，五个纯函数）与 `docs/FormatControls.tsx`（94 行，`OpenLink` / `TextColorPicker`）。`DocEditor.tsx` 874 → **721 行**；每步一个 commit，typecheck / test / knip / depcheck、`no-circular` 64 条 / 0 error、`docs` 65/65 均通过。

**已实施第 3 步**：`docs/imageNode.tsx`（219 行，`pickImage` / `ProjectImage` / `imageNodeView` / `EditorWithImageControls`，另带它们的 `putPictures`）；`DocEditor.tsx` 721 → **520 行**。node name、注册顺序、`.docfig` DOM 与类名不变；`no-circular` 64 条 / 0 error，`docs` 65/65、`gif` 31/31、`image_crop` 15/15 通过。

**已实施第 4 步**：`docs/SlashMenu.tsx`（101 行，`BlockKey` / `SlashItem` / `SLASH` / `SlashAt` / `SlashMenu` / `SPARKS` / `Spark`、`matches`、`choose` 与打开页面选择器的 `linkPicker`）；`DocEditor.tsx` 520 → **432 行**。键盘处理与 `updateSlash`（读取光标坐标与本地状态）仍在组件里；菜单 DOM、插入顺序与 i18n 不变；`no-circular` 64 条 / 0 error，`docs` 65/65、`embed` 30/30。**已实施第 5 步**：`docs/useDocTab.ts`（71 行，`useDocSave` 的标签页状态/保存 + `loadTab` 的载入与选区恢复）；`DocEditor.tsx` 432 → **394 行**（起始 874，减少约 55%）。保存时机（450ms 防抖、失焦、卸载）、脏标记与切换标签页时的选区恢复不变；`no-circular` 64 条 / 0 error，`docs` 65/65、`versions` 61/61 通过。DocEditor 五步拆分完成。




## 15. 第 6 批结果

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(server): move samples and the project list into store/samples` | `seedSamples`、`renameSamples`、`.groups.json` 的读写、`listProjects` 及 `groupsWrite` 单例收进 `store/samples.ts`；`store.ts` 只 re-export | +184 / −173 |
| `refactor(server): move design-system assets into store/dsAssets` | `lookDescription`、`lookReadme`、`listAssets`、`removeAsset` 收进 `store/dsAssets.ts` | +62 / −47 |
| `refactor(editor): one short date-time formatter for comments and the journal` | `format.ts` 增 `fmtShortDateTime`，替换文档评论与日志行两处相同的 `{month, day, hour, minute}` 格式 | +9 / −2 |
| `refactor(e2e): use the shared reader where a suite redefined it` | 4 个套件改为 `common.read_text`；2 个 `src()` 改用同一读取函数 | 6 文件 +8 / −6 |
| `docs: describe the server store modules in CLAUDE.md` | `CLAUDE.md` 写明 `store.ts` 门面与五个子模块、`entryRel`/`entryType` 的新位置 | +2 / −2 |

`store.ts` 从 427 行降到 **378 行**（`samples.ts` 179、`dsAssets.ts` 59）。

**为什么 `regenTokensCss` 没进 `dsAssets.ts`**：它调用 `readOne` / `writeAtomic`，这两个函数仍与 `withLock` / `ownWrites` / 版本快照同属读写核心。把它们搬出会要么形成 `store.ts ↔ store/dsAssets.ts` 环，要么必须先拆 `files.ts`（本轮明确不做）。因此生成 tokens.css / README 附录的两个函数留在 `store.ts`，等读写核心单独确认后再搬。

验证（`DC_E2E_OFFSET=6417`）：

- samples：typecheck/test/knip/depcheck 通过，`no-circular` 65 条 / 0 error（无新环），`folders` 58/58、`launcher` 121/121；
- dsAssets：同上，`no-circular` 65 / 0，`ds` 41/41、`archive` 28/28、`folders` 58/58、`launcher` 121/121；
- 小项：`block_bar` 13/13、`dash` 34/34、`ds` 41/41、`docs` 65/65、`expand` 34/34、`tweak_text` 22/22。

## 16. 第 7 批：`create.ts` 的前置阻塞与 `files.ts` 方案

### 为什么 `create.ts` 这次没有拆

`writeTemplateFiles` / `createProject` / `createProjectIn`（连同 `STARTER` 表）依赖：

- `writeAtomic`，用于写 starter 的每个文件；
- `readOne`，经设计系统 starter 的 `regenTokensCss` / `regenGuide` 读取 tokens 与 README。

这两个函数仍定义在 `store.ts`。若 `store/create.ts` import `./store`，而 `store.ts` 又 `export * from './store/create'`，就会形成新环，违反“子模块不 import store.ts / `no-circular` 不得有新环”。把 `readOne` / `writeAtomic` 先搬出去正是 `store/files.ts` 的读写核心，而本轮约定 `files.ts` 只写方案、不动代码。

两个可选顺序：

| 选项 | 做法 | 风险 |
|---|---|---|
| A（推荐） | 先做下面的 `files.ts` 第 1 步（`versionOf` / `readOne` / `writeAtomic` + `history.ts` 改 import），再做 `create.ts`；两步各自一个 commit | 低–中；读写核心逐字移动，锁与 `ownWrites` 不动 |
| B | 若必须先出 `create.ts`，只把 `versionOf` / `readOne` / `writeAtomic` 先移到 `store/write.ts`（不是完整 `files.ts`），同时 `history.ts` 改为从 `state.ts` / `paths.ts` import | 同上，但提前触碰并发核心，需要明确同意 |

在得到选择前，`store.ts` 的 create 部分未动。

**已实施：第 1 步（写组）**（选项 A 的第一步，`refactor(server): move the atomic file write into store/write`）。`versionOf` / `readOne` / `writeAtomic` 移到 `store/write.ts`；`history.ts` 改为从 `state.ts` / `paths.ts` import、不再 import `store.ts`；`ownWrites` / `withLock` 仍只在 `state.ts`；`store.ts` 由 378 行降到 353 行，并 re-export，调用方零改动。验证：typecheck / test / knip / depcheck 通过；`no-circular` 从 65 条降到 **64 条**（`history ↔ store` 那条环消失，无新环）；e2e `versions` 61/61、`files` 13/13、`folders` 58/58、`archive` 28/28、`agent_project` 40/40、`chat_panel` 89/89。

**已实施：create.ts（第 4 步）**（`refactor(server): move new-project starters into store/create`）。`Starter` / `STARTER` / `writeTemplateFiles` / `createProject` / `createProjectIn` 移到 `store/create.ts`（192 行）；同时 `regenTokensCss` / `regenGuide` 从 `store.ts` 移到 `store/dsAssets.ts`（它们只需要已搬走的 `readOne` / `writeAtomic`），这是 create 不产生环的前提。`store.ts` 353 → **115 行**，只剩读组、资产读写、文件列表与 `removeFile`，并 re-export 全部子模块。验证：typecheck / test / knip / depcheck 通过；`no-circular` 仍 **64 条 / 0 error**（475 模块，无新环）；e2e `templates` 29/29（含 `zz-tpl-bad` / `zz-tpl-mismatch` 失败回滚）、`nested` 25/25、`folders` 58/58、`archive` 28/28、`launcher` 121/121。

### `store/files.ts` 方案（只方案，不动代码）

**切口**

| 组 | 函数 | 依赖 |
|---|---|---|
| 写 | `versionOf`、`writeAtomic`、`writeAsset` | `keepReplaced`（`history.ts`）、`ownWrites` / `notifyProjectWritten`（`state.ts`）、`safeRel` / `assetRel`（`paths.ts`） |
| 读 | `readOne`、`readProject`、`readFolder`、`readAsset`、`readEntry` | `versionOf`、`kindOf` / `walk`、`projectDir` |
| 列表 / 删除 | `listProjectEntries`、`removeFile` | `readOne`、`inNestedProject`、`ownWrites` |
| 设计系统生成 | `regenTokensCss`、`regenGuide` | 上表的读写函数；搬完后从 `store.ts` 移到 `store/dsAssets.ts` |

**并发与锁**

- `ownWrites`、`withLock` 必须继续只在 `store/state.ts` 声明一次；`writeAtomic` 只使用它们，不复制。
- `history.ts` 的 `keepReplaced` 与它自己的 `chains` 仍留在原文件，且是唯一副本；`history.ts` 改为从 `state.ts` / `paths.ts` import（现在它从 `./store` import，这也消掉报告 §3.6 里 `history ↔ store` 的一条环）。
- `writeAtomic` 的临时文件名仍用 `pid` + 随机后缀，先写临时文件、后 `rename`，`ownWrites.set` 在 `rename` 前、`notifyProjectWritten` 在 `rename` 后，顺序不变。
- 任何模块不得自行维护第二份 `ownWrites` / 锁链；路由继续通过 `withLock` 包住写。

**迁移顺序（每步一个 commit）**

1. `store/write.ts`：`versionOf`、`writeAtomic`、`writeAsset`；`history.ts` 改 import；`store.ts` re-export。验证 `typecheck` / `test` / `knip` / `depcheck` / `no-circular`（应仍 65 条或更少），e2e `versions`、`files`、`export_image`、`chat_panel`、`agent_project`。
2. `store/files.ts`：读与列表 / 删除函数；`store.ts` re-export。验证 `files`、`archive`、`git`、`versions`、`export`。
3. `regenTokensCss` / `regenGuide` 从 `store.ts` 移到 `store/dsAssets.ts`（此时它们只依赖 write/files + paths/state）。验证 `ds`、`archive`、`templates`。
4. `store/create.ts`：`Starter`、`STARTER`、`writeTemplateFiles`、`createProject`、`createProjectIn`。验证 `templates`（含失败回滚的 `zz-tpl-bad` / `zz-tpl-mismatch`）、`nested`、`folders`、`launcher`、`archive`。

**验证与回滚**

- 每步：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`，临时 `no-circular` 配置确认无新环；再跑上表 e2e。
- 失败回滚路径已有覆盖：`e2e/templates.py` 用坏模板 `zz-tpl-bad` 与类型不匹配 `zz-tpl-mismatch` 检查“不留下半个项目”；拆 `create.ts` 时必须保持该套件通过。
- 单 commit `git revert` 即回到上一步；不夹带行为修改或重命名公共导出。


### `files.ts` 的读组 / 列表 / 删除：分步清单与进度

`store.ts` 现在只剩这些；按三刀搬进 `store/files.ts`，每刀一个 commit、`store.ts` re-export、调用方零改动：

| 刀 | 搬什么 | 依赖 | 每刀验证 |
|---|---|---|---|
| 1 | `readProject`、`readFolder`、`mapLimit` | `versionOf`（write）、`kindOf` / `walk` / `showPath` / `HttpError`（paths）、`projectDir` / `linkedDir` / `isGone`（state） | typecheck / test / knip / depcheck / `no-circular`；e2e `files`、`archive`、`git`、`versions`、`export_image` |
| 2 | `writeAsset`、`readAsset`、`readEntry` | `assetRel` / `entryRel` / `HttpError`（paths）、`projectDir`（state）；`listProjectEntries` 里的读取仍在第 3 刀 | 同上，加 `image_crop`、`image_gen` |
| 3 | `listProjectEntries`、`removeFile` | `ownWrites` / `notifyProjectWritten`（state）、`safeRel`（paths）、fs | 同上，加 `files`、`archive`、`git`、`versions`、`chat_panel` |

- **并发 / 锁**：三刀都不新增状态；`removeFile` 继续用 `state.ts` 的 `ownWrites` 与 `notifyProjectWritten`，不复制。

**已实施：第 1 刀（读组）**（`refactor(server): move project reads into store/files`）。`readProject` / `readFolder` / `mapLimit` 移到 `store/files.ts`（46 行）；`store.ts` 115 → 79 行，re-export，调用方零改动。验证：typecheck / test / knip / depcheck 通过；`no-circular` 仍 64 条 / 0 error（476 模块，无新环）；e2e `files` 13/13、`archive` 28/28、`git` 43/43、`versions` 61/61、`export_image` 9/9。第 2、3 刀未动。

**已实施：第 2 刀（资产组）**（`refactor(server): move asset reads and writes into store/files`）。`writeAsset` / `readAsset` / `readEntry` 移到 `store/files.ts`；`store.ts` 79 → 54 行，re-export，调用方零改动。验证：typecheck / test / knip / depcheck 通过；`no-circular` 仍 64 条 / 0 error（476 模块，无新环）；e2e `files` 13/13、`archive` 28/28、`git` 43/43、`versions` 61/61、`export_image` 9/9、`image_crop` 15/15、`image_gen` 26/26。第 3 刀未动。

**已实施：第 3 刀（列表/删除）**（`refactor(server): move the file list and removal into store/files`）。`listProjectEntries` / `removeFile` 移到 `store/files.ts`；`removeFile` 仍用 `state.ts` 的 `ownWrites` / `notifyProjectWritten`，无新状态。`store.ts` 54 → **11 行**，只剩 re-export。验证：typecheck / test / knip / depcheck 通过；`no-circular` **64 条 / 0 error**（476 模块，无新环）；e2e `files` 13/13、`archive` 28/28、`git` 43/43、`versions` 61/61、`folders` 58/58、`chat_panel` 89/89。三刀完成。

- **回滚**：每刀单 commit，`git revert` 即回到上一刀；任何一步 `no-circular` 新增环立即回滚。
- 三刀后 `store.ts` 只剩 re-export；`store.ts` 文件本身保留（调用方都从 `./store` 导入）。

## 17. 第 7 批结果

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(server): one folder-name rule for projects` | `isProjectName` 改用 core 的 `FOLDER_NAME_RE`，不再复制正则 | +2 / −1 |
| `refactor(e2e): use the shared project reader in two suites` | `files` / `layers` 的 `read` 改用 `common.read_project` | 2 文件各 1 行 |
| `refactor(e2e): one screenshot helper for the suites that write both places` | `e2e/common.py` 增 `capture(pg, path, shots, shots_name)`；`folders` / `git` / `folder_groups` / `nested` 的本地 `shot` 改用它 | 5 文件 +16 / −8 |
| `docs(design): add the files.ts plan and the create.ts dependency note` | §16 记录 create 的阻塞、两个可选顺序与 files 的切口 / 锁 / 迁移 / 验证 / 回滚 | +53 |

`store/create.ts` 未拆：三个函数（连同 `STARTER`）依赖 `writeAtomic` 与 `regenTokensCss` 所需的 `readOne`，二者仍在 `store.ts`；直接搬会形成 `store.ts ↔ store/create.ts` 环。先把 `readOne` / `writeAtomic` 搬出去正是 `files.ts`，本轮按约定只写方案。选项与推荐见 §16。

验证：

- `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 全部通过；
- `no-circular`：65 warning / 0 error（473 模块，无新环）；
- e2e：`files` 13/13、`layers` 38/38、`folders` 58/58、`git` 43/43、`folder_groups` 67/67、`nested` 25/25；
- 本机宿主一度 `EMFILE`（其他线程的 watcher 占满 inotify），dev server 起不来；用 `CHOKIDAR_USEPOLLING=true` 重跑后全部通过，未改断言。


## 18. 第 8 批结果与整体进度

### 第 8 批（已实施）

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(e2e): one JSON request helper for the suites that spoke to the API` | `common.api_at(base, path, …)`；`conversation` / `archive` / `chat_interject` 用 `partial(api_at, BASE)` 取代各自的 `api` | +18 / −13 |
| `refactor(e2e): one server-start helper for the suites that launch it themselves` | `common.start_server(projects, **env)` 收 Popen、READY 握手与 stdout 排水；`import_board` / `import_here` / `side_resize` / `linked_page` 改用它 | +29 / −48 |
| `docs(design): point server store references at their modules` | `files-pane` / `project-kinds` / `kind-registry` / `design-system-guide` / `performance` 里服务端 `store.ts` 的引用改到 `store/{files,paths,create,dsAssets}.ts` | +10 / −10 |
| `refactor(editor): use core's page kind in Send To` | `SendTo` 的本地 `Target` 联合类型改用 core 的 `PageKind` | +4 / −5 |

验证：

- `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` **64 条 / 0 error**（476 模块，无新环）。
- e2e：`archive` 28/28、`conversation` 14/14、`chat_interject` 24/24；`import_board` 25/25、`import_here` 49/49、`side_resize` 85/85；`cross_kind_pages` 45/45、`slide_to_motion` 26/26。
- `linked_page` 7/9 后在 `recs()[0]` 抛错：该步要把关联页面画成 PNG，走服务端 Chrome 的 `pageExport`；本机 Chrome 仍是 “No usable sandbox”（与 `check_snapshots` 同因），不是 `start_server` 造成的——同 helper 的另外三套全过。

### 整体进度（2026-12-07 起）

已完成：

1. 第 1–4 批：跨包 DTO、小工具、`IssueList` / `RunFiles`、e2e `common.py`（66 套）、`listenDrag`、`editParsed`、帧消息公共分支、三处简单环、`panel/` 目录归位。
2. 第 5 批：`PROJECT_KINDS` 单一来源、日期格式化、`ProjectNameField`、面板路径文档。
3. 第 6 批：`store/samples.ts`、`store/dsAssets.ts`、e2e 读取/截图小项、`CLAUDE.md` 同步。
4. 第 7 批：`isProjectName` 单一规则、e2e 读取器/截图、`files.ts` 与 `runtime.tsx` 方案。
5. 第 8 批及 store 拆分：`store/write.ts`、`store/create.ts`、`store/files.ts` 三刀；`store.ts` **1201 → 11 行**；`no-circular` 66 → 64；`state.ts` 的单例静态检查保留。
6. 大文件拆分：`docs/DocEditor.tsx` **874 → 394 行**（5 个模块）；`sandbox/runtime.tsx` **1819 → 1454 行**（types / geometry / overlay / text / export 五个模块，messages 评估后暂缓）。

剩余 / 不做：

- `sandbox/runtime.tsx` 的 `messages` 路由：评估后暂缓（§14 第 5 步），消息协议 / 顺序 / iframe 生命周期风险与收益不匹配。
- i18n 英文值重复、CSS 重复选择器、`new Date().toISOString()` 薄封装：有意不做。
- 六种类型的 App 外壳、编辑器 store 切片：中风险，未做（见 §19）。
- e2e 里剩余的特殊启动块（`attach` / `chat_panel` / `run_feed` / `chat_copy` 等带 fake-claude 环境）与只写 SHOTS 的 `shot`：收益小，暂不做。

### 下一阶段建议（中风险，按顺序）

| 顺序 | 项 | 理由与风险 |
|---|---|---|
| 1 | `runtime.tsx` 第 1 步：`runtime/geometry.ts` | 只搬纯几何与 `StyleSet` 计算，风险最低、收益最大；`fast` / `motion` / `slides` 覆盖 |
| 2 | `DocEditor` 第 1–2 步：`docEditing.ts`、`FormatControls.tsx` | 纯函数与两个工具栏控件，`docs` e2e 覆盖；为后面图片/斜杠菜单拆分铺路 |
| 3 | `runtime.tsx` 第 2 步：`runtime/overlay.ts` | 指针/框线绘制，需 `pointer` / `review` e2e，DOM 字符串必须逐字不变 |
| 4 | 六种类型 App 外壳抽取 | 与 `cross-kind-consistency.md` 的面板计划重叠，需要六种截图；收益大但风险中 |
| 5 | 编辑器 `store.ts` 切片（`store-slices.md`） | 状态管理层面的改动，需单独设计与回归，放最后 |

## 19. 阶段总结（2026-12-07）

### 规模变化

| 文件 | 月初 | 现在 | 变化 | 新模块 |
|---|---|---|---|---|
| `apps/server/src/store.ts` | 1201 | **11** | −1190（−99%） | `store/{state,paths,refs,samples,dsAssets,write,create,files}.ts` |
| `apps/editor/src/components/docs/DocEditor.tsx` | 874 | **394** | −480（−55%） | `docs/{docEditing,FormatControls,imageNode,SlashMenu,useDocTab}` |
| `packages/sandbox/src/runtime.tsx` | 1819 | **1454** | −365（−20%） | `runtime/{types,geometry,overlay,text,export}.ts` |

仓库卫生：`pnpm knip` 始终无输出；`pnpm depcheck` 始终 0 违规（模块 451 → 488，依赖 1849 → 2020）；`pnpm typecheck`、`pnpm test` 每批通过。循环依赖 **66 → 64 条 warning、0 error**：消掉了 `looks.data ↔ looks`、`export/pptx ↔ pptxTheme` / `pptxNormalize`、`sandbox/motion ↔ motionExport`、`server/history ↔ store` 四条简单的环；新增模块没有带进新环。三个大文件的入口都保留原路径，调用方与公共导出未变。

### 已完成项与验证覆盖

每批都跑了 `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`；碰 `packages/sandbox` 的另跑 `pnpm --filter @dc/sandbox build`；每次服务端或沙箱拆分都手工跑 `no-circular`。下表只列该批另跑的 e2e。

| 批次 | 内容 | 另跑的 e2e |
|---|---|---|
| 1 | 跨包 DTO 收进 core、`rawUrl` / `fmtSize` / `within`、`IssueList` / `RunFiles` | `slides`、`motion`、`run_feed`、`chat_panel`、`ds`、`dash`、`docs` |
| 2 | `e2e/common.py`（66 套）、`listenDrag`、`editParsed` | `e2e`、`slides`、`docs`、`files`、`run_feed`、`fast_motion`、`dash`、`ds` |
| 3 | 帧消息公共分支、三条简单环 | `e2e`、`slides`、`ds`、`pptx_edit` |
| 4 | `panel/` 归位（layers / theme / panes / props） | `e2e`、`slides`、`ds`、`docs`、`fast_motion` |
| 5 | `PROJECT_KINDS`、日期格式化、`ProjectNameField`、面板路径文档 | `templates`、`palette`、`versions`、`slide_to_motion`、`cross_kind_pages`、`embed` |
| 6 | `store/samples.ts`、`store/dsAssets.ts`、e2e 读取/截图小项 | `folders`、`launcher`、`ds`、`archive`、`block_bar`、`dash`、`docs`、`expand`、`tweak_text` |
| 7 | `store/write.ts`、`store/create.ts`、`store/files.ts`、e2e 小项 | `versions`、`files`、`folders`、`archive`、`agent_project`、`chat_panel`、`templates`、`nested`、`launcher`、`git`、`export_image`、`image_crop`、`image_gen`、`layers`、`folder_groups` |
| 8 | `store/files.ts` 三刀、e2e `api_at` / `start_server`、`PageKind` | `files`、`archive`、`git`、`versions`、`folders`、`chat_panel`、`conversation`、`chat_interject`、`import_board`、`import_here`、`side_resize`、`cross_kind_pages`、`slide_to_motion` |
| 大文件 1 | `DocEditor.tsx` 五步 | `docs`、`gif`、`image_crop`、`embed`、`versions` |
| 大文件 2 | `runtime.tsx` types / geometry / overlay / text / export | `e2e`、`slides`、`motion`（每步）；另 `fast_motion`、`canvas_scale`、`pointer`、`review`、`tweak_text`、`docs`、`export_image`、`image_crop` |
| 收尾 | `editTag` 共用、转换路由的 `copyAsset` 共用 | core 55 文件 759 测试；`cross_kind_pages` 45/45、`slide_to_motion` 26/26 |

沙箱 overlay 一步另用 scratch harness 对 12 种覆盖状态比较拆分前后的 `drawBoxes` 输出，逐字相同（未提交测试）。

环境备注（与改动无关）：本机 Chrome 报 “No usable sandbox”，`check_snapshots` 与 `linked_page` 的 PNG 步骤无法在本机通过；其他套件均通过。宿主 inotify 紧张时需 `CHOKIDAR_USEPOLLING=true`。

### 明确没做及理由

| 项 | 理由 |
|---|---|
| `runtime/messages.ts`（第 5 步） | 只省约 110 行，却触碰消息协议、`pending` 重放顺序与 iframe 生命周期；方案见 §14“评估后暂缓” |
| 六种类型 App 外壳抽取 | DOM 顺序与类名需要六种逐项截图，且与 `cross-kind-consistency.md` 的面板计划重叠；中风险 |
| 编辑器 `store.ts` 切片 | 状态管理层面的改动，需单独设计与时序回归；中风险 |
| i18n 英文值合并、CSS 重复选择器合并 | 分别是有意的翻译上下文与有意的层叠优先级 |
| `new Date().toISOString()` 薄封装、剩余语义不同的日期格式 | 抽象只增加间接层 |
| 生成 / 半生成文件（`looks.data.ts`、`pptxChart.ts`、`import/svg/convert.ts`） | 由脚本生成或对保真度极敏感 |
| 大爆炸重写、换状态管理 / 构建工具、全仓格式化、升依赖 | 超出“零行为变化”的整理范围 |
| `GitState` 两份类型 | 线上类型与服务端内部类型是两层，合并会逼服务端造不用的字段 |
| 六种类型的列表行 / 删除 / 面板 / 快捷键 | 内容决定差异，已有 `cross-kind-consistency.md` 的分期 |
| e2e 剩余特殊启动块与只写 SHOTS 的 `shot` | 收益小，且会动到各套件的特定环境语义 |

### 下一阶段建议（中风险，只方案，不动代码）

1. **编辑器 store 切片**（`store-slices.md` 的延续，优先级最高）：把 `apps/editor/src/store.ts` 按“项目/文件、选择与编辑、请求与对话、UI 面板”切为子 store，`store.ts` 只做组合与 re-export。先画清 `editEngine.ts` 与 `store.ts` 的模块加载顺序（两者互相 import，不能在模块初始化时读 `useStore`），再按切片逐个迁移；每片一个 commit，验证 `chat_panel`、`pointer`、`review`、`follow_up`、`fast`、`versions`，并检查 `no-circular` 不新增环。
2. **六种类型 App 外壳**：抽出 `ChatPane + 请求栏 + RightPanel + JournalPopover + ContextMenu` 的公共外壳，DOM 顺序与类名逐字不变。前置是把各 kind 的 `KIND_*` 表补齐，先在 `.design/cross-kind-consistency.md` 里定哪一层共用；验证六种各自的套件并附六种 × 明暗 × 中英截图（这是唯一必须有截图的整理项）。
3. **剩余的重复小项**（可选，各自独立 commit）：`convertPage` 第二处带存在性检查的复制（语义与 `copyAsset` 不同，不能直接替换）、`versions.scanPaths` 与 `files.listProjectEntries`（跳过规则不同）、`ThemeTab` / `DocTheme` 的同一个更新 badge、`DocsApp` / `BlockBar` 的 transaction 监听。每项先确认语义相同，再按对应套件验证。
4. **更大的未拆文件**：`import/svg/convert.ts`、`core/pptxChart.ts`、`core/pptx.ts`、`canvas/Board.tsx`、`panel/LayerTree.tsx` 等需要单独的设计说明（生成/保真或 UI 交互密集），不建议在无明确收益时动。

## 20. 第 9 批（收尾整理）与剩余大件方案

### 第 9 批（已实施）

| Commit | 内容 | 规模 |
|---|---|---|
| `refactor(editor): share the design-system update badge` | `panel/theme/DsUpdateBadge.tsx`（16 行）收主题标签与文档主题 `<summary>` 下同一个 `.badge`（`data-ds-updates`、`panel.theme.systemsUpdate`）；两处 DOM 与文案不变 | +16 / −10 |
| `refactor(editor): share the doc transaction subscription` | `docs/useDocTransaction.ts`（19 行）收工具栏与块工具条相同的 tiptap `transaction` 重渲染监听；各自保留 `force` 状态与 hook/effect 顺序，监听仍每次渲染注册、清理时移除 | +19 / −18 |
| `refactor(core): share the start-tag edit applier` | `applyTagEdits` 与 `editTag` 同住 `core/tagEdit.ts`，页面转换与 deck→motion 共用；从尾部应用编辑的顺序不变 | +10 / −15 |

验证：typecheck / test / knip / depcheck；`no-circular` 必须保持 **0 error**；e2e `ds`、`doc_theme`、`docs`、`block_bar`、`cross_kind_pages`、`slide_to_motion`。

### 确认后保留的重复（语义不同，不合并）

| 候选 | 结论 |
|---|---|
| `convertPage` 第二处带存在性检查的复制 | 与 `copyAsset` 只共享“读文件 + 缺文件”这一步：这里遇到已存在的目标文件是**跳过并记入 `copied`**，没有则写入；缺文件记入 `missing` 字符串数组，而 `copyAsset` 写 `{ code: 'missingAsset', detail }` 笔记并覆盖目标。还有资产路径白名单与 `uploads/` 文件夹分支。抽成一个带 `skipExisting` 和回调的 helper 会把路由的报告契约藏进参数，收益小于风险，**保留原样** |
| `versions.scanPaths` vs `files.listProjectEntries` | 跳过规则不同：版本跳过 `renders/` 与嵌套子项目，文件面板两者都列出；结果也不同（相对路径列表 vs 带 size/mtime 的条目）。相同的只是 `readdir` 递归骨架，**保留原样** |
| `RunFeed` / `Transcript` 的插入消息列表 | 与各自 `Entry` 上下文绑定，之前已判断保留；第 1 批只共用了文件 chips |

### 六种类型 App 外壳（方案）

现状：`Canvas`（在 `App.tsx`）、`SlidesApp`、`MotionApp`、`DocsApp`、`DsApp`、`DashApp` 各自在顶层接 `ChatPane` / `TopBar` / 左列表 / 舞台 / 请求栏或 `AskClaude` / `RightPanel` / `JournalPopover` / `ContextMenu`，顺序与条件（`present`、`panelOpen`、`chatOpen`、`loaded`）各写一遍。

| 步 | 内容 | 风险 | 验证 | 预计 diff |
|---|---|---|---|---|
| **1（已实施）** | 只抽“固定覆盖层”`KindOverlays.tsx`：`KindChat` / `KindPanel` / `KindContext` / `KindJournal` 四个无 DOM 包装，`when` 保留每个 kind 的条件；六个 shell 在**原位置**调用，DOM 顺序、类名、过渡、z-index、减少动效行为不变 | 低–中：CSS grid 选择器依赖兄弟顺序；包装组件不产生 DOM | 六种各自核心套件 `e2e` + 六种 × 明暗 × 英文截图 | +20 / −8（六壳合计 +0% 量级） |
| **2（已实施）** | `TopBar.tsx` 增 `KindTopBar`：`title` 改为数据 `{value, label, hint, onRename}`，kind 动作仍走 `children`；搜索 / 面板切换 / 同步 / “更多”菜单仍由 `TopBar` 画 | 中：顶层类名与浮动栏定位；`TopBar` 的 DOM 与按钮顺序未动 | 六种核心 e2e + 六种 × 明暗 × 英文截图 | +21 / −18（六壳合计 −18，净 +3，<1%） |
| **3（已实施）** | `KindRequest.tsx`：`useKindRequest`（正在跑的 Claude Code turn、无 CLI、插话）、`KindRequestOptions`（指向 / 引用 / ImageGen 行）、`KindRequestSetup`；`PromptBar` 与 `AskClaude` 共用，target、提示与发送仍各自持有 | 中：请求栏 DOM 顺序；`RequestBar` 未改 | `chat_panel`、`fast`、`follow_up`、`chat_interject`、`side_resize` | +54 / −32（净 +22） |
| 4 | 不再追求统一 grid：文档、设计系统、看板的左列结构本来不同，只共用上面的块 | — | — | 0 |

每一步都按六壳总行数检查：任何一步使六壳合计增长超过 10% 就停，不合入。验证必须附六种 × 明暗 × 中英截图（这是唯一需要截图的整理项），并跑六种套件 + `baseline`；回滚按步，单 commit 即回到上一层。

**第 1 步已实施**：`KindOverlays.tsx` 收 `KindChat` / `KindPanel` / `KindContext` / `KindJournal`，各自渲染原来的 `ChatPane` / `RightPanel` / `ContextMenu` / `JournalPopover`，`when` 为假时返回 `null`（原先 `{cond && <X/>}` 的效果相同）；`App.tsx`、`SlidesApp`、`MotionApp`、`DocsApp`、`DsApp`、`DashApp` 在原 JSX 位置替换，顺序与条件逐字保留，JSX 层不新增 DOM。

**第 2 步已实施**：`KindTopBar` 把标题收成数据（`value` / `label` / `hint` / `onRename`，内部仍渲染同一个 `ProjectTitle`），kind 自己的动作继续作为 `children`；`TopBar` 本身的位置、类名、搜索 / 面板 / 同步 / “更多”按钮顺序与 aria 均未改。六个入口（`CanvasTopBar`、`SlidesTopBar`、`MotionApp`、`DsApp`、`DocsApp`、`DashApp`）改用 `KindTopBar`，文档与看板各自的本地 `Title` 函数随之删除。六壳合计 1856 → 1838 行，`TopBar.tsx` +21，净 +3。

**第 3 步已实施**：`KindRequest.tsx` 收走 `PromptBar` 与 `AskClaude` 两处相同的接线——正在运行的 Claude Code turn（stop / 插话）、`claudeCli === false` 时的设置按钮、选项行（`ContextChip`、引用、ImageGen）；各 kind 的 target、placeholder、`onSend`、`context` 与快捷行为仍留在原组件。`RequestBar` 未改，选项行仍是同一组元素同一顺序，按钮类名与 aria 不变。`PromptBar` 153 → 136 行，`AskClaude` 55 → 40 行，新模块 54 行，净 **+22**。

验证：typecheck / test / knip / depcheck 通过（519 模块，0 违规，`no-circular` 0 error）；e2e `chat_panel` 89/89、`fast` 6/6、`follow_up` 15/15、`chat_interject` 24/24、`side_resize` 85/85；六种 × 明暗 × 英文的默认与会话栏打开两种状态在 `origin/main` 与本分支各录一次，24 对全部 **0 像素差异**。

验证：typecheck / test / knip / depcheck 通过（518 模块，0 违规，`no-circular` 0 error）；六种核心 e2e 全绿（`e2e` 47、`docs` 65、`slides` 25、`motion` 72、`ds` 41、`dash` 34）；六种 × 明暗 × 英文截图在 `origin/main` 与本分支各录一次，12 对全部 **0 像素差异**。

### `packages/import/src/sources/svg/convert.ts`（1454 行）

按转换阶段切，先拆无状态的样式/绘制层：

| 步 | 新模块 | 内容 | 风险 |
|---|---|---|---|
| 1 | `sources/svg/style.ts` | `decls`、`selectorMatches`、`styleRules`、`styleOf`、`parseColor` / `withOpacity`（约 180 行） | 低：纯 CSS 匹配与继承 |
| 2 | `sources/svg/paint.ts` | 渐变 / 图案 / 裁剪 / 蒙版 / 滤镜的 CSS 映射（约 300 行） | 中低：跨元素引用与 `url(#id)` |
| 3 | `sources/svg/shapes.ts` | 基本形状 / 路径 / 文本 / 图片 → `XElement`（约 450 行） | 中：坐标与 transform 拍平 |
| 4 | `convert.ts` 只留遍历、预算 `maxElements`、报告 | 编排 | 低 |

验证：`packages/import/test/svg.test.ts`、`pnpm e2e import_board`、`import_here`；对固定 SVG 语料导出前后 `XElement` JSON 逐字比较。回滚：每步单 commit。

### `packages/core/src/pptxChart.ts`（1336 行）

按图表族切，保持纯函数：

| 步 | 新模块 | 内容 | 风险 |
|---|---|---|---|
| 1 | `pptxChartFormat.ts` | 数字格式、日期、`autoScale` / `niceStep`（约 180 行） | 低：纯数值 |
| 2 | `pptxChartDraw.ts` | `Drawing`、角标、坐标轴、标签、趋势线与多项式拟合（约 400 行） | 中：Office 的布局细节 |
| 3 | `pptxChartClassic.ts` | 柱 / 线 / 面积 / 饼 / 雷达 / 曲面（约 350 行） | 中：保真度 |
| 4 | `pptxChartCx.ts` | Office 2016 `cx:` 图表族（约 350 行）；`drawChart` 只做分派 | 中 |

验证：core 单测、`pnpm e2e pptx`、`pptx_edit`、`scripts/pptx-fidelity` 的 smoke 输出与截图对比；每一步对同一语料比较 SVG 字符串。回滚：每步单 commit。

### `apps/editor/src/components/canvas/Board.tsx`（788 行）

| 步 | 新模块 | 内容 | 风险 | 验证 e2e | 预计 diff |
|---|---|---|---|---|---|
| **1（已实施）** | `canvas/boardRead.ts`（38 行） | 纯常量 / 计算：`EMPTY`、`SNAP` / `snap`、`MIN_SIDE` / `MAX_SIDE`、`Corner` / `Edge` / `EDGES`、`esc`、`boardImports(state, source)`、`exportTargets(canvas, page, selection)` | **低**：无 iframe、无消息、无命中 / 拖动 | `e2e`、`slides`、`motion`、`pointer`、`canvas_scale` | +38 / −23（总 +15，+1.9%） |
| **2（已实施）** | `canvas/boardFrames.ts`（80 行） | `readyFrames` 就绪表、`ready` / 清理的登记（`markReady` / `unmarkReady` / `frameReady`），`MOUNT_BATCH` 队列与监听集合（`mountNow` / `pumpBoards` / `requestBoard` / `ensureBoard` / `isBoardLive` / `listenBoard`） | **中**：iframe 挂载批处理与就绪时序；集合只有一份，代码逐字搬移 | `e2e`、`slides`、`motion`、`pointer`、`canvas_scale` | +80 / −62（总 821，对 788 为 +4.2%） |
| **3（已实施）** | `canvas/boardExport.tsx`（186 行） | `exports` / `snapshots` 回调表与 `settleExport` / `settleSnapshot`、`exportPng` / `snapshotBoard` / `canvasPdfHtml` / `exportCanvasPdf` / `copyPng` / `savePng` / `exportBoard` / `canvasExportItems` / `pickBoard`；`Board.tsx` 继续 re-export 原公开名 | 中：消息往返、20s 超时、Chrome PDF；函数体与错误文案逐字搬移 | `e2e`、`export_image`、`image_crop`、`slides`、`motion` | +186 / −158（总 849，对 788 为 +7.7%） |
| **4（已实施）** | `canvas/boardView.tsx`（543 行） | `BoardView` 组件本体及 resize / drag / 消息接线；`Board.tsx` 只剩 9 行入口与 re-export | 高：命中、拖动、消息顺序；组件体逐字搬移 | `e2e`、`slides`、`motion`、`pointer`、`canvas_scale`、`element_move` | +543 / −536（总 856，对 788 为 +8.6%） |

每步总行数增长不得超过 10%；超过则不做并回退。`Board.tsx` 只保留 re-export 与入口所需的组合。

**第 1 步已实施**：`boardRead.ts` 收纯常量与两个只读函数；`Board.tsx` 的 `imports` selector 改为 `boardImports(s, source)`，`canvasExportItems` 的 “本页画板 / 目标画板” 计算改为 `exportTargets(canvasOf(s), s.page, s.selection)`，两处逐字保持原公式。`Board.tsx` 788 → **765 行**，总 803（+1.9%，在 10% 内）。

验证：typecheck / test / knip / depcheck 通过（514 模块，0 违规，`no-circular` 0 error）；e2e `e2e` 47/47、`slides` 25/25、`motion` 72/72、`pointer` 38/38、`canvas_scale` 20/20。另试 `export_menu`：菜单项 21 项全过，随后“一键 PDF”等待下载超时——本机 Chrome 仍是 “No usable sandbox”，该步走服务端 Chrome，与本次纯计算改动无关；按环境限制不纳入。

**第 2 步已实施**：`boardFrames.ts` 逐字收走 iframe 挂载批处理与监听集合（`MOUNT_BATCH`、`mountNow` / `pumpBoards` / `requestBoard` / `ensureBoard` / `isBoardLive` / `listenBoard`）、就绪表 `readyFrames` 与 `frameReady`，以及 ready / 清理的登记 `markReady` / `unmarkReady`；`BoardView` 的 `ready` 分支、frame 注册 effect 的清理与 `pickBoard` 的等待只改为调用这些函数，调用顺序、`setReady` 位置与 20s 轮询逐字不变。`exports` / `snapshots` 回调表留给第 3 步。`Board.tsx` 765 → **703 行**，总 821（对原 788 为 +4.2%，在 10% 内）。

验证：typecheck / test / knip / depcheck 通过（515 模块，0 违规，`no-circular` 0 error）；e2e `e2e` 47/47、`slides` 25/25、`motion` 72/72、`pointer` 38/38、`canvas_scale` 20/20。

**第 3 步已实施**：`boardExport.tsx` 收走 `exports` / `snapshots` 回调表与全部导出 / 快照函数；消息处理改调 `settleExport` / `settleSnapshot`（同为 get → 调用 → delete），消息格式、20s 超时、`canvas.export.timeout` / `failed` 文案、失败即删除的行为逐字不变。`Board.tsx` 仍从 `./boardExport` re-export `canvasExportItems` / `copyPng` / `exportPng` / `pickBoard` / `savePng`，`views.ts`、`Overlays.tsx`、`Bars.tsx` 的 import 路径不变。`Board.tsx` 703 → **545 行**，四份画板文件共 849 行（对原 788 为 +7.7%，在 10% 内）。

验证：typecheck / test / knip / depcheck 通过（516 模块，0 违规，`no-circular` 0 error）；e2e `e2e` 47/47、`export_image` 9/9、`image_crop` 15/15、`slides` 25/25、`motion` 72/72。

**第 4 步已实施**：`BoardView` 组件体逐字移入 `boardView.tsx`（imports 与函数体不变）；`Board.tsx` 成为 9 行入口，只 re-export `BoardView` 与五个导出函数，`Canvas.tsx`、`views.ts`、`Overlays.tsx`、`Bars.tsx` 的 import 路径不变。resize / drag、DOM 结构、类名、iframe 顺序、消息接线与 effect 清理均未改。

验证：typecheck / test / knip / depcheck 通过（517 模块，0 违规，`no-circular` 0 error）；e2e `e2e` 47/47、`slides` 25/25、`motion` 72/72、`pointer` 38/38、`canvas_scale` 20/20、`element_move` 39/39。

**Board 最终结构**：`Board.tsx` 9（入口）＋ `boardView.tsx` 543 ＋ `boardExport.tsx` 186 ＋ `boardFrames.ts` 80 ＋ `boardRead.ts` 38 = **856 行**，对原 788 为 **+8.6%**（四步均在 10% 守卫内）。

### `apps/editor/src/components/panel/layers/LayerTree.tsx`（770 行）

| 步 | 新模块 | 内容 | 风险 | 验证 e2e | 预计 diff |
|---|---|---|---|---|---|
| **1（已实施）** | `layers/names.ts`（85 行） | 纯命名表与函数：`ROLE_KEY` / `roleName`、`itemName`、`itemIcon`、`layerIcon`、`firstLine`；`LayerTree.tsx` 继续 re-export `roleName` / `itemName`，`LockNotice.tsx` 的 import 不变 | **极低**：纯字符串 / i18n key，不碰 DOM、选择、展开、拖拽 | `layers`、`e2e`、`multi_select`、`element_move` | +85 / −67 |
| **2（已实施）** | `layers/rows.tsx`（134 行）收 `Flag` / `Switches` / `Marks` / `Switch` / `RowProps` / `LayerRow`，以及 `TreeActions` context 与默认值；DOM、类名与事件处理逐字不变 | 中低：context 的默认值与 `Switch` 的点击语义 | `layers`、`e2e`、`multi_select`、`slides`、`motion` | +138 / −124 |
| **3a（已实施）** | `layers/treeState.ts`（91 行）收 `useTreeSelection(ctx, selectedKeys)`：展开集合 / `toggle` / `expand`、tick 集合与 `setMarked`、`anchor` / `box` ref、`keep`、`selectKeys`、Shift/⌘ `mark`、selectedKeys 订阅 effect；`TreeCtx` 注入 `getSelection` / `selectionOf` / `keyOf` / `select` | 中：范围语义与订阅 effect；拖拽未动 | `layers`、`e2e`、`multi_select`、`element_move` | +91 / −52 |
| **3b（已实施）** | `layers/treeDrag.ts`（332 行）收 `useTreeDrag(ctx, tree, sel)`：`drag` ref 与 pointermove/up/cancel、Escape、blur 监听，`rowOrder` / `paintDrop` / `moveTag` / `clearDragVisuals`，`docCache` / `docOf` / `lockedAt` / `dragSource` / `startDrag` / `resolveDrop` / `containerOf` / `moveDrag` / `finishDrag` / `cancelDrag` / `endDrag` / `applyDrop`，以及选择跟随展开与 `scrollIntoView`；`DragCtx` 注入 store 读取与 `editElement` / `newUndoGroup` / `moveRowsToBoard` / `selectElement` | **高**：拖拽时序、drop 位置、选择跟随；监听顺序、4px 阈值、600ms 悬停展开、`justDragged`、`docCache` 逐字保留 | `layers`、`e2e`、`multi_select`、`element_move`、`pointer`、`slides`、`motion` | +332 / −267 |
| **4（已实施）** | `layers/containers.tsx`（261 行）收 `useTreeState` 组合与两个 ctx 适配、`setAttrSwitch`、`ElementRows` / `BoardRow` / `LayersBox` / `CanvasLayers` / `ElementLayers`；`LayerTree.tsx` 只留入口与 `ElementLayers` re-export | 中：DOM 顺序与多选条位置 | `layers`、`slides`、`motion`、`e2e`、`multi_select` | +261 / −251 |

**第 1 步已实施**：`layers/names.ts` 收 `ROLE_KEY` / `roleName` / `itemName` / `itemIcon` / `layerIcon` / `firstLine`；`LayerTree.tsx` 改为 import 并保留 `export { itemName, roleName }`（`LockNotice` 的路径不变），行内的 `iconOf` 与 `ITEM_ICON[...] ?? 'Note'` 改为 `layerIcon` / `itemIcon`，输出与之前逐字相同。`LayerTree.tsx` 770 → **703 行**。

验证：typecheck / test / knip / depcheck 通过（509 模块，0 违规，`no-circular` 仍 0 error）；e2e `layers` 38/38、`e2e` 47/47、`element_move` 39/39。`multi_select` 在 main 上即坏：`e2e/multi_select.py:84` 的 `src(path)` 无默认值，而 `style_of` / `count_src` 以 `src()` 调用，首个样式检查就抛 `TypeError: src() missing 1 required positional argument`；本分支未改该文件，已另报，需单独修一行默认值后重跑。

**第 2 步已实施**：`layers/rows.tsx`（134 行）收行组件和两个上下文；`LayerTree.tsx` 从 703 降到 **583 行**，仍负责构造行、持有树状态和提供 `Marks` / `TreeActions` 的值。`Switch` 的 disabled / aria / 点击顺序、`LayerRow` 的类名拼接、样式与事件、以及两个 context 的默认值都逐字照搬。

验证：typecheck / test / knip / depcheck 通过（510 模块，0 违规，`no-circular` 0 error）；rebase 到含 #626/#627 的 main 后 e2e `layers` 38/38、`e2e` 47/47、`slides` 25/25、`motion` 72/72、`multi_select` 26/26。

**第 3a 步已实施**：`layers/treeState.ts`（91 行）收 `useTreeSelection(ctx, selectedKeys)`；`LayerTree.tsx` 仍持选择器 `selectedKeys` 并把字符串传入，hook 内保留同一个 effect 与依赖，tick 只在多于一行时生效。`TreeCtx` 注入 `getSelection` / `selectionOf` / `keyOf` / `select`（后者仍是 `setSelection` + 清 `editingNote`）。行拖拽 refs、监听与 drop 计算原样留在 `LayerTree.tsx`；选择跟随的展开 / 滚动也在原处，只把 `setOpen` 改成 hook 提供的 `tree.expand`。`LayerTree.tsx` 583 → **543 行**。

验证：typecheck / test / knip / depcheck 通过（511 模块，0 违规，`no-circular` 0 error）；e2e `layers` 38/38、`e2e` 47/47、`multi_select` 26/26、`element_move` 39/39。

**第 3b 步已实施**：`layers/treeDrag.ts`（332 行）收 `useTreeDrag(ctx, tree, sel)`；`treeDrag` 紧跟 `useTreeSelection` 调用，因此 `useRef` / `useEffect` 的注册顺序与拆分前一致。所有窗口监听仍按 pointermove / pointerup / pointercancel / keydown（capture）/ blur 的顺序添加、按顺序移除；4px 阈值、600ms 悬停展开、1/3–2/3 的 drop 位置、Alt 复制、跨画板排序、`justDragged` 的 click 抑制、`docCache` 每次 drag 清空都逐字未改。`DragCtx` 注入 `display` / `canvas` / `parse` / `toast` / `selectionOf` / `keyOf` / `getSelection` / `selectElement` / `editElement` / `newUndoGroup` / `moveRows`；同步路径上读取“最新状态”与原来捕获后调用等价。`LayerTree.tsx` 543 → **276 行**。

验证：typecheck / test / knip / depcheck 通过（512 模块，0 违规，`no-circular` 0 error）；e2e `layers` 38/38、`e2e` 47/47、`multi_select` 26/26、`element_move` 39/39、`pointer` 38/38、`slides` 25/25、`motion` 72/72。

**第 4 步已实施**：`layers/containers.tsx`（261 行）收 `useTreeState` 的组合与 `treeCtx` / `dragCtx` 适配、`setAttrSwitch`、`Above`、`ElementRows` / `BoardRow` / `LayersBox` / `CanvasLayers` / `ElementLayers`。`LayerTree.tsx` 只留入口（按下 `kind` 选 `CanvasLayers` 或 `ElementLayers`）并 re-export `itemName` / `roleName` / `ElementLayers`，`LockNotice` 与 `MotionPanel` 的 import 路径不变。DOM 顺序、类名、多选条、空状态与滚动全部原样。

**LayerTree 最终结构（770 → 928 行，入口 25）**

| 文件 | 行数 | 内容 |
|---|---|---|
| `LayerTree.tsx` | 25 | 入口、`ElementLayers` re-export |
| `containers.tsx` | 261 | `useTreeState` 组合、ctx 适配、行容器与选择框 |
| `treeDrag.ts` | 332 | 行拖拽、drop、选择跟随 |
| `rows.tsx` | 134 | 行组件与两个 context |
| `treeState.ts` | 91 | 展开 / tick / 范围选择 |
| `names.ts` | 85 | 纯命名表与函数 |

验证：typecheck / test / knip / depcheck 通过（513 模块，0 违规，`no-circular` 0 error）；e2e `layers` 38/38、`slides` 25/25、`motion` 72/72、`e2e` 47/47、`multi_select` 26/26。

### 整体剩余与下一阶段

- 大文件：`import/svg/convert.ts`、`core/pptxChart.ts`、`canvas/Board.tsx`、`panel/layers/LayerTree.tsx`（本 § 有方案）；`core/pptx.ts`、`export/pptxDom.ts`、`server/commands.ts`、`core/motion.ts` 等仍待单独设计。
- 六种 App 外壳：分四步，只有覆盖层那步算低风险；需要截图矩阵。
- 有意不做：i18n key / CSS 选择器合并（另有线程）、`GitState` 双层类型、`nowIso` 薄封装、e2e 特殊启动块、生成 / 半生成文件。
- 当前循环依赖为 **0 error**（`no-circular` 已改为 error）；任何进一步拆分都必须保持 0。
