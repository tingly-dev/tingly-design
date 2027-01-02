<p align="right"><a href="../en/architecture.md">English</a> · <b>简体中文</b></p>

# 工作原理

```
            ┌──────────── 唯一真相：projects/<name>/ 下的源文件（每个文件有版本号）─────────────┐
            │                                                                               │
  界面手改（秒）        文件页签里的 jQuery（秒）          Claude Code（分钟）         终端 / git
  DOM 操作 → 回写      jQuery 在沙箱副本上执行 → 回写         直接改文件                  直接改文件
            │                                                       │                         │
            └──────────── 共享 journal：谁、什么时候、改了什么 ←── 文件监听 ──────────────────┘
```

## 1. 一个格式受约束的源文件

`.dc.html` 是一页自包含 HTML：`<x-dc>` 里是模板（`{{path}}`、`<sc-for>`、`<sc-if>`、`<dc-import>`），`<script data-dc-script>` 里是 `class Component extends DCLogic`。约定是视觉属性写内联 `style`、文案写字面量、布局用 flex/grid + `gap`。这些约束保证界面上的每个操作都能落到源码里一个确定的位置。幻灯片页面同理，用的是更严格的 HTML/CSS 子集。

## 2. 统一的回写引擎（`packages/core/src/copy.ts`）

所有编辑者都在同一种东西上工作：用 parse5 带源码位置解析模板，再建一份 DOM 副本，每个元素记得自己来自源码的哪一段，并带一个临时句柄 id（`#dc12`，按深度优先编号，从不落盘）。

编辑完成后，比较副本和原始语法树，生成**最小文本补丁**：

- 只改了属性：只替换那一个属性；
- 只改了文字：只替换那段文字；
- 子元素增删或重排：才重写父元素的内部，而且没动过的子元素直接拷贝原文，不重新序列化；
- 样式按文本编辑而不是走 CSSOM，所以 `background:{{r.bg}}` 这类带占位的声明不会丢。

人的操作（`applyHumanOps`）、文件页签里手写的 jQuery（`JQuerySession`）、冲突后的重放，全都走这一个引擎。

## 3. Claude Code 直接改文件，一个对话框决定走哪条连接

用哪个模型、经哪个网关，在“AI 模型设置”里定（见 `.design/ai-settings.md`）：分成两张卡，一张 Claude Code（本地登录、Tingly Box 或自定义地址），一张 ImageGen，各带自己的地址、密钥和模型，两张都推荐 Tingly Box。宿主设的环境变量优先于这里保存的值。

请求栏、命令行或 MCP 发出的一条请求会变成一次 `claude -p` 运行：提示里带着项目设置、你指着的文件和元素、journal、引用的其他文件夹，以及你的话。Claude Code 直接编辑文件，所以它的改动和手改一样经过文件监听、journal 和实时编辑指针；一次运行可以停止、可以在运行中插话，也可以整体撤销。

- **附件**：粘贴、拖入或选择到输入框里的图片、PDF 和文本文件，存进项目的 `uploads/`（按内容命名，同一个文件只存一份）。Claude Code 拿到每个文件的路径自己读。之后的请求还能用它们；幻灯片可以按路径（`uploads/…`）显示存下的图片，文档用 `../uploads/…`。
- **文件夹和引用**：启动页的“打开文件夹…”可以打开一个并排放着多个项目的文件夹，它们一起列在以文件夹命名的分组下（在里面新建的项目自己会出现；关闭文件夹只是忘掉这个文件夹，不动里面的文件）。项目菜单里的“引用其他内容…”选出 Claude Code 改这个项目时可以读的项目或已打开的文件夹：每个都作为可读的文件夹交给它，并禁止编辑（`.design/folder-groups.md`）。选择存在项目自己的 `.references.json`，和 `.image.json` 一样只属于这台机器。
- **符号链接**：项目文件夹里直接放的、指向一个项目文件夹的符号链接（`ln -s ~/work/site ~/.tingly-design/projects/site`）就是一个项目，名字是链接名，Node 服务端和 Go 后端一样。它的卡片上有一个小的链接标记和真实路径；打开、保存和监听都在链接目标里。移进回收站、恢复和彻底删除只动链接本身，绝不动它指向的文件夹；复制项目时把内容复制到项目文件夹里。链接只解析一次：指向另一个链接的链接、坏链接、指向文件的链接和循环链接都会被跳过（`.design/project-folders.md` §6）。
- **不挂启动页的项目操作**：从 `tingly-design/contract` 导入 `projectActions`。健康检查成功后，`const actions = projectActions(api, health)` 分别提供 `trash()` 和 `restore(id)`。把保留 `path` 的原卡片传给 `actions.forProject(card)` 取得 `rename(title)`、`duplicate()` 和 `remove()`。不可用的函数为 `undefined`。复制、恢复用返回的实际 `name`，撤销回收用返回的 `id`。宿主负责确认、导航、错误提示和刷新；刷新失败不要重复已成功的写入。
- **复制项目**：启动页卡片菜单创建独立副本，并聚焦服务端返回的项目名。需要写入和显式复制权限，不适用于外部文件夹。见[复制范围](../integration/backend-contract.md#independent-managed-copies)。
- **子项目**：一个项目里面可以有自己的项目。在另一个项目的文件夹里建的项目（项目菜单或卡片菜单里的“新建子项目…”就是平常的新建对话框、位置预填好）是普通项目，外面的项目不把它当自己的文件、文件监听、git 改动和 Claude Code 请求；外面项目的 .zip 带着它，子项目自己的 .zip 只有它自己。它目前在启动页里是平的一张卡片（`.design/sub-projects.md`）。Claude Code 工作时也能新建项目，建在当前项目的文件夹里（它被允许的一个脚本 `scripts/new-project.mjs`，什么时候该建由请求和技能说明）。
- **手改仍然走编辑器自己的回写**：DOM 副本、最小补丁和共享 journal 对每个写入者都一样。

## 4. 协同：版本号 + 重放，加一份 journal

- 每个文件的版本号是内容哈希。保存时带上基于的版本，不一致就返回 409 和当前内容。
- 编辑器里每次编辑都以“源码 → 新源码”的函数入队，乐观地先显示；遇到 409 就在新版本上重新执行这个函数再保存。两个人同时改同一个文件，两边的改动都会保留。
- 撤销按上下文定位自己的那处改动，所以别人改了同一文件的其他地方，你照样能撤销自己的。
- journal 记录所有编辑者的改动（手改、jQuery、Claude、外部、撤销），实时推送到所有打开的编辑器，也作为 Claude Code 的上下文，所以“再来一个”“少一点”这类话它能听懂。
- 实时编辑指针显示谁在改哪里。Claude Code、编辑器外的程序或另一个编辑器窗口改了画板、幻灯片、动效场景或文档标签页时，那个参与者颜色的鼠标光标和它的名字停在改到的元素或块的角上（元素留一圈淡框）（编辑器比较写入前后的文件：`packages/core/src/pointer.ts` 的 `changedSpan` 和 `pointerTid`），它改到下一处时指针滑过去，停下几秒后淡出。本窗口自己的改动不出指针。任何参与者也可以用 `POST /api/projects/:p/pointer`（`{participant: {id, name?, color?}, file, tid? 或 block?}`，`file: null` 收回）声明自己在哪里工作，所有打开着的编辑器都会显示。见 `.design/live-pointers.md`。

## 5. 沙箱

画板和 AI 代码都运行在 `sandbox="allow-scripts"` 的 iframe 里（不同源，拿不到编辑器的 cookie 和存储），并用 CSP 禁止网络请求（画板只允许 Google Fonts 和图片）。编辑器与它们只通过 `postMessage` 通信，协议定义在 `packages/core/src/protocol.ts`。

## 项目结构

```
packages/core       格式解析、DOM 副本、最小补丁回写、人工操作、jQuery 执行会话、语句切分；
                    幻灯片的 deck.json、子集检查、形状/图标/连线绘制；设计系统的 tokens 语法与 tokens.css；
                    看板的数据集、CSV 解析、SQL 检查与参数绑定、标注核对；文档的按块合并与重放、评论定位；启动页卡片、36 个设计系统风格、项目压缩包与 Claude Design 格式、PowerPoint 导入
packages/export     在浏览器里导出、不装东西：DOM 画成图、帧编成 MP4 或 WebM 和 GIF、混音、内联网页字体、原生对象的 PowerPoint、由 Markdown 生成的 Word（.docx），以及各浏览器能写什么（.design/export.md）
packages/i18n       界面文字的英文和中文（locales/<语言>/<区域>.ts）、语言匹配、服务端和导入器用的翻译函数（.design/i18n.md）
packages/api-client 契约客户端（`createApi`），套在一个 `Transport` 之上：编辑器对服务端执行的每个操作，按资源分组；浏览器里的 fetch / EventSource 接缝与请求头留在 `apps/editor/src/api.ts`（契约本身在 `packages/core/src/apiContract.ts`，.design/suite-architecture.md §2.4）
packages/editor-kit 各产品面共用的、不依赖 store 的编辑器原语：菜单、对话框、图标、toast、外观、浏览器存储、HTML/SVG 导入与项目压缩包辅助；契约客户端与结果对话框由调用方传入，因此它从不引用编辑器或它的 store
packages/portal   各产品面都能挂载的启动页：项目发现、卡片、分组、回收站与导入，外加 `blocks/`（不依赖 store 的项目列表、回收站、新建菜单和归档 helper，由 `tingly-design/react/portal` 公开）；API 客户端、kind 预览、新建对话框与素材导入对话框由调用方传入，因此它从不引用编辑器或它的 store
packages/sandbox    画板运行时（模板 → React、选中、就地改字）、看板运行时（dash API + d3）和 jQuery 执行器，esbuild 打成 IIFE
packages/tingly-*  Tingly Box 的 `@tingly/ui`（MUI 主题、图标、原语）、`@tingly/composer`（请求栏核心）和 `@tingly/transcript`（对话记录），以原包名原样复制，用 `scripts/sync-tingly-box.mjs` 刷新（这些文件是 MPL-2.0，见 .design/design-ui.md）
packages/ui         `@dc/ui`：Tingly Design 自己在 `@tingly/ui` 之上的扩展（CSS 尺寸刻度、权限模式选择器）
packages/score-bank `@dc/score-bank`：配乐的音色库（两个 SoundFont 文件，MIT），私有包；只有用 `pnpm bundle --with-score-bank` 构建时才打进产物，否则服务端读配置里的 `tools.scoreBank`（.design/optional-features.md）
go                  六类已有工程的 HTTP 处理器（Go + Goja）；cmd/td-server 独立启动，examples/go-host 以外部模块导入。
apps/server         Hono：文件读写与版本、SSE、journal、文件监听、委托 claude CLI（一个项目一份对话）、用本机的 Chrome 和 ffmpeg 精确渲染动效、一键 PDF、git 提交、项目 .zip 导入导出、图像生成、看板的数据连接器；`tingly-design` 命令（cli.ts、commands.ts）和同一份命令作为 MCP 工具（mcp.ts）
apps/editor         React + Vite + zustand 的编辑器：各类型共用的部件在 components/ 根下；每种类型的编辑器和它的状态在 components/<kind>/（canvas、slides、ds、dash、docs、motion）
projects/           示例项目：tingly-box-console-canvas（画布）、tingly-design-intro-slides（幻灯片）、tingly-design-system（设计系统）、tingly-box-usage-dashboard（看板）、tingly-design-guide-doc（文档，含一个“架构”页签）、tingly-design-wechat-doc（含所有要素的文档，用来核对微信公众号导出）、tingly-design-motion（动效）；tingly-design-ui-canvas 是编辑器自己的设计画布
scripts/            dash-query.mjs：只读地查看板的 SQLite 数据库（给 Claude Code 用）；bundle.mjs：宿主随自己发布的文件夹（docs/zh/embedding.md）；sync-tingly-box.mjs：把 Tingly Box 的 UI 包拷进 packages/tingly-*（.design/design-ui.md）
.claude/skills/     给 Claude Code 看的格式说明：dc-canvas、slides、design-system、dashboard、docs、motion（委托时会让它先读）；issue-resolve 是维护者的 issue 跟进
artifact/           原版五种类型（Design、Slides、Dashboard、Docs、Design System）的参考材料，私有
docs/               使用指南与工作原理：docs/en/ 英文，docs/zh/ 中文；docs/images/ 是截图
.design/            设计说明：每个功能为什么这样做，以及每种项目类型都要支持什么（索引在 .design/README.md）
e2e/                Playwright 端到端测试和给 AI 设置测试用的模拟 endpoint
```

包之间的依赖只有一个方向：`core`、`export`、`i18n`、`ui` 不引用其他包；`api-client` 用 `core` 和 `export`；`editor-kit` 用 `core`、`i18n`、`import` 和 `ui`；`portal` 用 `core`、`editor-kit` 和 `i18n`；`import` 用 `core` 和 `i18n`；`sandbox` 用 `core` 和 `export`；服务端用 `core`、`export`、`i18n`；编辑器用这些再加 `import`、`ui`、`api-client`、`editor-kit` 和 `portal`。`pnpm depcheck`（`.dependency-cruiser.cjs`）在 CI 里拦住源码里任何其他方向，`core` 内部各家族（motion、pptx、agent、doc、ds、slide、canvas、dash，见 `.design/architecture-review-2026-12.md` §4.2）之间也一样（测试不检查；`sandbox` 只以构建出的 IIFE 被使用，不被引用）。服务端里，`app.ts` 放核心路由并挂载 `routes/` 下每个区域一个文件，`chrome.ts` 是启动本机 Chrome（渲染、PDF、页面导出）的唯一地方。

---

返回 [README](../../README.zh-CN.md)
