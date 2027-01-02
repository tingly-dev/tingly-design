# 对话里的回答：按 Markdown 读

状态：**已实施**（§5 是没做的）。回答由 `@tingly/transcript`（Tingly Box 的对话记录包，原样同步进 `packages/tingly-transcript`）的 `Markdown` / `MarkdownView` 画，渲染器是它的 x-markdown；TD 不再有自己的回答渲染器。运行中的回答块走同一条路。底部请求栏的运行卡片只留摘要和单行记录，不画回答（点开进对话栏）。失败和停止的说明仍是原样的文字。

参考：Tingly Box 的对话部件（`frontend/packages/projects/src/transcript/Transcript.tsx`、它的 Markdown 宿主 `frontend/packages/projects/src/components/Markdown.tsx`、阅读面 `frontend/packages/projects/src/transcript/conversationStyles.ts`）。那边把 assistant 的话画成 GFM，代码块带语言和复制，链接限定安全协议，标题、列表、表格、引用有安静的一套字号。

## 1. 问题

原来回答是一个 `<p class="run-result">` 加 `white-space: pre-wrap`（`Transcript.tsx` 的 `TurnBody`、`RunFeed.tsx` 的 `DelegateRun`）。Claude Code 的回答经常是这种形状：

    ## 改好了

    标题改短了，`npm run build` 之后重新打开。

    | 文件 | 改动 |
    |---|---|
    | Main.dc.html | 标题 |

于是人看到的是一堵字符：反引号、竖线、井号都在，命令要先用鼠标选中、再 ⌘C，表格读不出行列。链接不可点，长回答在底部卡片里是一整块 13px 的文字。

## 2. 决定

### 2.1 用 Tingly Box 的那一份

对话栏的 `Transcript`（`apps/editor/src/components/Transcript.tsx`）把每一轮的记录（core 写的 `Turn.entries`）交给 `@tingly/transcript` 的 `Transcript`，回答由它的 `Markdown` 画。TD 不另写一份：安全规则、外形和行为都跟 TB 一起变，同步脚本刷新即可（`.design/design-ui.md`）。TD 只接三处：

- `codeBlock={CodeBlock}`：代码块用包里带语言、高亮和复制按钮的 `CodeBlock`（`preloadCodeBlock` 提前取 chunk）。
- `ReferenceProvider` 的 `ReferenceHost.linkTarget`：回答里的页面链接（`?p=…&at=…`，`readPageHref` 认得的）交给编辑器的 `followPageLink`，同一个项目原地显示那一页，别的项目整页打开（`page-links.md`）。
- 运行中的回答块（`DelegateState.stream`）由 `withStream` 作为最后一条 assistant 消息放进记录，完整回答到达后不再追加，所以只出现一次（`chat-interject.md` §2.5）。

因此六种类型（画布、幻灯片、设计系统、看板、文档、动效）一次到位，没有按类型分支。`stopped` 的说明和失败的错误由 TD 的 `Notice` 显示成一行，不经过 Markdown（免得错误文本里的 `<`、`*` 被当成语法）。

### 2.2 解析与消毒（包里的规则）

- x-markdown 在自己的 chunk 里（`lazyView`），第一条回答要画时取；没到之前同一位置显示纯文本（`pre-wrap`），所以"渲染器加载不到"只是退化成原文，不是空白。
- 单换行是硬换行（`breaksConfig`）：原来一句只有换行的回答靠 `pre-wrap` 保持分行，换成 Markdown 后不能被并成一行。
- **原始 HTML 一律当文字**（`escapeRawHtml`）。Claude Code 谈的正是 HTML 设计文件，回答里常有字面的 `<h1>`、`<div class="card">`；当成标记就会把后面的话变成大号标题，`<style>` 能改掉整个编辑器（嵌在 Tingly Box 里时是宿主页面）的外形，`<img onerror>` 会替页面发请求。没有"允许部分安全标签"的白名单。
- 链接只认 `http`、`https`、`mailto`，新标签打开、不带 opener 和 referrer；`javascript:`、`data:` 不成链接。页面链接是上面 `linkTarget` 的例外。
- 远程 `http(s)` 图片照常画出。

### 2.3 外形

阅读面是包里的 `conversationStyles`（标题、列表、表格、引用、行内代码的字号和间距），颜色取 MUI 主题，而主题由编辑器的 token 建（`ui/muiTheme.ts`），亮暗同一套。表格是可复制的卡片（`MarkdownTable`），代码块限高内滚。

## 3. 对照 ux-principles

| # | 判断 |
|---|---|
| 1 围绕问题组织 | 回答就在“它说了什么”的位置按原意排；头部只多一行语言，不为 Markdown 加页签或开关 |
| 2 消除模式选择 | 自动：看着像 Markdown 就按 Markdown 读，没有“预览 / 原文”切换 |
| 3 一个词一个意思 | “回答”指 Claude Code 一轮结束的话；手写 jQuery 的结果和停止说明不按 Markdown 画 |
| 4 轴要分开 | 渲染只决定“怎么读”，不碰“谁说的 / 改了什么 / 能不能撤销” |
| 5 具体值 | 代码块给原文和语言；远程图片画出来，本地 / 奇怪协议给 alt 或文件名；链接给真实地址 |
| 6 智能默认 | 纯文本回答视觉上没有变化（单换行仍是换行，没到渲染器时显示原文）；代码才有新框 |
| 7 诊断走真实路径 | 解析的就是服务端存下的 `answer` 原文，对话记录和历史读到的是同一份 |
| 8 教育在产品里 | 代码框自带“复制”，不用先选中 |
| 9 少视觉噪声 | 只有代码框和表格加了边框；标题比正文大一档，不抢运行状态那一行 |
| 10 完成 ≠ 锁死 | 回答一直是普通页面文字，可选中、可复制、可再读 |
| 11 把下一步交到手上 | 命令一键复制；链接新标签打开，不离开作品 |
| 12 副作用限在当前界面 | 链接不导航编辑器本身；只有 http(s) 图片发请求；横向滚动只在框内 |

## 4. 跨类型

对话栏在每种类型里都是右栏的一个页签，画它的是同一个 `Transcript`；差别只在容器。

## 5. 还开着的 / 没做的

- **工具调用的输入与输出展开**（参考里的 `ToolRow` 点开看到工具拿到什么、返回什么）：`AgentStep`（`packages/core/src/activity.ts`）只留下翻译后的一句话，工具输入/输出在服务端就被丢掉，也不进 `.transcript.jsonl`。留着要做协议和存储的改变（长度上限、命令里的密钥），单独做。
- **更长的工具输出折叠**：上一条做完才有东西可折。
- **本地图片**（`uploads/…`）：回答里引用项目自己的图，不按项目解析路径；要画出来得单独做。
- **每条回答的时间戳 / 相对时间**：运行行已有用时，再加一个时钟是噪声，等有人要。
- **虚拟化记录**：记录上限 200 轮、300 步，还不到需要虚拟化的量；100 轮实测打开约 2 秒，见 `chat-interject.md` §6。
- **一轮里的附件**、**“上次离开之后的新内容”分隔线**：`Turn` 没有附件字段，服务端也不记“谁什么时候看过”。

## 6. 实现里的事实

- 编辑器一侧只有 `components/Transcript.tsx`（记录、页脚、流式块、页面链接）；渲染与安全规则都在 `packages/tingly-transcript/src/MarkdownView.tsx`，不要在 TD 里改，改 TB 再同步。
- `apps/editor/src/chatMarkdown.ts`（marked + DOMPurify，字面 HTML 当文字、不加载图片）不属于对话：它只给启动页模板预览画文档的第一页（`templates.md`），单测 `apps/editor/test/chatMarkdown.test.ts`。
- e2e：`e2e/fake-claude` 在请求含 `MARKDOWN` 时回一段含标题、粗体、列表、表格、代码、安全/不安全链接、远程 / 本地图片、字面 `<h1>` 和原始 `<script>` / `<img onerror>` / `<iframe>` / `<style>` / `javascript:` 锚点的答案；`chat_interject.py` 断言 `.x-markdown` 的结构、代码块的复制、链接、图片、原始 HTML 显示为文字且不生效，以及流式块只出现一次；`chat_copy.py` 与 `chat_panel.py` 断言选中、⌘C 和文本。
