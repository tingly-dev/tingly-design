# Agent 运行的权限：照 Tingly Box，用权限模式来管

已实施（#1132）：设计 agent 启动 Claude Code 的方式和 Tingly Box（TB）Projects 的线程一致，基本全部放开；权限上的限制由请求栏里的**权限模式切换**来体现，TD 不再额外加规则。core 一处实现，Node 内建运行、Go `Options.Agent`、`agent/brief` 宿主契约共用。上一版“工具全部放开、只保留路径边界”（#1124）被本版取代，见文末“已取代”。

## 问题

上一版把工具放开到 `--tools default`，但仍保留一套 TD 自己的限制：每个可写目录一条 `Edit(//…/**)` 允许规则，`--disallowedTools` 拦住引用、格式说明和产品源码，会话闸门拒绝命名了外部路径的 shell 命令，固定 `--permission-mode default`，`--setting-sources ""` 不加载用户自己的设置，默认 `--safe-mode` 不加载用户的 CLAUDE.md、plugins、hooks 和 MCP（AI 设置里有一个“让 Claude Code 看到我的全局配置”开关可以打开）。

结果是同一个人在 TB 的线程里和在 TD 的请求栏里用到的是两种 Claude Code：TD 里看不到自己的 CLAUDE.md、插件和 MCP，所有编辑都要么按规则放行要么出卡片，换不了模式。维护者的意见：和 TB 内的效果一致，尽量放开；限制应该体现在权限模式切换上。

## TB 怎么做（origin/main，agentboot v0.1.0）

| | TB Projects 线程 | TB Design（宿主 TD 的 agent） |
| --- | --- | --- |
| `--permission-mode` | 每个线程一个，取项目默认，再取 **`auto`**（`DefaultThreadPermissionMode`） | 只接受 `default`（按 TD 旧契约设的守卫） |
| 界面上的模式 | `default` “Ask for everything / 全部询问”、`auto` “Auto / 自动”、`bypassPermissions` “Never ask / 从不询问”；后端列表另有 acceptEdits、plan、dontAsk，界面不给 | 无 |
| auto 对模型不可用 | Claude Code 不报错，以 `default` 启动（init 消息的 `permissionMode`）；引擎用 `set_permission_mode` 退到 `acceptEdits`，并在记录里说明 | 无 |
| 用户的设置 / CLAUDE.md / plugins / hooks / MCP | **全部加载**：不传 `--setting-sources`，没有 safe-mode | 不加载（`--setting-sources=`） |
| 工具与规则 | 不传 `--tools`、`--allowedTools`、`--disallowedTools`；TB 自己要加的规则放进每个线程的 `--settings` 文件 | 照 TD 传入 |
| `--add-dir` | 项目里的其他仓库 | 照 TD 传入 |
| 审批 | `--permission-prompt-tool stdio` → 线程里的审批卡 | 同左 → TD 的审批卡 |
| 模式选择器 | 一个带锁图标的安静下拉，在 composer 的 `modelSlot` 那一行；改动在下一轮生效 | 无 |

## 决定

**照 TB 的线程启动：** 去掉 TD 额外加的限制，用户自己的 Claude Code 配置照常加载，权限由所选模式决定。

启动参数只剩：

- `--permission-mode <模式>`：请求带来的模式，缺省 `auto`（见下一节）。
- `--add-dir`：格式说明（skills）、引用、链接项目的真实目录；工作目录照旧是本次运行自己的临时目录（`agentWorkspace.ts`），作品目录也用 `--add-dir` 加入。
- `--append-system-prompt`、`--model`（对话框里指定时）、`--resume`。
- `--permission-prompt-tool stdio`：需要批准的请求进 `AgentSession`，在编辑器里出审批卡（命令行、MCP 来的请求没人可问，直接拒绝）；“本次请求都允许”的记忆照旧。
- `--settings <临时文件>`：只在对话框决定了连接（Tingly Box 或自定义地址，或由启动环境推出）时出现，里面只有连接用的 `env`。实测（2.1.358）用户 `settings.json` 的 `env` 会盖过进程环境变量，`--settings` 又盖过用户设置；不这么传，用户设置里的 `ANTHROPIC_BASE_URL` 就会让请求绕开对话框选的网关。文件在运行目录之外、仅本人可读，运行结束删除。

不再出现：`--setting-sources`、`--safe-mode`、`--tools`、`--allowedTools`、`--disallowedTools`；会话层的路径闸门（`scopeVerdict`）取消；AI 设置里的“让 Claude Code 看到我的全局配置”开关取消，用户的 `settings.json`、`CLAUDE.md`、plugins、hooks、MCP 总是加载。上一版从 `settings.json` 里挑出 env、model、取凭据命令再传回去的逻辑（`userClaudeCarry`）也随之取消：设置文件本来就加载了。

保留（TD 自己的职责，不是权限）：运行目录、`--add-dir`、skills、项目锁（同一项目同时只有一个运行，`busyIn`）、读写指针（live pointers）、审批卡、系统提示里说明引用只读、子项目和新项目的写法。

## 权限模式

- 模式表和缺省值在 core（`agentPermission.ts`）：`AGENT_PERMISSION_MODES` 是 Claude Code 接受、TB 后端列出的那组（`default`、`acceptEdits`、`auto`、`plan`、`dontAsk`、`bypassPermissions`），请求带来的值不在表里就当缺省；`AGENT_PERMISSION_DEFAULT = 'auto'`，和 TB 一致。本机 2.1.358 的 `--help` 还列出 `manual`，TB 不用，这里也不给。
- 请求栏给 TB 界面上的那三种：`default`（全部询问）、`auto`（自动）、`bypassPermissions`（从不询问），文案照 TB。选择按项目记在浏览器里（`local.ts`），随每个请求发出（`DelegateRequest.permissionMode`）；正在跑的一轮不变，下一轮生效，和 TB 的“启动设置在下一次开启轮次时应用”一致。命令行和 MCP 的请求不带模式，用缺省。
- auto 退路：Claude Code 对不支持 auto 的模型不报错，而是以 `default` 启动（init 消息里 `permissionMode: "default"`，实测 haiku 如此）。`AgentSession` 看到请求的是 `auto`、启动成了 `default`，就像 TB 的引擎那样发 `set_permission_mode` 退到 `acceptEdits`（core `AGENT_PERMISSION_FALLBACK`，效果 `setMode`），并在记录里留一条 `design.modeFallback`，对话列用 TB 的话说明。Node 写进 stdin（`claudeSetModeRequest`）；Go 的 runner 实现了可选接口 `AgentTurnModes` 才能退，否则只有说明。
- 界面：请求栏选项行里的 `PermissionMode`（`composerFeatures` 的 `design.permission`），外观是 TB 的 `PermissionModeSelect` 按值移植（`@dc/ui/permission-mode`，菜单行用同步来的 `MenuChoiceItem`）；TB 那行“继承项目默认”不要，TD 一个项目只有一个模式。选择记在 `dc.agent.mode.<project>`（`apps/editor/src/agentMode.ts`），`delegateToClaude` 发送时带上。
- 各模式的含义就是 Claude Code 自己的：`default` 每个需要授权的操作都出卡片；`auto` 由 Claude Code 的分类器判断，只在它认为有风险时问；`bypassPermissions` 什么都不问，只适合可以随时丢弃的环境。

## 宿主契约

宿主自己的 agent（`POST P/agent/brief`、Go `Handler.Brief`）和 Go 的 `AgentRunner` 拿到：`prompt`、`systemPrompt`、`permissionMode`、`addDirs`、`dir`。宿主照此启动，不加 `--setting-sources` 或 safe-mode，用户自己的配置照常加载；`--permission-mode` 原样传；有审批渠道就把 `can_use_tool` 交回来。`SettingSources`、`Tools`、`AllowedTools`、`DisallowedTools`、`Scope` 字段已移除。

TB Design 需要配合（记录在案，TB 暂不改）：去掉只接受 `default` / `SettingSources == ""` 的守卫，不再传 `--setting-sources=`，考虑去掉 `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`，升级 `tingly-design/go`，实现 `AgentTurnModes`（或给一次性执行加上 auto → acceptEdits 的退路），并像这里一样让网关的 env 经 `--settings` 胜过用户设置。

## 剩余与风险

- 作品之外的保护现在只看模式：`auto` 由 Claude Code 的分类器判断，`bypassPermissions` 什么都不拦。引用、格式说明“只读”只是系统提示里的一句话；`acceptEdits`（auto 的退路）会自动接受所有 `--add-dir` 里的编辑，引用也在其中。这是有意的取舍：和 TB 线程一致，由用户选模式。
- 用户自己配置的 hooks、MCP、插件都会在设计运行里生效，包括其中的权限规则（例如允许所有 `Bash`）。
- 用户设置里的 `apiKeyHelper` 在对话框决定连接时仍会被加载，没有专门处理；目前没有遇到冲突。
- 单独打开的 Markdown 文件（`.design/standalone-markdown.md`）不再有逐文件的 `Read` / `Edit` 规则：它的状态目录照旧 `--add-dir`，文件本身由模式决定（`default` 出卡片，`auto` 由分类器判断）。
- `evals/` 的评测驱动有自己的启动参数，不经本层。

## 已取代

- **只保留路径边界**（#1124，2026-12-31 前）：`--tools default`，每个可写目录一条 `Edit(//abs/**)`，引用和格式说明的 `--disallowedTools`，不带参数的 `Bash` 永不放行（它会跳过 Claude Code 的 shell 路径检查），会话闸门按 `blocked_path` / `decision_reason_type` 拒绝外部路径，`--setting-sources ""` 加默认 `--safe-mode`，从 `settings.json` 里把连接挑出来传回去。理由是让“只改这个项目”成为权限而不是提示。被取代的原因：和 TB 的效果不一致，用户的配置在设计运行里全部失效，而限制本该由用户在权限模式上选择。当时实测的规则语义（`//` 绝对路径、链接先解析、裸工具匹配整台机器）仍记在 `apps/server/test/agentScopeClaude.test.ts` 的历史里。
- **只给文件工具和确切命令**（更早）：`--tools Read,Edit,Write,Glob,Grep` 加命令白名单，agent 缺工具干不了活，已被 #1124 废止。
