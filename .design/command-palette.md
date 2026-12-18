# 命令面板

状态：已实施（issue #535）。

## 问题

项目搜索（[search.md](./search.md)）解决了"这个东西在项目的哪里"，但熟练用户还有另一半问题："怎么不用去工具栏里找就能做这件事"。新建一页、开关对话、开始放映、导出、打开设置、看快捷键，今天都要先找到对应的按钮或菜单。Cmd/Ctrl+K 已经是"跳到任何地方"的手势，让它同时成为"做任何事"的手势，比再加一排工具栏更省注意力。

仓库里没有命令注册表或命令执行器：顶栏、菜单和各类动作都各自绑定在组件上。所以这里新增一个小的注册表和匹配器，而不是把各处的按钮改成命令。

## 决定

**同一个 Cmd/Ctrl+K 弹窗，两类结果：内容命中（原样）和可执行命令。**

- 命令只在输入了查询后出现；空查询仍是"最近打开 / 编辑"，所以打开弹窗后直接回车不会误触一个动作。
- 命令排在内容之前，每条带一个 "Action"（动作）小标记，副标题写它属于新建 / 前往 / 视图 / 导出 / 设置。这样和内容结果混排时一眼能分出"这会执行"还是"这会跳转"。
- 禁用命令只在查询点出它的特点时出现（"slide"、"present"、"panel"），只命中共用的动词（"new"、"show"、"export"）时不出现：在文档里输入 "new" 只看到可用的新建标签页，输入 "slide" 才看到"新建幻灯片——在 Doc 里不可用"。这样既有解释，又不给每种类型塞一排无关命令。
- 键盘一条扁平序列穿过命令和内容：↑/↓、Home/End、Enter、Esc。禁用的命令仍可被选中，回车或点击会用一个 toast 说明原因，而不是静默不动。破坏性动作没有出现在首批；注册表留了 `confirm` 字段，将来有破坏性命令时走 `askConfirm`。

**注册表与匹配在 core，执行与启用状态在编辑器。**

- core 的 `packages/core/src/palette.ts`：`COMMANDS`（id、分组、适用的类型、额外关键词）、`commandsFor(kind, title)` 把注册表变成带本地化标题的行、`matchCommands(rows, query)` 做纯匹配和排序。没有 DOM，也没有文案，`pnpm test` 直接测中英文标题、类型禁用、关键词、排序和空查询。
- 编辑器 `apps/editor/src/palette.ts`：把当前状态翻译成启用 / 禁用（窗口宽度、右侧面板、当前 `FileMenu` 正在提供的导出项、其他项目列表），并执行命令。
- 命令不可用有原因码：`kind`（当前类型不支持）、`narrow`（保留的原因码，现在没有命令用它）、`no-target`（没有选中可导出的画板 / 标签页，或这个类型当前没有这种导出条目）、`blocked`。文案在 i18n 的 `palette.reason.*`。

**首批命令（按价值选，不求全）**

| 命令 | 适用类型 | 动作 | 禁用规则 |
|---|---|---|---|
| 新建标签页 / 幻灯片 / 画板 / 页面 | docs / slides / canvas / canvas | `addTab`、`addSlide`、`addBoard`、`addPage` | 其他类型为 `kind` |
| 显示 / 隐藏对话（右栏的对话页签） | 全部（内建 Agent 可用时；宿主接管时交给宿主） | `toggleChat` | — |
| 显示 / 隐藏右侧面板 | canvas、slides、motion、dashboard、docs | `togglePane(MAIN_PANE[kind])` | 设计系统没有侧栏 → `kind` |
| 开始放映 | slides | `startPresent(0)` | 其他类型 → `kind` |
| 导出为 PDF / PowerPoint / PNG | 各类型支持时 | 调用 `FileMenu` 当前提供的同一项 | 类型不支持 → `kind`；没有可导出的内容 → `no-target` |
| 导出项目（.zip） | 全部 | `saveProjectArchive` | — |
| 打开 AI 设置 | 全部 | `aiSettingsOpen` | — |
| 键盘快捷键 | 全部 | `shortcutsOpen` | — |
| 打开另一个项目… | 全部 | 回启动页 | — |
| 打开 <项目名> | 全部（动态） | `open(name)` | 项目列表异步加载，最多 8 个，不挡弹窗 |

导出命令不复制导出代码：`FileMenu` 已经在每次渲染时通过 `headless.ts` 的 `offerExports` 登记了它当前提供的条目，`offeredExportItems()` 把同一份列表交给命令面板。于是"菜单里有的导出"和"命令面板里有的导出"永远一致，PNG 在动效里叫 `frame`、画布上没有选中画板时缺 `png` 这些差异也不需要再写一遍。

**执行与焦点**

- 选择命令后弹窗立即关闭，动作在弹窗卸载后的下一个任务里执行（和内容跳转同一条路径，避免 Dialog 的焦点归还覆盖动作自己的焦点）。
- 动作抛错或返回 rejected promise 时用 `toast(..., 'error')` 显示；`saveProjectArchive` 自己已经会把失败变成 toast。
- 新建、开关面板等命令执行后把焦点交回编辑器（`focusEditor`）；打开设置 / 快捷键这类会开自己对话框的命令不抢焦点，由 `Dialog` 接管。
- 项目切换用 `open(name)`（启动页同一个入口），所以最近项目记录和宿主消息的行为一致。

**为什么不做的事**

- 不做模糊 / 拼音 / 分词：和内容搜索一致，按连续子串匹配，可预期。关键词表补英文同义词（new、create、export、present…），中文靠本地化标题。
- 不为命令做单独弹窗、前缀（`>`）或模式切换：这是同一个弹窗的两类结果，不引入第二个心智模型。
- 不引第三方命令面板 / 模糊搜索库：注册表十几行，匹配是一次线性扫描。

## 现行契约

- `packages/core/src/palette.ts`：`CommandGroup`、`CommandReason`、`CommandSpec`、`CommandId`（字面量联合，编辑器的 i18n key 由它推导）、`COMMANDS`、`commandsFor`、`matchCommands`。
- `apps/editor/src/palette.ts`：`commandRows(ctx)`（本地化标题、状态化标题、导出项、其他项目）、`executeCommand(id, t)`、`runCommand(id, t)`（捕获同步 / 异步错误并 toast）、`commandReturnsToEditor(id)`。
- `apps/editor/src/components/Search.tsx`：命令和内容合成一条 `Result` 序列；`data-group="commands"` 的 `section`；每行 `data-cmd`、`aria-disabled`；动作标记 `.scmd`；性能属性 `data-index-ms`（索引构建）和 `data-search-ms`（过滤，含首次的索引调用）。
- `apps/editor/src/headless.ts`：`offeredExportItems()` 暴露 `FileMenu` 当前登记的导出项；命令面板因此不维护第二份导出表。
- i18n：`palette` 区（en / zh 成对），`search.placeholder` / `search.hint` / `search.emptyHint` 提到命令。
- 样式 `styles/search.css`：`.sgroup-cmd`、`.scmd`、`.srow.off`。
- e2e 套件 `palette`：命令和内容混排与顺序、Action 标记、空查询无动作、每种动作执行一次、禁用原因和回车提示、焦点、项目切换、键盘跨两类移动、中文标题、导出成功与失败、40 页 deck 的首屏预算。

## 实测

40 页幻灯片、约 320 个文本元素的 deck：索引构建约 7 ms，首屏（含构建）约 7.5 ms；条目到达后的重建和后续查询都在 8 ms 内（e2e 的 `data-search-ms` 与 `data-index-ms`），都远低于 100 ms。命令匹配是十几行加最多 8 个项目的一次扫描，不计入可感知延迟。

## 还开着的问题

- 首批没有破坏性命令，`confirm` 字段还没有真实使用者。
- "切换当前类型"只通过打开另一个项目实现；没有在同一个弹窗里按类型过滤项目的入口。
- 动效没有"新建场景"和"播放"命令，设计系统没有侧栏命令；这些是刻意留到下一批，不是遗漏。
- 项目列表在弹窗打开后异步取，慢服务器上命令会稍后出现；没有离线缓存。
- 导出命令只覆盖 PDF / PowerPoint / PNG / 项目 zip。HTML、Markdown、Word、微信等仍在 Import / Export 菜单里，没有进首批。
- 命令不可由用户改键，也没有使用频率排序。
