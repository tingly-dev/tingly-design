# 对话里的回答：按 Markdown 读

状态：**已实施**（§5 是没做的）。渲染器是 x-markdown（Tingly Box 的对话同一个部件，MIT），加载不到时退回原来自写的 marked + DOMPurify；见 `.design/chat-interject.md` §2.7。Claude Code 一轮结束后的回答在对话记录里按 Markdown 画；运行中的回答块也用同一部件流式增量画。底部请求栏的运行卡片只留摘要和单行记录，不再画回答（点开进对话栏）；历史行也不再就地展开，点开在对话栏里读。失败和停止的说明仍是原样的文字。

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

### 2.1 一个共用的渲染部件

`ChatMarkdown`（`apps/editor/src/components/ChatMarkdown.tsx`）画“一轮的回答”。谁都用它：

- 对话页签里的记录与服务端记录：`TurnBody`（`Transcript.tsx`）；
- 运行中还在写的回答块（`DelegateState.stream`）；
- 底部运行卡片不再画回答：它的摘要和记录是纯文本，点开进对话栏读 Markdown；
- 历史列表不再就地展开：行打开对话栏的那一轮，回答同样由 `TurnBody` 读。

因此六种类型（画布、幻灯片、设计系统、看板、文档、动效）一次到位，没有按类型分支。`stopped` 的说明和失败的错误显示成原来的红色一行，不经过 Markdown（免得错误文本里的 `<`、`*` 被当成语法）。

外层仍是 `.run-result`：`#448` 的选中与 ⌘C 复制、底部卡片 120px 的限高、记录里 `max-height: none` 的覆盖都照着它，改用 `div` 承载渲染结果不改变这些契约。

### 2.2 解析与消毒

解析器是 `@ant-design/x-markdown`（2.9，MIT；依赖 clsx、dompurify、html-react-parser、katex、marked，不牵进 antd）。它动态加载：页面开始时就 `import()`，chunk 没到或加载失败时用原来那份自写的 `chatMarkdown()`（marked 14 + DOMPurify）顶上，所以“没有 x-markdown 就降级”是真的，不是编译期的假设。

- `config: { gfm: true, breaks: true }`。`breaks` 是刻意选的——原来一句只有换行的回答靠 `pre-wrap` 保持分行，换成 Markdown 后单换行必须变成 `<br>`，否则“第一句\n第二句”会被并成一行，是可见的退化。
- **原始 HTML 一律当文字**。Claude Code 谈的正是 HTML 设计文件，回答里常有字面的 `<h1>`、`<div class="card">`；当成标记就会把后面的话变成大号标题，`<style>` 能改掉整个编辑器（嵌在 Tingly Box 里时是宿主页面）的外形，`<img onerror>` 会替页面发请求。所以 Markdown 解析出的 `html` 记号不进 DOM：行内的原地转义，成块的变成一段文字、保留分行（`chatMarkdown.ts` 的 `rawHtmlAsText`，x-markdown 经 `config.renderer` 用同一个函数，另开 `escapeRawHtml`）。Markdown 自己的标题、列表、代码、链接照常；代码块和行内代码里的 HTML 本来就是转义的文本。没有“允许部分安全标签”的白名单：回答需要的结构 Markdown 都有，白名单只会让“这个 `<h1>` 显示成什么”取决于标签名。
- DOMPurify 仍在后面兜底（html 基础档案，禁止 `style`、`form`、`input`、`svg`、`math`、`iframe`、`object`、`embed`、`video`、`audio`、`track`、`link`、`meta`、`base`、`script` 和行内的 `style` 属性），只防渲染器自己出错，不再是主要防线。两套渲染器的选项在 `chatMarkdown.ts` 一处（`CHAT_MARKDOWN`），`ChatMarkdown` 只加组件。
- 链接：`components.a`（和退回渲染器）都问 `chatLink`，只认 `http`、`https`、`mailto` 和页面链接；其余协议（`javascript:`、`data:`、相对路径、锚点）不生成 `<a>`，只留文字。相对路径若可点，会把编辑器本身导航走，所以宁可不可点。
- 图片：`components.img` 只加载 `http(s)`，带 `loading="lazy"` 和 `referrerpolicy="no-referrer"`；本地路径（`uploads/…`）或奇怪协议不生成 `<img>`，显示 alt 文字和地址。以前的版本完全不加载图片，现在按用户要求支持图片，但仍不让答案替页面向任意协议发请求。
- 代码块：`components.pre` 输出 `.md-code`（语言标签 + `<pre><code>`）。“复制”按钮是 React 组件的一部分，不是答案 HTML 里能伪造的控件。点击复制 `pre` 的原文，按钮显示“复制 → 已复制”一秒多；剪贴板不可用（或页面没有焦点）时退化为选中这段代码，⌘C 仍然可用。

### 2.3 外形

用编辑器的主题 token，不写颜色：标题 15/14/13.5px、列表缩进 22px、引用一条 `--line` 竖线、表格边框 `--line`、表头 `--panel-2`、行内代码 `--hover` 圆角、代码框头 `--panel-2` + `pre` 底色 `--canvas`、链接 `--accent`、图片占位 `--muted`。深色和浅色同一套，因为它们都是 token。x-markdown 自带的默认样式留着补我们没覆盖的部分（嵌套列表、图片圆角），`.run-result.md` 的规则在同等标签上更具体，优先。

没有语法高亮：为一个聊天框往 bundle 里加一个 highlighter 不划算，带语言标签、保持换行、可复制的框已经解决“看清 / 拿走”的问题。

表格和代码都横向滚动，不撑破列；底部卡片里整个回答仍限高 120px 内滚，记录里不限高（已有规则）。流式回答打开 x-markdown 的 `streaming`（`hasNextChunk`、关闭淡入），已画出的块原地更新，不闪烁也不重复。

## 3. 对照 ux-principles

| # | 判断 |
|---|---|
| 1 围绕问题组织 | 回答就在“它说了什么”的位置按原意排；头部只多一行语言，不为 Markdown 加页签或开关 |
| 2 消除模式选择 | 自动：看着像 Markdown 就按 Markdown 读，没有“预览 / 原文”切换 |
| 3 一个词一个意思 | “回答”指 Claude Code 一轮结束的话；手写 jQuery 的结果和停止说明不按 Markdown 画 |
| 4 轴要分开 | 渲染只决定“怎么读”，不碰“谁说的 / 改了什么 / 能不能撤销” |
| 5 具体值 | 代码块给原文和语言；远程图片画出来，本地 / 奇怪协议给 alt 或文件名；链接给真实地址 |
| 6 智能默认 | 纯文本回答视觉上没有变化（`breaks` 保换行，字号沿用 `.run-result`）；代码才有新框 |
| 7 诊断走真实路径 | 解析的就是服务端存下的 `answer` 原文，对话记录和历史读到的是同一份 |
| 8 教育在产品里 | 代码框自带“复制”，不用先选中 |
| 9 少视觉噪声 | 只有代码框和表格加了边框；标题比正文大一档，不抢运行状态那一行 |
| 10 完成 ≠ 锁死 | 回答一直是普通页面文字，可选中、可复制、可再读 |
| 11 把下一步交到手上 | 命令一键复制；链接新标签打开，不离开作品 |
| 12 副作用限在当前界面 | 链接不导航编辑器本身；只有 http(s) 图片发请求；横向滚动只在框内 |

## 4. 跨类型

`ChatMarkdown` 由 `TurnBody` 和 `DelegateRun` 共用，六种类型同一份。差别只在容器：左侧列不限高，底部卡片限高 120px；历史行展开后同左侧。

## 5. 还开着的 / 没做的

- **工具调用的输入与输出展开**（参考里的 `ToolRow` 点开看到工具拿到什么、返回什么）：`AgentStep`（`packages/core/src/activity.ts`）只留下翻译后的一句话，工具输入/输出在服务端就被丢掉，也不进 `.transcript.jsonl`。留着要做协议和存储的改变（长度上限、命令里的密钥），单独做。
- **更长的工具输出折叠**：上一条做完才有东西可折。
- **语法高亮**：见 2.3。
- **本地图片**（`uploads/…`）：回答里引用项目自己的图，现在也只显示 alt；要画出来得按项目解析路径，单独做。
- **每条回答的时间戳 / 相对时间**：运行行已有用时，再加一个时钟是噪声，等有人要。
- **虚拟化记录**：记录上限 200 轮、300 步，还不到需要虚拟化的量；100 轮实测打开约 2 秒，见 `chat-interject.md` §6。
- **一轮里的附件**、**“上次离开之后的新内容”分隔线**：`Turn` 没有附件字段，服务端也不记“谁什么时候看过”。

## 6. 实现里的事实

- `ChatMarkdown` 动态加载 x-markdown（模块顶层就 `import()`，页面不会等）；`memo` 包住，文本没变就不重新解析。代码块 / 链接 / 图片是 `components` 的 React 组件，不靠对 DOM 事后修补，答案自己的 HTML 造不出控件。
- 加载不到 x-markdown 时退回 `chatMarkdown.ts`：一个模块级 `Marked` 实例 + `DOMPurify.sanitize` + `dangerouslySetInnerHTML`，复制按钮和链接的 `target/rel` 在 `useLayoutEffect` 里补。两套都可用，切换不改变 `.run-result` 的契约。
- 复制失败时选中代码依赖 `document.createRange`，不依赖应用的选择状态，所以画布里选中的元素不受影响。
- `agent.css` 里 `.run-result.md` 的规则按 `.run-result` 之后放置；`agent-dock.css` 的 `.turn-body .run-result`（限高与可选）继续生效。
- 单测：`apps/editor/test/chatMarkdown.test.ts` 在 happy-dom 里对两套渲染器断言字面标签、脚本 / 事件属性 / iframe / style、`javascript:` 链接和代码块里的 HTML 都只是文字，Markdown 照常。
- e2e：`e2e/fake-claude` 在请求含 `MARKDOWN` 时回一段含标题、粗体、列表、表格、代码、安全/不安全链接、远程 / 本地图片、字面 `<h1>` 和原始 `<script>` / `<img onerror>` / `<iframe>` / `<style>` / `javascript:` 锚点的答案；`chat_interject.py` 断言 x-markdown 的结构、复制、链接、图片、原始 HTML 显示为文字且不生效，以及流式块只出现一次；`chat_copy.py` 与 `chat_panel.py` 的选中、⌘C 和文本断言照旧通过。