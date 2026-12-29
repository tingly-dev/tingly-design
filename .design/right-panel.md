# 右侧栏：Files 成为画布右栏的一个页签

状态：**已实施**（范围收窄后只做 Files 这一项）。画布的 **Files** 从独立的顶栏开关 / 独立侧栏，收进右栏作为一个页签；Git 提交（`CommitDialog`）以及时钟、Changes / Stages **保持原样，不移动**；Comments、Review、看板的数据来源 / 代码、导入 / 导出、Search、Conversation、More、文档 `Earlier versions` 也都没有动。需求记录在 issue [#674](https://github.com/tingly-dev/tingly-design/issues/674)。

## 1. 用户的范围

- 原始要求：文件列表不独立，收进右侧栏作为一个 tab；右侧同一组的图标尺寸 / 选中态一致，少一个独立图标。
- 后续确认：**导入 / 导出留在顶栏没问题；comment 不动；git history 要留着；commit 那个不动，保持原样**；不要一把梭，只做合理移动，不是只剩一个开关。
- 因此本版只移动 Files。之前讨论过的 Git 提交区块、Review 页签、全量页签、窄屏抽屉都取消。

## 2. 现状

实测当前编辑器（1440×900，en，light）的右上角：

- 画布：`Play`、`Import / Export`、`Search`、`Conversation`、`Properties panel`、`Review`、**`Files`**（`FilesI`，**14px**；其余 16px / stroke 1.6）、时钟 + 绿点（`Synced, change history`）、`More`。
- Files 今天是**另一块侧栏** `.filespane`：自己的标题行、关闭按钮、`SideResizer`，以及单独记在本机的宽度（`dc.w.files`）。
- 右栏 `.panel` 的页签是 Properties / Code / Tweaks / Theme（`store.panelTab`，不按类型记）；`store.pane` 在 `inspector` / `review` / `files` 之间三选一。
- Git 提交在时钟打开的 `JournalPopover` 里（Changes / Stages / Commit）；这次**不碰**。

## 3. 决定

### 3.1 Files 成为画布右栏的一个页签

- 右栏页签从 Properties / Code / Tweaks / Theme 变为 **Properties / Code / Tweaks / Theme / Files**；默认仍是 Properties。（后来主题搬到顶栏的"主题"按钮，见 [theme-button.md](./theme-button.md)；Tweaks 又并进了 Content，范围跟着选中走，见 [content-i18n.md](./content-i18n.md) §12.4；画布的页签现在是 Properties / Code / Files / Content。）
- 页签条用 MUI `Tabs`（`variant="scrollable"`、`scrollButtons={false}`、`textColor` / `indicatorColor` 用主题的 primary）；默认 312px 宽、英文 5 个页签刚好放得下，没有翻页按钮；再窄时横向滚动（触控板 / 键盘），当前页签滚进视野。关闭按钮用 MUI `IconButton` + `Tooltip`。
- 顶栏的 **Files 开关消失**（连同 14px 的 `FilesI`），右栏不再有第二块 `.filespane`。
- `FilesPane` 的侧栏壳（`<aside>`、`SideResizer`、标题行、关闭按钮）去掉，只留列表 / 预览 / 行菜单作为页签内容；预览 `Dialog` 不变。Files 页签下不画图层树。
- 宽度：Files 使用检查器这一列的宽度；`dc.w.files` 并入 `dc.w.inspector`（后者没有值时迁移一次），`sideWidth.ts` 的 `SIDES.files` 删除。
- 状态：`pane` 仍只有 `inspector` / `review`；`panelTab` 增加 `'files'`。旧的 `dc.pane.<kind> = 'files'` 在 `initialPanelTab` 里迁移一次成 Files 页签。
- Review 不动：仍是顶栏独立开关、仍会整栏替换检查器；从 Review 回到 Properties 时页签保持上次的值。

### 3.2 原样不动的

- **Git 提交**：`JournalPopover` 的 Commit 按钮与 `CommitDialog` 留在原处；时钟、Changes、Stages 也不动。
- **Comments**：文档右栏、顶栏 Comments 开关与计数完全不动。
- **Review**：画布 / 幻灯片 / 动效的顶栏开关与批阅模式完全不动。
- **看板的 Sources / Code**：两个开关、两块面板不动。
- **导入 / 导出**、Search、Conversation、More、文档 `Earlier versions` 不动。

### 3.3 图标只统一右栏这一组

- Files 开关从顶栏移除后，右栏这组剩下 Properties / Review，都是 16px / stroke 1.6，选中态本来就由同一个 `BarButton` 给；不需要改别的顶栏图标。
- Search、Conversation、时钟、More、类型动作的尺寸与样式**一个都不动**。

### 3.4 MUI

- 页签条和关闭按钮用 #672 的主题：`Tabs` / `Tab`、`IconButton`、`Tooltip`；`sx` 只写布局（flex、minHeight 40、页签内边距），颜色、字号、焦点、指示条来自 `muiTheme.ts`。
- 不重写检查器字段、图层树、文件行；它们仍是现有 CSS，MUI 的 emotion 样式先注入，区域 CSS 仍赢。
- 没有另写一套页签样式；旧的 `.panel .tabs button[role=tab]` 规则已删除。

## 4. 考虑过但没做

| 做法 | 结论 |
|---|---|
| 顶栏一个「右侧栏」开关 + 全量页签（Properties / Code / Tweaks / Theme / Files / Review；看板与文档也并进来；Review 变页签；窄屏 Drawer） | 用户判断「过度了」，否决 |
| Git 提交 → 右栏底部区块，时钟与 Changes / Stages 留在顶栏 | 曾按 A 映射设计；用户最终决定 **commit 不动，保持原样**，取消 |
| Files 作为独立侧栏（现状） | 用户原始要求就是收进右栏，改 |
| Files 用图标页签 / 溢出菜单 | 不值当；页签条横向滚动即可 |
| 给其他类型也接文件列表 | 每种类型需要自己的「用上它」动作，另做，不在本版 |

## 5. 契约与影响面

- **状态**：`pane` 保持 `inspector | review | …`；`PanelTab` 增加 `'files'`；`KIND_PANE_IDS.design` 去掉 `'files'`；`initialPanelTab` 把旧的 `dc.pane.<kind> = 'files'` 迁移一次成 Files 页签；`App.tsx` 去掉独立的 `<FilesPane />` 渲染。
- **组件**：`components/panel/RightPanel.tsx`（MUI `Tabs` + Files 内容）、`components/canvas/FilesPane.tsx`（只留内容）、`sideWidth.ts`、`styles/panel.css` / `canvas.css`；`components/panes.tsx` 少画一个按钮；`palette.ts` 的 `PANE_KEY` 去掉 files。
- **e2e**：`files.py` 先点 `[data-tab="files"]`，其余选择器不变（`.filespane` 仍留在页签内容上）；`side_resize.py` 本来就没有 files 一列，不改。`git.py` **没有改**（提交没动）。
- **设计稿**：`projects/tingly-design-ui-canvas` 的 `Files` 板（改成 Files 页签）、`Canvas` 板（右栏多一个 Files 页签、顶栏少一个 Files 图标）、`Shell` 板（右栏说明）已按实现重画。
- **文档 / 矩阵**：[files-pane.md](./files-pane.md)、[side-columns.md](./side-columns.md)（files 宽度并入 inspector）、[project-kinds.md](./project-kinds.md) 的「文件面板」行；`CLAUDE.md` 的 Files / PaneToggles 段落。

## 6. 实施

已实施（2026-12-10，MUI 主题 #677 之后）：

| 期 | 内容 | 验收 |
|---|---|---|
| 0 · 方案 | 本篇 + issue 更新 | 已确认 |
| 1 · Files 页签 | 右栏加 Files 页签；去掉顶栏 Files 开关与独立侧栏；宽度合并；MUI scrollable 页签；右栏这组的 16px / 1.6 保持一致 | `pnpm typecheck`、`pnpm test`、`files` e2e 13/13；截图见下 |

不录基线、不等远端 CI；e2e 更新选择器，不放宽断言。

## 6.1 之后：对话也成了右栏的一个页签

[chat-panel.md](./chat-panel.md) 把对话从最左一栏移进右栏：画布、幻灯片、动效的页签条在检查器自己的页签前面多一个“对话”（内建 Agent 可用时才有；放第一个，因为英文下这条页签条已经要横向滚动）；文档、看板、设计系统的右栏用同一条页签条（`panel/SideTabs.tsx` 的 `SideTabs` / `ColumnTabs`）。页签条的样式从 `.panel .tabs` 挪到共用的 `.side-tabs`。本文 §3 的“Conversation 不动”是当时的范围。

## 6.2 之后：代码并进文件

[side-tabs.md](./side-tabs.md) 把检查器的「代码」页签和「文件」页签合成一个「文件」页签（先文件树，点进看源码，跟着选择定位），并接到幻灯片、动效和看板（看板的「代码」面板成了可编辑的「文件」页签）。本文 §3 里「看板 Sources / Code 不动」是当时的范围。

## 7. 还开着的问题

- **页签条在很窄的检查器里**（用户把宽度拖到 260）会横向滚动，没有可见翻页按钮；键盘和触控板能到，默认 312px 下五个页签正好放得下。若有人嫌找不到，再加一个小溢出处理。
- **其他类型接文件列表**：列表 / 预览 / 复制与类型无关，缺的是每种类型的「用上它」，等有人要再做。
- **设计系统**没有右栏，本版与它无关。

## 8. 参考

- 代码：`components/panel/RightPanel.tsx`、`components/canvas/FilesPane.tsx`、`components/panes.tsx`、`components/SyncStatus.tsx`、`panes.ts`、`sideWidth.ts`。
- 设计说明：[files-pane.md](./files-pane.md)、[side-columns.md](./side-columns.md)、[project-kinds.md](./project-kinds.md)。
- MUI 基础主题：[#672](https://github.com/tingly-dev/tingly-design/issues/672)。
- 需求与讨论：issue [#674](https://github.com/tingly-dev/tingly-design/issues/674)。
