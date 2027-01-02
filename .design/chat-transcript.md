# 对话记录：一轮怎么读

状态：**已实施**（对话栏用整组块；底部运行卡片只复用其中的工具行与运行合计，做成紧凑 feed；呈现移植自 Tingly Box 的 transcript，`tingly-box@3489a4dd9`）。画板是 UI 画布里的 “Conversation transcript”。画法来自 `@tingly/transcript`（同步自 Tingly Box，见下方更新），Design 余下的规则在 `apps/editor/src/components/agent/Conversation.tsx`，对话栏的列表在 `apps/editor/src/components/Transcript.tsx`，底部卡片在 `apps/editor/src/components/RunFeed.tsx`。

> **2026-12-31 更新：对话栏直接用 Tingly Box 的组件，不再移植；记录本身也换成了 Tingly Box 的格式。** Tingly Box 把会话记录提成了私有包 `@tingly/transcript`（tingly-box#3512/#3513/#3518/#3519，见它的 `.design/transcript-package.md`），这里由 `scripts/sync-tingly-box.mjs` 原样拷进 `packages/tingly-transcript`，包名仍是 `@tingly/transcript`（#1125）。下面 §2–§7 记的是手工移植时的取舍。数值和行为现在以 Tingly Box 为准，冲突时以代码为准。
>
> - **记录就是 `TranscriptEntry`**：core（`core/transcript.ts`、`agentSession.ts`，Node 和 Go 共用这一份）直接把每轮写成 Tingly Box 的条目，存在 `Turn.entries` 里，前端不再做转换。各类内容对应如下：
>   - 请求：用户消息，`id` 是 `turn:<id>`；
>   - 开新对话：一条 `command` 条目（`clear`，就是那条横线）；开新对话时它排在请求前面，resume 失效时补到最前；
>   - 思考：`thinking`；
>   - 工具调用：`tool_use`，带截断后的输入，路径改成相对项目的写法；
>   - 工具结果：`tool_result`，截断后的输出，失败时 `payload.is_error`；
>   - 回复：助手消息。最终回答和最后一句回复相同时只记一次；
>   - 插话：带 `delivery` 的用户消息，状态变化时按 `id` 原地更新；
>   - 审批和提问：`approval_*` / `ask_*`。
> - **Design 自己的字段和类型**：`tool_use` 上多带一个 `step`（`AgentStep`），供运行卡片和画布指针使用；请求和应答上多带 `request` / `decision`，供请求卡使用；折掉的中间段是 `design.omitted`，用 `renderCustom` 画。Tingly Box 的组件会忽略这些字段。
> - **事件**：`delegate` 事件里，记录每新增或更新一条就带一个 `entry`，开新对话的横线另带 `prepend`。原来的 `step`、`interjection`、`toolError`、`request`、`decision` 字段都去掉了，命令行的进度也改读 `entry`。
> - **旧记录**：采用**读取时升级**，不做一次性迁移。`parseTranscript` 遇到旧格式（有 `steps`、没有 `entries`）的行，就用 `upgradeTurn` 转成条目。旧格式里本来就没存的东西（工具的完整输入、结果、思考）不补；工具名和最小输入由 `op` 还原。文件压缩重写时统一写成新格式。
> - **画法**：`Transcript.tsx` 每轮一个 `<article class="turn">`，里面直接放包的 `Transcript`（`timeMarked={false}`）。轮与轮之间的时间标记用包导出的 `timeMarks` / `TimeDivider` 画。Design 自己的部分放在记录下面的 `TurnFooter` 里：停止或失败的说明、自检结果（`.run-verify`）、改动的文件（`.file-chip`）、撤销和放回输入框。请求来源（命令行、MCP）通过 `messageSource` 插槽显示。回答里指向本项目页面的链接走 `ReferenceProvider` 的 `linkTarget`，就地打开。宿主自带的请求卡（`agentSlots.RequestCard`）仍然优先。
> - 底部运行卡片（`RunFeed`）仍是 Design 自己的紧凑 feed，直接读同一份 `entries`。

## 1. 问题

对话记录在 [chat-panel.md](./chat-panel.md) 里已经存在：每轮的请求、步骤、回答、改动，服务端存在 `.transcript.jsonl`，命令行和 MCP 的请求也在里面。但“记录”长什么样没有定过，两处各画一套：

- 对话栏里，请求是右对齐的气泡，过程是运行卡片的老样子：折叠成“N 步”，每一轮各自展开；回答是普通 Markdown。
- 底部请求栏上方的运行卡片只有摘要和单行记录，详情要点开对话栏才看得到。

于是同一个项目里，“它做了什么”取决于你在哪一处看。这一次把呈现收成一套：工具行、运行合计与几种结束状态只有一份实现；对话栏把一轮完整铺开（过程折叠、回答按同一套 Markdown），底部卡片只画摘要和单行记录，点开在对话栏定位。呈现参照 Tingly Box 的 transcript，交互和措辞仍是这个编辑器的。

## 2. 参照与范围

Tingly Box 的参照（`tingly-box@3489a4dd9`，`frontend/packages/projects/src/transcript/`）：

| 文件 | 借了什么 |
|---|---|
| `Transcript.tsx` | 一轮的块顺序、用户气泡、助手块、运行折叠、工具行、时间分隔、消息操作、新对话分隔、工作行 |
| `conversationStyles.ts` | 气泡的浓度与圆角、正文 14 px / 1.65、Markdown 的标题、列表、引用、表格 |
| `timeMarks.ts` | 何时放时间标记：新的一天、静默一小时、长跑三小时；日 / 时刻的措辞 |
| `model.ts` | 运行的计数摘要、工作行的动词 |

编辑器的模型是 core 的 `Turn`（`.transcript.jsonl` 的一行），不是 Tingly Box 的 agentboot 条目。Tingly Box 记录的这几类东西在 `Turn` 里没有对应，**没有画**：审批与提问、子代理、checklist、发出的文件、后台任务。`Turn` 有的都保留：`prompt / source / state / continued / steps / answer / files / startedAt / endedAt`。

两处宿主：

- **对话栏**（`Transcript`）：所有轮次，最旧在前，自动跟到最新。
- **底部运行卡片**（`RunFeed`）：最近一轮，仍然有它自己的头（状态、标题、耗时、步数、停止 / 撤销 / 放回输入框），因为卡片要能随着请求栏折成一行。卡片里的块与栏里相同。

## 3. 一轮的阅读顺序

```
时间分隔（需要时）
  你说的           右对齐气泡，原样；命令行 / MCP 的请求在气泡上方写来源
  TurnBody         块间隔 24 px
    运行           一串工具调用：两个以上折成一行计数，点开是逐行
    回答           全宽的 Markdown；运行中就地流式追加
    插入的话       运行中送进去的消息，右对齐的小气泡 + 服务端给的状态
    工作行         运行中的最后一行：在做什么 + 已经多久
    最终回答       结束后的回答；失败 / 停止 / 撤销是一条 Notice
    改了什么       “Changed” + 文件名 chips；撤销后是“Restored”
    动作           撤销这些改动 / 放回输入框
  “新对话”分隔      这一轮之前上下文重置（`continued === false`）
```

### 3.1 块

- **时间分隔**：只在时间真的过去了时出现——换了一天、相隔一小时、或长跑三小时；不按消息逐个出现。第一次出现同时写日和时刻（“Today · 2:32 PM”），换日但不静默时只写日，静默或长跑写时刻。悬停和读屏得到完整日期时间。页面跨过本地午夜会自己重算，所以“Today”会变成“Yesterday”。
- **你说的**：右对齐，最宽 80%，内边距 16 / 10，圆角 12 / 12 / 4。底色是强调色的 8%（亮）/ 16%（暗），描边 10% / 20%。文字 14 px、行高 1.65，保留换行，长词换行不断行。`source` 不是 `editor` 时，气泡上方用 11.5 px 的次要文字写“From the command line”或“From an agent over MCP”。
- **回答**：全宽、无边框，和正文同一套 Markdown：14 px / 1.65；标题 20 / 18 / 16；段落下 10 px；列表左缩进 24，项间 2 px；链接用强调色；引用左边 3 px 的线；代码块带语言和 Copy；表格可横向滚动、表头不换行；图片只加载 http(s)。运行中的部分回答 (`streaming`) 用同一个块，新块就地长出来，不重排已经显示的内容（见 [conversation-markdown.md](./conversation-markdown.md)）。服务端把最后一条助手消息同时记成一条 `say` 和这一轮的 `answer`：两者相同，或 `say` 是 `answer` 的前缀（记录里的 `say` 会截断）时只画 `answer` 一次；流式片段和已经到的 `say` 重复时也不并排画两遍。
- **运行折叠**：连续的调用（中间没有回答）组成一段。两个及以上折成一行；一行里是“Read 2 files, searched once, ran 1 command, edited 2 files”，调用跨度的首尾相差至少一秒时再加“· 1m 12s”。计数按读者会问的分类：读、搜索、命令、编辑、其他；同一文件编辑多次只算一次。点一下展开，展开的是缩进 12 px、左边 2 px 线的逐行列表。运行中的那一段默认展开，轮次结束后自动收拢。
- **工具行**：一次调用一行。14 px 的种类图标（读、搜索、编辑、命令、计划），动词 600，目标 12 px 等宽；正在跑的那一行用 12 px 的转圈代替图标。文字全部是 `prompt.step.*` 的措辞，模型不说人话的部分（操作名）不直接出现。
- **改了什么**：一行“Changed”，后面每个文件一个 12 px 等宽 chip（圆角 6，内边距 2 / 7）。能定位的类型点一下会选中画板、切页、切标签页、跳场景或打开数据来源；不能定位的只是文字。撤销后标签换成“Restored”。
- **动作**：11.5 px（0.72rem）的文字按钮，“Undo these changes”（14 px 双箭头）和“Back to prompt”（14 px 回转箭头）。只有**最新**一轮、已结束、且有改动、且没有被撤销时给撤销——恢复更早的轮次会冲掉它之后的改动；任何一轮都可以把请求放回输入框。桌面上这行和消息的时间 / 复制一样，只在悬停或键盘焦点时出现，触屏一直可见；底部卡片的动作在头里，一直可见。撤销来自这次会话内存里的运行状态：刷新后记录还在，但“能撤销这一轮”的状态不在了，按钮不再出现。撤销后整轮的说明换成“Claude Code’s changes were undone”，文件标签是“Restored”。
- **新对话分隔**：`continued === false` 的轮次（不是第一条）之前画一条带两条线的分隔，写“New conversation”。它回答“它记得多少”：线以上不记得。
- **省略**：记录有上限，超过 300 步的轮次把中间折成“省略了 N 步”；这条在块列表里是一条次要文字。

### 3.2 运行中

- 最新的工具调用保持在视野里，只占一行；结束的调用收进折叠段。
- 部分回答用同一个 Markdown 块逐步长出来。
- 最后一行是工作行：转圈 + 动词（“Thinking / Reading / Editing / Searching / Running a command / Working”，由最后一条记录决定）+ 已用时间（等宽数字，每秒更新）。动词取的是**最后一条记录**：最后是说出来的话或插入的话就是“Thinking”，否则按那条调用的种类。
- 收到插入的消息时，小气泡和状态留在轮次里；失败（`failed`）的状态旁有“Put it back in the box”。

### 3.3 结束状态

| 状态 | 画什么 |
|---|---|
| `done` | 最终回答（Markdown）；有改动时给文件 chips 和撤销 / 放回；文件名来自服务端 |
| `stopped` | 安静的一条 Notice（14 px info）：停止前写下的改动保留、可以撤销；不给回答 |
| `error` | 红色 Notice（16 px alert），文字是服务端给的失败原因；给“放回输入框” |
| 已撤销 | 安静的“Claude Code’s changes were undone”，文件标签“Restored” |
| 插入消息 | 小气泡 + 状态：`已插入`（主色）、`已读到`（绿色）、`已排队`（主色）、`未送达`（红色，附放回输入框） |
| 空 | 栏中央一句话：“Your requests, what the AI did and what it answered are kept here. Ask for something below.” 不放按钮，输入区就在栏脚下 |

### 3.4 滚动与“回到最新”

- 默认钉在最新一轮：新一轮、步骤或流式文字变长时，滚到底。
- 人往上滚超过 40 px 就停止跟随；出现“Jump to latest”药丸。此时上一轮刚结束，药丸上点一个 7 px 的强调色小点，不抢滚动位置。
- 判断“人往上滚”看位置不看时间：跟随者把最新的落点记在 `lastTop`，滚动位置低于它就停跟随；内容自己在长高（Markdown 晚一步画完、字体、图片）时位置不低于落点，仍钉在底部。点“回到最新”期间的滚动事件不算人的，一次滚轮手势就交还。
- 回到最新后药丸消失、小点清掉。

### 3.5 时间与复制

- 每条消息（用户和助手）的右上角有一组只在悬停 / 键盘焦点时出现的一行：精确到秒的时间（11 px）和 Copy 图标按钮。触屏没有悬停：Copy 一直可见，时间仍是只给指针的细节。
- Copy 复制消息的**原始 Markdown**，不是画出来的文字；复制成功显示“Copied”，失败“Could not copy”，1.6 秒后恢复。
- 时间用浏览器本地时区；编辑器没有服务端时钟，所以“今天”是本机的今天。

## 4. 尺寸、颜色与字体

全部来自 `apps/editor/src/ui/muiTheme.ts` 的 token → MUI 映射（见 [design-ui.md](./design-ui.md) §2）；表里的 px 是编辑器自己的档位，不是 MUI 的 14 px 基准。间距单位是 4 px，而 Tingly Box 是 8 px，所以移植时把它的 `messageSpacing = 3` 写成了 24 px。

| 位置 | 亮色 | 暗色 | 值 |
|---|---|---|---|
| 栏 / 卡片表面 | `panel` #ffffff | #11141c | MUI `background.paper` |
| 正文、标题 | `ink` #1e293b | #f3f5f9 | `text.primary`，14 px / 1.65 |
| 次要文字、图标 | `muted` #64748b | #bcbdbf | `text.secondary` |
| 更弱的耗时 | `faint` #94a3b8 | #75777b | `text.disabled` |
| 分隔线、代码框 | `line` #e2e8f0 | #2e3037 | `divider` |
| 用户气泡 | #eef2fd | #18263f | 强调色 8% / 16% 叠在表面上；描边 10% / 20% |
| 强调、链接、可点的状态 | #2563eb | #3b82f6 | `primary.main` |
| 成功 / 失败 | #059669 / #dc2626 | #059669 / #ef4444 | `success` / `error` |
| 气泡圆角 | 12 / 12 / 4 | 同左 | 卡片 12，右下 4 |
| 文件 chip | `hover` #f1f5f9 | #24272e | 圆角 6，内边距 2 / 7，12 px 等宽 |
| 块间距 | 24 px | 同左 | Tingly Box 的 messageSpacing × 8 |
| 栏内边距 | 16 / 14 / 12 | 同左 | 对话栏的 `.chat-feed` |
| 栏头 | 42 px 高 | 同左 | 名字 13 px / 600 + 关闭 × |

字号与字重：气泡和回答正文 14 / 1.65；工具行、运行摘要、文件行 12.5 / 1.55；等宽目标与 chip 12；时间分隔、来源、插入状态、消息时间 11.5；新对话分隔与气泡里的来源用 `caption`，新对话分隔 600。动词、标题、摘要里的“Read”用 600；其余正文 400。等宽字体读 MUI 的 `typography.fontFamilyMono`（Fira Code / Cascadia Code / ui-monospace …）。

栏的宽度是对话页签所在右栏的可拖动宽度（检查器 312、批注 320、数据来源 400，设计系统 340，见 [side-columns.md](./side-columns.md)）；这一层只按列宽排版，不另设宽度。

## 5. 与底部运行卡片的关系

- 块是同一组：`components/agent/Conversation.tsx` 的 `UserBubble`、`AssistantBlock`、`ActivityRun`、`ToolRow`、`InterjectBubble`、`Notice`、`WorkingLine`、`TurnActions`、`TimeDivider`、`turnSegments`。对话栏把它们铺成一列；卡片只取其中的 `ToolRow` 与合计。
- 卡片只取这组块里的两样：`ToolRow` 作为单行记录，`summarizeSteps` / `summaryText` 作为摘要；Claude 说的话和插入消息各占一行，用卡片自己的紧凑样式。请求气泡、回答 Markdown、文件 chips 和 `ActivityRun` 的展开都只在对话栏里画。
- 卡片的头保留编辑器自己的东西：状态点、标题（工作中 / 已结束 / 失败 / 停止）、合计、耗时、打开对话栏、撤销整次运行 / 放回输入框（失败或停止时）/ 关闭。点摘要、任意记录或打开按钮，对话页签滚到这一轮。
- 卡片按运行轮次计：运行中插入的消息在轮次结束后仍留在记录里，未送达的不会消失；摘要与记录会跟到最新，人往上滚时暂停并给“回到最新”。运行中停止 / 失败保留一行可读原因（结果的第一行），完整内容在对话栏。
- jQuery 的手打请求保留等宽气泡（`CodeAsk`），因为它是代码，不是自然语言。

### 长记录与窄列

- 每一轮是 `memo` 的：流式回答的每个片段只重画正在跑的那一轮，之前的轮次不跟着重算（`TurnView`、`Transcript.tsx`）。
- 服务端一次读最近 100 轮；100 轮在 340 px 的栏里打开约一秒（本机 e2e 上限 15 秒），滚到顶再“回到最新”仍落到底；跟随与跳转的滚动判定不看时间窗，所以刚到的回答不会吞掉紧接着的一次上滚。
- 280 px（栏的最小宽度）下没有横向滚动；请求气泡仍在栏宽的 80% 以内，长 URL 就地换行。
- `e2e/chat_panel.py` 覆盖：重载后钉在最新一轮、"回到最新"、消息复制、100 轮的长记录、280 px 窄列。

## 6. 可访问性与交互

- 对话栏是 `role="log"`、`aria-live="polite"`，名字是“对话”；空态是一段文字，不是按钮。
- 时间分隔是 `role="separator"`，`aria-label` 和 `title` 是完整日期时间，不靠颜色。
- 消息的复制按钮有 `aria-label`（Copy / Copied / Could not copy），键盘可达；时间 `aria-hidden`，屏幕阅读器从分隔线和消息本身得到时间。
- “回到最新”是普通按钮，标题在有新结果时说明原因；点它恢复跟随。
- 对话栏里折叠运行用 `aria-expanded`；底部卡片的记录是可点的一行，打开对话栏而不是原地展开。焦点环用主题的 3 px `accent-soft`。
- 文案在中英两份 `packages/i18n` 里：`prompt.run.verb.*`、`prompt.run.summary.*`、`prompt.chat.copyFailed`、`prompt.chat.empty`、`prompt.chat.newConversation`、`prompt.chat.jump*`、`prompt.chat.fromCli`、`prompt.chat.fromMcp`、`prompt.run.*`、`prompt.interject.*`。模型回复和技能仍是英文。

## 7. 和 Tingly Box 不一样的地方

- **外观是 MUI 主题**，不是复制它的 `@tingly/ui`：气泡浓度、圆角、正文行高、间距数字照搬，颜色从编辑器的 token 映射来；亮暗是同一套组件的两个 palette。
- **底部卡片本身**（摘要行、单行记录、打开对话栏、撤销整轮、来源标记、插入状态）是编辑器自己的：Tingly Box 的宿主没有这张浮在请求栏上的卡；卡片里的行和合计仍来自移植的 transcript。
- **Markdown 引擎**就是 Tingly Box 的 `Markdown` / `MarkdownView`（x-markdown，随 `@tingly/transcript` 同步）；TD 只经 `ReferenceHost.linkTarget` 接上页面链接。安全规则见 [conversation-markdown.md](./conversation-markdown.md)。
- **时间**用本机时钟；Tingly Box 有服务端时钟。记录本身的时间仍由写它的服务端给出。
- **没有**审批卡、提问卡、子代理、checklist、发出的文件、后台任务、简洁 / 手机模式；这些在 `Turn` 里没有对应，硬画会造出并不存在的状态。
- **画板与实现的呈现差异**：画板为了看清结构，把动作行和消息的时间 / 复制画成常显；实现里它们在桌面只在悬停或键盘焦点时出现（触屏的 Copy 常显），底部卡片的动作在头里常显。块的顺序、计数、状态和颜色与实现一致。

## 8. 没做的 / 还开着

- 记录没有搜索、没有“跳到某一轮”、没有把更早的轮次折叠；很长的项目就是一直往下滚。要不要按天分组（sticky 日期头）也没定。
- 对话页签的头是右栏的页签条和关闭（“关闭对话”）；运行状态在顶栏的对话按钮和对话页签上（[chat-panel.md](./chat-panel.md) §3.1），不在每一轮上重复。
- Copy 只复制一条消息，没有“复制整段对话”。
- 触屏上时间是拿不到的细节；要不要在触屏的消息菜单里补一条时间，还没做。
- 一轮的“改了什么”只列文件，不显示 diff；点文件是定位，不是预览改动。
- 刷新后记录还在，但“撤销这一轮”只在内存里；更早轮次的撤销本来也不给。把运行状态也持久化，或提供“从文件历史恢复”，是下一步要单独立项的事。
- 多窗口、记录里的手改，以及更早轮次的撤销（记录上本来也不给），仍按 [chat-panel.md](./chat-panel.md) §7 的边界，不在这一层。

## 等人回答的请求

agent 要用一个没给它的工具时，这一轮停下来等人（[agent-host-integration.md](./agent-host-integration.md)）。等待时是一张卡：琥珀色底（`--warn` 混在面板色里），标题说 Claude Code 要用什么工具，下面一行等宽字是它要做的事（命令、地址、文件），再一行是它自己的理由（agent 的原话，当数据显示），三个按钮按 `btn sm` 的三种：允许（primary）、本次请求都允许（outline）、拒绝（ghost）。卡在运行卡的记录上方（记录区只有三行高，卡放进去会被裁掉）和对话这一轮的位置各一张，同一个组件。答过之后卡消失，记录里留一行：✓ 已允许 / 本次请求已允许（绿），✕ 已拒绝（红），✕ 已被自动拒绝（灰，没人能回答、超时、停止或结束时），等待中是琥珀色的“等你决定”。UI 画布 “Conversation transcript” 第 6 节。

