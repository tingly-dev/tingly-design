# 运行中插入消息：和正在跑的一轮对话

状态：**已实施**（§7 是没做的）。Claude Code 一轮运行中，输入框不再只能等：Enter（或发送按钮）把消息**直接写进正在运行的那一轮**，消息立刻出现在对话里，状态由 CLI 自己说（已插入 → 已读到，或未送达）。正在写的文件不会被撕开：CLI 在正在进行的工具调用返回后才读这条消息，随后的步骤和回答按新要求调整，并在最终回答里说明看到了。停止时没读到的消息留在记录里，可一键放回输入框；**不会静默丢弃**。回答改用 x-markdown 渲染，支持流式增量。

参考：Tingly Box 的 `frontend/packages/projects`（`HeldMessages`、队列 / 插入流程）和 `agentboot/claude/ref/live-control.md`（stream-json 的实测：turn 进行中写 stdin 的第二条 user 消息，会在当前工具调用返回后的下一次模型请求被读到，并带 `isReplay` 回显）。

## 1. 问题

请求栏在一轮运行时把发送按钮换成 Stop，`submit` 直接拒绝并提示“等它完成或先停止”。只有几分钟到十几分钟的长任务里，人看到问题想补一句，只能停下重来，或者等它做完再发一条——前者打断正在写的文件，后者常常已经跑偏。

## 2. 决定

### 2.1 用 Claude Code 的流式输入，而不是自己模拟

`delegate.ts` 原来一次 `claude -p "<重写的整段请求>"`，结束即退出。现在每个运行都按 live control 实测的形状启动：

    claude -p --input-format stream-json --output-format stream-json --verbose \
      --replay-user-messages --include-partial-messages …

- 首条请求作为**第一条 stdin 消息**写入，不再放在命令行参数里。
- 一轮运行中收到的人的消息，再写一条 `{"type":"user","message":{role,content}}`。**不打断**正在进行的工具调用；CLI 在当前调用返回后才取用，因此不会留下半写的文件。
- 消息原样存进对话记录的是**人的话**，写进 stdin 的是同一段话加一句 model-facing 说明：先完成手上的步骤，再按它调整，并在最终回答里说看到了。
- 运行结束后进程不会立刻退出：CLI 在自己的 turn 结束后继续读 stdin，所以结果刚出来、进程还没关的几百毫秒内插入的消息仍会作为同一轮的下一段被读到。句柄在整轮结束时才关 stdin 并回收。

### 2.2 状态来自证据，不是猜

| 状态 | 什么时候 | 界面上 |
|---|---|---|
| `queued` 已排队 | 这个 claude 不接受流式输入，或正在两次尝试之间 | “Queued for after this turn” |
| `sent` 已插入 | 写进 stdin 成功 | “Inserted — read after the current step” |
| `read` 已读到 | CLI 用 `--replay-user-messages` 回显了这条（`type:user, isReplay:true`） | “Claude read it” |
| `failed` 未送达 | 本轮结束/被停止时仍未回显，或写 stdin 失败 | “Not delivered”，并把文字放回输入框 |

回显缺失时（自定义 claude 不实现 replay）有一个 3 秒的兜底：CLI 不会在握着一条待读消息时结束，所以结果之后仍未回显的按已读处理，并在结果后关闭 stdin。

### 2.3 停止与队列

- **停止**：SIGTERM 之后，已写但未回显的消息标成 `failed`，留在记录的那一轮里；卡片折叠后也单独列出（不能因为步骤收起就消失）。它的“放回输入框”把原文交回输入框，**不会自动开新一轮**——人按了停止，就不该替他再跑。
- **claude 不支持 `--input-format stream-json`**（旧的或自定义命令）：服务端在进程一启动就报错时识别出来，改走原来的 one-shot 参数形状。此时插入的消息标成 `queued`；这一轮正常结束后，服务端用同一会话把它作为**下一轮**的请求发出去（`startDelegate` 的新 id、`continue` 保留），记录里那条从 queued 变成 read。停止则同样标 failed，不自动发。
- **尝试之间**（resume 失效重试、流式→one-shot 回退）：运行句柄不跟着进程走；当前没有可写的进程时，消息进队列而不是报错，下一条进程起来后或本轮结束时送达。

### 2.4 记录与历史

插入的消息是 `Turn.entries` 里的一条用户消息，带 `delivery`（Tingly Box `TranscriptEntry` 的字段）：

    { role: 'user', content, id: 'turn:<轮>:say:<n>', delivery: 'queued'|'sent'|'read'|'failed', timestamp }

它和工具调用、回复在同一条时间线里，按真实顺序写进 `.transcript.jsonl`。状态变了就改同一条（`id` 不变），刷新后仍在，以最后一行为准。旧记录里的 `{ interject, state }` 在读取时升级成这条消息。折叠的一轮把插入消息和失败的消息单独列在步骤之外，展开时回到时间线原位。

### 2.5 流式显示

`--include-partial-messages` 的 `stream_event/content_block_delta` 被节流到 90ms 推给页面；`DelegateState.stream` 是当前回答块的全文，`ChatMarkdown streaming` 用 x-markdown 的流式模式就地重画（不做淡入），完整 assistant 消息到达时清空 live 块，最终回答只出现一次。这样既能看到回答在长，又不会同一句话出现两遍。

### 2.6 六种类型一份

`RequestBar` 是唯一的输入区：`interjectable` / `onInterject` 两个可选参数，Claude Code 的委托运行时发送按钮和 Stop 并排（发到运行中的一轮）。`PromptBar`（画布、幻灯片、动效）和 `AskClaude`（设计系统、看板、文档）都接同一个 `interjectDelegate`。`RunFeed` 与对话记录 `TurnBody` 共用插入消息的渲染。

### 2.7 x-markdown

回答的渲染器从“自写 marked + DOMPurify”换成 Tingly Box 用的 `@ant-design/x-markdown`（MIT，依赖 clsx/dompurify/html-react-parser/katex/marked，不进 editor 的其它依赖）。接法：

- 动态 `import('@ant-design/x-markdown')`，页面加载时就开始；chunk 没到或加载失败时用原来的 `chatMarkdown()` 渲染，所以“没有 x-markdown 时降级”是真的。
- `config: { gfm: true, breaks: true }`；`openLinksInNewTab`；DOMPurify 禁止 `style/form/input/svg/math/iframe/object/embed/video/audio/track/link/meta/base/script` 和行内 style。
- `components` 替换 `pre` / `a` / `img`：代码块有语言和“复制”，链接只认 http/https/mailto，图片只加载 http(s) 且 `loading=lazy`、`referrerpolicy=no-referrer`，本地或奇怪协议只显示 alt。控件不是答案自己的 HTML，答案造不出可点的东西。
- `streaming` 只在运行中的 live 块上打开（`hasNextChunk: true`、关闭淡入），最终回答按完成态渲染。长对话：`ChatMarkdown` 用 `memo`，只有文本变了才重新解析。

细节和取舍见 `.design/conversation-markdown.md`。

## 3. 对照 ux-principles

| # | 判断 |
|---|---|
| 1 围绕问题组织 | 想补一句就补，输入框就在对话下面；不需要先 Stop、记住、重发 |
| 2 消除模式选择 | 没有“队列模式 / 插入模式”开关：能写进进程就写，不能就排队，状态由协议说 |
| 3 一个词一个意思 | 已插入 / 已读到 / 未送达 / 已排队是四种不同事实，各自一个词 |
| 4 轴要分开 | 插入只影响这一轮的内容；Stop、撤销、项目文件和对话记录各管各的 |
| 5 具体值 | 状态句说清“当前步骤结束后读到”；未送达的消息原样留给你 |
| 6 智能默认 | Enter 就是插入（和正常发送同一个键）；运行中自动多一个 Stop，不夺走发送 |
| 7 诊断走真实路径 | 状态来自 CLI 的 echo，不是“看起来发了”；记录写的就是这条 |
| 8 教育在产品里 | 输入框下方一行提示说清什么时候会被读到 |
| 9 少视觉噪声 | 插入消息是步骤里一条带左侧竖线的小行，不弹窗、不换整块输入区 |
| 10 完成 ≠ 锁死 | 停止后未送达的可以放回；记录一直可读 |
| 11 把下一步交到手上 | 未送达一键回输入框；回答里的代码一键复制 |
| 12 副作用限在当前界面 | 插入只写当前进程；停止先 SIGTERM；图片不向非 http(s) 发请求 |

## 4. 跨类型

六种类型的 Claude Code 委托共用 `delegate.ts`、`RequestBar`、`RunFeed`、`ChatMarkdown`，没有按类型的分支。e2e 在画布上走一遍；其它类型的接线由 `PromptBar` / `AskClaude` 共用同一份代码和类型检查保证。

## 5. 实现里的事实

- `delegateMessage(project, id, text)` → `POST /api/projects/:p/delegate/:id/message`，返回 `sent | queued`；运行不存在（402/404 的 `taskFinished`）时输入框把文字放回去并提示。
- 运行句柄 `children` 在整轮开始时登记一次，重试只换里面的进程；`currentSend` 为空时消息进 `queue()`。
- 回显匹配用的是写入 stdin 的整段内容（说明 + 人的话）是否被回显包含；`interjections` 数组保存每条的文字和它在 `Turn.entries` 里的条目。状态一变，记录跟着改，同时推一条 `delegate` 事件，`entry` 字段带上同 `id` 的新状态，页面按 `id` 替换。
- 部分流只推 `stream`，不写进 hash 化的 `running` 回放缓存（那是给中途打开页面的人的），所以回放不会被成千上万个增量挤掉。
- 一轮最多 15 分钟（原有超时），停止/超时后未读消息一律 failed。

## 6. 验收

`e2e/chat_interject.py`（`pnpm e2e chat_interject`，`fake-claude` 环境）24 项：

1. 运行中发送第二条：状态 `Inserted` → `Claude read it`，替身记录的 `received` 在本轮 `end` 之前，最终回答包含这条；记录里这一轮只有一条、插入条目状态 read；刷新后展开仍在。
2. 停止：未读消息 `Not delivered`，放回输入框，且不会自动开新一轮。
3. `REJECT_STREAM`（模拟不认 `--input-format` 的 claude）：消息 `Queued`，本轮结束后自动以同一会话跑成下一轮，替身的第二次 `start` 收到它。
4. `MARKDOWN`：表格、代码 + 复制、安全链接新标签、`javascript:` 不成链接、远程图片成图片、本地图片成 alt、脚本不执行；流式 live 块出现，完成后最终回答只出现一次。
5. 100 轮记录：本地实测打开到 100 个 turn 约 **2.1 秒**。

## 7. 还开着的 / 没做的

- **运行中带附件的插入**：附件要先落盘成 `uploads/`，现在运行中只发文字（有附件时仍按原提示等待）。做成“先 keep 附件再一起插入”是自然的下一步。
- **插入后撤回**：写进 stdin 的消息无法收回；停止也不能撤回已读的。界面上不提供“删除已插入的一条”。
- **在插入消息上编辑后重发**：目前只能放回输入框再改；记录里的那条保持原文。
- **多个编辑窗口同时插入**：服务端按 run id 接收，SSE 会广播；同一项目两个窗口同时操作没有额外仲裁。
- **x-markdown 的语法高亮**、**本地项目图片**（`uploads/…`）仍未做，和 `conversation-markdown.md` §5 一致。
