# 请求栏（composer）：一条书写线，MUI 主题上的 Tingly Box 形态

状态：**已实施**。请求栏按 Tingly Box 的 composer 重做，并由 MUI 绘制：
结构与交互来自 `tingly-box@3489a4dd9` 的 `frontend/packages/projects/src/components/Composer.tsx`，
主题见 [design-ui.md](./design-ui.md)；位置与对话列见 [agent-panel.md](./agent-panel.md)、
[chat-panel.md](./chat-panel.md)；运行中插入见 [chat-interject.md](./chat-interject.md)。

## 1. 结构

一张卡，从上到下：

| 行 | 内容 | 回答 |
|---|---|---|
| 头 | 左：这次请求针对什么；右：停靠 / 移回、历史、折叠；聚焦且单行时还有 Enter 提示 | 我在对什么说话，栏怎么摆 |
| 附件（有才出现） | 图片缩略图 / 文件 chip，× 移除 | 这条请求带什么 |
| 书写行 | 回形针 · 输入 · 这次请求的 chips（对话标记、引用、ImageGen）· 去设置 · 停止 / 发送 | 我要说什么，这次请求怎么发 |
| 下方提示（有才出现） | 运行中插入说明、被拒绝的提示、拖入提示 | 现在为什么不能发 / 会发生什么 |

宽卡 720px（`min(720px, …)`；三枚英文 chip 约 360px，640 会挤）。卡由 MUI `Paper` 绘制，
圆角 `--r-float`（12px），边框 / 阴影 / 焦点环都用编辑器 token；输入是 MUI `InputBase`
（`inputComponent="textarea"`，自动长高，拖过顶部边后固定高度、内部滚动）。

## 2. 自适应

- **宽卡**：停靠 / 移回、回形针、输入、chips、去设置、停止 / 发送都在书写行，底对齐，不适用项不渲染、不占位。
- **文字变长**（测得超过单行宽度或含换行）：输入独占一行，回形针、chips、停止 / 发送落到下一行；判定用“文字对单行宽度”测量，不用渲染后的 textarea，避免宽化后每个键来回跳。
- **340px 对话列与 ≤ 560px 窗口**：书写行保留 回形针 · 输入 · 停止 / 发送；chips 保留文字换到下一行并右对齐，不做 icon-only 或“更多”菜单；“去设置”在选项行右侧。窄列里 placeholder 用短词 `prompt.bar.request`，长占位不裁切。
- **列里的头**：只留目标与“移回底部”；历史 / 折叠在列里没有意义（记录本身就是历史，折叠是底部卡的）。

## 3. 交互

### 3.1 书写与发送

- 发送三态：空（灰底灰箭头，禁用）→ 有内容（强调色圆钮）→ 运行中（填充深色圆钮，点击停止）。
- 运行中可插入时，停止与发送**并排**（两个格子，不重叠），Enter 把文字送进当前轮，提示写明“Claude 会在当前步骤结束后读到”。
- 运行中不可插入 / 带附件：只显示停止；发送被挡住并说明原因。
- 附件在发送时才存进项目 `uploads/`；失败保留文字与附件。运行中插入只带文字。
- 没有 `claude` 命令：发送禁用，占位符说明原因，选项行右侧“去设置”打开 AI 设置。

### 3.2 键盘与焦点

- `Enter` 发送；`Shift + Enter` 换行；输入法确认候选的回车不发送（`isComposing`）。
- `Esc`：输入框有焦点时只 blur，不发送、不清空；菜单打开时 Esc 先归菜单。
- `Ctrl / ⌘ + J` 仍把光标放进输入框并展开折叠的栏（`useBarKeys`）。
- Tab 顺序：回形针 → 输入 → 对话 → 引用 → ImageGen → 去设置 → 停止 → 发送。

### 3.3 附件与拖入

- 选择、粘贴、拖入三种入口不变；图片预览、文件名、× 移除不变。
- 拖到卡片任意位置：卡片 2px 虚线强调色描边，并显示“松开即可附加”。

### 3.4 停靠 / 移回（#668）

- 头的图标按钮把请求栏移进左侧对话列，再移回工作底部；图标与 `aria-label` / title 说明方向（`prompt.bar.dock` / `prompt.bar.float`）。
- 复用同一个 `chatOpen` 与既有偏好键 `dc.chat`（六种类型共用），不加新 key；窗口太窄放不下对话列时按钮禁用并说明（`common.pane.chatNarrow`）。
- 顶栏的 Conversation 按钮保留；折叠药丸没有表头，所以那条路仍走顶栏。

### 3.5 Enter 提示

只在输入框有焦点、文字单行、且不在运行中插入时出现在**头的工具簇**。头这一行本来就存在，
所以显示 / 隐藏不改变卡片高度，也避免发送按钮在 mousedown / mouseup 之间位移；窄列不显示。

## 4. 原样保留

- 目标 chip 的读法（`#dc45 <div> 标题`、整页 / 整个场景 / 整块画板、没有画板的说法）。
- 引用 chip、ImageGen 开关与全局关闭的说明。
- 技能相关逻辑：不碰 skills、斜杠命令或技能菜单。
- 运行中插入四态（`已插入 / 已读到 / 未送达 / 已排队`）、停止、被拒绝提示、失败把文字放回框里。
- 没有 `claude` 命令时的禁用与“去设置”，以及“新对话 / 接着上次”的语义。
- 底部条固定高度（`BandResizer` 拖顶部边）、折叠药丸、运行卡片、历史列表。
- 所有文案走 `packages/i18n` 的 `prompt` 区；本次只新增 `prompt.bar.dock` / `prompt.bar.float`。

## 5. 与 Tingly Box 的取舍

**沿用**：一条书写线、控件跟随文字下沉、只画用得上的控件、发送三态、虚线拖入、软焦点环、Esc 让出输入框、输入法回车不发送、附件预览与粘贴。

**不采用**：斜杠命令 / `+` 技能菜单、发送方式下拉、ghost suggestion、Up/Down 翻历史、`/btw` 旁问、模型 / effort 选择器——与本产品的请求模型或当前阶段不符。

**来源**：`RequestBar.tsx`、`Attachments.tsx` 头部注明
`Ported from tingly-box frontend/packages/projects/src/components/Composer.tsx @ 3489a4dd9`；
外观由 `apps/editor/src/ui/muiTheme.ts` 的 MUI 主题覆盖，不逐字复制 Box 的样式。

## 6. 验收

- `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`。
- `pnpm e2e chat_panel`（89）、`chat_interject`（24）、`attach`、`side_resize`、`follow_up`；class 与角色名（`.prompt`、`.dsask`、`.chat-composer`、`.send`、`.send.stop`、`.attach-chip`、`.body [role=separator]`）是契约，选择器不依赖层级。
- `pnpm build` 的 gzip 增量：MUI + emotion 树摇后约 **+61 KB gzip**（`index-*.js` 815.55 → 876.77 KB；原始 2,582.50 → 2,761.84 KB），预期内并接受。
- 截图：宽卡 idle / 输入 / 运行中、340px 列、≤560px 窗口 × 中英 × 明暗；不录制可视化基线。

UI 画布 `projects/tingly-design-ui-canvas/Composer.dc.html` 在同一 PR 里按本方案重画。

## 7. 命名

图像生成的名字统一叫 **ImageGen**，中英文都不翻译，设置里的区块、药丸、提示和错误都用它。
一个词在整个产品里只有一个意思，也不再有“图像生成”与“生图”并存。
