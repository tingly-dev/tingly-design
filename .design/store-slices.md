# 编辑器的状态：把一个大 store 按"谁用它"分成几片

状态：**已实施**（下一阶段五步全部完成：UI 面板、类型舞台状态、项目/文件与事件、选择与编辑、请求/对话余项；`store.ts` 已归位为 `store/index.ts` 门面）。图见 [store-slices.pencil.md](./store-slices.pencil.md)；类型登记的做法见 [kind-registry.md](./kind-registry.md)，这份是它留下的最后一块。

## 1. 问题

`apps/editor/src/store.ts` 约 750 行，一个 zustand store（`useStore`）装着 46 个字段，73 个文件在读它。它同时是：

- 项目本身：打开的项目、文件内容、草稿、改动记录、撤销栈、与服务端的连接；
- 画布舞台：选中、工具、缩放、当前页、右栏、图层悬停……；
- 请求栏和对话：快速 AI 的进度、Claude Code 的运行、历史对话、栏的位置和折叠、对话列的页签；
- 个别类型自己的状态：幻灯片的当前一页和放映、动效的当前画幅和场景；
- 外壳：提示条、AI 设置对话框、改动记录浮层。

另外，`openProject` 里一边加载项目、一边订阅服务端事件，文件事件和 Claude Code 的运行事件在同一个 `set` 里更新；编辑引擎（`edit`、撤销、重做、排队写回）也在同一个文件。

后果：

- 读代码时分不清一个字段属于谁。要改请求栏，得在 750 行里找散落的几段；
- 新加一种类型，要把它的状态塞进这个共用的 `State`，又没有地方说"这是动效的"；
- 类型和初始值各写一处，字段一多就容易漏改。

## 2. 先量一下：哪些字段是谁在用

我按字段统计了各目录里读它的文件数（`components/<目录>`；"shared"是 `components/` 根目录下各类型共用的部件，"src"是 `apps/editor/src` 根下的模块）：

| 一组字段 | 个数 | 谁在读 | 结论 |
|---|---|---|---|
| 请求栏和对话：`fast`、`delegates`、`lastRun`、`runHidden`、`feeds`、`barCollapsed`、`barMode`、`historyOpen`、`turns`、`chatTab`、`chatNote`、`conversation`、`freshNext` | 13 | shared 29 个、src 8 个，各类型目录合计只有 3 个 | **几乎只被共用部件用，边界最干净** |
| 画布舞台：`selection`、`tool`、`mode`、`pane`、`panelTab`、`inspect`、`counts`、`layerHover`、`page`、`focused`、`editingNote`、`menu`、`view`、`viewport`、`jqDraft` | 15 | canvas 27、src 17、shared 12、panel 8，另外 slides 6、motion 4、docs 4、dash 3 | **各类型都在用**：幻灯片和动效共用画布的选中和舞台模型 |
| 项目与编辑：`project`、`kind`、`loaded`、`files`、`drafts`、`journal`、`connected`、`assetRev`、`undo`、`redo`、`health`、`runtimeErrors` | 12 | 到处都有 | 这是核心，留在原处 |
| 幻灯片：`slide`、`present` | 2 | slides 只有 10 个文件，其余几乎没有 | 属于类型自己的 |
| 动效：`motionView` | 1 | motion 3、panel 2 | 同上 |
| 外壳：`toasts`、`aiSettingsOpen`、`journalOpen` | 3 | shared 4 个，另有零散几处 | 小，留着 |

两个事实决定了做法：

1. 请求栏和对话这一组，和任何一种类型都没有耦合；它是最大、也最容易单独成片的一块。
2. 画布舞台这一组**不能**当成"画布专属"拆走：幻灯片、动效、文档和看板都在读它。把它挪进画布目录，等于让其他类型反过来依赖画布。

## 3. 考虑过的方案

**A. 维持现状。** 不动。代价是上面的后果会随每种新类型继续累积。

**B. 切片，仍是一个 store（推荐）。** 用 zustand 的 slices 写法：每一片是一个文件，导出自己的"字段类型 + 初始值 + 动作"，`store.ts` 把它们拼成同一个 `useStore`。

- 读写的方式不变：`useStore((s) => s.turns)`、`useStore.setState(...)` 全都照旧，**73 个调用方一行都不用改**；
- 一次 `set` 能同时改几片的字段，所以"打开项目时一次重置"和"一个事件同时更新文件和运行记录"仍是原子的；
- 每一片的字段和动作在一个文件里，类型自己的状态有了落脚处。

**C. 拆成几个独立的 store（`useAgent`、`useCanvas`……）。** 最彻底，能让一片的变化不触发别片的重渲染。但：

- 73 个读 `useStore` 的文件里，请求栏那一组约 37 个要改；
- 打开项目、服务端事件里"同时更新几片"的地方变成多次 `set`，中间会被渲染出一个不一致的瞬间（比如文件已更新、运行记录还没有）；
- 收益（少量重渲染）目前没有任何性能问题要解，不值得换这个代价。

**D. 把类型自己的状态各自放进类型目录，用单独的 store。** 只有幻灯片和动效三个字段，开一个 store 过重，用 B 的切片放进各自目录即可。

## 4. 决定和原因

走 **B**，不碰消费方，只搬定义。原因：

- 风险最低：纯搬家，每一步都能用现有的 e2e 验证；
- 回头路最短：如果将来真的需要隔离重渲染，在切片的基础上再拆成独立 store 是机械的；
- 符合已有的做法：类型登记已经是"每层一张表"，状态也是"每一块一个文件"，同一个思路。

不动画布舞台那一组（原因见 §2 第 2 条），也不动 `files`、`undo` 等核心字段。

## 5. 分步

仍然走方案 B：每一片只搬“字段类型 + 初始值 + 能独立成篇的纯补丁”，`store.ts` 把它们拼成同一个 `useStore`，73 个调用方的读写一行不改。切片不 import `store.ts`；需要 `get` / `set` / `toast` / `edit` 的动作由 `store.ts` 以显式 context 注入，避免 `store.ts ⇄ 切片` 的模块初始化环。

已完成的底座：请求栏与对话字段在 `store/agent.ts`（字段 + 初始值 + `delegateEventPatch` / `endTurnPatch`），编辑与保存队列在 `editEngine.ts`，批注在 `store/review.ts`。

下一阶段五步：

| 步 | 搬什么 | 依赖方向 | 风险 | 验证 e2e | 预计 diff |
|---|---|---|---|---|---|
| **1（已实施）** | `store/ui.ts`：`aiSettingsOpen`、`journalOpen`、`shortcutsOpen`、`searchOpen`、`send`、`versionsOpen` 六个面板 / 对话框字段，`UiState` 与 `uiInitial()`；`State` 继承它，`store.ts` 展开初始值。打开项目时的重置仍留在原处，时机不变 | `store.ts` → `store/ui.ts`；切片不 import 任何模块 | **低**：纯类型 / 初始值，不碰编辑、保存、请求时序 | `chat_panel`、`search`、`versions`、`cross_kind_pages`；另按清单跑 `pointer`、`review`、`follow_up`、`fast` | +31 / −15 |
| **2（已实施）** | `components/slides/state.ts` 收 `slide`、`layout`、`present` 与 `Present` 类型（41 行）；`components/motion/state.ts` 收 `motionView` 与 `MotionView`（25 行）；字段类型、初始值由切片给出，`openProject` 的重置仍逐字留在原处 | `store.ts` → 两个 kind 的 state 文件；kind state 不 import store，只声明类型与初始值 | 低–中：重置与 `openProject` 的先后不能变 | `slides`、`present`、`motion`、`slide_to_motion`、`versions` | +66 / −32 |
| **3（拆成 3a/3b/3c）** | 项目 / 文件与事件：3a `openProject`、3b `onEvent` 与订阅、3c `assetRev` 与其余资源状态（均已实施）。`ProjectCtx` 注入 `get` / `set` / `update` / `toast` / 选择器 / 事件依赖，切片只 import `@dc/core` 与 `../api` | `store.ts` → `store/project.ts` → core / api；切片不 import 任何会回到 store 的模块 | 中–高：加载、订阅、重置与事件合并都在这里 | 3a `launcher`、`files`、`versions`、`chat_panel`、`pointer`、`fast`；3b/3c 见下表 | +72 / −24（3a） |
| **4（已实施）** | `store/selection.ts`（103 行）收 `Sel` / `Selection` / `sameSel` / `selKey` / `MoveDrag` / `Tool`、`SelectionState` / `selectionInitial()`（`selection` / `selected` / `tool` / `mode` / `inspect` / `lastScale`）与 `watchSelection(ctx)`；编辑引擎已在 `editEngine.ts`，不再动 | `store.ts` → `store/selection.ts`；切片只 import core 的 `Mode` / `Inspect`，get / set / subscribe 由 `SelectionCtx` 注入 | 中：选择时序、多选主成员与图层树同步；订阅触发次数不变 | `e2e`、`slides`、`motion`、`layers`、`fast_motion`、`canvas_scale`、`review` | +103 / −86 |
| **5（已实施）** | `store/request.ts`（138 行）收 `recordChange` / `forgetChange` / `dismissFollowUp` / `setBarCollapsed` 的实现、fast 结束并入轮次的 `watchFast`、`undoDelegate`、`toggleChat` / `openPane` / `togglePane` 与 `watchPanes`；`store.ts` 归位为 `store/index.ts`，只做组合与 re-export | `store/index.ts` → `store/request.ts` → core / `turnsCore` / `panes` / `local` / `i18n` / `api`；`endTurn`、`edit`、`deleteFile`、`fastTurn`、`get` / `set` / `subscribe` 由 `RequestCtx` 注入 | 中：请求栏折叠、follow-up、轮次与撤销的时序；订阅登记顺序不变 | `chat_panel`、`follow_up`、`fast`、`delegate`、`chat_interject`、`side_resize`、`versions` | +138 / −97 |

每一步一个小 PR，行为不变；验证是 typecheck、test、knip、depcheck、`no-circular`（不新增环，当前 64 条 / 0 error），再跑该行的 e2e。任何选择 / 保存 / 请求异常立即回退该步。

### 第 1 步已实施

`apps/editor/src/store/ui.ts`（31 行）收六个面板 / 对话框字段的 `UiState` 与 `uiInitial()`；`State` 改为 `extends AgentState, ReviewState, UiState`，初始值用 `...uiInitial()` 拼入，`openProject` 里的重置仍逐字留在原处（`send: null` 在加载前，`shortcutsOpen` / `searchOpen` / `versionsOpen` 在加载后），所以时机不变。`store.ts` 592 → **577 行**。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` 64 条 / 0 error（489 模块，无新环）；e2e `chat_panel` 89/89、`pointer` 38/38、`review` 32/32、`follow_up` 15/15、`fast` 6/6、`versions` 61/61、`search` 27/27、`cross_kind_pages` 45/45。

### 第 2 步已实施

`apps/editor/src/components/slides/state.ts`（41 行）收 `Present` 类型与 `SlidesState` / `slidesInitial()`（`slide` / `layout` / `present`）；`components/motion/state.ts`（25 行）收 `MotionView` 与 `MotionState` / `motionInitial()`（`motionView`）。`State` 继承两个切片并展开初始值；`openProject` 里的 `slide: null, layout: null, present: null, motionView: null` 与加载后设置 `slide` / `layout` 的代码逐字未动，重置时机不变。`store.ts` 577 → **545 行**。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` 64 条 / 0 error（491 模块，无新环）；e2e `slides` 25/25、`present` 47/47、`motion` 72/72、`slide_to_motion` 26/26、`versions` 61/61。

### 第 3 步（项目 / 文件与事件）拆成三个子步

| 子步 | 搬什么 | 依赖注入 | 风险 | 验证 e2e | 预计 diff |
|---|---|---|---|---|---|
| **3a（已实施）** | `openProject`：地址回写、清空舞台、files / journal / conversation / transcript 加载、kind 与 pane、deck 的起始 slide、事件订阅、转换提示 | `ProjectCtx`：`get` / `set` / `update` / `toast` / `slideIds` / `deckOf` / `onEvent` / `agentReset` / `remarks` / `clearPointers` / `initialPane` / `initialChatOpen` | 中：两次 `set` 的字段与顺序、加载前后的重置时机 | `launcher`、`files`、`versions`、`chat_panel`、`pointer`、`fast` | +72 / −24 |
| **3b（已实施）** | `store/events.ts` 收 `handleEvent(e, ctx)` 与 `EventState` / `EventDelegate` / `EventCtx`：`file` / `delete` / `assets` / `entries` / `pointer` / `journal` / `delegate` 分支；`endTurn` / `setFastDone` / `creditedRun` / `delegateEventPatch` 仍由门面注入，`#610` 的 `emitAssetsChanged` / `emitDataChanged` 原样保留 | `EventCtx`：`get` / `set` / `update` / `toast` / `delegatePatch` / `endTurn` / `setFastDone` / `creditedRun` / `pointChange` / `showPointer` / `emitAssetsChanged` / `emitDataChanged` / `bumpAssetRev`；切片只 import core / api / i18n | 高：文件事件与运行事件的合并、`before` / `after` 记账、完成 toast 与轮次结束 | `pointer`、`files`、`chat_panel`、`chat_interject`、`follow_up`、`fast`、`delegate`、`versions` | +103 / −73 |
| **3c（已实施）** | `store/assets.ts`（28 行）收 `assetRev` 字段与初始值、`assetTimer`、`bumpAssetRev(ctx)`；`onEvent` 仍留在门面，调用时传入 `assetsCtx`（`bump` 做 `set` 加一） | `store.ts` → `store/assets.ts`；切片不 import 任何模块 | 低：只影响帧重绘的计数节流 | `files`、`image_gen`、`pointer`、`versions`、`chat_panel` | +28 / −16 |

**3a 已实施**：`store/project.ts`（72 行）收 `openProjectIn(name, ctx)`；`store.ts` 的 `openProject` 变成一行门面，`ProjectCtx` 的适配对象就放在原位置。第一次 `set`（加载前的整体重置）与第二次 `set`（加载后的 kind / pane / slide）字段、顺序、`get()` 读取与 `stopEvents` 的先后都逐一保留。一开始直接 import `agentReset` / `readRemarks` / `clearPointers` / `initialPane` / `initialChatOpen` 时，`no-circular` 从 64 升到 **69**（`project.ts` 经这些模块回到 `store.ts` 的 5 条新环）；改为把这些依赖全部放进 `ProjectCtx` 后回到 **64 条 / 0 error**。3b / 3c 同样必须注入依赖，不得 import 会回到 store 的模块。`store.ts` 545 → **521 行**。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` 64 条 / 0 error（492 模块，无新环）；e2e `launcher` 121/121、`files` 13/13、`versions` 61/61、`chat_panel` 89/89、`pointer` 38/38、`fast` 6/6。

**3c 已实施**：`store/assets.ts`（28 行）收 `AssetsState` / `assetsInitial()`（`assetRev`）、`assetTimer` 与 `bumpAssetRev(ctx)`；防抖仍是 150ms，`onEvent` 仍在门面，两处调用改为 `bumpAssetRev(assetsCtx)`，`bump` 回调只做原来的 `set((s) => ({ assetRev: s.assetRev + 1 }))`。重置时机不变（打开项目不清 `assetRev`，与之前一致）。`store.ts` 521 → **517 行**。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；rebase 到含 #610（循环依赖线程）的 main 后 `no-circular` 从 64 降到 **2 条 / 0 error**（503 模块；只剩已知的 `editEngine ↔ store` 两条，本切片没有新增环）；e2e `files` 13/13、`image_gen` 26/26、`pointer` 38/38、`versions` 61/61、`chat_panel` 89/89。

**3b 已实施**：`store/events.ts`（103 行）收 `handleEvent(e, ctx)`；`store.ts` 在原位置保留 `eventCtx` 适配对象与一行的 `onEvent`，`project.ts` 的订阅仍拿同一个 `onEvent`。分支顺序、`before` / `after` 记账、完成后的 `endTurn` / `turnOfDelegate`、`setFastDone` 与 toast 条件、`creditedRun` 都逐字保留；`#610` 已换成的 `emitAssetsChanged()` / `emitDataChanged()` 继续通过 `EventCtx` 调用，没有恢复动态 import。`EventState` / `EventDelegate` 是结构性类型，State 直接满足，没有复制运行时状态。`store.ts` 517 → **475 行**。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` **2 条 / 0 error**（504 模块，仍只有 `editEngine ↔ store`，本切片无新增）；e2e `pointer` 38/38、`files` 13/13、`chat_panel` 89/89、`chat_interject` 24/24、`follow_up` 15/15、`fast` 6/6、`delegate` 3/3（real，启动本线程端口的 dev server 后跑通真实 `claude`）、`versions` 61/61。

**第 4 步已实施**：`store/selection.ts`（103 行）收选择相关的类型、`SelectionState` / `selectionInitial()` 与 `watchSelection(ctx)`；`store.ts` 保留同名类型与 `sameSel` / `selKey` 的 re-export，73 个调用方的 import 路径不变。`SelectionCtx` 注入 `get` / `set` / `subscribe`，订阅的包装只转发 zustand 的 `(s, prev)`，因此触发次数与原来相同；空选择清空集合、单选收敛成集合的两条规则逐字照搬。`editEngine` 未动。`store.ts` 475 → **401 行**。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` **2 条 / 0 error**（505 模块，仍只有 `editEngine ↔ store`，无新增）；e2e `e2e` 47/47、`slides` 25/25、`motion` 72/72、`layers` 38/38、`fast_motion` 7/7、`canvas_scale` 20/20、`review` 32/32。

**第 5 步已实施**：`store/request.ts`（138 行）收 `recordChange` / `forgetChange` / `dismissFollowUp` / `setBarCollapsed` 的实现、fast 并入轮次的 `watchFast`、`undoDelegate`、`toggleChat` / `openPane` / `togglePane` 与 `watchPanes`；`RequestCtx` 注入 `get` / `set` / `update` / `subscribe`、`fastTurn`、`endTurn`、`deleteFile`、`edit`。`endTurn` / `setFastDone` / `creditedRun` 仍在门面，供事件切片注入；fast、pane/chat、selection 三个订阅的登记顺序与回调内容不变。随后 `apps/editor/src/store.ts` 用 `git mv` 归位为 **`apps/editor/src/store/index.ts`**，所有相对 import 改到新位置，`./store` / `../store` 的解析目标不变。`store/index.ts` 364 行，作为唯一门面。

验证：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 通过；`no-circular` **2 条 / 0 error**（506 模块，仍只有 `editEngine ↔ store`，无新增）；e2e `chat_panel` 89/89、`follow_up` 15/15、`fast` 6/6、`delegate` 3/3（real，启动本线程端口的 dev server 后跑通真实 `claude`）、`chat_interject` 24/24、`side_resize` 85/85、`versions` 61/61。引用 `store.ts` 的说明同步到 `CLAUDE.md`、`multi-select.md`、`figma-parity.md` 与 `editEngine.ts` 注释。

## 6. 待办与注意

- ~~`store.ts` 与 `store/` 同名并存~~：第 5 步已 `git mv` 为 `store/index.ts`，歧义消除，`./store` 仍解析到同一门面。
- 第 2 步只有四个字段（`slide` / `layout` / `present` / `motionView`），收益主要是让类型自己的状态有落脚处；已排入五步表，但可以在第 1 步后按需调整顺序。
- 将来如果要隔离重渲染，请求栏这一片是第一个候选，因为它更新最频繁（流式输出时每个事件都会写）。
