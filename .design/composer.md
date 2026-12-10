# 请求栏（composer）：Tingly Box composer 的逐值移植

状态：**已实施**。请求栏的外观、尺寸与交互按 `tingly-box@3489a4dd9` 的
`frontend/packages/projects/src/components/Composer.tsx` 逐值移植；主题不再从编辑器 token
“映射”而来，而是直接使用 Tingly Box 的 `@tingly/ui` 主题文件（见
[design-ui.md](./design-ui.md)）。位置与对话列见 [agent-panel.md](./agent-panel.md)、
[chat-panel.md](./chat-panel.md)；运行中插入见 [chat-interject.md](./chat-interject.md)。

## 1. 来源与文件

| 编辑器 | 来源 | 说明 |
|---|---|---|
| `components/RequestBar.tsx` | `projects/src/components/Composer.tsx` | Paper、输入、按钮、工具栏、拖入态；替换 store / 附件 / delegate / interject |
| `components/Attachments.tsx` | 同上（`chips` 与 `AttachButton`） | 附件 chip 与回形针 |
| `components/ui/Chip.tsx` | 同上（`ModelPicker` 的工具栏按钮形态） | 对话 / 引用 / ImageGen 的工具栏 chip |
| `ui/muiIcons.tsx` | `ui/src/icons/tablerMui.tsx` | MUI 尺寸的 Tabler 图标（20px、stroke 1.75） |
| `ui/muiTheme.ts` | `ui/src/theme/index.ts` 的组合方式 | 用同步来的 palette / tokens / base / components 建 MUI theme |
| `@dc/ui/theme/*` | `ui/src/theme/*` | `packages/ui/scripts/sync-tingly-box.mjs` 复制，勿手改 |

## 2. 卡片的数值（与 TB 一致）

| 项 | 值 |
|---|---|
| 容器 | MUI `Paper variant="outlined"`；`border: 1px solid divider`（亮 `#e2e8f0`，暗 `rgba(255,255,255,.12)`） |
| 圆角 | 12px（`radius.card = 1.5 × shape.borderRadius 8`） |
| 内边距 | `10px 14px 6px`（`pt: 1.25, px: 1.75, pb: 0.75`，spacing 8） |
| 底色 | `palette.background.paper`（亮 `#fff`，暗 `#11141c`） |
| 阴影 | `0 2px 12px rgba(0,0,0,.04)`（`elevation.faint`） |
| 焦点 | `border-color: primary.main` + `box-shadow: 0 0 0 3px action.selected`（亮 `#e0e7ff`，暗 `rgba(59,130,246,.28)`） |
| 拖入 | `border-style: dashed`，`border-color: primary.main` |
| 输入 | `InputBase inputComponent="textarea"`；`14px / 1.65`；根内边距 `4px 0 5px`；高 23.1px/行；空时一行 |
| 输入上限 | `max-height: 180px`，内部滚动；`resize: none` |
| 图标按钮 | MUI `IconButton size="small"`：30×30、圆形、内边距 5、图标 20px |
| 发送（空） | 底色 `action.selected`、图标 `text.disabled`（亮：淡紫 + 灰箭头） |
| 发送（有内容） | 底色 `primary.main`、图标 `primary.contrastText`；hover `primary.dark` |
| 停止 | 底色 `text.primary`、图标 `background.paper`；hover `text.secondary` |
| 字体 | Tingly Box 的 Inter Variable 字体栈；编辑器在 `main.tsx` 引入 `@fontsource-variable/inter` |

## 3. 结构

从上到下，全部在卡片内：

| 行 | 内容 | 对应 TB |
|---|---|---|
| 头 | 左：这次请求针对什么（`.target` chip）；右：Enter 提示、停靠 / 移回、历史、折叠 | TB 的 `context` 行（`mb 1.25 / pb 1 / border-bottom divider`） |
| 附件 | 图片缩略图 / 文件 chip，× 移除 | TB 的 `chips`（`gap 6、mb 8、圆角 8、图片 28/圆角 6`） |
| 书写行 | 回形针 · 输入 · 发送 / 停止 | TB 的 thread 布局（grid `attach input actions`） |
| 设置行 | 对话 / 引用 / ImageGen · 去设置 | TB 放在卡片下方的 picker 行；编辑器为浮动栏把同一行留在卡片内 |

TB 的 composer 在 thread 页面用 grid：`attach | input | actions` 同一行；文字超过单行宽度
（用“文字对单行宽度”测量，不用渲染后的 textarea，避免宽化后按键来回跳）或有换行时，
输入占一整行、回形针与发送落到下一行（`"input input input" "attach . actions"`）。
编辑器的书写行逐值照搬这一行为；设置 chip 放在书写行下方（TB 把 model / effort 放在卡片下方，
编辑器因为请求栏浮在画布上，把这行留在卡片内，避免文字落在任意画面上）。

**窄列**：书写行保持 `回形针 · 输入 · 发送`；设置行放不下时水平滚动，不换行堆高。
输入框宽度小于 420px 或窗口 ≤ 560px 时，占位符换成短词 `prompt.bar.request`。

## 4. 交互

- 发送三态：空（淡色圆钮、禁用）→ 有内容（强调色圆钮）→ 运行中（深色停止圆钮；可插入时停止与发送并排）。
- `Enter` 发送；`Shift + Enter` 换行；输入法候选回车不发送（`isComposing`）。
- `Esc`：输入框有焦点时只 blur；菜单打开时 Esc 先归菜单。
- `Ctrl / ⌘ + J` 把光标放进输入框并展开折叠的栏。
- 运行中插入四态、停止、被拒绝提示、失败把文字放回框里，均保持原样。
- 附件：选择、粘贴、拖入三种入口；拖到卡片任意位置显示虚线边框与提示，松开即附加。
- 停靠 / 移回（#668）、折叠药丸、运行卡片、历史列表、底部条拖高（`BandResizer`）保持原样。
- 没有 `claude` 命令时发送禁用，占位符说明原因，工具行给出“去设置”。

### 运行卡片：紧凑摘要 + 单行记录

底部栏上浮的运行卡片只回答“它做了什么、做到哪儿了”，不再原地展开：

- **摘要一行**：状态图标 + 状态词（`Claude Code 正在处理 / 完成 / 没能完成 / 已停止`）+ 合计 + 用时；请求本身只放进这一行的 `title`，没有回显气泡。合计直接复用 TB transcript 的 `summarizeSteps` / `summaryText`（`components/agent/Conversation.tsx`，i18n 的 `prompt.run.summary.*`）：`读了 2 个文件，搜索 1 次，改了 1 个文件`；还没有步骤时写“读请求、准备动手…”。
- **逐条记录**：工具调用用 TB 的 `ToolRow`（一行、图标 + 动词 + 目标）；Claude 说的话和运行中插入的消息各占一行（插入的四种状态、未送达的“放回输入框”保留）；超出省略。列表约三行高、内部滚动；新记录跟到底，人往上滚就暂停跟随并出现“回到最新”。
- **不显示**：请求回显、流式 / 最终回答的 Markdown、文件名片、可展开的步骤。这些在对话列里，点开就有。
- **展开**：点摘要、任意一条记录、或“在对话中查看”按钮，打开左侧对话栏（`chatOpen`）并把记录滚到这一轮（最新一轮滚到末尾，看回答）；窗口太窄放不下时用 toast 说明原因（`common.pane.chatNarrow`），不打开。历史列表的每一行也一样：打开对话栏定位，不在栏下就地展开。
- **失败与停止**：卡片留一行可读的原因（`d.result` 的第一行，或“已停止…”），用 TB 的 `Notice` 但只显示一行；完整内容在对话栏。撤销整次运行、放回输入框、收起在摘要行右侧，以 `ib sm` 图标按钮出现（无障碍名不变）。
- 手写的 jQuery 运行卡片不在此列：它本来就在“代码”面板里逐行给语句，没有对话记录可展开。
- 点运行卡片不夺走输入框的焦点：否则 Enter 提示消失、卡片在 mousedown 与 mouseup 之间移动，点击会被吞掉（`useBarKeys` 对 `.runfeed` / `.run-history` 不 blur，卡片自身阻止 mousedown 的默认聚焦）。

## 5. 与 Tingly Box 的取舍

**照搬**：Paper 的圆角 / 内边距 / 边框 / 焦点环 / 阴影、30px 圆形按钮、发送与停止配色、
14px/1.65 输入、Inter 字体、附件 chip、拖入虚线、thread grid 的书写行与“长文字下沉”、
工具行 chip 的 12px 文本按钮形态。

**编辑器自有**：头部这一行（目标 chip 与停靠 / 历史 / 折叠）是编辑器产品的需要，TB 用
`context` 行承载同类内容；对话 / 引用 / ImageGen 是编辑器的设置 chip，用 TB 工具栏按钮的样式，
放在书写行下方（TB 把同类 picker 放在卡片下方）。
**不采用**：斜杠命令 / `+` 技能菜单、发送方式下拉、ghost suggestion、Up/Down 历史、`/btw`、
模型 / effort 选择器——与本产品请求模型或当前阶段不符（skills 不在本次范围）。

**仍不同**：设备/模型列（TB 的 `modelSlot` / 行下 picker）不存在；运行卡片是编辑器自有的一层（它要浮在栏上、折叠成一行），但卡片里的记录行、合计和回答复用 TB transcript 的 `ToolRow` / `summarizeSteps` / `summaryText`（`components/agent/Conversation.tsx`）；
头部工具按钮用编辑器自己的 `.ib`（24px），不是 TB 的 MUI 图标按钮。

## 6. 验收

- `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`、`pnpm build` 通过。
- e2e（本分支最终构建）：`chat_panel` 91、`chat_interject` 25、`attach` 29、`follow_up` 15、
  `side_resize` 85、`run_feed` 54、`folder_groups` 67、`chat_copy` 33，8/8 套件全过。
  `run_feed` 覆盖摘要合计、单行记录、上滚暂停 / 回到最新、点记录 / 摘要打开对话栏并定位；
  `chat_panel` 的历史行同样定位；`chat_copy` 的复制改在对话栏里做。
  class 与角色名（`.prompt`、`.dsask`、`.chat-composer`、`.send`、`.send.stop`、`.attach`、
  `.attach-chip`、`.body [role=separator]`、`.runfeed`、`.run-open`、`.run-jump`）仍是契约，选择器不依赖层级。
- 截图（PR 与线程回复）：idle / 运行中多记录 / 上滚暂停 / 点开对话栏，只 light；English 另出一张核对新增文案。

UI 画布 `projects/tingly-design-ui-canvas/Composer.dc.html` 在同一 PR 里按本方案重画。

## 7. 命名

图像生成的名字统一叫 **ImageGen**，中英文都不翻译，设置里的区块、药丸、提示和错误都用它。
一个词在整个产品里只有一个意思，也不再有“图像生成”与“生图”并存。
