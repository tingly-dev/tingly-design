# 主题入口：顶栏一个"主题"按钮，不放侧栏页签

状态：**已决定，待实施**（[#1088](https://github.com/tingly-dev/tingly-design/issues/1088)）。本文是决策记录：背景、决定、后果；实施时把它改写成现行契约。

## 1. 背景

"作品穿哪个主题"现在有三种入口、两种名字：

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

## 2. 决定

**主题不放侧栏页签。每种类型都在共用顶栏的同一个位置放一个"主题"按钮，同一个图标、同一个名字；各类型只是点开后的弹层内容不同。**

- `TopBar` 有一个主题位（`ThemeButton`：`BarButton`、`Palette` 图标、一个 i18n 名字、作品穿着主题时点亮、`data-theme-button`），位置固定在类型动作里、Import / Export 之前。类型把弹层内容交给它，就像把导出项交给 `FileMenu`；类型不自己画按钮。
- 弹层内容：
  - 画布 / 幻灯片：现在 `ThemeTab` 的全部内容（主题卡片、原样、范围、装入、有更新与同步、对比度提示），原样搬进弹层。
  - 文档：`DocTheme`，不变。
  - 设计系统：选这个系统的哪个主题来看（今天 `PreviewAs` 的选项）。
  - 看板：页面亮 / 暗（今天 `PreviewAs` 的选项）。
  - 只改预览的弹层要写明"只改显示，不改作品"，保住 P5 区分的那条轴。
- 动效现在没有主题，就不画按钮（不放空控件）；动效有了主题时进同一个位置。
- `PanelTab` 去掉 `'theme'`；检查器的页签只剩属性 / 代码 / Tweaks / 文件（以及有的类型的内容 / 效果）。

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

- **要迁的位置**：`RightPanel.tsx` 的主题页签和 `themeAvailable`；`ThemeTab` 换成弹层内容（组件可留，宿主从页签变成弹层）；`DocsApp.tsx` 的自画按钮改用 `TopBar` 的主题位；`DsApp.tsx`、`DashApp.tsx` 的 `PreviewAs` 改成主题位的弹层（`PreviewAs` 合进 `ThemeButton` 或被它包住，只留一份措辞）；`panes.ts` 的 `PanelTab`；i18n 的 `panel.tabs.theme`、`common.preview.*` 和顶栏按钮的名字，英中一起改。
- **对共用顶栏的要求**：`TopBar` 接一个可选的 `theme` 槽（弹层内容 + 是否点亮），没有就不画；弹层用共用的弹出层，宽度要放得下画布的主题卡片，窄窗口时可滚动；宿主关掉设计系统能力（`supports('designSystems')` 为假）时画布、幻灯片不画这个按钮，和今天不画页签一致。
- **功能不丢**：主题卡片、原样、所有页 / 这一页、装入系统、有更新与同步、对比度提示、文档字体、设计系统主题预览、看板亮暗、一步撤销与 toast 的 Undo。
- **跟着改**：[project-kinds.md](./project-kinds.md) 矩阵的"主题"行、[top-bar.md](./top-bar.md) 的区域表、[project-theme.md](./project-theme.md)、[right-panel.md](./right-panel.md) 的页签清单、自身设计稿的 "Top bar in six kinds" 板，以及截图。
- **受影响的 e2e**：`theme_switch`、`design_system_theme`、`doc_theme`、`export_menu`、`theme`（看板预览）、`ds`（预览为）、`baseline`（`canvas-theme-tab` 状态），以及检查器页签条的 `side_resize` / `chat_panel`。

## 6. 还没定的

- 按钮在类型动作中的确切顺序（模式视图之后、播放 / 放映之前，还是紧挨 Import / Export），实施时在自身设计稿上定。
- 画布的主题卡片在弹层里的宽度和高度上限；卡片多时是否分组折叠。
