# 编辑器的 UI 层：token、原语边界与迁移方案

状态：**第 1–3 阶段已实施**（`IconButton` / `Chip` 原语、请求栏的书写线与视觉收口）。可视化基线刷新、阶段 4 的更大范围原语仍是后续。本篇保留评审时的现状、边界和验收方法，作为当前契约；请求栏的具体交互见 [composer.md](./composer.md)，主题来源见 [editor-themes.md](./editor-themes.md)，跨类型一致性盘点见 [cross-kind-consistency.md](./cross-kind-consistency.md)。

## 1. 现状盘点

### 1.1 已有的三层

| 层 | 现在有什么 | 在哪 |
|---|---|---|
| token | 颜色、字体、圆角、阴影、焦点环、间距 | `apps/editor/src/theme.ts`（`TOKENS` 与四个预设）+ `styles/base.css`（`:root` 变量与暗色覆盖）；`styles.css` 固定区域文件的级联顺序 |
| CSS 家族 | `.btn`（primary / outline / ghost / danger / sm）、`.tb`、`.ib`（sm）、`.seg`、`.ctx-chip`、`.attach-chip`、`.menu` / `.mi`、`.ldialog` / `.lmodal` | `styles/panel.css`、`styles/shell.css`、`styles/agent.css`、`styles/launcher.css`（对话框）；`styles/dialogs.css` 是具体对话框的内容，不是原语 |
| React 部件 | `Dialog`、`Menu`、`Segmented`、`SideResizer`、`BandResizer`、`RowMenu`、`InlineRename`、`ItemMenu`；移除类操作的 `offerUndo` | `apps/editor/src/components/`；`offerUndo` 在 `apps/editor/src/undoRemove.ts` |

这套东西“能长成一套系统”，是因为 token 已经在 `theme.ts` 收口、样式按区域分文件（`styles.css` 的 cascade 顺序是契约）。问题不在缺组件库，而在**没有一层说清楚哪些是通用、哪些是专属**，于是同一个拼法在不同文件里各写一遍。

### 1.2 样式分散的具体表现

- `.ib` 定义在 `panel.css`，但顶栏、请求栏、批阅面板、历史列表都在用；没有组件强制 `aria-label`，图标按钮的无障碍名靠每个调用点自觉。
- 请求栏的外观同时写在 `agent.css`（浮动栏）和 `agent-dock.css`（左列底部）；`.prompt` / `.dsask` 的选择器几乎每条都成对出现，新增一种栏就要再抄一遍。
- `.ctx-chip`、`.attach-chip`、`.seg` 各自维护圆角、高度和焦点样式；药丸的高度有 24 / 26 / 28 / 30 / 32px 五种，没有一张“什么时候用哪档”的表。
- 焦点样式不统一：输入是 `--focus-ring`，请求栏卡片是 `--lift-shadow + 35% accent`，左列又换成 25% accent；暗色下浓度不同。
- 卡片圆角不统一：请求栏卡片是手写的 `16px`，浮栏 / 菜单 / 对话框是 `--r-float`（12px），按钮 / 输入是 `--r`（6px）。
- 请求栏的工具栏固定占一行：即使没有引用、没有 ImageGen、没有设置，也留一条 40px 左右的空行。

### 1.3 与 Tingly Box composer 的差异

参照 `tingly-box@3489a4dd9`，`frontend/packages/projects/src/components/Composer.tsx`（最后一次改动 `988b1f06f`）。

| 方面 | Tingly Box | 现在的 Tingly Design |
|---|---|---|
| 书写行 | 回形针 / `+`、输入、发送在同一行；文字变长时操作落到底行 | 输入一行，回形针、设置、谁回答、发送在下一行 |
| 设置 | 只画用得上的控件；模型 / effort 在行外或行尾 | 固定工具条，空着也占位 |
| 发送 | 空 / 可发 / 运行中三态；运行中发送旁边可带方式菜单 | 三态已有，停止是描边方块 |
| 焦点 | `action.selected` 的 3px 柔和环 | 35% 强调色的 2px 环 |
| 拖入 | 虚线强调边框 | 实线强调色描边 |
| 键盘 | Enter 发送、Shift+Enter 换行、Esc 交给菜单；Tab 接受 ghost 建议；Up/Down 翻历史 | Enter / Shift+Enter 已有；Esc 无定义；其余没有 |
| 运行中插入 | `insertable` + 发送方式菜单 | 已有插入 / 排队 / 未送达四态，但无“本轮结束后发送”选项 |
| 附件 | 图片预览、粘贴成长文本、上传中、超限预检 | 选择 / 粘贴 / 拖入、预览已有；存盘发生在发送时 |
| 扩展 | 斜杠命令、技能菜单、`/btw`、ghost suggestion、模型 / effort | 技能逻辑 hold；没有这些 |
| 技术 | MUI + emotion + `@tingly/ui` 主题 | 纯 CSS + token，无 UI 框架 |

### 1.4 与 main 的只读核对（2026-12-10）

核对基线：`main @ 679ab734`（2026-12-08）。工作区相对 main 的差异只在 `.design/` 三份文档；`apps/`、`packages/`、`projects/` 无改动（`git diff --stat main -- . ':!.design'` 为空）。

- token：`apps/editor/src/theme.ts` 的 `TOKENS` 写 `<html>`；`styles/base.css` 是首屏兜底；`styles.css` 的 `@import` 顺序是 22 个区域文件（`base` → … → `agent-dock`）。
- CSS 家族：`.btn` / `.ib` / `.seg` 在 `styles/panel.css`；`.tb` / `.menu` / `.mi` 在 `styles/shell.css`；`.ctx-chip` / `.attach-chip` 在 `styles/agent.css`；`.ldialog` / `.lmodal` 在 `styles/launcher.css`；`styles/dialogs.css` 放具体对话框内容。
- React 部件：`Dialog.tsx`、`Menu.tsx`、`Segmented.tsx`、`SideResizer.tsx`、`BandResizer.tsx`、`RowMenu.tsx`、`InlineRename.tsx`、`ItemMenu.tsx` 都在 `apps/editor/src/components/`；`offerUndo` 在 `apps/editor/src/undoRemove.ts`。
- 存储与文案：`sideWidth.ts`、`bandHeight.ts` 存在；`common.resizeBand` / `common.resizeBandHint` 在中英 `common.ts`；`prompt.bar.enterHint` 在中英 `prompt.ts`。
- composer 入口：`RequestBar.tsx`、`PromptBar.tsx`、`AskClaude.tsx`、`Attachments.tsx`、`KindRequest.tsx` 均在位。

## 2. 目标

### 2.1 内部 UI 层的边界

**建议先放在 `apps/editor/src/components/ui/`，不新开 workspace 包。** 理由：目前只有编辑器用；新开 `packages/ui` 会多一层构建、依赖图和发布边界，而收益要等到第二个消费方（launcher、site、嵌入宿主）出现才成立。等真的出现第二个 app，再把目录平移成 `packages/ui`，import 路径一次性改完，行为不变。

进这一层（**无 store、无 project kind、无 API、无业务词**）：

| 部件 | 现在 | 进层后 |
|---|---|---|
| `IconButton` | 各处的 `<button className="ib …">` | 包 `ib` / `ib sm`，强制 `label` 同时当 `aria-label` 与 `title`；区域 class 只写差异 |
| `Chip` / `StaticChip` | 三处手拼 `.ctx-chip` | 可点的 `<button>` 与只陈述事实的 `<span>` 分开；`on` / `tone="continues"` 两种亮态 |
| `Segmented` | 已有共用件 | 保持原位，补一个焦点样式的唯一来源 |
| `Dialog`、`Menu` | 已有共用件 | 保持原位；下一批只收拢关闭按钮和菜单行，不改 DOM |
| `Button` | `.btn` 家族 | **暂不抽**：调用点太多，等有真实复用需求再做 |

留在编辑器（**有业务、状态或类型知识**）：`RequestBar` / `PromptBar` / `AskClaude`、`RunFeed`、`Attachments`（上传与 `uploads/`）、`TopBar`、`FileMenu`、`PaneToggles`、`References`、`ImageToggle`、各类型的面板，以及 `SideResizer` / `BandResizer`（它们读写本机的列宽 / 行高并调用 `common.resizeBand`，不是纯外观件）。

判据：**两处以上、且未来会一起改**，才抽；只在一处用的结构留在原处。

### 2.2 token 契约

- **运行时契约仍是 CSS 变量**，由 `theme.ts` 写入 `<html>`；`base.css` 提供首屏兜底。不新增一份 token JSON：那会变成第二个真相源，而 UI 层只需要 `var(--*)`。
- `theme.ts` 的 `TOKENS` 已经是变量名的唯一清单；`packages/core` 与导出侧不依赖它。UI 层只消费变量，不读 `theme.ts`。
- 本方案确认后，补一张“档位表”并只新增两个约定：
  - 浮层 / 卡片圆角统一 `--r-float`（12px），按钮 / 输入 `--r`（6px），药丸 999px；
  - 焦点环统一 `--focus-ring` 或 3px `--accent-soft`，不再出现 25% / 35% 两种手写浓度。
- 字号只允许现有档位：11.5 / 12 / 12.5 / 13 / 14.5；间距 4 / 6 / 8 / 10 / 12。

### 2.3 composer 的新交互规范

详见 [composer.md](./composer.md)。摘要：

- 一张卡：头（目标 + 历史 / 折叠）、**一条书写线**（回形针 · 输入 · 谁来回答 · 发送 / 停止）、**按需的选项行**（对话标记、引用、ImageGen；聚焦时右侧 Enter 提示）。
- 圆角 12；焦点 3px `--accent-soft`；停止是填充深色圆钮；拖入虚线；Esc 让出输入框；Enter 发送、Shift+Enter 换行、IME 回车不发送。
- 窄列（340px）与窄窗口（< 560px）：书写行两行，谁回答在第二行右对齐，选项行在其下。
- 原样保留：目标 chip、引用、附件、技能（本批不动）、运行中插入四态、无 CLI 设置、被拒绝提示、底部条高度、折叠药丸、运行卡片与历史。
- 不做：斜杠命令 / 技能菜单、发送方式菜单、ghost suggestion、Up/Down 翻历史、`/btw`、模型 / effort 选择器。

## 3. 迁移顺序与每步验收

阶段 1–3 已按此顺序实施；阶段 4 与可视化基线刷新仍开放。

| 阶段 | 内容 | 验收 |
|---|---|---|
| 0 · 方案 | 本篇 + composer.md + 索引；UI 画布的 Composer 板在实现 PR 里重画 | 评审通过；不改代码 |
| 1 · 原语（视觉零差异） | 新增 `ui/IconButton.tsx`、`ui/Chip.tsx`；只替换 class 字符串，DOM 结构、class 名、`aria-label` 不变 | `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`；`pnpm build` 不新增依赖，gzip 增量 ≤ 1 KB；baseline 截图零 WARN、`e2e/out/baseline-diffs/` 为空 |
| 2 · 书写线 | `RequestBar` 改成 head / compose / 按需 options；`PromptBar` / `AskClaude` 的 props 不变 | `chat_panel`（89）、`chat_interject`（24）、`fast`（6）、`follow_up`（15）、`side_resize`（85）全部 0 FAIL；截图覆盖 idle / 输入 / 运行中 / 带附件 / 无 CLI，明暗 × 中英 |
| 3 · 视觉收口 | 焦点环、填充停止、虚线拖入、Enter 提示、Esc；圆角 12 | 同阶段 2；逐条对照截图说明理由；键盘走查（Enter / Shift+Enter / IME / Esc / Tab / 窄列） |
| 4 ·（可选）更大范围原语 | `Dialog` 关闭、菜单行、`Segmented` 焦点收进原语 | `pnpm knip`、`pnpm depcheck` + 相关 e2e；只在 DOM 与 class 名不变时做；每步单独 PR |

### 3.1 具体命令与截图对照

前置：新 worktree 先 `pnpm install`；所有 e2e 用本线程唯一的 `DC_E2E_OFFSET=300`，不要和别的线程共用；不要杀别人的进程。`e2e/run.py` 会拒绝在 `projects/` 有未提交改动时启动；如果同一 PR 改了 `projects/tingly-design-ui-canvas` 的 Composer 板，先提交画板再跑。

**阶段 1：零视觉差异**

```bash
pnpm install
pnpm typecheck && pnpm test
pnpm knip && pnpm depcheck

# 在 main 上记一次容量
pnpm build
cat apps/editor/dist/assets/*.js | gzip -9 | wc -c

# 在改动前（main 或改动前的工作树）录一份截图基线
DC_RECORD=1 DC_E2E_OFFSET=300 pnpm e2e baseline
# 把 e2e/out/baselines-new/ 复制到工作区外保存，再在改动后的工作树里：
DC_BASELINES=<保存的 baselines-new 目录> DC_E2E_OFFSET=300 pnpm e2e baseline

# 请求栏的交互回归
DC_E2E_OFFSET=300 pnpm e2e chat_panel side_resize
```

通过标准：`e2e/out/report.md` 里 baseline 没有 `WARN`，`e2e/out/baseline-diffs/` 为空（baseline 的判定是“少于 0.2% 像素差”，阶段 1 不应有任何一张触发）；`chat_panel` / `side_resize` 0 FAIL；两次 `gzip` 数字差 ≤ 1 KB。

**阶段 2 / 3：书写线与视觉收口**

```bash
DC_E2E_OFFSET=300 pnpm e2e chat_panel chat_interject fast follow_up side_resize
pnpm typecheck && pnpm test
pnpm build
cat apps/editor/dist/assets/*.js | gzip -9 | wc -c
```

截图（实现 PR 里用 `e2e/composer_shots.py` 这类只截图的脚本，不加入 `SUITES`，不新增 CI 套件）：

- 视口：宽卡 1440×860；窄列 900×860 并打开对话栏（340px）；窄窗口 520×860（触发两行书写）。
- 语言 × 明暗：`en-US` / `zh-CN` × `?theme=light` / `?theme=dark`（四个组合）。
- 状态：idle；输入中；运行中（停止钮）；带附件（图片 + 文件 chips）；无 CLI。
- 项目：画布 `tingly-box-console-canvas`、文档 `tingly-design-guide-doc`（`AskClaude`）、看板 `tingly-box-usage-dashboard` 各至少一张。
- 存到 `library/outputs/extract-design-ui-and-rebuild-co/screens/<state>-<lang>-<theme>.png`，评审时逐张对照；进入 PR 后按 CLAUDE.md 用 `scripts/compress-pngs.sh` 压到 `pr-assets`。

无 CLI 的起法（本机 `claude` 只在 nvm 的 bin 里，`~/.claude/local`、`~/.claude/bin`、`/usr/local/bin` 都没有）：

```bash
TMPBIN=$TMPDIR/bin-no-claude
mkdir -p "$TMPBIN"
ln -sf "$(which node)" "$TMPBIN/node"
ln -sf "$(which pnpm)" "$TMPBIN/pnpm"
# 三道进程分别给端口，避免和默认的 5173 / 8787 撞车（等价于 e2e/run.py 的 dev 组）
export PATH="$TMPBIN:/usr/bin:/bin"
pnpm --filter @dc/sandbox build
PORT=9087 pnpm --filter @dc/server dev &
PORT=5473 DC_SERVER_PORT=9087 pnpm --filter @dc/editor dev
```

打开 `http://localhost:5473/?p=tingly-box-console-canvas`，确认 `health.claudeCli === false`，请求栏显示“本机找不到 claude 命令”与“去设置”。普通（有 CLI）截图同样用这三个端口，只去掉 `TMPBIN` 的 PATH 覆盖。

键盘走查（Playwright 或手工都可）：

- `Enter` 发送；`Shift + Enter` 换行；输入法组合态的回车不发送（派发 `compositionstart` / `compositionend` 或在真实输入法里试）。
- `Esc` 只 blur，不清空、不发送；菜单打开时 `Esc` 先关菜单。
- `Tab` 顺序：回形针 → 输入 → 谁回答 → 发送；分段控件内左右方向键切换。
- 窄列与 `< 560px` 时书写行两行，谁回答右对齐，不遮挡输入。

每步的共同约束：

- **class 名与角色名是 e2e 的契约**：`.prompt`、`.dsask`、`.chat-composer`、`.send`、`.send.stop`、`.seg`、`.target`、`.body [role=separator]` 不改；DOM 层级可以变，但选择器不依赖层级。
- **bundle 不增大**：不新增运行时依赖；`pnpm build` 对比 `apps/editor/dist/assets/*.js` 的 gzip 大小，允许 ≤ 1 KB 的包装函数开销，超出要说明。
- **文案不新增**：复用 `prompt.bar.enterHint` 等现有 key；如确需新词，中英同时加，`pnpm test` 把关。
- **不碰**：skills、PR #471、CI 基线、服务端端口隔离、依赖版本。

## 4. 依赖策略

- **不引入 MUI / emotion。** `@mui/material` 解包后约 16 MB（本机 pnpm store 的真实目录），还没算 `@emotion/react`、`@emotion/styled`、`@mui/system`、`@mui/utils`。实测：从 box 的 `node_modules` 用 esbuild 打包一个 composer 等效子集（`Button`、`IconButton`、`TextField`、`Menu`、`MenuItem`、`Paper`、`CircularProgress`、`Divider`、`Tooltip` + `createTheme` / `ThemeProvider`，minify + gzip），约 **85.6 KB gzip / 263 KB 原始**；这还没有算图标和第二套主题实例。编辑器目前没有 UI 框架；引入会带来运行时样式引擎、第二套主题系统和与 `base.css` 打架的密度。
- **box 代码可以直接复用**（用户自己的项目），但本方案的选择是：**移植结构与交互规则，用现有 CSS / token 重写外观**。逐字复制只用于小段纯逻辑（例如键盘分支、附件状态机），并且：
  - 文件头注明 `Ported from tingly-box frontend/<path> @ <sha>`；
  - 在本篇 §4.1 补一行来源；
  - 上游改动可以按路径跟进。
- 文案参考 box 的中英用词，但 key 仍在我们自己的 `packages/i18n`。

### 4.1 直接复用与重写

| 部分 | 处理 |
|---|---|
| 交互：一条书写线、窄时操作下沉、只画用得上的控件、发送三态、虚线拖入、Enter/Shift+Enter/IME、Esc | **复用规则**，在 `RequestBar` 里用现有 store / attach / delegate / interject 重写 |
| 状态语义：`streaming`、`sendWhileStreaming`、`insertable`、附件 chips、失败放回输入框 | **裁剪后复用**；不做发送方式菜单 |
| 视觉：卡片、焦点、发送 / 停止、药丸、菜单、阴影 | **重写**为 token / 区域 CSS |
| 代码 | 本方案**不逐字复制**；未来若复制，按上面的标注规则 |

## 5. 成本、风险、明确不做

**成本**（粗估，1 人）：

- 阶段 1：0.5 天（两个包装 + 替换调用点 + 零差异核对）。
- 阶段 2：1–1.5 天（布局重构、CSS 两处、e2e 调整与截图）。
- 阶段 3：0.5 天（视觉收口、键盘走查）。
- 阶段 4：按需，不排期。

**风险与缓解**：

- CSS cascade：`agent.css` 与 `agent-dock.css` 的 `.prompt` / `.dsask` 成对规则多，改布局容易漏一处。缓解：先在两张卡上同时改，截图对照；不新增 `!important`。
- e2e 选择器：`chat_panel` 依赖 `.send.stop`、`.seg`、“Claude Code”按钮名；布局变化不能让它们失效。缓解：class / 角色名不变，选择器不依赖层级。
- 窄列：分段控件 + 发送 + 输入在 340px 会挤。缓解：两行网格（本方案）；不改分段为下拉。
- 运行中插入：发送按钮在运行中同时承担“插入”，布局变化不能改变它的可见条件与文案。缓解：保持 `canInterject` 分支不动。
- 附件：隐藏的 file input 现在在工具条，移到书写行后可能成为 grid 项。缓解：实现时确认 `hidden` 元素不占位；E2E 覆盖带附件状态。
- BandResizer 测量的是 textarea 高度，布局从单列变两列后仍以 textarea 为准。缓解：保持 `measure` 不变，`side_resize` 覆盖。
- 中英 / 明暗：提示与药丸变长可能换行。缓解：截图覆盖两种语言、两种明暗。

**明确不做**：

- 不引入 MUI / emotion，不把 MUI 隔离进局部模块（同样会带 emotion 与主题上下文）。
- 不做斜杠命令 / 技能菜单、发送方式菜单、ghost suggestion、Up/Down 翻历史、`/btw`、模型 / effort 选择器。
- 不全量迁移 `.btn` / `.tb`；不为单个页面新建样式体系。
- 不改服务端、CLI、MCP、skills、CI 基线、依赖版本。
- 不新增 token JSON，不新开 workspace UI 包（等第二个消费方）。
