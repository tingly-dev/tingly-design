# 请求栏（composer）：Tingly Box composer 核心 + Design 扩展

状态：**已实施**（#1120）。请求栏不再逐值移植，而是直接跑 Tingly Box 的 composer 核心：
Tingly Box 把 Projects 的输入框抽成私有包 `@tingly/composer`（tingly-box `.design/composer-package.md`），
`scripts/sync-tingly-box.mjs` 以原包名原样复制到 `packages/tingly-composer`（勿手改，改了在 TB 改再同步）。
`RequestBar` 是外壳：核心 + Design 的扩展。两边的输入框是同一份代码，只差扩展。
主题直接使用 Tingly Box 的 `@tingly/ui` 主题文件（见 [design-ui.md](./design-ui.md)）。位置与对话列见
[agent-panel.md](./agent-panel.md)、[chat-panel.md](./chat-panel.md)；运行中插入见 [chat-interject.md](./chat-interject.md)。

## 1. 来源与文件

| 编辑器 | 来源 | 说明 |
|---|---|---|
| `@tingly/composer/*` | `frontend/packages/composer/src/*`（`@tingly/composer`） | 卡片、输入、`+` 菜单、附件 chip、发送 / 停止、上下键历史；同步脚本复制 |
| `components/RequestBar.tsx` | — | 外壳：运行卡片 / 历史、跟进、拖高、折叠、停靠（portal）、草稿（store）、插入运行中的一轮，把 Design 的控件放进核心的插槽 |
| `components/composerFeatures.tsx` | — | 注册的控件（§5） |
| `attachments.ts` | — | 读文件、缩图，选中即上传；未发送的上传收回（§4） |
| `@tingly/ui/theme/*` | `ui/src/theme/*` | 同步脚本复制，勿手改 |

核心读自己的 i18n 命名空间 `composer`（同步来的 `locales/en.ts`、`zh.ts`），`@dc/editor-kit/i18n` 启动时登记。

### Design 的扩展落在核心的哪里

| Design | 核心的插槽 / 参数 |
|---|---|
| 目标 chip、Enter 提示、停靠、新对话、历史与折叠 | `context`（卡片内的头一行：左 head，右 tools） |
| 引用、ImageGen、去设置 | `modelSlot`（**卡片下方**一行，与 TB 把选择器放在卡片下一致） |
| 宿主控件的按键（`ComposerFeature.onKeyDown`）、Esc 放开输入框 | `onKeyDown`（先于核心自己的键） |
| 草稿跟着停靠移动 | 受控 `text` / `onTextChange`（store 的 `draft`） |
| 停靠后附件还在 | `onReadyChange` 记下，重新挂载时 `attachSeed` 放回 |
| 运行中插入一句 | `streaming` + `sendWhileStreaming`（可插入时发送与停止并排）；带附件时不插入，提示 `busyText` |
| 没有 CLI / 没有可指的东西 | `canSubmit={false}`：仍可输入，发送等待；只读预览 `disabled` |
| 拖高输入框（`BANDS.request`） | 外壳的 `BandResizer`；CSS 对可见的 textarea（`:not([aria-hidden])`）定高 |
| 头部工具按钮 | `HeadButton`：MUI small 30px 圆钮，与 TB 一致 |

### TB 的能力在 Design 里

- **开**：上下键翻历史（`history` = 本项目的请求记录，新的在前）；`+` 菜单（附加文件）；长文本粘贴转文件；最多 `ATTACH_LIMITS.count` 个附件（`maxFiles`）。
- **不显示**：斜杠命令、`/btw`、下一句建议、"插入 / 下一轮"菜单。它们在核心里都由参数打开（`slashCommands` / `commands`、`onBtw`、`suggestion`、`sendModes`），
  而 Design 的后端还没有对应能力（没有项目级命令、没有旁路问答、没有建议、运行中只能插入不能排到下一轮），
  显示了也点不出结果，所以不传；后端有了再接，接法是传一个参数，不是改外壳。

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

从上到下（前三行在卡片内，设置行在卡片下方）：

| 行 | 内容 | 对应 TB |
|---|---|---|
| 头 | 左：这次请求针对什么（`.target` chip）；右：Enter 提示、停靠 / 移回、新对话、历史、折叠 | TB 的 `context` 行（`mb 1.25 / pb 1 / border-bottom divider`） |
| 附件 | 图片缩略图 / 文件 chip，× 移除 | TB 的 `chips`（`gap 6、mb 8、圆角 8、图片 28/圆角 6`） |
| 书写行 | `+` · 输入 · 发送 / 停止 | TB 的 thread 布局（grid `attach input actions`），核心本身 |
| 设置行 | 引用 / ImageGen · 去设置 | TB 的 `modelSlot`：卡片下方一行 |

TB 的 composer 在 thread 页面用 grid：`attach | input | actions` 同一行；文字超过单行宽度
（用“文字对单行宽度”测量，不用渲染后的 textarea，避免宽化后按键来回跳）或有换行时，
输入占一整行、回形针与发送落到下一行（`"input input input" "attach . actions"`）。
这是核心本身的行为；设置行放在卡片下方，与 TB 一致（以 TB 的 UI/UX 为统一目标，有问题再逐步改）。

**头里的 chip 说的就是发给 Claude Code 的东西**：头左边的 chip 和这次请求实际带上的上下文出自同一份值，看得见的就是会发的，不会发的不画。
画布、幻灯片、动效（`PromptBar`）是指着的元素或整个画板 / 页 / 场景；文档（`AskClaude` 的 `head`，`DocsApp` 的 `AskHead`）
是打开的标签页、选中的文字（引号里，过长截断，× 把光标放到这段字的末尾，等于这次不带它，键盘留在输入框）、
以及评论栏开着时点亮的那条评论，和 `docsViewContext` 发送的一一对应；设计系统和看板没有可指的东西，头左边留空。
文档的选区在输入框拿走键盘后仍然画着（`docText.ts` 的 `KeptSelection`，`.kept-sel`）：浏览器在编辑器失焦时不再画选区，
以前选中的字一点输入框就“不见了”，看起来像没带上。

**窄列**：书写行保持 `+ · 输入 · 发送`；设置行放不下时水平滚动，不换行堆高。
输入框宽度小于 420px 或窗口 ≤ 560px 时，占位符换成短词 `prompt.bar.request`。

## 4. 交互

- 发送三态：空（淡色圆钮、禁用）→ 有内容（强调色圆钮）→ 运行中（深色停止圆钮；可插入时停止与发送并排）。
- `Enter` 发送；`Shift + Enter` 换行；输入法候选回车不发送（`isComposing`）；手机上 `Enter` 换行、`Ctrl / ⌘ + Enter` 发送（核心）。
- `↑ / ↓` 在本项目的请求记录里翻（核心的 `useInputHistory`；浏览时框只长不缩）。
- `Esc`：输入框有焦点时只 blur；菜单打开时 Esc 先归菜单。
- `Ctrl / ⌘ + J` 把光标放进输入框并展开折叠的栏。
- 运行中插入四态、停止、被拒绝提示、失败把文字放回框里，均保持原样。
- 附件：`+` 菜单里的“添加附件”、粘贴、拖入三种入口；**选中即上传**，chip 转圈直到存好；拖到卡片上显示虚线边框，松开即附加；不能附的文件在 chip 下方说明原因；超过 6 个同样说明。
- 取下一个还没发送的附件，或关掉页面时框里留着的附件，都由服务端收回（`DELETE /uploads`，只收回本次上传新写、且没有被任何请求带走的文件；一天仍未发送的由服务端清掉）。
- 停靠 / 移回（#668）、新对话、折叠药丸、运行卡片、历史列表、底部条拖高（`BandResizer`）保持原样。
- 没有 `claude` 命令时发送禁用，占位符说明原因，工具行给出“去设置”。

### 运行卡片：请求一行回显 + 紧凑摘要 + 单行记录

底部栏上浮的运行卡片只回答“我让它做了什么、它做到了哪儿”，不再原地展开：

- **请求回显一行**：卡片最上面是刚发出去的那条请求，放在状态行**上面一行**：`❯` 引导符 + 原文，永远只占一行，超出尾部省略（`white-space: nowrap` + `text-overflow: ellipsis`），`title` 是完整原文。没有请求（例如不是从编辑器发出的运行）时这一行不占位；不画气泡、不显示角色、附件或时间。它不是按钮：看全文靠 hover，细节仍从摘要 / 记录进对话栏。
- **摘要一行**：状态图标 + 状态词（`Claude Code 正在处理 / 完成 / 没能完成 / 已停止`）+ 合计 + 用时。合计直接复用 TB transcript 的 `summarizeSteps` / `summaryText`（`components/agent/Conversation.tsx`，i18n 的 `prompt.run.summary.*`）：`读了 2 个文件，搜索 1 次，改了 1 个文件`；还没有步骤时写“读请求、准备动手…”。
- **逐条记录**：工具调用用 TB 的 `ToolRow`（一行、图标 + 动词 + 目标）；Claude 说的话和运行中插入的消息各占一行（插入的四种状态、未送达的“放回输入框”保留）；超出省略。列表约三行高、内部滚动；新记录跟到底，人往上滚就暂停跟随并出现“回到最新”。
- **不显示**：请求气泡、流式 / 最终回答的 Markdown、文件名片、可展开的步骤。这些在对话列里，点开就有。
- **展开**：点摘要、任意一条记录、或“在对话中查看”按钮，打开右栏的对话页签（`pane: 'chat'`）并把记录滚到这一轮（最新一轮滚到末尾，看回答）。历史列表的每一行也一样：打开对话栏定位，不在栏下就地展开。
- **失败与停止**：卡片留一行可读的原因（`d.result` 的第一行，或“已停止…”），用 TB 的 `Notice` 但只显示一行；完整内容在对话栏。撤销整次运行、放回输入框、收起在摘要行右侧，以 `ib sm` 图标按钮出现（无障碍名不变）。
- 手写的 jQuery 运行卡片不在此列：它本来就在“代码”面板里逐行给语句，没有对话记录可展开；请求同样按上面的一行回显显示，不再画气泡。
- 点运行卡片不夺走输入框的焦点：否则 Enter 提示消失、卡片在 mousedown 与 mouseup 之间移动，点击会被吞掉（`useBarKeys` 对 `.runfeed` / `.run-history` 不 blur，卡片自身阻止 mousedown 的默认聚焦）。

### 新对话：卡片头右侧一个明确的刷新入口

请求栏不再有“新对话 / 接着：<上一条请求>”的 chip。这个 chip 把“下一条请求从哪开始”和“用户输入”混在一个可点的词里：它看起来像标题或开关，实际只改下一条请求的 `fresh` 标记，点完没有任何反馈，所以去掉。

- **入口**：卡片头右侧、历史按钮前，一个 `+` 图标按钮（`NewConversationButton`，`.new-conversation`），tooltip 与无障碍名是“New conversation / 新对话”。只有项目已经有 Claude Code 对话（服务端 `conversation`）时才出现；还没有可清空的上下文时不占位。运行中可见但禁用，tooltip 说明“等 Claude Code 完成或先停止”。
- **行为**：点击后立即 `DELETE /api/projects/:p/conversation`，清掉服务端保存的会话号，并清空本地 `conversation`、隐藏当前运行卡片；下一条请求自然是新会话。**历史不动**：`turns` / `.transcript.jsonl`、历史列表、对话栏里的记录全部保留，所以不需要确认对话框；toast 明说“已开始新对话。之前的请求仍留在历史里”。失败时只报错，不清本地状态。
- **与旧模型的关系**：原来的 `freshNext`（只对下一条请求生效）删除，编辑器不再发送 `fresh: true`；服务端仍接受 `fresh`，供命令行 / MCP / 其他调用方使用。对话栏里的“新对话”分隔线仍由服务端记录的 `continued: false` 决定，语义不变。
- **不提供**“清空记录 / 删除历史”按钮：记录是产物的一部分，真要删是删 `.transcript.jsonl`（[chat-panel.md](./chat-panel.md) §3.4）。

## 5. 注册的控件，以及与 Tingly Box 的取舍

**卡片里除输入框、回形针与发送 / 停止之外，每个控件都是注册上去的**（`components/composerFeatures.tsx`，契约在 `sdk/runtime.ts` 的 `ComposerFeature`）。请求栏只画注册了的；没人注册的，就没有。这样两边的 composer 能逐个控件地靠拢，都有的功能按注册加入，而不是 Design 内置。

```ts
interface ComposerFeature {
  id: string;                              // 编辑器自己的叫 design.<name>
  slot?: 'head' | 'tools' | 'options' | 'setup';   // 头左、头右工具、书写行下一行、那一行的末端
  order?: number;                          // 编辑器的 0–90，宿主默认 100
  when?(ctx): boolean;                     // 不成立就不画，也不收键
  Component?: ComponentType<{ ctx }>;
  onKeyDown?(e, ctx): boolean;             // 输入框里的键，先于栏自己的（Enter 发送、Esc 放开）；true 表示已处理
}
// ctx: kind、inPane、running、disabled、focused、text / setText、focus()
```

| id | 槽 | 说明 |
|---|---|---|
| `design.target` | head | 各类型的目标 chip（`PromptBar` / `AskClaude` 的 `head`） |
| `design.enterHint` | tools | Enter 提示，仅浮动栏、有焦点、没在运行时 |
| `design.dock` | tools | 停靠 / 移回 |
| `design.newConversation` | tools | 新对话 |
| `design.barTools` | tools | 历史与折叠（对话列底部没有） |
| `design.references` | options | 引用 |
| `design.imageGen` | options | ImageGen |
| `design.setup` | setup | 没有 `claude` 命令时的“去设置” |

**宿主**用 `DesignProvider` 的 `agent={{ composer: { features, omit } }}` 加自己的控件、按 id 去掉编辑器的。比如 TB 嵌入时加 profile / 模型 / effort 选择器（`options`）、Up/Down 历史（只有 `onKeyDown`），去掉 `design.dock`。斜杠命令、`/btw`、ghost suggestion 这些 TB 有、TD 没有的能力也按同一方式由宿主注册，独立版里就没有。`apps/editor/test/agent_host.py` 第 4 段检查。

**收敛**：已完成第一步。卡片、书写行、附件与按键是 TB 的核心本身（`@tingly/composer`）；注册的控件仍是 TD 的契约，渲染进核心的插槽。

**照搬**：Paper 的圆角 / 内边距 / 边框 / 焦点环 / 阴影、30px 圆形按钮、发送与停止配色、
14px/1.65 输入、Inter 字体、附件 chip、拖入虚线、thread grid 的书写行与“长文字下沉”、
工具行 chip 的 12px 文本按钮形态。

**仍不同**：TB 的头部 `context` 行装选择器，TD 的头部装目标 chip 与工具；运行卡片是编辑器自有的一层（它要浮在栏上、折叠成一行），但卡片里的记录行与合计复用 TB transcript 的 `ToolRow` / `summarizeSteps` / `summaryText`（`components/agent/Conversation.tsx`）。

## 6. 参考实现与取舍（调研）

用户要求“直接联网调研别人怎么做，再设计”，下面是公开文档 / changelog 的对照（2026-12）。截图不是引用的前提：这些产品的视觉会变，读的是它们公开写下的交互规则。

| 产品 | 紧凑输入 / 运行态 | 新会话 / 清空上下文 | 我们的取舍 |
|---|---|---|---|
| **Cursor**（Agent / Composer） | 3.4 的全屏标签把 agent 聊天换成**浮动 prompt bar**；Compact chat 用密度档位（Compact / Balanced / Detailed）控制工具痕迹，Compact 只留“concise results with minimal tools traces”；后台 / 恢复的任务给更清楚的 status text（[changelog 3.4](https://cursor.com/changelog/3-4)）。Plus 在聊天面板顶部开 side chat，`/side`、`/btw` 也开（[side-chat](https://cursor.com/changelog/side-chat)）。 | 面板顶部 `+` 新开聊天，`⌘/Ctrl+N` 同一标签新聊天，`⌘/Ctrl+T` 新标签；历史图标 `Ctrl+Alt+'`；上下文将满时提供 summarize 后新开（[changelog 0.48](https://cursor.ac.cn/changelog/0-48-x)）。 | **采用**：浮动卡只留状态 + 极简记录；**采用**：新会话是一个 `+` 图标。**不采用**：密度档位 / side chat（本产品还没有并行对话模型）。 |
| **Claude Code**（TUI） | 输出在上，**spinner / timer 行**在上分隔线之上（如 `✻ Sautéed for 1m 19s`），输入是 `❯` 一行；运行中“spinner above, no prompt box”；底部是分隔线、0–N 行状态、模式行（[UI layout reference](https://tuicommander.com/docs/architecture/agents/claude-code.html)）。 | `/clear`（别名 `/reset`、`/new`）“Start a new conversation with empty context”，可带名字供 `/resume` 取回；`/compact` 保留同一任务只压缩上下文；“new task? /clear”空闲提示（[slash commands](https://code.claude.com/docs/en/slash-commands)）。 | **采用**：请求用 `❯` 回显在状态上方一行；状态行保持一行；**采用**：新会话是即时、无需确认的动作，历史仍可回看。**不采用**：终端式多行状态栏 / 模式行。 |
| **Zed**（Agent Panel） | 消息编辑器在底部；运行中流式显示“which tools the model is using”，停止按钮可中断；接近上下文上限时出现 **Start New Thread** 横幅。 | 顶部 `+` 打开 **New Thread…** 菜单；`⌘/Ctrl+N`；还有 **New From Summary**；历史侧栏可归档 / 恢复（[agent panel](https://zed.dev/docs/ai/agent-panel)）。 | **采用**：`+` 在栏头；**采用**：历史不删除，只结束当前上下文。**不采用**：New From Summary（本产品的记录本身可回看，不需要生成摘要）。 |
| **Raycast**（AI Chat） | 发送按钮在流式时变成 **Steer Message / Queue Message**；空 composer 按 `↑` 回到上一条；长会话显示 “Summarizing chat…”。 | 2.0 新增 **Clear Chat**：“resets a chat's messages while keeping its model, agent, and other configuration”；`⌘/Ctrl+N` 开新聊天（[2.0 changelog](https://www.rayca.st/changelog/macos/2-0)、[AI Chat manual](https://manual.raycast.com/ai/ai-chat)）。 | **采用**：一个明确的“清上下文”动作，保留记录与配置；**采用**：运行中插入（已有）。**不采用**：把清空当成删除消息。 |
| **Warp**（Terminal / Agent） | Terminal mode 默认极简，底部**message bar** 提示下一步（`⌘↩ for new agent`、`⌘Y to continue conversation`）；Agent conversation 是另一块完整视图；vertical tabs 的 Compact 模式一行一个 pane，带运行 / 完成 / 错误徽标（[terminal and agent modes](https://docs.warp.dev/agents/local-agents/interacting-with-agents/terminal-and-agent-modes/)、[vertical tabs](https://docs.warp.dev/terminal/windows/vertical-tabs/)）。 | `/agent` 或 `/new` 显式切到 agent；`⌘+Enter` 直接开对话（同上）。 | **采用**：把运行状态放在一行、把细节留给另一处；**不采用**：模式切换（本产品的输入框始终是同一个）。 |
| **GitHub Copilot Chat / VS Code** | `chat.agentsControl.enabled` 的 `compact` 在标题栏放一个紧凑的 agent 状态指示器，未读 / 运行中用 badge；Chat 视图本身用会话列表 + 对话（[chat view](https://code.visualstudio.com/docs/agents/run/chat-view)）。 | **New Chat** `+` / `⌘/Ctrl+N`；`/clear` 归档当前聊天并开新聊天；`/compact` 只压缩上下文（同上，及 VS Code 文档）。 | **采用**：新会话 `+` 与上下文压缩分开；**采用**：历史归档而不是删除。 |
| **ChatGPT 桌面（Pets / Mini）** | 浮动 Mini 是紧凑输入，状态按 **Needs input > Blocked > Ready > Running** 四级排序，铃铛打开活动列表；新的 chat 从浮层右上角直接开（[Pets docs](https://learn.chatgpt.com/docs/pets)）。 | 浮层里 **Start new chat** 图标；`Option+Space` / `Windows+Alt+P` 唤出并聚焦输入。 | **采用**：状态优先于内容；**不采用**：浮层宠物 / 多会话活动中心。 |
| **Linear Agent** | 多个聊天是工具栏里的标签，标签显示“unread updates or when the agent is currently working”；`⌘/Ctrl+J` 开面板。 | 开新聊天表示“clean slate”，避免复用上一线程的上下文；Chat history 按 Today / Last week 分组（[Linear agent](https://linear.app/docs/linear-agent)）。 | **采用**：新会话清的是上下文，不是历史；**不采用**：多标签并行。 |
| **Notion AI** | 一个聊天一个任务；新聊天保留 instructions 与 Memories，审批模式继承上一聊天（[Notion help](https://www.notion.com/help/choose-how-notion-agent-asks-for-your-approval)）。 | 公开文档没有把“清空上下文”做成一个独立控件；推荐做法是**开新聊天**。 | **采用**：新会话是一个动作，不是清空记录；**不采用**：跨新会话隐式继承记忆（本产品的上下文由服务端显式保存）。 |

**共同点**：紧凑态只留“状态 + 少量最近动作”，细节在另一处；新会话几乎都是 `+` / `⌘N` / `/clear` 这类**明确、即时、无需确认**的动作，历史默认保留；“清空上下文”和“删除记录”是两个不同的动作。

**输入回显**：多数产品在紧凑态不重复用户的完整消息（详情在记录里）；但“用户输入一行 + 状态行”的组合有成熟先例：agentmux 的 spec 用 `white-space: nowrap; overflow: hidden; text-overflow: ellipsis` 的**单行摘要 + hover 展开**（[spec](https://github.com/agentmuxai/agentmux/blob/main/docs/specs/SPEC_USER_INPUT_VISIBILITY_AND_STARTUP_COLLAPSE_2026_05_24.md)），`@optilogic/chat` 的 `TruncatedMessage` 也是**单行省略 + 原生 `title` 全文**（[package](https://www.npmjs.com/package/@optilogic/chat/v/1.3.8)）。我们采用后者：不引入 hover 展开的面板，只把全文放进 `title`，因为对话栏已经是“看全文”的地方。

**我们最终选的**：

1. **回显**：请求一行放在状态行上方，`❯` + 原文；`nowrap` + `ellipsis` + `title` 全文；无请求不占位；不可编辑、不是按钮。它回答“我刚让它做什么”，状态行回答“它做到哪儿了”。
2. **层级**：请求一行 → 状态 / 合计 / 用时一行 → 记录列表（约三行，内部滚动，上滚暂停跟随）→ 失败原因一行；其余全部在对话栏。与 Cursor 的 compact trace、Warp 的 message bar、Copilot 的 compact status 同一思路。
3. **新会话**：栏头右侧 `+` 图标（不是 chip、不是开关），tooltip / 无障碍名“New conversation”；只在有上下文时出现，运行中禁用并说明原因；点击即时清服务端会话号、隐藏当前运行卡，**历史与对话记录不动**，toast 说明这一点。对应 Cursor / Zed / Copilot 的 `+`、Claude Code 的 `/clear`、Raycast 的 Clear Chat。
4. **窄列**：`+`、历史、折叠都留在栏头一排；请求行和状态行各自省略，不再增加第二行设置项。上下滚动的记录仍只有约三行高，窄列里不抢输入框的高度。

## 7. 验收

- `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`、`pnpm build` 通过。
- e2e（本分支最终构建）：`chat_panel`、`chat_interject`、`attach`、`follow_up`、`side_resize`、`run_feed`、`folder_groups`、`chat_copy` 全过。
  `run_feed` 覆盖请求一行回显（单行、省略、`title` 全文）、摘要合计、单行记录、上滚暂停 / 回到最新、点记录 / 摘要打开对话栏并定位、新对话按钮清上下文但保留历史、以及下一请求确实开新 session；
  `chat_panel` 的历史行同样定位；`chat_copy` 的复制改在对话栏里做。
  class 与角色名（`.prompt`、`.dsask`、`.chat-composer`、`.send`、`.send.stop`、`.composer-plus`、
  `.attach-chip`、`.body [role=separator]`、`.runfeed`、`.run-request`、`.new-conversation`、`.run-open`、`.run-jump`）仍是契约，选择器不依赖层级。
- 截图（PR 与线程回复，只 light）：无输入（新项目，无新对话按钮）、有输入回显（长请求，尾部省略）、运行中、
  窄列（右栏宽度的对话页签）、新对话按钮（可点 / 运行中禁用）、点开后历史仍在。English 另出一张核对新增文案。

UI 画布 `projects/tingly-design-ui-canvas/Composer.dc.html` 在同一 PR 里按本方案重画。

## 8. 命名

图像生成的名字统一叫 **ImageGen**，中英文都不翻译，设置里的区块、药丸、提示和错误都用它。
一个词在整个产品里只有一个意思，也不再有“图像生成”与“生图”并存。
