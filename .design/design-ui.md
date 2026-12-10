# 编辑器的 UI 层：直接使用 Tingly Box 的 MUI 主题

状态：**主题、请求栏、右侧栏页签与侧栏外壳（Review / 看板 / 评论 / 文档标签与大纲 / 幻灯片缩略图列 / 动效检查器 / 画布图层树与文件列表 / 检查器分区标题 / 设计系统左导航）已实施**；其余面板、列表和对话框仍在 CSS 上，按需迁移。请求栏的交互见
[composer.md](./composer.md)，右侧栏这次只换了页签条（[right-panel.md](./right-panel.md)），
主题来源见 [editor-themes.md](./editor-themes.md)，
跨类型一致性盘点见 [cross-kind-consistency.md](./cross-kind-consistency.md)。

## 1. 方向

用户拍板采用 Tingly Box 的成熟设计体系：`@mui/material` + emotion + Tingly Box 的
`@tingly/ui` 主题。Tingly Box 是同一所有者的项目，可以复制复用其代码；每个直接移植的文件在头部写
`Ported from tingly-box frontend/<path> @ <sha>`。第一版只借结构、另写外观，用户判定“不像”，
因此第二版改为**逐值复制**：

- **CSS token 仍是编辑器面板的运行时真相**：`apps/editor/src/theme.ts` 把预设
  （light / dark / claude / ds）或宿主给的 palette 解析成 `--*` 变量写到 `<html>`，
  既有 `styles/*.css` 继续读它们。
- **MUI 主题就是 Tingly Box 的主题**：`scripts/sync-tingly-box-theme.mjs` 复制它的
  `fonts.ts`、`tokens.ts`、`base.ts`、`radius.ts`、`elevation.ts`、`selection.ts`、
  `components/factory.ts` 与四套 palette + token 表到 `apps/editor/src/tingly-box/`；
  `apps/editor/src/ui/muiTheme.ts` 只做“预设选择 + createTheme 调用”，不再自己发明字号、
  圆角、间距或阴影。换主题时 MUI 组件和 CSS 面板一起变。
- 只有明确选用 MUI 的组件才进入这套主题；没有全局重置，没有第二套颜色定义。

## 2. 主题组成

`buildMuiTheme(resolved)`：

| 部分 | 来源 |
|---|---|
| palette | 预设（light/dark/claude/ds）直接用 TB 的 palette；自定义宿主主题由 `ResolvedTheme.tokens` 合成 |
| 字号 / 字重 / 字体 | `tingly-box/base.ts` 的 `baseTypography`（14px 基准，Inter Variable 字体栈） |
| 圆角 | `tingly-box/base.ts` 的 `baseShape.borderRadius = 8` |
| 间距 | MUI 默认 `spacing: 8`（TB 的 `sx` 数值按此写） |
| 组件覆盖 | `tingly-box/components/factory.ts` 的 `createComponents(tokens)` + `baseComponents` |
| 宿主自定义主题 | `tokensOf()` / `paletteOf()` 用编辑器 token 合成同形状的 palette 与 `ThemeTokens` |

preset 自带 `ThemeTokens`（surface / border / shadow / input / button / menuItem），所以亮暗的
半透明值（如暗色焦点环 `rgba(59,130,246,.28)`）保持 TB 的原值，不经编辑器 token 拍平。

字体：`main.tsx` 引入 `@fontsource-variable/inter/wght.css`，与 TB 的 `fontSans`
（Inter Variable 优先，CJK 回退系统字体）一致；请求栏的 14px 文本量出来与 TB 相同。

## 3. 共存规则

- `StyledEngineProvider injectFirst`：MUI 的 emotion 样式插在 `styles.css` 之前，区域 CSS
  在同等特异性下仍然胜出。因此**被 MUI 接管的元素不再保留同名区域 CSS 规则**：旧的
  `.prompt .send`、`.attach-chip`、`.ctx-chip`、`.compose` 等外观规则已删除，只留 class 名。
- **不引入 `CssBaseline`**：编辑器的 `base.css` 已有 reset、字体、滚动条和焦点环，再来一份会互相覆盖。
- **class 名与角色名是 e2e 契约**：`.prompt`、`.dsask`、`.chat-composer`、`.send`、
  `.send.stop`、`.attach`、`.attach-chip`、`.attach-chip .name`、`.body [role=separator]`、
  `.opts`、`.target` 留在 MUI 元素上；选择器不依赖 DOM 层级。
- 卡片的边框、圆角、焦点环和按钮全部由 MUI `Paper` / `IconButton` 的 `sx` 与主题负责；
  外层 `.prompt` / `.dsask` 只负责位置、运行卡片和历史列表的锚点。
- 既有 CSS 家族（`.btn`、`.tb`、`.ib`、`.seg`、`.menu`、`.ldialog`）继续存在；
  `.tb setup` 仍用于“去设置”按钮。

## 4. 请求栏

`RequestBar` 与 `Attachments` 用 MUI：`Paper`、`Box`、`IconButton`、`InputBase`、
`Tooltip`、`Button`、`CircularProgress`、`useMediaQuery`。外观、尺寸、状态色逐值来自
Tingly Box 的 Composer；业务（store、附件、delegate、interject、i18n）仍是编辑器的。
细节见 [composer.md](./composer.md)。

右侧栏的页签条也用同一份主题：`RightPanel` 的 `Tabs` / `Tab`（首页签的 scrollable 排布）、
关闭按钮的 `IconButton` + `Tooltip`；检查器里的字段、图层树、文件行仍是 CSS 组件，
这次只换页签条与它的关闭按钮（[right-panel.md](./right-panel.md)）。

## 5. 体积

`apps/editor/dist/assets/index-*.js`（同一台机器、同一 Node）：

| | 原始 | gzip |
|---|---|---|
| main（无 MUI） | 2,582.50 kB | 815.55 kB |
| 主题 + composer（TB 主题文件 + 树摇后的 MUI 子集 + emotion） | 2,785.78 kB | 871.87 kB |
| 增量 | +203.28 kB | **+56.32 kB（+6.9%）** |

第二版把自写的 token→MUI 映射换成 TB 的主题文件（源码体积很小），JS 增量反而略降；
新增的是 Inter Variable 字体（`@fontsource-variable/inter/wght.css`，26 个 woff2 共约 200 kB，
按 unicode-range 分包，拉丁常用面 48 kB，中文仍走系统字体）。这是还原字号与文本度量的必要条件，
不为省体积牺牲方案。

## 6. 迁移顺序

| 步 | 内容 | 状态 |
|---|---|---|
| 1 | MUI 依赖、主题映射、Provider、请求栏移植、#668 停靠切换 | **已实施** |
| 2 | 右侧栏 tab 化（#103）以同一主题为基座 | **已实施**（只做 Files 页签，见 [right-panel.md](./right-panel.md)） |
| 3 | 侧栏外壳原语（`ui/sidebar.tsx`：`SidebarHeader` / `SidebarSection`（含 `dense` 标题）/ `SidebarSubheading` / `SidebarRow` / `CountBadge` / `EmptyState`），先迁 Review、看板 Sources / Code 与文档评论栏；随后文档标签栏与大纲；再是幻灯片缩略图列的分组标题与添加外壳、动效检查器的分区标题 | 第一批**已实施**；文档标签栏与大纲**已实施**（行内重命名与行菜单仍自定义）；幻灯片缩略图列与动效检查器标题**已实施**（缩略图、时间轴、图层行仍手写）；画布图层树与文件列表**已实施**（空态 / 计数 / 文件分组标题用共享件；图层行、拖拽、多选、文件密行仍手写）；检查器各类型的分区标题与设计系统左导航**已实施**（`dense` 标题与 `SidebarSubheading` 让标题对齐字段；字段控件、导航列宽与命名空间行仍手写） |
| 4 | 菜单 / 对话框 / 分段控件按需迁移 | 后续，逐个替换，不改行为 |
| 5 | 画布、幻灯片、文档内部的外观 | 不迁移：工作内容有自己的颜色与排版 |

侧栏迁移的规矩：外壳（标题行、分组标题、行、计数、空态）进 MUI，外壳的样式来自主题，语义 class
（`.rvcard`、`.rvempty`、`.crail`、`.srcrow`、`.dashside`、`.tag`、`.sec`、`.navi` 等）只留作选择器和 e2e 契约；
高频自定义控件（图层树、代码框、时间轴、文件密行、缩略图、评论卡片）保留手写，只套新外壳。
一列的外框（宽度变量、边框、滚动、内边距）仍由区域 CSS 管，`SideResizer` 不动（它读写本机列宽）。
检查器这类**已经给分区加了内边距**的面板用 `SidebarSection dense`（或在一个 `.sec` 里只换标题时的
`SidebarSubheading`）：标题不再自带列内边距，和下方字段行同一条左线；分区外壳的 padding、border 与
gap 仍由 `.sec` 管，字段行原样保留。

迁移一个面板时的判据：行为与 class 契约不变、只在被替换的组件内部换实现；一次一个 PR，
带上该面板的 e2e 与截图。遇到必须大改既有 CSS 才能解决的冲突，先用局部覆盖绕开，
再单独评估，不顺手重写其它面板。

## 7. 风险与明确不做

- **两套主题打架**：MUI 直接用 TB 的 palette / token 表；自定义宿主主题通过
  `fromPalette` / `tokens` 进入 `ResolvedTheme`，再由 `paletteOf` / `tokensOf` 合成 MUI 主题，
  几何不变。CSS 面板继续读 `--*`。
- **MUI 的 DOM 变化**：e2e 只按语义选择器更新（例如避免选中 `TextareaAutosize` 的隐藏
  textarea，改用普通 textarea 承载输入），不放宽断言。
- **不再“看起来差不多”**：外观以 TB 代码和实机截图为依据；数值写在 `composer.md`，
  差异必须说明原因。
- **不做**：全量重写编辑器、把画布内容搬进 MUI、引入第二套 icon 库、改 server/core 协议、
  改 skills 或打包。
