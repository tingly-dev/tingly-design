# i18n 词条与编辑器 CSS 去重

状态：**已实施**（2026-12）。改动只删重复、只换 key 的引用：任何用户可见文案、DOM 类名和组件行为都不变。附录 A 是英文值重复的完整清单；CSS 重复选择器的完整清单在 §4.3。

## 1. 背景与范围

`.research/refactor-audit.md` 盘点到 i18n 英文值重复约 189 处、CSS 重复选择器约 45 处，当时判断"有意保留"。这次单独处理。

范围：

- `packages/i18n/src/locales/en|zh/*.ts`：重复值、死 key、en/zh 成对与占位符。
- `apps/editor/src/styles/*.css`：重复选择器与重复声明块。

不在范围：`.claude/skills/`、PR #471、示例项目里的作品文件、全仓格式化、依赖变更。

## 2. 方法

只读盘点用一次性脚本完成（脚本不入库）：

- i18n：加载 `locales/en` 与 `locales/zh` 的 bundle，按叶子值分组（复数 `_one` / `_other` 折到同一 stem），再在 `apps/editor/src`、`apps/server/src`、`packages/{core,import,sandbox}/src` 里找每个 key 的字面引用和模板拼接前缀（`X.${…}`）。
- CSS：按花括号解析 22 个文件（共 1806 条顶层/媒体查询内的规则），比较同一上下文里的选择器与声明块，并区分"同一选择器多次出现"与"同一组声明挂在不同选择器上"。

三条硬规则：

1. **英文值相同、中文不同 → 不合并。** 合并会改变中文界面。
2. **由模板拼出的 key → 不删。** 只凭"搜不到字面量"不能证明它没人用。
3. **CSS 只合并字面完全一致、且不改变任何元素计算值的规则。** 不重排优先级，不合并不同作用域，不动动态生成的样式。

## 3. i18n

### 3.1 数量

| 项 | 数量 |
|---|---|
| 起始英文 key（复数折 stem 后） | 3163 |
| 英文值重复的组 | 242（涉及 637 个 key） |
| 其中 en、zh 值都重复的组 | 177 |
| 其中英文同值、中文值不同的组 | 65 |
| 合并删除的 key（第 2、3 批） | 36 |
| 删除的死 key（第 4 批） | 36 |
| 现在英文 key | 3091 |

### 3.2 分类与决定

| 类别 | 判断 | 处理 |
|---|---|---|
| 同一个通用动作/名词，en、zh 都相同 | 可共享一个 `common.*` key | **合并且删除旧 key** |
| 同一个功能里的同一标签，en、zh 都相同 | 可共享功能内的一个 key | **合并且删除旧 key** |
| 英文同值、中文不同 | 语义已按中文分开 | **保留，写明理由** |
| 英文同值、中文相同，但一个是字段名词（Title / Name / Text）、一个是作品数据（模板名、尺寸名） | 未来会分叉，且改词会影响作品 | **保留** |
| 运行时拼出来的 key（`common.shortcut.<id>`、`prompt.history.<state>`、`palette.*`、`importer.materialShort.<m>`、`app.actor.<a>`、`app.pointer.<p>`、`ds.nav.<id>`、`errors.<key>` 等） | 没有字面量不代表没人用 | **保留，不参与去重** |
| 全仓无引用，也不在已知动态前缀下 | 死 key | **第 4 批单独删除** |

### 3.3 合并清单（第 2 批：共享 `common.*`）

共 17 组、删除 23 个 key；每个旧 key 的引用全部改为保留的 key。

| 保留 | 删除 |
|---|---|
| `common.close` | `launcher.pptx.close`、`expand.close`、`slides.pptx.close` |
| `common.transfer.export` | `canvas.export.title`、`motion.export.start` |
| `common.apply` | `canvas.crop.apply`、`slides.layout.apply`（`common.apply` 原本无引用，本批启用） |
| `common.cancel` | `canvas.crop.cancel`、`motion.export.cancel` |
| `common.done` | `slides.layout.done` |
| `common.pane.files` | `files.label` |
| `common.transfer.label.copyPng` | `canvas.menu.copyPng`、`docs.blockbar.copyPng` |
| `common.back` | `prototype.back`（`common.back` 原本无引用，本批启用） |
| `common.copy` | `docs.wechat.copy` |
| `common.more` | `common.topbar.more` |
| `common.open` | `launcher.folder.open` |
| `common.remove` | `launcher.new.dataClear` |
| `common.search` | `search.open`（`common.search` 原本无引用，本批启用） |
| `common.shortcut.presentHere` | `slides.toolbar.presentFromCurrent` |
| `common.pane.chat` | `prompt.chat.label` |
| `common.pane.inspector` | `panel.label` |
| `common.transfer.import` | `importer.here.button` |

### 3.4 合并清单（第 3 批：同一功能内）

共 12 组、删除 13 个 key。

| 保留 | 删除 |
|---|---|
| `slides.toolbar.present` | `slides.slideProps.present`、`slides.present.label` |
| `slides.present.next` | `slides.present.nextSlide` |
| `slides.toolbar.deckName` | `slides.deckProps.nameLabel` |
| `motion.export.fps` | `motion.motionProps.fps` |
| `aiSettings.title` | `aiSettings.menu` |
| `files.preview.openNew` | `files.menu.openNew` |
| `docs.deleted.button` | `docs.deleted.menu` |
| `docs.comments.title` | `docs.app.comments` |
| `launcher.trash.title` | `launcher.trash.open` |
| `prompt.chat.newConversation` | `prompt.context.new` |
| `prompt.history.title` | `prompt.history.button` |
| `ds.families.deleteName` | `ds.assets.deleteName` |

### 3.5 保留的重复及理由

**中文不同（65 组）** —— 英文撞值只是巧合，中文已经说明它们不是同一个词。例：

- `app.tool.text` = 文字 vs `docs.block.p` = 正文
- `common.none` = 无 vs `slides.transition.none` = 不用
- `panel.field.w` = 宽 vs `panel.field.width` = 宽度
- `prompt.chat.stateFailed` = 没能完成 vs `prompt.history.error` = 失败
- `common.rename` = 重命名 vs `docs.tab.rename` = 改名
- `common.cancel` 与 `slides.pptx.cancel`（"取消导出"）在英文都是 Cancel，中文不同

**同值但语义不同或会影响作品（保留）**：

- 字段名词：`Title`（9 个 key）、`Name`（8 个）、`Text`（8 个）、`Slides`（6 个）。同一个英文单词在不同面板里是不同字段，中文也可能分叉。
- 作品数据：`templates.productSpec.name` 与 `templates.productSpec.sampleTitle` 都叫 "Product spec"，但一个写进索引、一个写进示例文件；`canvas.boardSize.classic` 与 `canvas.crop.ratios.fourThree` 都是 "4:3"，一个是尺寸名、一个是裁剪比例。
- 动态查表：见 §3.2 最后两行；这些 key 由类型或运行时拼接，删除会在某个分支下变成显示 key 本身。

**同值、同中文、但没合并的**：主要是"同一个词在不同数据表里"（快捷键表、命令面板、导入格式短名），合并需要改表结构，超出"只换 key 引用"的范围。

### 3.6 死 key（第 4 批）

全仓（`apps/`、`packages/`、`e2e/`、`scripts/`，排除 `locales/`）搜不到引用，且不在任何动态前缀下，共 36 个：

```
common.confirm, common.duplicate, common.loading, common.ok, common.reset, common.untitled,
common.transfer.label.frame, common.image.saveHint, common.image.making,
docs.app.allProjects, docs.app.saving, docs.app.saved, docs.app.offline, docs.app.journal, docs.tab.rename,
motion.bar.allProjects, motion.bar.saving, motion.bar.connected, motion.bar.offline, motion.bar.journal,
dash.bar.allProjects, dash.bar.saving, dash.bar.connected, dash.bar.offline, dash.bar.journal,
launcher.pptx.importing, launcher.folder.groupPath,
canvas.crop.hint, canvas.move.failed,
expand.picture.current, expand.picture.preview,
prompt.chat.noAnswer, files.what, panel.ds.none, slides.toolbar.slides, versions.saveHint
```

`docs.app.*`、`motion.bar.*`、`dash.bar.*` 是状态条统一到 `common.sync.*` 后的残留；其余多为入口改版后留下的旧文案。删除同时发生在 en 和 zh。

### 3.7 en/zh 成对与占位符

`packages/i18n/test/locales.test.ts` 继续通过：zh 与 en 的 key 完全一致、每条译文保留英文占位符、没有空字符串、代码里出现的字面 key 都存在、注释外没有汉字。本次没有发现缺失 key；重复值不影响占位符一致性（同值组的占位符本来相同）。

## 4. CSS

### 4.1 数量

| 项 | 数量 |
|---|---|
| 文件 / 规则 | 22 / 1806 |
| 跨文件同名选择器组 | 11 |
| 同一上下文里同名选择器多次出现 | 17 |
| 相邻且字面完全一致的声明块 | 4 |
| 同一组声明挂在不同选择器上 | 125 |

### 4.2 合并的规则（5 处）

| 文件 | 改动 | 依据 |
|---|---|---|
| `design-system.css` | 删除 `.btn.danger { color: var(--danger) }` | 与 `panel.css` 的规则逐字相同；`.btn` 家族本来就在 `panel.css` |
| `search.css` | 删除 `.files-preview .fp-foot { … }` | 与 `canvas.css` 同名选择器的前六条声明逐字相同，且少了字号/颜色；两份 CSS 总是同时加载，删掉不改变计算值 |
| `dialogs.css` | `.keyrows dt`、`.keyrows dd` 合并为一条选择器列表 | 相邻、声明都是 `margin: 0` |
| `launcher.css` | `.ltools`、`.lhead .tools` 合并 | 相邻、声明逐字相同 |
| `launcher.css`（`@media (max-width: 760px)`） | 两条 `display: none` 规则合并为一条选择器列表 | 相邻、声明逐字相同 |

### 4.3 保留的重复（17 组同名选择器）

| 选择器 | 位置 | 决定与理由 |
|---|---|---|
| `.chat-composer > .tools` | agent-dock.css ×2 | 保留：后一条补 `flex-wrap` / `row-gap`，是有意的追加 |
| `:root` | base.css、shell.css | 保留：变量按文件分组（基础 token / 外壳高度），不是重复 |
| `*` | base.css ×2 | 保留：一条 `box-sizing`，一条滚动条，关注点不同 |
| `.files-preview .fp-foot` | canvas.css、search.css | **已合并**（见 4.2） |
| `.lp-ds` | design-system.css ×2 | 保留：后一条补 flex/背景，有意的追加 |
| `.btn.danger` | design-system.css、panel.css | **已合并**（见 4.2） |
| `.doctools button, .bubble button` | docs.css ×2 | 保留：后一条补布局和过渡，有意的追加 |
| `.lmodal` | launcher.css ×2 | 保留：前一条定义局部变量，后一条是遮罩布局 |
| `.linkish` | launcher.css、topbar.css | 保留：topbar 在 launcher 的基础上加了 `margin-left`，是扩展 |
| `.lp-empty` | launcher.css、slides.css | 保留：两处不同组件的同名类，改类名超出本次范围 |
| `.ldialog .folder` | launcher.css ×2 | 保留：后一条只补 `box-sizing` |
| `.ldialog .folder:focus-within` | launcher.css ×2 | 保留：后者用 `--focus-ring` 覆盖前者的阴影，是有意的层叠 |
| `.ldialog .folder .input` | launcher.css ×2 | 保留：后一条补高度与透明背景 |
| `.mlanes` | motion.css ×2 | 保留：两份不同布局里的同名容器 |
| `.refsdlg ul` | references.css ×2 | 保留：后者覆盖 `max-height`，有意的层叠 |
| `.srow` | search.css、topbar.css | 保留：两处不同组件的同名类，改类名超出本次范围 |
| `.menu .mi` | shell.css ×2 | 保留：后一条只补 `position: relative` |

### 4.4 不能合并的伪元素规则

`motion.css` 里 `.mscrub::-webkit-slider-runnable-track` 与 `.mscrub::-moz-range-track` 声明相同（`height: 100%; background: transparent`），但**没有合并**：浏览器遇到不认识的伪元素会使整条选择器列表失效；写在一起会让 Firefox/Chrome 各自丢掉另一条。这类重复必须按引擎分开写。

### 4.5 同一组声明挂在不同选择器（125 组）

这些多是 2–4 行的 flex/gap 惯用组合，例如 `display: flex; align-items: center; gap: …`。它们不是一个选择器写了两遍，而是不同组件各自需要同样的布局。合并只能：

- 把多个选择器塞进一条规则——会把规则从各自的位置搬走，改变层叠；或
- 抽成工具类——要改 JSX 的 `className`，本次明确不做。

所以只登记，不合并。

## 5. 提交与验证

批次（每批一个 commit；每批一个 PR，本地验证后 squash 合并）：

1. 本说明 + 索引。
2. CSS 去重（4 个文件，5 处）。
3. i18n 第 2 批：共享 `common.*`。
4. i18n 第 3 批：功能内合并。
5. i18n 第 4 批：死 key。

每批跑：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`。CSS 批次另跑受影响的 e2e（`dialogs`、`launcher`、`search`、`files`），覆盖浅色/深色、英文/中文；i18n 批次另跑 `pnpm e2e i18n`。结果见各 PR。

## 6. 风险与没覆盖的

- **动态 key**：死 key 的判定依赖"字面引用 + 已知前缀"。代码里若有更隐蔽的拼接（数组 join、反射式查表），可能误删；本次对每个候选都做了全仓 grep 和前缀核对，并避开所有动态前缀。
- **同类名碰撞**：`.srow`、`.lp-ds`、`.lp-empty` 是真实的类名碰撞（不同组件用了同一个类），不是重复代码。修法是改类名或引入作用域，会动 DOM，单独评估。
- **视觉验证**：用 e2e 套件的截图与页面断言，没有逐像素 diff；基线本身已有 WARN。
- **没动的重复**：65 组中文不同的值、字段名词、作品数据、动态表 key；以及 125 组跨选择器的相同声明。理由见上。

---

## 附录 A：英文值重复全表（改动前的基线）

按重复 key 数从多到少排列。标 `zh≠` 的组是英文同值、中文不同的组（一律保留）；未标的组仍需按 §3.2 的语义判断。第 2、3 批删掉的 key 见 §3.3 / §3.4，第 4 批的死 key 见 §3.6。

- `Title`
  - `launcher.new.titleField`
  - `importer.dialog.titleField`
  - `canvas.note.titleLabel`
  - `panel.item.title`
  - `panel.el.textStyles.title`
  - `slides.layout.slot.title`
  - `slides.slideProps.title`
  - `starter.slideTitle`
  - `cli.wizard.title`
- `Name`
  - `launcher.new.name`
  - `launcher.sort.name`
  - `launcher.list.name`
  - `panel.canvas.name`
  - `panel.field.name`
  - `slides.deckProps.name`
  - `motion.motionProps.name`
  - `ds.color.name`
- `Text` · zh≠ "文字" vs "正文"
  - `app.tool.text` ("文字")
  - `canvas.text.placeholder` ("文字")
  - `panel.role.text` ("文字")
  - `panel.theme.groups.text` ("文字")
  - `panel.el.text` ("文字")
  - `expand.field.text` ("文字")
  - `docs.block.p` ("正文")
  - `starter.lookKit.groupText` ("文字")
- `None` · zh≠ "无" vs "不用"
  - `common.none` ("无")
  - `launcher.new.dsNone` ("不用")
  - `slides.transition.none` ("无")
  - `slides.build.none` ("无")
  - `motion.anim.none` ("无")
  - `prototype.none` ("无")
- `Slides` · zh≠ "幻灯片" vs "演示" vs "Slides"
  - `launcher.kind.slides.name` ("幻灯片")
  - `canvas.boardGroup.slides` ("演示")
  - `slides.strip.label` ("幻灯片")
  - `slides.toolbar.slides` ("幻灯片")
  - `claudeDesign.kind.slides` ("Slides")
  - `search.group.slides` ("幻灯片")
- `, `
  - `launcher.pptx.sep`
  - `importer.listSeparator`
  - `slides.pptx.list`
  - `motion.formatNote.listSeparator`
  - `dash.listSep`
  - `importReport.listSep`
- `Size` · zh≠ "尺寸" vs "字号"
  - `launcher.new.size` ("尺寸")
  - `panel.field.size` ("尺寸")
  - `motion.bar.formats` ("尺寸")
  - `motion.export.size` ("尺寸")
  - `ds.type.fontSize` ("字号")
  - `cli.wizard.size` ("尺寸")
- `All projects` · zh≠ "全部项目" vs "所有项目"
  - `launcher.projectMenu.home` ("全部项目")
  - `launcher.allProjects` ("全部项目")
  - `app.open.home` ("全部项目")
  - `motion.bar.allProjects` ("所有项目")
  - `docs.app.allProjects` ("所有项目")
  - `dash.bar.allProjects` ("所有项目")
- `Fast AI`
  - `prompt.bar.fastAi`
  - `prompt.chat.fast`
  - `prompt.history.fast`
  - `aiSettings.fast`
  - `app.actor.fast-edit`
  - `app.pointer.fast-edit`
- `Undo`
  - `common.undo`
  - `common.shortcut.undo`
  - `launcher.group.undo`
  - `app.actor.undo`
  - `app.pointer.undo`
- `Double-click to rename`
  - `common.topbar.rename`
  - `slides.toolbar.renameHint`
  - `ds.app.renameHint`
  - `docs.title.renameHint`
  - `dash.title.renameHint`
- `Design system`
  - `launcher.kind.design-system.name`
  - `launcher.new.ds`
  - `ds.app.label`
  - `starter.lookKit.coverKicker`
  - `search.group.design-system`
- `Artboard`
  - `app.tool.frame`
  - `canvas.boardSize.artboard`
  - `panel.role.artboard`
  - `panel.board.title`
  - `panel.embed.title`
- `Line` · zh≠ "直线" vs "线条"
  - `app.shape.line` ("直线")
  - `panel.item.line` ("直线")
  - `panel.item.lineSection` ("线条")
  - `panel.field.line` ("线条")
  - `slides.shape.line` ("直线")
- `Notes` · zh≠ "备注" vs "说明" vs "批注" vs "纪要"
  - `panel.role.notes` ("备注")
  - `slides.present.toggleNotes` ("备注")
  - `slides.convert.report.notes` ("说明")
  - `motion.notes.toggle` ("批注")
  - `templates.meetingNotes.tabTitle` ("纪要")
- `Close`
  - `common.close`
  - `launcher.pptx.close`
  - `expand.close`
  - `slides.pptx.close`
- `Duplicate` · zh≠ "复制一份" vs "复制" vs "创建副本"
  - `common.duplicate` ("复制一份")
  - `common.shortcut.duplicate` ("复制一份")
  - `common.item.duplicate` ("复制")
  - `canvas.menu.duplicate` ("创建副本")
- `Reset` · zh≠ "重置" vs "还原"
  - `common.reset` ("重置")
  - `canvas.crop.reset` ("重置")
  - `panel.embed.reset` ("还原")
  - `slides.present.timerReset` ("重置")
- `Speaker notes` · zh≠ "演讲备注" vs "演讲者备注"
  - `common.shortcut.presentNotes` ("演讲备注")
  - `common.transfer.label.notes` ("演讲者备注")
  - `slides.stage.notesLabel` ("演讲者备注")
  - `slides.present.notes` ("演讲者备注")
- `Saving…`
  - `common.sync.busy`
  - `motion.bar.saving`
  - `docs.app.saving`
  - `dash.bar.saving`
- `Export`
  - `common.transfer.export`
  - `canvas.export.title`
  - `motion.export.start`
  - `palette.group.export`
- `Theme`
  - `appearance.theme`
  - `panel.tabs.theme`
  - `panel.theme.title`
  - `docs.theme.title`
- `Light` · zh≠ "浅色" vs "细" vs "轻" vs "亮色"
  - `appearance.mode.light` ("浅色")
  - `panel.el.weights.300` ("细")
  - `panel.el.shadows.sm` ("轻")
  - `dash.bar.light` ("亮色")
- `Canvas`
  - `launcher.kind.design.name`
  - `canvas.surface.label`
  - `panel.canvas.title`
  - `search.group.canvas`
- `Type` · zh≠ "类型" vs "文字"
  - `launcher.new.kind` ("类型")
  - `ds.nav.type` ("文字")
  - `ds.doc.kind.text` ("文字")
  - `ds.type.title` ("文字")
- `Folder`
  - `launcher.new.folder`
  - `launcher.folder.pickerPath`
  - `launcher.list.folder`
  - `importer.dialog.folder`
- `Claude Code`
  - `prompt.chat.claude`
  - `prompt.history.claude`
  - `aiSettings.claude`
  - `app.pointer.claude`
- `Placed {{name}}.` · zh≠ "已放上 {{name}}。" vs "已放置 {{name}}。"
  - `importer.canvas.placedOne` ("已放上 {{name}}。")
  - `files.placed` ("已放置 {{name}}。")
  - `slides.import.placedOne` ("已放上 {{name}}。")
  - `motion.import.placedOne` ("已放上 {{name}}。")
- `Play`
  - `app.view.play`
  - `panel.tweaks.play`
  - `motion.stage.play`
  - `cli.player.play`
- `Bold` · zh≠ "粗体" vs "粗"
  - `canvas.format.bold` ("粗体")
  - `panel.field.bold` ("粗体")
  - `panel.el.weights.700` ("粗")
  - `docs.format.bold` ("粗体")
- `Image`
  - `panel.role.image`
  - `panel.item.image`
  - `slides.layout.slot.image`
  - `docs.block.image`
- `{{message}}`
  - `cli.problems.badFile`
  - `cli.problems.issue`
  - `cli.problems.badDataset`
  - `cli.problems.badTokens`
- `Apply`
  - `common.apply`
  - `canvas.crop.apply`
  - `slides.layout.apply`
- `Cancel`
  - `common.cancel`
  - `canvas.crop.cancel`
  - `motion.export.cancel`
- `Done`
  - `common.done`
  - `prompt.history.done`
  - `slides.layout.done`
- `Loading…` · zh≠ "加载中…" vs "读取中…"
  - `common.loading` ("加载中…")
  - `launcher.loading` ("读取中…")
  - `search.loading` ("加载中…")
- `Rename` · zh≠ "重命名" vs "改名"
  - `common.rename` ("重命名")
  - `launcher.rename.menu` ("重命名")
  - `docs.tab.rename` ("改名")
- `New slide`
  - `common.shortcut.slideNew`
  - `slides.layout.pickNew`
  - `palette.cmd.new.slide`
- `Files`
  - `common.pane.files`
  - `files.label`
  - `search.group.files`
- `Saved {{name}}`
  - `common.transfer.saved`
  - `common.image.saved`
  - `motion.export.done`
- `Copy as PNG`
  - `common.transfer.label.copyPng`
  - `canvas.menu.copyPng`
  - `docs.blockbar.copyPng`
- `{{count}} artboard` · zh≠ "{{count}} 个画板" vs "{{count}} 块画板"
  - `launcher.kind.design.count` ("{{count}} 个画板")
  - `panel.templateValues.boards` ("{{count}} 块画板")
  - `importReport.line.artboards` ("{{count}} 个画板")
- `{{count}} artboards` · zh≠ "{{count}} 个画板" vs "{{count}} 块画板"
  - `launcher.kind.design.count` ("{{count}} 个画板")
  - `panel.templateValues.boards` ("{{count}} 块画板")
  - `importReport.line.artboards` ("{{count}} 个画板")
- `{{count}} component` · zh≠ "{{count}} 个组件" vs "{{count}} 个"
  - `launcher.kind.design-system.count` ("{{count}} 个组件")
  - `ds.glance.componentsN` ("{{count}} 个组件")
  - `ds.components.count` ("{{count}} 个")
- `{{count}} components` · zh≠ "{{count}} 个组件" vs "{{count}} 个"
  - `launcher.kind.design-system.count` ("{{count}} 个组件")
  - `ds.glance.componentsN` ("{{count}} 个组件")
  - `ds.components.count` ("{{count}} 个")
- `Dashboard` · zh≠ "看板" vs "Dashboard"
  - `launcher.kind.dashboard.name` ("看板")
  - `claudeDesign.kind.dashboard` ("Dashboard")
  - `search.group.dashboard` ("看板")
- `Doc`
  - `launcher.kind.docs.name`
  - `ds.nav.doc`
  - `docs.app.importLabel`
- `Motion`
  - `launcher.kind.motion.name`
  - `motion.stage.playerTitle`
  - `search.group.motion`
- `{{count}} row`
  - `launcher.new.dataRows`
  - `panel.tweaks.list`
  - `dash.result.rows`
- `{{count}} rows`
  - `launcher.new.dataRows`
  - `panel.tweaks.list`
  - `dash.result.rows`
- `A folder name can only use letters, digits, - and _, and must start with a letter or digit.`
  - `launcher.new.folderInvalid`
  - `importer.dialog.folderInvalid`
  - `cli.wizard.complaint.badName`
- `View`
  - `launcher.view.label`
  - `app.view.bar`
  - `palette.group.view`
- `Looking…`
  - `launcher.folder.checking`
  - `launcher.folder.pickerLoading`
  - `launcher.refs.loading`
- `Group` · zh≠ "分组" vs "编组" vs "组"
  - `launcher.list.group` ("分组")
  - `canvas.menu.group` ("编组")
  - `panel.role.group` ("组")
- `Restored` · zh≠ "恢复了" vs "已恢复"
  - `prompt.run.filesRestored` ("恢复了")
  - `docs.versions.restored` ("已恢复")
  - `versions.trigger.restore` ("已恢复")
- `New conversation`
  - `prompt.chat.newConversation`
  - `prompt.context.new`
  - `prompt.history.new`
- `Address`
  - `aiSettings.address`
  - `expand.field.href`
  - `templates.flowchart.s2t`
- `Change` · zh≠ "更换" vs "换一个" vs "改动"
  - `aiSettings.reusedChange` ("更换")
  - `importer.dialog.change` ("换一个")
  - `templates.retro.aCol` ("改动")
- `Default`
  - `aiSettings.source.default`
  - `slides.layout.default`
  - `starter.lookKit.cardDefault`
- `Placed {{count}} images.`
  - `importer.canvas.placedImages`
  - `slides.import.placedMany`
  - `motion.import.placedMany`
- `Scale content`
  - `app.tool.scale`
  - `panel.board.scale`
  - `panel.el.scale`
- `Rectangle`
  - `app.shape.rect`
  - `panel.item.rect`
  - `slides.shape.rect`
- `Medium`
  - `canvas.format.sizes.m`
  - `panel.el.weights.500`
  - `panel.el.shadows.md`
- `Italic`
  - `canvas.format.italic`
  - `panel.field.italic`
  - `docs.format.italic`
- `Text color` · zh≠ "文字颜色" vs "文字色"
  - `canvas.format.textColor` ("文字颜色")
  - `panel.field.textColorRow` ("文字色")
  - `panel.field.textColor` ("文字颜色")
- `Fill` · zh≠ "底色" vs "填充"
  - `canvas.format.fill` ("底色")
  - `panel.field.fill` ("填充")
  - `panel.el.mode.fill` ("填充")
- `Code`
  - `panel.tabs.code`
  - `dash.bar.code`
  - `dash.code.label`
- `Nothing selected`
  - `panel.empty.nothingSelected`
  - `slides.deckProps.nothingSelected`
  - `motion.motionProps.nothingSelected`
- `Shortcuts`
  - `panel.canvas.shortcuts`
  - `slides.deckProps.shortcuts`
  - `motion.motionProps.shortcuts`
- `Link`
  - `panel.role.link`
  - `expand.role.link`
  - `docs.format.link`
- `Shape`
  - `panel.role.shape`
  - `panel.item.shapeSection`
  - `ds.glance.shape`
- `Slide`
  - `panel.role.slide`
  - `slides.slideProps.heading`
  - `slides.strip.menu.label`
- `Scene`
  - `panel.role.scene`
  - `motion.stage.sceneMenu`
  - `motion.sceneProps.heading`
- `Design systems`
  - `panel.ds.title`
  - `panel.theme.systems`
  - `docs.theme.systems`
- `Time`
  - `panel.tweaks.time`
  - `motion.stage.time`
  - `cli.player.time`
- `Pause`
  - `panel.tweaks.pause`
  - `slides.present.timerPause`
  - `motion.stage.pause`
- `Background` · zh≠ "底色" vs "背景"
  - `panel.field.noteFill` ("底色")
  - `slides.slideProps.background` ("背景")
  - `motion.sceneProps.background` ("背景")
- `Layout` · zh≠ "布局" vs "版式"
  - `panel.el.layout` ("布局")
  - `slides.layout.layout` ("版式")
  - `slides.layout.untitled` ("版式")
- `Caption` · zh≠ "注释" vs "说明" vs "图片说明"
  - `panel.el.textStyles.caption` ("注释")
  - `slides.layout.slot.caption` ("说明")
  - `docs.image.caption` ("图片说明")
- `Picture`
  - `expand.role.picture`
  - `docs.image.label`
  - `linked.panel.picture`
- `Cover`
  - `slides.layout.starter.cover`
  - `motion.stage.whereCover`
  - `motion.stage.cover`
- `Quote` · zh≠ "引用" vs "引文"
  - `slides.layout.starter.quote` ("引用")
  - `slides.layout.slot.quote` ("引文")
  - `docs.block.quote` ("引用")
- `Text colour` · zh≠ "文字色" vs "文字颜色"
  - `slides.slideProps.textColor` ("文字色")
  - `motion.sceneProps.textColor` ("文字色")
  - `docs.format.color` ("文字颜色")
- `Present`
  - `slides.slideProps.present`
  - `slides.toolbar.present`
  - `slides.present.label`
- `Speed`
  - `motion.bar.speed`
  - `motion.motionProps.speed`
  - `cli.player.speed`
- `Format` · zh≠ "格式" vs "尺寸"
  - `motion.export.format` ("格式")
  - `docs.toolbar.label` ("格式")
  - `cli.player.format` ("尺寸")
- `Usage`
  - `ds.color.usage`
  - `ds.type.usage`
  - `ds.families.usagePlaceholder`
- `Quarterly review` · zh≠ "季度回顾" vs "季度汇报"
  - `starter.lookKit.titleSample` ("季度回顾")
  - `starter.lookKit.eyebrowSample` ("季度回顾")
  - `templates.quarterly.name` ("季度汇报")
- `Docs` · zh≠ "Docs" vs "文档"
  - `claudeDesign.kind.docs` ("Docs")
  - `search.group.docs` ("文档")
  - `templates.wireframe.b1Nav3` ("文档")
- `Review` · zh≠ "批阅" vs "确认"
  - `review.pane.label` ("批阅")
  - `review.title` ("批阅")
  - `templates.flowchart.s4t` ("确认")
- `Back`
  - `common.back`
  - `prototype.back`
- `Copy`
  - `common.copy`
  - `docs.wechat.copy`
- `Delete`
  - `common.delete`
  - `common.shortcut.delete`
- `Resize {{name}}` · zh≠ "调整{{name}}的宽度" vs "调整{{name}}的高度"
  - `common.resizeSide` ("调整{{name}}的宽度")
  - `common.resizeBand` ("调整{{name}}的高度")
- `More`
  - `common.more`
  - `common.topbar.more`
- `Open`
  - `common.open`
  - `launcher.folder.open`
- `Redo`
  - `common.redo`
  - `common.shortcut.redo`
- `Remove`
  - `common.remove`
  - `launcher.new.dataClear`
- `Search`
  - `common.search`
  - `search.open`
- `Keyboard shortcuts` · zh≠ "快捷键" vs "键盘快捷键"
  - `common.shortcut.title` ("快捷键")
  - `palette.cmd.app.shortcuts` ("键盘快捷键")
- `Present from this slide`
  - `common.shortcut.presentHere`
  - `slides.toolbar.presentFromCurrent`
- `Conversation`
  - `common.pane.chat`
  - `prompt.chat.label`
- `Properties panel`
  - `common.pane.inspector`
  - `panel.label`
- `Import`
  - `common.transfer.import`
  - `importer.here.button`
- `Markdown`
  - `common.transfer.label.markdown`
  - `importer.materialShort.markdown`
- `This slide` · zh≠ "当前这一页" vs "这一页"
  - `common.transfer.hint.slideOne` ("当前这一页")
  - `panel.theme.scopeOne` ("这一页")
- `Appearance`
  - `appearance.title`
  - `panel.el.appearance`
- `Dark` · zh≠ "深色" vs "暗色"
  - `appearance.mode.dark` ("深色")
  - `dash.bar.dark` ("暗色")
- `Claude`
  - `appearance.mode.claude`
  - `app.actor.claude`
- `The address must start with http:// or https://.`
  - `errors.badBaseUrl`
  - `aiSettings.badUrl`
- `{{count}} minute ago`
  - `launcher.ago.minutes`
  - `dash.ago.minutes`
- `{{count}} minutes ago`
  - `launcher.ago.minutes`
  - `dash.ago.minutes`
- `{{count}} hour ago`
  - `launcher.ago.hours`
  - `dash.ago.hours`
- `{{count}} hours ago`
  - `launcher.ago.hours`
  - `dash.ago.hours`
- `{{count}} day ago`
  - `launcher.ago.days`
  - `dash.ago.days`
- `{{count}} days ago`
  - `launcher.ago.days`
  - `dash.ago.days`
- `Import HTML or SVG`
  - `launcher.importTile.name`
  - `importer.dialog.title`
- `Blank`
  - `launcher.new.lookBlank`
  - `templates.blank`
- `projects/{{name}} already exists.`
  - `launcher.new.folderTaken`
  - `importer.dialog.folderTaken`
- `Your sizes`
  - `launcher.new.sizeMineGroup`
  - `panel.size.mine`
- `Custom`
  - `launcher.new.sizeCustom`
  - `panel.field.custom`
- `Remove {{size}} from your sizes`
  - `launcher.new.sizeForget`
  - `panel.size.mineForget`
- `List`
  - `launcher.view.list`
  - `canvas.format.list`
- `Recently deleted`
  - `launcher.trash.open`
  - `launcher.trash.title`
- `Projects`
  - `launcher.refs.projects`
  - `launcher.projects`
- `Not found` · zh≠ "找不到" vs "不存在"
  - `launcher.refs.missing` ("找不到")
  - `dash.status.missing` ("不存在")
- `Ask Claude to re-lay out`
  - `prompt.followUp.ask.size`
  - `prompt.followUp.ask.format`
- `Stopped`
  - `prompt.run.stopped`
  - `prompt.history.stopped`
- `Collapse`
  - `prompt.run.collapse`
  - `panel.layers.collapse`
- `Changed` · zh≠ "改了" vs "改动"
  - `prompt.run.filesChanged` ("改了")
  - `versions.status.changed` ("改动")
- `Fast AI is editing`
  - `prompt.run.fastEditing`
  - `canvas.board.fastAiEditing`
- `Saved`
  - `prompt.run.saved`
  - `docs.app.saved`
- `{{count}} statement`
  - `prompt.run.statements`
  - `app.journal.statements`
- `{{count}} statements`
  - `prompt.run.statements`
  - `app.journal.statements`
- `Working`
  - `prompt.chat.stateRunning`
  - `prompt.history.running`
- `Failed` · zh≠ "没能完成" vs "失败"
  - `prompt.chat.stateFailed` ("没能完成")
  - `prompt.history.error` ("失败")
- `Earlier requests`
  - `prompt.history.button`
  - `prompt.history.title`
- `ImageGen`
  - `prompt.image.label`
  - `aiSettings.image`
- `AI model settings`
  - `aiSettings.menu`
  - `aiSettings.title`
- `Off` · zh≠ "已关闭" vs "关"
  - `aiSettings.state.off` ("已关闭")
  - `panel.tweaks.off` ("关")
- `SVG`
  - `importer.materialShort.drawing`
  - `importer.material.drawing`
- `PowerPoint (.pptx)`
  - `importer.material.pptx`
  - `slides.pptx.label`
- `{{count}} file` · zh≠ "{{count}} 个文件" vs "{{count}} 个文件 | {{count}} 个文件"
  - `importer.here.files` ("{{count}} 个文件")
  - `versions.files` ("{{count}} 个文件 | {{count}} 个文件")
- `{{count}} files` · zh≠ "{{count}} 个文件" vs "{{count}} 个文件 | {{count}} 个文件"
  - `importer.here.files` ("{{count}} 个文件")
  - `versions.files` ("{{count}} 个文件 | {{count}} 个文件")
- `New project name`
  - `importer.dialog.folderLabel`
  - `slides.convert.nameLabel`
- `jQuery`
  - `app.actor.jquery`
  - `app.pointer.jquery`
- `New artboard` · zh≠ "新画板" vs "新建画板"
  - `app.board.newTitle` ("新画板")
  - `palette.cmd.new.artboard` ("新建画板")
- `{{title}} copy`
  - `app.board.copyTitle`
  - `docs.tab.copyTitle`
- `Ellipse`
  - `app.shape.oval`
  - `slides.shape.ellipse`
- `Arrow`
  - `app.shape.arrow`
  - `panel.item.arrow`
- `Pages` · zh≠ "页面" vs "页数"
  - `app.pages.label` ("页面")
  - `slides.layout.pages` ("页数")
- `New page`
  - `app.pages.add`
  - `palette.cmd.new.page`
- `canvas`
  - `app.importTarget`
  - `cli.kind.design`
- `Zoom`
  - `app.view.zoom`
  - `canvas.crop.zoom`
- `Zoom in`
  - `app.view.zoomIn`
  - `canvas.crop.zoomIn`
- `Zoom out`
  - `app.view.zoomOut`
  - `canvas.crop.zoomOut`
- `WeChat` · zh≠ "微信" vs "WeChat"
  - `canvas.boardGroup.wechat` ("微信")
  - `ds.look.wechat` ("WeChat")
- `4:3`
  - `canvas.boardSize.classic`
  - `canvas.crop.ratios.fourThree`
- `Tablet apps in portrait`
  - `canvas.boardFor.ipadair`
  - `canvas.boardFor.ipadpro11`
- `Artboard name`
  - `canvas.board.nameLabel`
  - `panel.board.nameLabel`
- `Error`
  - `canvas.board.error`
  - `slides.stage.error`
- `Export timed out`
  - `canvas.export.timeout`
  - `dash.export.timeout`
- `Export failed`
  - `canvas.export.failed`
  - `dash.export.failed`
- `Save as PNG`
  - `canvas.menu.savePng`
  - `docs.blockbar.savePng`
- `Reset crop`
  - `canvas.menu.resetCrop`
  - `panel.item.resetCrop`
- `Cut` · zh≠ "剪切" vs "直接切"
  - `canvas.menu.cut` ("剪切")
  - `motion.transition.cut` ("直接切")
- `Delete artboard`
  - `canvas.menu.deleteBoard`
  - `panel.board.delete`
- `{{w}} × {{h}}`
  - `canvas.crop.size`
  - `panel.scale.size`
- `Font size`
  - `canvas.format.size`
  - `panel.field.fontSize`
- `Small` · zh≠ "小" vs "小字"
  - `canvas.format.sizes.s` ("小")
  - `panel.el.textStyles.small` ("小字")
- `Text color {{color}}`
  - `canvas.format.textColorLabel`
  - `panel.field.textColorOf`
- `Changes`
  - `canvas.journal.changeTab`
  - `docs.versions.changes`
- `Open in new window`
  - `files.menu.openNew`
  - `files.preview.openNew`
- `Download`
  - `files.menu.download`
  - `ds.assets.download`
- `Button`
  - `panel.role.button`
  - `ds.glance.button`
- `Input`
  - `panel.role.input`
  - `expand.role.input`
- `Table`
  - `panel.role.table`
  - `docs.block.table`
- `Note` · zh≠ "便签" vs "备注"
  - `panel.item.note` ("便签")
  - `slides.insert.tableNote` ("备注")
- `Colours`
  - `panel.theme.colours`
  - `ds.doc.kind.color`
- `Surfaces` · zh≠ "底色" vs "容器"
  - `panel.theme.groups.surfaces` ("底色")
  - `starter.lookKit.groupSurfaces` ("容器")
- `Typefaces`
  - `panel.theme.fonts`
  - `ds.glance.faces`
- `See the values of all artboards ({{count}} more)`
  - `panel.templateValues.seeAll`
  - `panel.templateValues.seeAll`
- `Width` · zh≠ "宽" vs "宽度"
  - `panel.field.w` ("宽")
  - `panel.field.width` ("宽度")
- `Height` · zh≠ "高" vs "高度"
  - `panel.field.h` ("高")
  - `panel.field.height` ("高度")
- `Font family` · zh≠ "字体" vs "字体族"
  - `panel.field.fontFamily` ("字体")
  - `ds.type.family` ("字体族")
- `Style` · zh≠ "字形" vs "样式"
  - `panel.field.fontStyle` ("字形")
  - `panel.el.style` ("样式")
- `Corner radius`
  - `panel.field.radius`
  - `ds.glance.radius`
- `Direction`
  - `panel.el.direction`
  - `templates.moodboard.b2Title`
- `Padding` · zh≠ "内边距" vs "边距"
  - `panel.el.padding` ("内边距")
  - `slides.slideProps.padding` ("边距")
- `Heading 1`
  - `panel.el.textStyles.h1`
  - `docs.block.h1`
- `Heading 2`
  - `panel.el.textStyles.h2`
  - `docs.block.h2`
- `Heading 3`
  - `panel.el.textStyles.h3`
  - `docs.block.h3`
- `Body`
  - `panel.el.textStyles.body`
  - `slides.layout.slot.body`
- `Weight`
  - `panel.el.weight`
  - `ds.type.fontWeight`
- `Line height`
  - `panel.el.lineHeight`
  - `ds.type.lineHeight`
- `Letter spacing`
  - `panel.el.letterSpacing`
  - `ds.type.letterSpacing`
- `Shadow`
  - `panel.el.shadow`
  - `ds.families.shadow`
- `Source` · zh≠ "来源" vs "源文件"
  - `expand.field.src` ("来源")
  - `ds.components.source` ("源文件")
- `Alt text`
  - `expand.field.alt`
  - `docs.image.alt`
- `Fade`
  - `slides.transition.fade`
  - `motion.transition.fade`
- `Push`
  - `slides.transition.push`
  - `motion.transition.push`
- `Magic move`
  - `slides.transition.magic`
  - `motion.transition.magic`
- `Layouts`
  - `slides.layout.heading`
  - `slides.layout.list`
- `ID`
  - `slides.slideProps.id`
  - `motion.sceneProps.id`
- `Transition` · zh≠ "切换" vs "转场"
  - `slides.slideProps.transition` ("切换")
  - `motion.sceneProps.transition` ("转场")
- `Skip when presenting`
  - `slides.slideProps.skip`
  - `slides.strip.menu.skip`
- `Deck name`
  - `slides.deckProps.nameLabel`
  - `slides.toolbar.deckName`
- `Fonts`
  - `slides.deckProps.fonts`
  - `docs.theme.fonts`
- `Insert`
  - `slides.toolbar.insert`
  - `docs.editor.slashLabel`
- `slides`
  - `slides.toolbar.importLabel`
  - `cli.kind.slides`
- `Next slide`
  - `slides.present.next`
  - `slides.present.nextSlide`
- `Keys` · zh≠ "按键" vs "关键帧"
  - `slides.present.help` ("按键")
  - `motion.anim.keys` ("关键帧")
- `Scenes`
  - `slides.convert.report.scenes`
  - `motion.stage.scenes`
- `title → {{title}}`
  - `slides.journal.title`
  - `motion.journal.title`
- `Connected`
  - `motion.bar.connected`
  - `dash.bar.connected`
- `motion`
  - `motion.bar.importLabel`
  - `cli.kind.motion`
- `Check`
  - `motion.bar.issues`
  - `motion.sceneProps.check`
- `Frame rate`
  - `motion.export.fps`
  - `motion.motionProps.fps`
- `Colors`
  - `ds.nav.colors`
  - `ds.color.title`
- `Assets`
  - `ds.nav.assets`
  - `ds.assets.title`
- `Palette` · zh≠ "调色板" vs "色板"
  - `ds.glance.palette` ("调色板")
  - `starter.lookKit.coverPalette` ("色板")
- `none`
  - `ds.glance.none`
  - `ds.doc.fromNone`
- `Spacing`
  - `ds.doc.kind.space`
  - `ds.families.spacing`
- `Edit {{path}}`
  - `ds.section.editLabel`
  - `dash.code.edit`
- `Aa` · zh≠ "Aa 字" vs "Aa"
  - `ds.assets.fontSample` ("Aa 字")
  - `templates.moodboard.typeSample` ("Aa")
- `Delete {{name}}`
  - `ds.assets.deleteName`
  - `ds.families.deleteName`
- `Comments`
  - `docs.app.comments`
  - `docs.comments.title`
- `History`
  - `docs.app.journal`
  - `dash.bar.journal`
- `Restore this version`
  - `docs.versions.restore`
  - `versions.restore`
- `Deleted tabs`
  - `docs.deleted.button`
  - `docs.deleted.menu`
- `New tab` · zh≠ "新的标签页" vs "新建标签页"
  - `docs.tab.newTitle` ("新的标签页")
  - `palette.cmd.new.tab` ("新建标签页")
- `Outline` · zh≠ "大纲" vs "描边"
  - `docs.outline.label` ("大纲")
  - `starter.lookKit.cardOutline` ("描边")
- `Formula`
  - `docs.block.formula`
  - `dash.dataset.formula`
- `A page from another project`
  - `docs.block.link`
  - `linked.picker.title`
- `dashboard`
  - `dash.kind`
  - `cli.kind.dashboard`
- `File`
  - `dash.code.file`
  - `dash.sources.file`
- `{{count}} remark`
  - `review.count`
  - `review.clearedName`
- `{{count}} remarks`
  - `review.count`
  - `review.clearedName`
- `Clear` · zh≠ "清空" vs "清除"
  - `review.clear` ("清空")
  - `search.clear` ("清除")
- `Nothing matches “{{query}}”.`
  - `linked.picker.noMatch`
  - `search.noResult`
- `Product spec`
  - `templates.productSpec.name`
  - `templates.productSpec.sampleTitle`
- `Checkout flow`
  - `templates.flowchart.sampleTitle`
  - `templates.flowchart.b1Title`
