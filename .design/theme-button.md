# 主题入口：顶栏一个"主题"按钮，不放侧栏页签

状态：**已实现**（[#1088](https://github.com/tingly-dev/tingly-design/issues/1088)）。§2 是现行契约，§1 是做这个决定时的样子，§3–4 是理由和没选的，§6 是还开着的。

## 1. 背景

决定之前，"作品穿哪个主题"有三种入口、两种名字：

| 类型 | 入口 | 位置 | 代码 |
|---|---|---|---|
| 画布 | 右侧面板的"主题"页签（`PanelTab` 的 `'theme'`） | 侧栏页签 | `panel/RightPanel.tsx`（`themeAvailable`）、`panel/theme/ThemeTab.tsx`、`DsInstall.tsx`、`DsUpdateBadge.tsx`、`dsSync.ts`、`themeApply.ts` |
| 幻灯片 | 同上（所有页 / 这一页，HTML 幻灯片连 `deck.css`） | 侧栏页签 | 同上 |
| 文档 | 顶栏"主题"按钮（`BarButton` + `Palette`，`data-theme-button`）→ `DocTheme` 弹层 | 顶栏 | `docs/DocsApp.tsx`、`docs/DocTheme.tsx`、`docs/docLookState.ts` |
| 设计系统 | 顶栏"预览为…"菜单：选系统的哪个主题来看，不改作品 | 顶栏，另一个名字和图标 | `ds/DsApp.tsx` → `PreviewAs.tsx` |
| 看板 | 顶栏"预览为…"菜单：页面亮 / 暗 | 顶栏，另一个名字和图标 | `dash/DashApp.tsx` → `PreviewAs.tsx` |
| 动效 | 没有（不能装入设计系统，颜色写在场景里） | — | — |

画布和幻灯片把主题做成检查器的第五个页签，和属性 / 代码 / Tweaks / 文件挤在一条会横向滚动的页签条里，打开它还会收起图层树；可主题是整个作品的，不是选中元素的（`RightPanel` 里的注释已经这么说）。文档因为没有检查器，主题一直在顶栏，结果反倒像"另类"。[cross-kind-consistency.md](./cross-kind-consistency.md) P5 当时的取向是"已经在检查器里的保持原处"，[project-theme.md](./project-theme.md) §7 把"位置"留作未定。

编辑器自己的外观（亮 / 暗外壳）在顶栏最右的"更多"菜单里，是编辑器的设置，不是作品的主题，不在本决定之内（[top-bar.md](./top-bar.md)、[editor-themes.md](./editor-themes.md)）。

## 2. 决定（现行契约）

**主题不放侧栏页签。每种有主题的类型都在共用顶栏的同一个位置放一个"主题"按钮，同一个图标、同一个名字；各类型只是点开后的内容不同。**

- `TopBar` / `KindTopBar` 有一个 `theme` 槽（`ThemeSlot`，`components/ThemeButton.tsx`）和一个 `file` 槽（类型的 `FileMenu`）。顶栏按 `children`（类型自己的动作）→ 主题按钮 → Import / Export 的顺序画，所以主题按钮在每种类型里都紧挨 Import / Export 左边。类型只交内容，不自己画按钮。
- 按钮是 `BarButton`：`Palette` 图标，名字恒为 `common.theme.button`（Theme / 主题），悬停提示是类型自己的一句（`panel.theme.hintDesign` / `hintSlides`、`docs.theme.hint`、`ds.app.themeHint`、`dash.bar.themeHint`），`data-theme-button`；作品穿着主题时 `data-worn` 点亮（强调色），打开时 `aria-expanded`。
- 两种内容：
  - **`panel`**：弹层（`.popmenu.themepop`，`role="dialog"`，340px 宽，高度到窗口为止、超出滚动），点外面或按 Esc 关上（焦点回到按钮）。画布 / 幻灯片放 `ThemeTab`（主题卡片、原样、所有页 / 这一页、装入、有更新与同步、色板与对比度、字体），由 `useThemeSlot()` 给出：索引里有 `theme` 记录时点亮；宿主关掉设计系统（`supports('designSystems')` 为假）时没有这个按钮。文档放 `DocTheme`（自己的样子或系统主题、字体、装入与同步），开合由文档自己控制（`open` / `onOpenChange`），因为微信预览的"更改…"要能把它打开。
  - **`preview`**：共用 `Menu`，标题"预览为"，每个选项一个单选，最后一行 `common.preview.only`（"只改显示，不改作品"），悬停提示带着现在预览的是哪个。设计系统给它的主题（只有一个主题时不画按钮），看板给亮 / 暗。这守住 P5 区分的那条轴：同一个按钮，弹层自己说明它不改作品。
- 动效没有主题，就不画按钮（不放空控件）；动效有了主题时进同一个槽。
- `PanelTab` 没有 `'theme'`；检查器的页签是属性 / 代码 / Tweaks / 文件（画布）/ 内容 / 效果（动效），图层树不再因为主题收起。`PreviewAs` 组件已删除。

## 3. 为什么

- **一个问题一个家**（UX #1、#12）："这件作品穿什么"是整件作品的问题，回答它的地方应在作品级的顶栏，而不在跟随选中元素的检查器里。
- **一个词一个意思**（#3）：今天同一件事叫"主题"（文档、画布、幻灯片）和"预览为"（设计系统、看板），位置也分两处；统一成一个按钮一个名字。
- **少噪声**（#9）：检查器少一个页签，页签条在默认宽度下不再挤，打开主题也不再收起图层树。
- **差异放进弹层**：各类型的主题机制确实不同（画布和幻灯片改文件里的值，文档只存 `theme` 记录，设计系统和看板只改预览），统一的是入口，不是机制；把差异留在弹层里，正是 P5"只统一位置、不合并内容"的取向，只是位置从"各自原处"收紧成"顶栏这一处"。

## 4. 没选的

- **保持现状、只统一名字**：画布和幻灯片的入口仍在侧栏，文档仍是唯一在顶栏的那个，问题没解决。
- **反过来让文档也进侧栏**：文档没有检查器（[cross-kind-consistency.md](./cross-kind-consistency.md) 的既定选择），为一个页签造一个侧栏不划算。
- **把作品设置都并进一个"外观与设置"弹层**：P5 讨论过，弹层会变得很高、什么都装；这里只收主题。
- **"预览为"另留一个按钮**：设计系统和看板的预览就是"看哪个主题"，两个按钮又回到一个意思两个名字。

## 5. 后果

- **功能不丢**：主题卡片、原样、所有页 / 这一页、装入系统、有更新与同步、对比度提示、文档字体、设计系统主题预览、看板亮暗、一步撤销与 toast 的 Undo 都在原来的组件里，只是宿主从页签变成弹层；`theme_switch`、`design_system_theme`、`doc_theme` 照旧检查它们。
- **跟着改了的**：[project-kinds.md](./project-kinds.md) 矩阵的"主题"行、[top-bar.md](./top-bar.md) 的区域表、[project-theme.md](./project-theme.md) 的位置、[right-panel.md](./right-panel.md) 的页签清单、用户指南和两份 skill 的措辞。
- **e2e**：`theme_switch` / `design_system_theme` 从顶栏的 `[data-theme-button]` 打开 `.themepop`，并检查检查器里没有主题页签、Esc 关上弹层；`ds`、`ds_ask`、`export_menu`、`theme` 用同一个按钮打开预览菜单；`baseline` 的状态改名为 `canvas-theme`（打开弹层截图），旧的 `canvas-theme-tab` 基线作废，新状态在下次手动重录前报"还没有基线"。

## 6. 还没定的

- 按钮的位置定为紧挨 Import / Export 左边（`file` 槽）；如果以后类型动作变多，是否把主题和导入导出视作一组、中间加分隔，还没定。
- 画布的主题卡片在弹层里的宽度和高度上限；卡片多时是否分组折叠。
