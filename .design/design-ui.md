# 编辑器的 UI 层：CSS token 之上接入 Tingly Box 的 MUI 主题

状态：**主题、请求栏、右侧栏页签与第一批侧栏外壳已实施**；其余面板、列表和对话框仍在 CSS 上，按需迁移。请求栏的交互见
[composer.md](./composer.md)，右侧栏这次只换了页签条（[right-panel.md](./right-panel.md)），
主题来源见 [editor-themes.md](./editor-themes.md)，
跨类型一致性盘点见 [cross-kind-consistency.md](./cross-kind-consistency.md)。

## 1. 方向

用户拍板采用 Tingly Box 的成熟设计体系：`@mui/material` + emotion + Tingly Box 的
`@tingly/ui` 主题思路，而不是继续手写一套并行的 CSS 组件。Tingly Box 是同一所有者的项目，
可以复制复用其代码；每个直接移植的文件在头部写
`Ported from tingly-box frontend/<path> @ <sha>`。

两套外观不是二选一：

- **CSS token 仍是运行时真相**：`apps/editor/src/theme.ts` 把预设（light / dark / claude / ds）
  或宿主给的 palette 解析成 `--*` 变量写到 `<html>`，既有 `styles/*.css` 继续读它们。
- **MUI 主题是这些 token 的映射**：`apps/editor/src/ui/muiTheme.ts` 用同一份解析结果建
  `createTheme`，`ui/MuiProvider.tsx` 在 `App` 外面提供，并订阅 `onTheme`，所以换主题时
  MUI 组件和 CSS 面板一起变。
- 只有明确选用 MUI 的组件才进入这套主题；没有全局重置，没有第二套颜色定义。

## 2. token → MUI 映射

`buildMuiTheme(resolved)` 的完整映射（`resolved` 是 `theme.ts` 的 `ResolvedTheme`）：

| 编辑器 token | MUI 字段 / 覆盖 |
|---|---|
| `canvas` | `palette.background.default` |
| `panel` | `palette.background.paper` |
| `panel-2` | 组件覆盖里的 `--panel-2`（MUI 没有第三层 surface） |
| `hover` | `palette.action.hover`，`MuiIconButton` / `MuiMenuItem` 的 hover |
| `line` | `palette.divider`，`MuiDivider` |
| `line-2` | 组件覆盖里的 `--line-2` |
| `ink` | `palette.text.primary`，tooltip 底色 |
| `ink-2` | 组件覆盖里的 `--ink-2`（图标、次要按钮） |
| `muted` | `palette.text.secondary` |
| `faint` | `palette.text.disabled`，placeholder |
| `accent` | `palette.primary.main` |
| `accent-ink` | `palette.primary.dark`（亮）/ `.light`（暗） |
| `accent-soft` | `palette.action.selected`，焦点环 `0 0 0 3px` |
| `on-accent` | `palette.primary.contrastText` |
| `danger` / `ok` / `warn` | `palette.error` / `success` / `warning` |
| `float-shadow` | 菜单 / popover 的 `boxShadow` |
| `lift-shadow` | 请求栏卡片、tooltip 的 `boxShadow` |
| `ui` | `typography.fontFamily` |
| `mono` | `typography.fontFamilyMono`（模块扩展） |
| `r`（6px） | `shape.borderRadius` |
| `r-float`（12px） | `MuiPaper.rounded` / `MuiMenu.paper` 的 12px |

字号不用 MUI 的 14px 基准，用编辑器的档位：body1 13、body2 12.5、caption 11.5、
button 12.5、h6 13.5、h5 14.5；`spacing: 4`，让 `sx` 用 4 / 6 / 8 / 10 / 12 的节奏。
密度覆盖：IconButton small 28、Button 最小 28（small 24）、MenuItem 最小 30、Chip 26。

## 3. 共存规则

- `StyledEngineProvider injectFirst`：MUI 的 emotion 样式插在 `styles.css` 之前，区域 CSS
  在同等特异性下仍然胜出。
- **不引入 `CssBaseline`**：编辑器的 `base.css` 已有 reset、字体、滚动条和焦点环，再来一份会互相覆盖。
- **class 名与角色名是 e2e 契约**：`.prompt`、`.dsask`、`.chat-composer`、`.send`、
  `.send.stop`、`.attach`、`.attach-chip`、`.body [role=separator]`、`.opts`、`.target`
  留在 MUI 元素上；选择器不依赖 DOM 层级。
- 卡片的边框、圆角和焦点环由 MUI `Paper` 的 `sx` 负责；外层 `.prompt` / `.dsask` 只负责位置、
  运行卡片和历史列表的锚点。
- 既有 CSS 家族（`.btn`、`.tb`、`.ib`、`.seg`、`.ctx-chip`、`.menu`、`.ldialog`）继续存在；
  MUI 组件不与它们共用 class，也不改它们的定义。

## 4. 请求栏

`RequestBar` 与 `Attachments` 用 MUI：`Paper`、`Box`、`IconButton`、`InputBase`、
`Tooltip`、`Button`、`useMediaQuery`。结构、网格测量与交互来自 Tingly Box 的 composer；
业务（store、附件、delegate、interject、i18n）仍是编辑器的。细节见 [composer.md](./composer.md)。

右侧栏的页签条也用同一份主题：`RightPanel` 的 `Tabs` / `Tab`（首页签的 scrollable 排布）、
关闭按钮的 `IconButton` + `Tooltip`；检查器里的字段、图层树、文件行仍是 CSS 组件，
这次只换页签条与它的关闭按钮（[right-panel.md](./right-panel.md)）。

## 5. 体积

`apps/editor/dist/assets/index-*.js`（同一台机器、同一 Node）：

| | 原始 | gzip |
|---|---|---|
| main（无 MUI） | 2,582.50 kB | 815.55 kB |
| 主题 + composer（树摇后的 MUI 子集 + emotion） | 2,761.84 kB | 876.77 kB |
| 增量 | +179.34 kB | **+61.22 kB（+7.5%）** |

这是预期内的增长，换取成熟主题、控件与后续面板迁移的统一基础；不为省体积牺牲方案。

## 6. 迁移顺序

| 步 | 内容 | 状态 |
|---|---|---|
| 1 | MUI 依赖、主题映射、Provider、请求栏移植、#668 停靠切换 | **已实施** |
| 2 | 右侧栏 tab 化（#103）以同一主题为基座 | **已实施**（只做 Files 页签，见 [right-panel.md](./right-panel.md)） |
| 3 | 侧栏外壳原语（`ui/sidebar.tsx`：`SidebarHeader` / `SidebarSection` / `SidebarRow` / `CountBadge` / `EmptyState`），先迁 Review、看板 Sources / Code 与文档评论栏；随后文档标签栏与大纲 | 第一批**已实施**；文档标签栏与大纲**已实施**（行内重命名与行菜单仍自定义）；其余侧栏逐个迁移 |
| 4 | 菜单 / 对话框 / 分段控件按需迁移 | 后续，逐个替换，不改行为 |
| 5 | 画布、幻灯片、文档内部的外观 | 不迁移：工作内容有自己的颜色与排版 |

侧栏迁移的规矩：外壳（标题行、分组标题、行、计数、空态）进 MUI，外壳的样式来自主题，语义 class
（`.rvcard`、`.rvempty`、`.crail`、`.srcrow`、`.dashside`、`.tag` 等）只留作选择器和 e2e 契约；
高频自定义控件（图层树、代码框、时间轴、文件密行、缩略图、评论卡片）保留手写，只套新外壳。
一列的外框（宽度变量、边框、滚动、内边距）仍由区域 CSS 管，`SideResizer` 不动（它读写本机列宽）。

迁移一个面板时的判据：行为与 class 契约不变、只在被替换的组件内部换实现；一次一个 PR，
带上该面板的 e2e 与截图。遇到必须大改既有 CSS 才能解决的冲突，先用局部覆盖绕开，
再单独评估，不顺手重写其它面板。

## 7. 风险与明确不做

- **两套主题打架**：MUI 只读解析后的 token，不另建一套颜色；自定义宿主主题照常通过
  `fromPalette` / `tokens` 进入 `ResolvedTheme`，MUI 自动跟随。
- **MUI 的 DOM 变化**：e2e 只按语义选择器更新（例如避免选中 `TextareaAutosize` 的隐藏
  textarea，改用普通 textarea 承载输入），不放宽断言。
- **不做**：全量重写编辑器、把画布内容搬进 MUI、引入第二套 icon 库、改 server/core 协议、
  改 skills 或打包。
