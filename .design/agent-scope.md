# Agent 运行的文件边界

已实施（Node 内建运行、Go `Options.Agent`、`agent/brief` 宿主契约）；Tingly Box 的 agentboot 驱动尚未按本契约更新。

## 问题

委托给 Claude Code 的一次运行，本意只改当前项目、读格式说明和引用。早先的启动参数把文件工具不带路径地放进 `--allowedTools`（`Read`、`Edit`、`Write`、`Glob`、`Grep`），再加 `--permission-mode acceptEdits`。在 Claude Code 里，不带路径的规则匹配机器上任意文件；`acceptEdits` 又会自动接受所有 `--add-dir` 目录里的编辑（格式说明、引用都在其中）。“只改这个项目”因此只是提示词里的一句话，不是权限。另外两处放大了它：

- 审批通道（`--permission-prompt-tool stdio`）把运行没被授予的请求交给人，人点“允许”或“本次请求都允许”就能越过边界，而“本次请求都允许”按工具名记住，之后同一工具的任何路径都自动放行。
- 拒绝规则写成 `Edit(/abs/**)`（单斜杠），Claude Code 把它读成相对设置文件的路径，所以产品源码目录的拒绝实际不生效。

## 决定

一处定义边界，三处执行：

1. **边界是数据**：core `agentScope.ts` 的 `AgentScope {read, write, deny}`，纯函数、无 I/O，Node 直调、Go 经 Goja。`agentBrief` 从 `absProject`、`readDirs`、`writeDirs`、`denyDirs` 组出 `scope`，并给出 Claude Code 的启动项：
   - `permissionMode: 'default'`，从不用 `acceptEdits` / `bypassPermissions`；
   - `tools`：运行里只存在 `Read, Edit, Write, Glob, Grep`，有确切命令时加 `Bash`（不再有 Task、Web、MCP 等默认工具）；
   - `allowedTools`：每个可写目录一条 `Edit(//abs/**)`（`//` 是 Claude Code 的绝对路径写法，Windows 盘符写成 `//c/…`），然后是原来的确切命令；没有任何不带路径的文件工具。读取不需要规则：Claude Code 默认可读工作目录和 `--add-dir`。
   - `disallowedTools`：`deny` 目录的 `Edit(//abs/**)`（引用里的项目、格式说明、产品源码目录）。
   - 目录名含 `( ) * ? [ ] { }` 或换行时不写规则：编辑不会被自动放行，转到下一层判定（编辑器来的请求问人，命令行来的请求拒绝）。逗号、空格经实测在规则里可用。
2. **Claude Code 的规则引擎**：实测（2.1.x，脚本化的 Messages API mock，见 `apps/server/test/agentScopeClaude.test.ts`）它会先解析 `..` 和符号链接再匹配规则，所以项目外、`..` 跳出、项目里指向外面的链接都会被拒。反过来，规则写的是“经过链接”的路径而文件在链接另一头时，项目内的编辑也会被拒：Node 用 `realpathSync`、Go 用 `filepath.EvalSymlinks` 把每个目录的两种写法都放进 `scope`（`scopeFolders` / `realDirs`）。
3. **会话层的审批闸门**：`AgentSession` 收到 `approval` 请求时，先用 `scopeVerdict(scope, tool, input)` 判定，再看“本次请求都允许”的记忆，最后才问人：
   - 读工具的路径在 `read ∪ write` 内、写工具的路径在 `write` 内且不在 `deny` 内 → 照常（问人或按记忆放行）；
   - 路径在外 → 自动拒绝，`by: 'auto'`，告诉 agent “Outside this project …”；
   - 无法判定影响范围 → 自动拒绝（“its reach on files cannot be bounded”）：`Bash` 等 shell、未知工具和 MCP 工具、相对路径或 `~`、没写路径的调用（运行目录不在边界里）、UNC 路径；
   - 不碰文件的工具（`WebFetch`、`WebSearch`、`TodoWrite`、`AskUserQuestion`）仍可以问人；
   - 没有 `scope` 时只有这些不碰文件的工具能问人。

所以审批只能在边界之内做决定，不能扩大边界；无法保证时拒绝。

## 单个文件的授权

一个单独打开的文件（独立 Markdown 文件）不能把它所在的目录交给 agent。`AgentScope.files` 列出这类文件，`agentBrief` 的 `files` 输入传进去：

- 规则：每个文件写一条 `Read(//abs)` 和一条 `Edit(//abs)`，不带 `/**`；文件不在任何 `--add-dir` 里，所以读也要规则。不写它所在目录的任何规则，也不把目录加进 `--add-dir`。
- 闸门：`Read`、`Edit`、`Write`、`Grep`（`path` 正是这个文件）的路径必须**逐字等于**某个列出的文件（解析 `.` / `..` 之后）才算在边界内；同目录的其他文件、在旁边新建的文件、同前缀的名字（`README.md.bak`）、目录本身都算边界外。`Glob` 和 `LS` 列的是目录，文件授权对它们不生效。`deny` 目录仍然优先。
- 链接：和目录一样，后端把文件按原样和解析链接后的两种写法都列进去（Node 用 `bothForms`）。实测 Claude Code 也是按解析后的路径匹配。
- 文件对应的文档状态（`doc.json` 等）放在它自己的目录里，作为普通的 `write` 目录。

实测（`agentScopeClaude.test.ts` 第三组，真实 CLI + 模拟 API + 临时目录）：读、改这个文件成功，写状态目录成功；读同目录的文件、在旁边写新文件、对这个目录做 Glob / Grep、用 shell 读都被拒。

**替换 `tp/standalone-markdown-doc` 的临时实现**：那条分支在 `delegate.ts` 里先调用 `agentBrief`，再用 `fileAgentTools(doc, skills)` 覆盖 `brief.allowedTools`（给 `doc.dir` 的 `Read/Edit/Write(//…/**)`、skills 的 `Read`、文件的 `Read/Edit`）。合并到本分支之后，改成 `agentBrief({ …, absProject: doc.dir, ...scopeFolders(doc.dir, skills, {dirs: [], closed: []}), files: bothForms([doc.file]) })`，并删掉覆盖那一行和 `fileAgentTools`。`claudeScopeArgs` 和 `AgentSession` 的 `scope` 会自动带上文件授权。两者的差别：临时实现仍然跑在 `acceptEdits` 下、没有 `--tools`、没有会话闸门（审批可以越界）、多了一条多余的 `Write` 规则；用户同意（`agent: 'allowed'`）这道门槛保留在路由里，本层不管。

## 宿主契约

宿主自己的 agent（`POST P/agent/brief`、Go `Handler.Brief`）和 Go 的 `AgentRunner` 拿到同一份边界，必须：

- 原样使用 `permissionMode`、`tools`、`allowedTools`、`disallowedTools`、`addDirs` 启动；不得改成 `acceptEdits` / `bypassPermissions`，不得加不带路径的 `Read` / `Edit` / `Write` / `Glob` / `Grep` 规则或别的工具，不得加载会放宽权限的用户设置。
- 若有审批渠道：先用 `scope` 判定每个请求（同 `scopeVerdict` 的规则；Go 的 runner 把请求交回 handler 时，handler 已经替它做了），边界外和无法判定的请求直接拒绝，不出卡片；“本次都允许”只对边界内的请求生效。
- 做不到以上任何一条时，不应启动 agent。

## 适用范围与剩余限制

- 只覆盖文件边界。允许的确切命令（`node scripts/new-project.mjs`、`image-gen`、`dash-query`、`tingly-design.mjs check|export|motion`）本身在项目内读写，靠脚本自己的参数校验；Claude Code 会拆开复合命令并拒绝重定向到外面（实测），但脚本内部行为不在本层。
- 设置里“让 Claude Code 看到我的全局配置”打开时不加 `--safe-mode`，用户自己的 `settings.json` 里的允许规则、hooks、MCP 仍会生效，可能放宽边界；这是用户的显式选择。
- 子项目在项目目录里，按规则可写；只靠提示词约束“与本次请求无关时不碰”。
- Windows 的盘符规则写法与大小写处理没有在真机上验证。
- 闸门基于请求里的路径做字面判定（解析 `..`，不解析链接）；链接由 Claude Code 自己的规则引擎处理。宿主若用别的 agent，需自行保证同等的链接处理。
- `evals/` 的评测驱动有自己的启动参数（`acceptEdits`），不经本层，不在本说明范围内。
- 单个文件的授权见上一节；用户是否同意让 agent 碰这个文件，由调用方的路由决定，不在本层。
