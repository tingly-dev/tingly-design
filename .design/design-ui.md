# 编辑器的 UI 层：直接使用 Tingly Box 的 MUI 主题

状态：**主题、请求栏、右侧栏页签与侧栏外壳（Review / 看板 / 评论 / 文档标签与大纲 / 幻灯片缩略图列 / 动效检查器 / 画布图层树与文件列表 / 检查器分区标题 / 设计系统左导航）、菜单与对话框已实施**；其余面板、列表和分段控件仍在 CSS 上，按需迁移。请求栏的交互见
[composer.md](./composer.md)，右侧栏这次只换了页签条（[right-panel.md](./right-panel.md)），
对话框的焦点与 Esc 约定见 [dialog.md](./dialog.md)，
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
- **MUI 主题就是 Tingly Box 的主题**：workspace 包 `packages/tingly-ui`（`@tingly/ui`，与 TB 同名）里是它的
  `theme/`（`fonts.ts`、`tokens.ts`、`base.ts`、`radius.ts`、`elevation.ts`、`selection.ts`、
  `components/factory.ts` 与四套 palette + token 表），由
  `scripts/sync-tingly-box.mjs` 从 TB 复制，文件头记录来源与 commit；
  `apps/editor/src/ui/muiTheme.ts` 只做“预设选择 + createTheme 调用”，不再自己发明字号、
  圆角、间距或阴影。换主题时 MUI 组件和 CSS 面板一起变。
- **尺寸刻度也沿用 TB**：TB 的字号、字重、圆角、间距别名、动效时长、图标尺寸与阴影阶梯是
  `@tingly/ui/theme/*` 里的 TS 常量（`fontSizes`、`fontWeights`、`radiusPx`、`space`、`motion`、
  `iconSize`、`elevation`），只进 `sx`。编辑器的纯 CSS 读不到它们，所以 `@dc/ui/css-tokens`
  （`@dc/ui` 的 `packages/ui/src/session/cssTokens.ts`）按 `--<组>-<键>` 改名（`--font-size-sm`、
  `--radius-row`、`--motion-fast`、`--space-inline`…），`styles/base.css` 在 `:root` 上声明，
  `apps/editor/test/cssTokens.test.ts` 保证两边数值相等——同步 TB 后某一级变了，测试会指出
  要改的那行。它们不随主题变，所以不进 `TOKENS`（宿主可覆盖的颜色表）。`--r` / `--r-float`
  就是 `radiusPx.row` / `radiusPx.card`（8px / 12px）。文字角色的行高（`textRole.*.lineHeight` →
  `--line-height-<角色>`）和层级阶梯（`Z_INDEX` → `--z-<键>`）也在这张表里。

### 1.1 CSS 刻度规则（编辑器外壳与各 kind 的编辑器外壳）

外壳 = 编辑器自己画的东西：栏、面板、检查器、条带、标尺、页签、对话框、菜单、提示。它的
CSS 只用 TB 的档位，`apps/editor/test/styleLiterals.test.ts` 逐条检查（相当于 TB 的
`check-style-literals.mjs`），新字面量进不来：

| 属性 | 规则 | 档外值的去向 |
|---|---|---|
| 字号 | `var(--font-size-*)`（11/12/13/14/16/18/20/24） | 就近：10.5→11，11.5→12，12.5→13，13.5–15→14，17→16，页面标题 22→20，大数字 22→24 |
| 字重 | `var(--font-weight-*)`（400/500/600） | 700→600 |
| 圆角 | `var(--radius-*)`（mark 2 / chip 6 / row 8 / card 12 / pill） | 按角色：1–3→mark，4–5→chip，7–9→row，10–14→card，高度一半的圆角（徽标、胶囊）→pill；`50%` 照写 |
| 过渡 | `var(--motion-*)`（120/180/300/600ms） | 颜色、透明度 0.14–0.16s→fast；成块淡入淡出 0.25–0.35s→slow；一次性入场动画 ≤0.2s→base |
| 层级 | ≤10 是卡片/面板内的局部叠放，照写；其余 `var(--z-*)` | 按角色并保持原有先后：顶栏、请求栏→app-bar，工具栏→rail，压缩面板→drawer，菜单与浮动表单→popover，整窗、演示、导入遮罩→modal，提示条→toast，拖动标签→tooltip |
| 行高 | 规则自己设了某角色的字号且行高与该角色相差 ≤0.1 时写 `var(--line-height-<角色>)`；其余无单位行高只能是角色的值（1.2/1.4/1.45/1.5/1.55/1.6）或 1、0 | 1.25→1.2，1.3/1.35→1.4；px 行高是盒子几何，照写 |
| 间距 | padding / margin / gap ≤24px 时落在 TB 的 4px 阶梯（0/2/4/6/8/10/12/16/20/24）上，1px 发丝线除外；TB 允许调用处直接写阶梯上的数，所以不换成变量 | 3/5→4，7/9→8，11→12，14→12，15→16，18→16，22→20，负值随之；>24 的是布局偏移，照写 |
| 图标 | `@dc/editor-kit` 的图标集用 `iconSize`（xs 14 / sm 16），调用处的尺寸也落在档上 | 12/13→14，15/17→16，22→24，28→32；转圈的 spinner 不算图标 |

**保持不动的**，以及原因：

- **作品内容**：渲染出来的文档正文（`.docbody`、对话里的 Markdown `.conv-md`、设计系统 README
  的 `.md`）、设计系统的样张（`.specimen`、`.sp-*`、`.tile .spec`）、画布上的项目（`.item.*`、
  链接卡）、演示中的幻灯片和它的转场、启动页与模板的缩略预览（`.lp-*`、`.lpreview`、
  `.tpl-docpage`）。它们画的是作品，字号和间距是作品的版式，不能随编辑器主题或档位变化。
- **≤10px 的标签**：动效时间轴的标尺刻度、片段名、缩略图角标等，是挤在 14–22px 轨道里的数据
  标注，低于 TB 的 11px 文本下限是有意的（与 TB 用 `radius.mark` 画数据标记同理）。
- **28px**：启动页大标题，等于 TB `typeVariants.h1`（1.75rem），TB 没给它刻度名。
- **循环动画与长淡出**：spinner、闪烁、骨架屏、1.2s 的指针淡出，不是 UI 过渡（TB 同样不管）。
- **字段与按钮高度**：`.btn` 30px / 13px 与 TB `buttonSize.small` 一致；`.input` 30px 比 TB
  `form.height.dense`（32）矮 2px，是检查器的密度，刻意保留。

嵌入时宿主的主题（`DesignProvider theme`）和门户部件的尺寸角色（`--tdp-radius-card` 等）见
`react-sdk.md`、`sdk-package.md`。

### 同步来的包与 `@dc/ui`

Tingly Box 的三个前端包以**原包名**复制进本工作区，代码与 import 和 TB 逐字一致：

| 包 | 目录 | TB 来源 |
|---|---|---|
| `@tingly/ui` | `packages/tingly-ui` | `frontend/packages/ui`：主题、图标、页面原语 |
| `@tingly/composer` | `packages/tingly-composer` | `frontend/packages/composer`：请求栏核心（[composer.md](./composer.md)） |
| `@tingly/transcript` | `packages/tingly-transcript` | `frontend/packages/transcript`：对话记录（[chat-transcript.md](./chat-transcript.md)） |

- `scripts/sync-tingly-box.mjs ../tingly-box [ref]` 按包同步：整份 `src/`（不含测试）原样复制，只在每个文件头加一行
  `Ported from tingly-box <path> @ <sha>`，TB 的 `@tingly/*` import 不改写；给了 `ref` 就从那个提交读（`git show`），不动 TB 的检出。
  各包的 `SOURCE.json` 记 commit 与清单，TB 删掉的文件这里也删。不手改，改了在 TB 改再同步。
- `package.json` 的 `name`、`description`、`exports`、`types`、`sideEffects` 由脚本从 TB 取；依赖是我们自己的版本
  （与本工作区的 MUI、React、i18next 一致，避免装出第二份 react-i18next）。包都是 private、不发布（package-split-policy）；
  SDK 把它们打进自己的产物，`.d.ts` 也不引用它们，所以嵌进 Tingly Box 时不会和宿主自己的同名包互相解析。
- 为什么用原名：早先合进一个 `@dc/ui`，同步时要把 `@tingly/<name>/…` 改写成相对路径，副本和 TB 不再逐字一致，
  TD 的 import 也和 TB 叫法不同；整包复制后只按 TB 的 `exports` 用，不再有改写。整包复制会带来 TD 不用的 `@tingly/ui`
  组件，它们摇树后不进产物，knip 对 `packages/tingly-ui/src` 不报未用。
- `@dc/ui`（`packages/ui`）只留 TD 自己写、TB 不导出的东西，建在 `@tingly/ui` 之上：`@dc/ui/css-tokens`（上文的 CSS 刻度）、
  `@dc/ui/permission-mode`（TB Projects 权限模式选择器的按值移植）。没有根入口，只有这两个子路径；knip 按 `exports` 把它们当入口，
  并对这个包开了 `includeEntryExports`，入口里没人用的导出也会被报出来。
- 依赖方向（`.dependency-cruiser.cjs`）：`tingly-ui` 不依赖任何包；`tingly-composer`、`tingly-transcript`、`ui` 只依赖 `tingly-ui`；
  editor-kit 与编辑器可以依赖这几个，反过来不行。
- 复制来的文件是 MPL-2.0（每个包的 `LICENSE` 是 TB 的 `LICENSE.txt`）。
- 只有明确选用 MUI 的组件才进入这套主题；没有全局重置，没有第二套颜色定义。

## 2. 主题组成

`buildMuiTheme(resolved)`：

| 部分 | 来源 |
|---|---|
| palette | 预设（light/dark/claude/ds）直接用 TB 的 palette；自定义宿主主题由 `ResolvedTheme.tokens` 合成 |
| 字号 / 字重 / 字体 | `@tingly/ui/theme/base.ts` 的 `baseTypography`（14px 基准，Inter Variable 字体栈） |
| 圆角 | `@tingly/ui/theme/base.ts` 的 `baseShape.borderRadius = 8` |
| 间距 | MUI 默认 `spacing: 8`（TB 的 `sx` 数值按此写） |
| 组件覆盖 | `@tingly/ui/theme/components/factory.ts` 的 `createComponents(tokens)` + `baseComponents` |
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
| 4 | 菜单 / 对话框 / 分段控件按需迁移 | 菜单、对话框与确认框**已实施**（见 §8）；分段控件仍是 CSS，按需替换 |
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

## 8. 菜单与对话框

两个共用外壳都换成了 MUI，调用点、class 契约和键盘行为不变；区域 CSS 只留布局。

**菜单**（`components/Menu.tsx`）：`Menu` 是 MUI `Menu`，按屏幕坐标定位
（`anchorReference="anchorPosition"`，`align="right"` 用 `transformOrigin` 对齐），遮罩点击与
出入动画由 MUI 负责。MUI 只在打开时排一次位置；之后菜单自己变宽变高（字体落定、条目增减、
窗口或宿主面板变窄）它不会重排，菜单就挂在窗口右侧或底部之外。编辑器因此自己限位：从同一个
指针点算起，按**可见视口**（有 `visualViewport` 就用它，那是宿主面板、缩放真正露出的范围）
留 8 px 边距，并在 paper / 列表 / 视口尺寸变化时重算；窗口比菜单还窄时收缩 paper，条目文字
省略号截断，而不是被裁掉。`.menu` 留在带 `role="menu"` 的列表上，`.mi` 留在每个
MUI `MenuItem` 上，`aria-label`/`data-*`/`lang` 原样透传，所以 `.menu .mi`、
`[data-new] .mi`、`[data-lang]`、`get_by_role('menuitem')` 等选择器不变。菜单的分组标题、
说明和分隔线改用同文件导出的 `MenuHeading` / `MenuHint` / `MenuDivider`（MUI `Divider`），
保留 `.head` / `.mhint` / `.msep` 类名；条目上的 `hint` 改用 MUI `Tooltip`（原先的
`.mh` 浮层删除），快捷键 `.k` 与图标 `.ic` 仍在。高频自定义内容（改名输入框、主题色板、
启动器的彩色图标块）保留手写。

键盘仍归编辑器：打开时焦点落在第一个可操作项（禁用项 `aria-disabled`、不参与 Tab 也不接收
焦点），坐标键在 `.mi` 之间循环，Esc / 外部点击 / 菜单外的滚动 / 窗口失焦关闭（菜单自身
滚动不关），Tab 离开而不关菜单。MUI `MenuList` 自己的方向键与 Tab 处理在 window 捕获阶段
被拦住，避免同一事件移动两次焦点。菜单不把焦点交还触发按钮（与迁移前一致）。

**对话框**（`components/Dialog.tsx`）：`Dialog` 是 MUI `Dialog`，标题用 `DialogTitle`，
右上角是 `IconButton` + `Tooltip`，`actions` 参数渲染 MUI `DialogActions`（确认框用它，
按钮仍是 `.btn` 的 class）。`.lmodal` 留在 MUI 的 modal 根上，`.ldialog`（加各自的 class）
留在 `role="dialog"`、`aria-modal="true"` 的 Paper 上，`aria-label` 是标题，`onSubmit` 时
Paper 就是 `<form>`。宽度不再是 Paper 上的 CSS：MUI 的 Paper 固定 600px 上限并自带
`width`，所以 `Dialog` 在 `sx` 里读 `var(--ldialog-width, min(520px, 100%))`，
`.ldialog` 和 `.ldialog.tpl-wide` / `.layoutpick` / `.searchdlg` / `.bpick` /
`.files-preview` 只设这个变量，窗口小时以 `calc(100% - 64px)` 收住。

焦点仍按 [dialog.md](./dialog.md) 的约定，由编辑器负责：MUI 的自动聚焦、焦点陷阱和焦点恢复
都关掉；Paper 的 ref 回调在 MUI 真正挂载后落首次焦点（MUI 的 Portal 晚于本组件的 effect），
Tab 循环、Esc 只给最上层对话框（MUI 的 `Modal` 自己判断顶层，菜单在上时留给菜单）、
关闭时在 layout 阶段把焦点交还打开者（菜单项已消失时退回“最后一个菜单/对话框之外的焦点”）。
ConfirmDialog 的取消/删除按钮随 `actions` 进入 `DialogActions`，`.confirmdlg .btn.*`
选择器不变。

**一处顺带修的边界**：编辑器给自定义主题派生的 token 是 `color-mix(...)`，MUI 的
`createTheme` 在派生 `light` / `dark` 时只认 hex/rgb/hsl，会抛错。`ui/muiTheme.ts` 的
`solid()` 在进 palette 前把这类颜色解析成等值 hex（CSS 变量仍是原来的 `color-mix`）。

**e2e 语义更新**（不放宽断言）：菜单项从 `<button class="mi">` 变成 MUI 的
`div[role=menuitem].mi`，`e2e/launcher.py` 的 `.menu button.mi` 改成 `.menu .mi`；
新建项目对话框的标题输入框改为 `autoFocus`（MUI Portal 让原来的 ref effect 跑得太早）。
