# Agent 运行的文件边界

已实施（core 一处，Node 内建运行、Go `Options.Agent`、`agent/brief` 宿主契约共用）：工具按普通 Claude Code 全部放开，只保留路径边界（#1124）。Tingly Box 的 agentboot 驱动还没有把 `blocked_path` / `decision_reason_type` 交回来，在那里看不出范围的 shell 命令仍被拒（见“宿主契约”）。此前“只给文件工具和确切命令”的契约已废止，见文末“已废止”。

## 问题

委托给 Claude Code 的一次运行，本意只改当前项目、读格式说明和引用。早先的启动参数把文件工具不带路径地放进 `--allowedTools`（`Read`、`Edit`、`Write`、`Glob`、`Grep`），再加 `--permission-mode acceptEdits`。在 Claude Code 里，不带路径的规则匹配机器上任意文件；`acceptEdits` 又会自动接受所有 `--add-dir` 目录里的编辑（格式说明、引用都在其中）。“只改这个项目”因此只是提示词里的一句话，不是权限。另外两处放大了它：

- 审批通道（`--permission-prompt-tool stdio`）把运行没被授予的请求交给人，人点“允许”或“本次请求都允许”就能越过边界，而“本次请求都允许”按工具名记住，之后同一工具的任何路径都自动放行。
- 拒绝规则写成 `Edit(/abs/**)`（单斜杠），Claude Code 把它读成相对设置文件的路径，所以产品源码目录的拒绝实际不生效。

## 决定

**只限制路径，其余工具和普通 Claude Code 一样。** 写入只在作品目录（和明确给出的目录）里；引用、格式说明只读；其他作品和产品源码不改。Bash、WebFetch、WebSearch、Task、待办等工具都在，不设命令白名单。

一处定义边界，三处执行：

1. **边界是数据**：core `agentScope.ts` 的 `AgentScope {read, write, deny, files}`，纯函数、无 I/O，Node 直调、Go 经 Goja。`agentBrief` 从 `absProject`、`readDirs`、`writeDirs`、`denyDirs` 组出 `scope`，并给出 Claude Code 的启动项：
   - `settingSources: ''`（`--setting-sources ""`）：不加载任何用户、项目、本机的设置文件。规则引擎会把设置里的允许规则和启动参数里的规则合在一起，`--safe-mode` 不忽略它们；只要加载设置，这里给出的路径范围就不是全部权限。见下文“设置文件”。
   - `permissionMode: 'default'`，从不用 `acceptEdits` / `bypassPermissions`（`acceptEdits` 会自动接受所有 `--add-dir` 里的编辑，引用和格式说明也在其中）。
   - `tools: ['default']`（`--tools default`）：Claude Code 自己的整套默认工具。实测 2.1.358 的默认集合含 Task、Bash、Edit、Read、Write、NotebookEdit、WebFetch、WebSearch、Skill 等，不含 Glob、Grep 和 TodoWrite（它让模型用 shell 的 `grep` / `find`）；`default` 不能和具体工具名混写（混写时只剩列出的那几个）。
   - `allowedTools`：每个可写目录一条 `Edit(//abs/**)`（`//` 是绝对路径写法，Windows 盘符写成 `//c/…`），单独打开的文件各一条 `Read(//abs)`、`Edit(//abs)`，然后是 `WebFetch`、`WebSearch`（它们不碰文件，免得每个域名都问）。没有任何不带路径的文件规则，**也没有 `Bash`**：见下一条。
   - `disallowedTools`：`deny` 目录的 `Edit(//abs/**)`（引用里的项目、格式说明、产品源码目录）。实测这条拒绝也挡住 shell 里能看出写入目标的命令（`sed -i` 改引用被拒）。
   - 目录名含 `( ) * ? [ ] { }` 或换行时不写规则：编辑不会被自动放行，转到会话层判定。逗号、空格经实测在规则里可用。
2. **Claude Code 的规则引擎和它的 shell 路径检查**：实测（2.1.x，脚本化的 Messages API mock，`apps/server/test/agentScopeClaude.test.ts`，`DC_CLAUDE_PROBE=1`）：
   - 它先解析 `..` 和符号链接再匹配规则，所以项目外、`..` 跳出、项目里指向外面的链接都会被拒。规则写的是“经过链接”的路径而文件在链接另一头时，项目内的编辑也会被拒：Node 用 `realpathSync`、Go 用 `filepath.EvalSymlinks` 把每个目录的两种写法都放进 `scope`（`scopeFolders` / `realDirs`）。
   - **shell 不写允许规则**，由 Claude Code 自己按工作目录和 `--add-dir` 检查命令里的路径：路径都在里面的命令（`echo > 项目/x`、`ls`、`cat`、`grep`）直接跑；命名了外面路径的（`cat`、`cp`、`touch`、`rm`、重定向、`cd` 到外面）停下来问，请求里带 `blocked_path`；看不出作用范围的（`python3 -c …`、`curl`、`node 脚本`、`mkdir … && cp …`）也停下来问，带 `decision_reason_type: "other"`、没有 `blocked_path`。
   - 反过来，**一条不带参数的 `Bash` 允许规则会跳过这道路径检查**：实测写到项目外、`cp`、`touch`、`rm`、`python` 写外面全部成功。所以 `Bash` 永远不进 `allowedTools`。
3. **会话层的审批闸门**：所有询问都走 `--permission-prompt-tool stdio` 到 `AgentSession`（编辑器、命令行、MCP 来的请求都一样，只是后两者没有人可问）。先用 `scopeVerdict(scope, tool, input, {blockedPath, reasonType})` 判定，再看“本次请求都允许”的记忆，最后才问人：
   - 文件工具：读的路径在 `read ∪ write` 内、写的路径在 `write` 内且不在 `deny` 内 → 照常（问人或按记忆放行）；路径在外 → 自动拒绝，`by: 'auto'`，告诉 agent “Outside this project …”；相对路径、`~`、没写路径、UNC、没有 `scope` → 自动拒绝（无法判定）。
   - shell（`Bash`、`PowerShell`）：带 `blocked_path` → 自动拒绝（路径在外）；没有路径、原因类型是 `other` → **自动放行**，不出卡片、不进记录；两样都没说（宿主没传） → 自动拒绝，因为看不出它留在边界里。
   - 等人回答的工具（`AskUserQuestion`、`ExitPlanMode`）→ 问人；命令行和 MCP 来的请求没人可问，直接拒绝。
   - 其他工具（Web、MCP、Task 等）→ 自动放行。

所以审批只能在边界之内做决定，不能扩大路径边界；路径以外的事不拦。

**剩下的缝**：看不出作用范围的命令被放行后，它在脚本里写到哪里，Claude Code 和闸门都看不到（例如 `python3 -c "open('/elsewhere','w')"`）。要堵这条缝只能用 Claude Code 的 sandbox（bubblewrap / seatbelt，按 `Edit` 规则限写入目录）：实测在本机的嵌套容器里起不来（`apply-seccomp: nested userns is capability-restricted`），在长 `TMPDIR` 下桥接 socket 也建不起来，开了它 Bash 整个不能用；Windows 没有 sandbox。所以现在不开，留作可选项。

## 设置文件

不加载设置文件，同时丢掉了用户在里面配置的连接方式。后端把需要的部分显式传回去，其余一概不读（core `userClaudeCarry`，只看用户的 `settings.json`，尊重 `CLAUDE_CONFIG_DIR`）：

| 内容 | 传法 |
| --- | --- |
| `env`（网关地址、令牌、模型映射、代理、证书） | 子进程环境变量 |
| `model` | `--model`（对话框里指定的模型优先） |
| `apiKeyHelper`、`awsAuthRefresh`、`awsCredentialExport`、`gcpAuthRefresh` | `--settings` 指向运行目录之外、仅本人可读的临时文件，运行结束删除 |
| `permissions`、`hooks`、插件及其他 | 不传 |

连接由本产品决定时（对话框里选了 Tingly Box 或自定义地址，或由启动环境变量推出），设置里的地址、凭据、云厂商开关和取凭据命令都不传，以对话框为准。登录凭据（OAuth）不在设置文件里，不受影响。企业托管设置仍由 Claude Code 强制加载。

“让 Claude Code 看到我的全局配置”打开时不加 `--safe-mode`；由于用户级记忆随设置来源一起不再加载，Node 把用户的全局 `CLAUDE.md` 原文接在系统提示后面（其中的 `@` 引用不展开）。权限规则和 hooks 仍然不生效：这个开关管的是指示，不是权限。

考虑过的另一种做法是保留用户设置、只靠会话层闸门拦截：不成立，允许规则命中的工具调用根本不会发出审批请求。

Go 端和自带 agent 的宿主不经过上面的传回逻辑，由宿主自己提供连接与模型。

## 单个文件的授权

一个单独打开的文件（独立 Markdown 文件）不能把它所在的目录交给 agent。`AgentScope.files` 列出这类文件，`agentBrief` 的 `files` 输入传进去：

- 规则：每个文件写一条 `Read(//abs)` 和一条 `Edit(//abs)`，不带 `/**`；文件不在任何 `--add-dir` 里，所以读也要规则。不写它所在目录的任何规则，也不把目录加进 `--add-dir`。
- 闸门：`Read`、`Edit`、`Write`、`Grep`（`path` 正是这个文件）的路径必须**逐字等于**某个列出的文件（解析 `.` / `..` 之后）才算在边界内；同目录的其他文件、在旁边新建的文件、同前缀的名字（`README.md.bak`）、目录本身都算边界外。`Glob` 和 `LS` 列的是目录，文件授权对它们不生效。`deny` 目录仍然优先。
- 链接：和目录一样，后端把文件按原样和解析链接后的两种写法都列进去（Node 用 `bothForms`）。实测 Claude Code 也是按解析后的路径匹配。
- 文件对应的文档状态（`doc.json` 等）放在它自己的目录里，作为普通的 `write` 目录。

实测（`agentScopeClaude.test.ts` 第三组，真实 CLI + 模拟 API + 临时目录）：读、改这个文件成功，写状态目录成功；读同目录的文件、在旁边写新文件、用 shell 列这个目录、在里面 grep都被拒。

独立 Markdown 文件（`.design/standalone-markdown.md`）的运行就是这样起的：`agentBrief({ …, absProject: <状态目录>, ...scopeFolders(<状态目录>, skills, {dirs: [], closed: []}), files: bothForms([<文件>]) })`，`claudeScopeArgs` 和 `AgentSession` 的 `scope` 自动带上文件授权。用户同意（`agent: 'allowed'`）这道门槛在路由里（没有同意就不启动运行），本层不管。

## 宿主契约

宿主自己的 agent（`POST P/agent/brief`、Go `Handler.Brief`）和 Go 的 `AgentRunner` 拿到同一份边界，必须：

- 原样使用 `settingSources`（空字符串也要传：`--setting-sources ""`）、`permissionMode`、`tools`（`default`）、`allowedTools`、`disallowedTools`、`addDirs` 启动；不得改成 `acceptEdits` / `bypassPermissions`，不得加不带路径的 `Read` / `Edit` / `Write` 规则，**不得加不带参数的 `Bash` 规则**（它跳过 Claude Code 的 shell 路径检查），不得用别的途径（`--settings`、`--setting-sources user` 等）把权限规则或 hooks 带回来。
- 若有审批渠道：先用 `scope` 判定每个请求（同 `scopeVerdict` 的规则；Go 的 runner 把请求交回 handler 时，handler 已经替它做了），边界外和无法判定的请求直接拒绝，不出卡片；“本次都允许”只对边界内的请求生效。shell 的请求要把 Claude Code 的 `blocked_path` 和 `decision_reason_type` 原样带上（Go runner 的中立请求行里是 `blockedPath`、`reasonType`），否则 shell 只能跑 Claude Code 自己判为路径在内的命令，其余一律被拒。
- 做不到以上任何一条时，不应启动 agent。

## 适用范围与剩余限制

- 只覆盖路径边界。shell 里看不出作用范围的命令（解释器、脚本、网络）被放行后，它自己写到哪里不在本层，见上文“剩下的缝”；本产品自己的脚本（`node scripts/new-project.mjs`、`image-gen`、`dash-query`、`tingly-design.mjs check|export|motion`）靠自身的参数校验只在项目内读写。
- “让 Claude Code 看到我的全局配置”打开时，用户自己配置的 MCP 服务器会启动（它们是用户的进程，不受本层约束），agent 对它们的调用放行。
- 子项目在项目目录里，按规则可写；只靠提示词约束“与本次请求无关时不碰”。
- Windows 的盘符规则写法与大小写处理没有在真机上验证。
- 闸门基于请求里的路径做字面判定（解析 `..`，不解析链接）；链接由 Claude Code 自己的规则引擎处理。宿主若用别的 agent，需自行保证同等的链接处理。
- `evals/` 的评测驱动有自己的启动参数（`acceptEdits`），不经本层，不在本说明范围内。
- 单个文件的授权见上一节；用户是否同意让 agent 碰这个文件，由调用方的路由决定，不在本层。

## 已废止

此前的契约（`--tools Read,Edit,Write,Glob,Grep`，有确切命令时才加 `Bash`，`allowedTools` 里是 `Bash(node tingly-design.mjs check:*)` 之类的命令白名单，闸门把 shell、MCP 和未知工具一律按“无法判定”拒绝，系统提示写“不要跑构建、服务器、浏览器”/“check 和 export 是你唯一能跑的 shell”）已废止。当初的理由是：只有确切命令才能保证 shell 不越出项目，Web、子代理、MCP 的作用范围无法判定，干脆不给。实际效果是 agent 缺工具干不了活（不能批量处理文件、不能看网页素材、不能用子代理），Go 后端连 check 都没有。现在的取舍是：路径边界交给 Claude Code 自己的 shell 路径检查加会话闸门，路径以外不再设限，剩下的缝写在上文。

