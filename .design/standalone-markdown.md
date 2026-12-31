# 单独的 Markdown 文件与轻量文档嵌入

状态：已实施（Node 服务端、命令行、编辑器、启动页入口、React SDK 入口）；Go 后端没有这条路，是开放的。

## 问题

文档（docs）的本体就是 Markdown，但以前只能在文档项目里编辑（`doc.json` + `tabs/<id>.md`）。手里已有的 `README.md`、笔记、仓库里的说明，要编辑就得先导入成项目，改完再导出。宿主想嵌一个 Markdown 编辑器，也只能挂整套编辑器和后端。

要的是：打开一个文件，就像打开一个普通 doc 一样参与编辑（同一个编辑器、评论、历史、对话、导出），原地保存；文件旁边不放项目配置；Claude Code 按需授权且只碰这一个文件；原有文档项目的能力一点不少；宿主也能只拿一个编辑器。

## 三种入口

| 入口 | 得到什么 | 为什么 |
|---|---|---|
| `tingly-design open ./README.md`（相对或绝对路径、`~/…`） | 完整的文档：DocsApp，唯一的标签页就是这个文件；评论、历史版本、版本历史、主题、导出、Claude Code 对话都在 | 服务端能读写这个文件，所以它可以是一个真正的 doc |
| 启动页 新建 → 打开 Markdown 文件… | 轻页面（`MarkdownFileApp`）：同一个编辑器，没有评论 / 历史 / Claude Code | 文件是浏览器选的，服务端从来拿不到它；能写文件的浏览器（File System Access API）问过一次后原地保存，否则保存为下载的副本 |
| `tingly-design/react/document` 的 `DesignDocument` | 一段受控的 Markdown（`value` / `onChange` / `onSave` / `readOnly` / `resolveAsset` / `uploadImage`） | 宿主自己持有文本和保存，不需要项目、后端或 Portal |

## 一个编辑器

编辑器拆成两层，而不是另做一个：`markdownSurface.tsx`（`useMarkdownEditor`、`MarkdownToolbar`）持有 TipTap 扩展集、浮条、`/` 菜单、图片节点和表单、粘贴 / 拖入；没有 store、不发请求，因宿主而异的部分都在传入的 `MarkdownHost` 里（图片从哪里画、存到哪里，跟哪些链接，评论，关联页面）。`DocEditor` 把项目接进来；`MarkdownDocument` 是受控的那一层，轻页面和 SDK 用它。Viewer 与 Editor 是同一个东西，`editable` 关掉即只读。考虑过给轻量场景另写一个编辑器，放弃：两套会在表格、任务、图表围栏、颜色、图片说明上慢慢不一致。

两处对所有文档都成立的细节：

- **front matter**：文件顶部的 `---` … `---` 不进编辑器（TipTap 会把它读成分隔线加一段文字），保存时原样拼回（core 的 `splitFrontMatter` / `joinFrontMatter`）。
- **别人同时改了**：标签页有未保存的字时收到别人写的新文本，先把“我的改动”（从编辑器载入时的文本到现在）按块重放到对方的新文本上（`saveTab` 的 `from` 参数 + `rebaseBlocks`），再把合并结果载回编辑器。以前在 450 ms 的保存间隔里，会用自己整段旧文本写过对方改过的块。

## 文件即文档（命令行入口）

**状态放在 Tingly Design 自己的目录**：`<projects>/.files/<id>/`（点目录：启动页、归档、git、文件面板都看不到；`.gitignore` 里也有）。里面是 `doc.json`（`title`、`file` = 文件名、唯一的标签页 `file`）、`comments.json`、`.history/`、`.transcript.jsonl`、`.claude-session.json`，以及 `.file.json`（文件的真实路径和 Claude Code 的授权，0600）。项目名是 `md-<id>`，id 随机且记在这个目录里，所以同一个文件再次 `open` 得到同一个 doc，评论、历史、对话都在；浏览器只知道 `md-<id>`，从不提交路径。文件旁边一个字节都不写。

**标签页映射到文件**（`store/fileDocs.ts` 的 `mappedFile`）：`tabs/file.md` 在读文件夹、读单个文件、版本快照与恢复时读的是真实文件；写入走原地 `writeFile`（不是临时文件再改名，所以链接、属主、权限不变），写入前照常比对版本，别人改过就 409，编辑器按块合并而不是覆盖。不能写的文件写入时报 `markdownReadOnly`，文件不动。监听器把真实文件和状态目录都加进来（`serve.ts`），外部和 Claude Code 的修改照常成为事件和改动记录。

**只做文件范围内的事**：服务端对 `md-*` 只放行读写这篇 doc、它的图片、历史与版本、主题、导出、Claude Code（获准后）这些路由（`fileDocGuard`），写也只限 `doc.json`、`comments.json`、`tabs/file.md`；上传、文件面板、git、项目 zip、新建 / 复制项目、关联页面、转换一律 403。编辑器打开这种 doc 时用运行时的 `withhold` 关掉对应能力，菜单里就不出现（导出保留，导入、整个项目 zip、其他项目的页面没有）；只有一个标签页，不能增删；不能往文件里添加图片（会在文件旁边产生新文件）。

**图片**：文件里相对写的图片经 `/api/projects/md-<id>/raw/tabs/<相对路径>` 读：core 的 `relativeAssetPath` 解码一次后检查（别的协议、绝对路径、盘符、反斜杠、NUL、爬出文件夹的 `..` 都不行），再在磁盘上 `realpath`，结果必须仍在文件所在文件夹内（挡住指向外面的链接），而且只给图片（`assetTypeOf`）。所以 `../images/x.png` 不显示，这是有意的边界。

**命令行怎么证明自己能给路径**：服务端进程有一个秘密，写进项目文件夹的 `.server.json`（0600），命令行读它，放在 `x-dc-open-token` 头里调 `POST /api/md/open`；网页拿不到它。没有在运行的服务端时，命令行自己起服务并在进程内打开。

## Claude Code：先问，只给这一个文件

- **先问**：第一次在这篇 doc 里发请求时，编辑器弹出确认（“Claude Code 将能读取和编辑这一个文件，不能访问它所在文件夹里的其他东西；在你允许之前，文件的任何内容都不会发出”）。选“取消”则什么都不发，请求留在输入框；选“允许处理这个文件”后才发。答案记在 `.file.json`，顶栏有“取消允许”。服务端也拦：没有允许时 `POST …/delegate` 一律 403 `fileAgentNeedsConsent`，命令行和 MCP 也一样。
- **只给这一个文件**：复用 Agent 的文件边界（`.design/agent-scope.md`）：这次运行的 `AgentScope` 是 `write = [状态目录]`、`read = [格式说明]`、`deny = [格式说明, 产品源码]`、`files = [这个文件]`（原路径和解析链接后的路径各一份），从不把文件所在文件夹放进 `read` / `write` / `--add-dir`。于是：`--permission-mode default`；`--allowedTools` 只有 `Edit(//<状态目录>/**)`、`Read(//<文件>)`、`Edit(//<文件>)` 和 `WebFetch` / `WebSearch`，没有任何不带路径的文件规则，也没有不带参数的 `Bash`；审批闸门（`scopeVerdict`）对边界外的请求和命名了外面路径的 shell 命令直接拒绝（`by: 'auto'`），不出卡片，人不能把边界放宽；`files` 对 Glob / LS 不算数（它们列的是文件夹）。提示里告诉它标签页就是那个文件、只许动它；不给新建项目、生成图片的命令。
- **实测**（真实 claude 2.1.337，走服务端真实的 delegate 路由，脚本化的 Messages API mock，临时文件夹）：未允许时 `delegate` 返回 403，claude 根本没启动；允许后读、改、Grep 这个文件成功，改动作为 `claude` 的改动进入记录；同文件夹其他文件的读、新建文件、`Glob` / `Grep` 该文件夹、绝对路径的 glob、`Bash cat` / `ls` 都被自动拒绝，往格式说明目录写被拒；写状态目录、读格式说明成功。

## SDK：`tingly-design/react/document`

`DesignDocument` 包住 `MarkdownDocument`：自己的 i18n 实例（`language`）、`theme` 的 token 写在容器上、图片表单画在 `data-design-portals` 的容器里，样式仍是 `tingly-design/styles.css`。它不依赖项目、后端、client、Provider 或 Portal；构建时检查 document 入口的静态依赖里没有编辑器 store、请求客户端、Portal 或 MUI（`vite.sdk.config.ts`），`scripts/check-sdk.mjs` 在仓外装上打好的包，类型检查、构建 `apps/editor/test/document-host.tsx`，有 `SDK_CHROME` 时在 Chrome 里画出可编辑和只读两种。保存、冲突、离开保护都交给宿主。

## 刻意不做 / 开放的

- **Go 后端**没有 `/api/md`，也没有文件 doc；路径与图片规则已在 core，Go 若要做只需 I/O 外壳。
- **文件夹上级的图片**不显示；往文件里加图片不提供（会在文件旁边产生文件）。以后可以让命令行显式多授权一个根目录，而不是默认放宽。
- **导出**读的是标签页原文：带 front matter 的文件，导出的 HTML / PDF / 公众号文章里会出现 front matter 文本。
- 被编辑过的块里如果有 TipTap 不认识的语法（HTML 块、脚注），可能丢失；没改的块逐字节保留。
- 状态目录随服务端的项目文件夹走；换一个项目文件夹（`DC_PROJECTS`）就是另一份评论和历史。文件被移动或改名后，旧 doc 不会自动跟上（新路径会得到新的 doc）。
- 浏览器入口的轻页面没有评论、历史和 Claude Code，因为服务端拿不到那个文件。
