# Go 后端的宿主 Agent

状态：已实施（`go/agent.go`、`go/agent_text.go`、`go/agentfake/`）。一轮的规则和提示词不在 Go 里：都是 core 的代码（`agentBrief.ts`、`agentSession.ts`），Go 经 Goja 运行（[agent-host-integration.md](./agent-host-integration.md) §9.1）。

## 问题

编辑器的内建 Agent（请求栏、对话栏、运行卡）只认一组 HTTP 契约：`POST P/delegate`、`DELETE P/delegate/{id}`、`POST P/delegate/{id}/message`、`GET P/transcript`、`GET|DELETE P/conversation`，回复走项目 SSE 的 `{type:'delegate', …}` 事件，开关是 health 的 `backendCapabilities.agent`。Node 在 `apps/server/src/delegate.ts` 里自己 spawn `claude -p`。Go 模块（v0.2.0）没有 Agent：Tingly Box 嵌入 Design 时，请求栏不出现。

Tingly Box 已有自己的 Agent 运行时（agentboot）。要的不是第二套 Agent 产品，而是：**Claude Code 拿着设计项目自己的目录去改里面的文件**——与独立版 Design、与直接在项目目录里开 Claude Code 是同一件事。

## 决定

执行与编排分开。宿主只给一个执行后台，其余全在 Go 模块里：

```go
type Options struct{ …; Agent AgentRunner } // nil：与 v0.2.0 完全一致

type AgentRunner interface {
	Start(ctx context.Context, run AgentRun) (AgentTurn, error)
}
type AgentRun struct {
	Dir          string   // 绝对项目目录 = 工作目录，由校验过的项目名算出
	Prompt       string   // 第一条用户消息
	SystemPrompt string   // --append-system-prompt
	Resume       string   // 非空：--resume <session>
	AllowedTools []string // 项目目录的 Edit(//…/**)；另有 PermissionMode、Tools、DisallowedTools、Scope（agent-scope.md）
	AddDirs      []string // 格式参考（skills）所在目录
}
type AgentTurn interface {
	Messages() <-chan json.RawMessage // Claude Code stream-json 的每一行输出，轮次结束时关闭
	Send(text string) error           // 运行中插话；出错即“现在收不了”，由 Go 排到下一轮
	Stop()                            // 只停本轮，幂等
	Wait() error                      // Messages 关闭后；nil = 正常结束，否则 error 文本说明原因
}
```

- **Runner 只执行**：起进程（或 agentboot 会话）、转发 stream-json、在最终 `result` 后自行结束本轮、响应 Stop 和 ctx（Handler `Close` 时取消）。不管提示词、会话文件、transcript、事件。
- **Go 管 TD 私有的部分**，与 Node 同一 wire 格式与文件，规则都由 core 决定，Go 只做 I/O：
  - 提示词、系统提示、允许的工具：Goja 里调 core `agentBrief`（`go/core.js` 的 `TD.agentBrief`，能力为“无命令行、无生图、无脚本”）。`go/script/agent.mjs` 在 `go/testdata/agent.json` 记下 Node 跑同一函数的六个样例，`TestAgentBriefMatchesNode` 逐字比对 Goja 的答案；`--check` 检出漂移。
  - 一轮的规则：每个请求在自己的 Goja VM 里保留一个 core `AgentSession`（`driver: runner`），runner 的每一行、插话、停止、定时器都作为输入喂给它，Go 执行它给的副作用（`launch` 起一次 attempt、`send` 交给 `AgentTurn.Send` 再回报 `delivery`、`publish`、`record`、`keep` / `forget`、`timer`、`next`、`ended`）。
  - 格式参考：`.claude/skills/<kind>/` 复制到 `go/skills/`（同一脚本生成、嵌入），首个请求时解到一个临时目录的 `.claude/skills/` 下（保留 `readSkill` 步骤识别），`Close` 时删除。
  - `.claude-session.json`（`{session, prompt, at}`）、`.transcript.jsonl`（每次更新一行，最后一行为准，超限压缩），格式与 Node 相同，两端可续接同一会话、读同一记录。
  - 事件：`start`（`text/at/source/continued`）、`progress`（`session`、`entry`（记录新增或按 `id` 更新的一条；开新对话的分隔线带 `prepend`）、`stream`（90 ms 合并）、`continued:false`）、`done|error|stopped`（`text`（停止时省略）、`stream:''`、`verification`）。
  - 步骤解析、stream-json 的读法、校验都是 core 的（`describeTool`，根目录 = 项目目录；`decodeClaude`；`countRuns` 读已打开编辑器写的 `.runs.json`），Go 没有 check 命令。transcript 的解析、裁剪、压缩与会话文件的读法同样走 core。
  - 续接：显式 `resume` 优先，`fresh` 新开，否则续项目会话；Runner 报“会话不存在”时删掉会话文件、发 `continued:false`、以新会话重试一次。
  - 插话：`Send` 成功 → `sent`，回显（`isReplay`）或本轮 `result` → `read`；收不下 → `queued`，本轮正常结束后作为同一会话的下一轮运行；停止或失败的轮次不代发。
  - 运行中的项目：监视器把文件变化记为 `claude`（结束后 1.5 s 宽限），回收项目返回 409 `projectBusy`。并发再发起与 Node 一样各自独立运行。
- 每个请求从 `agents.vms`（最多留两个、启动时预热一个）取一个 Goja VM，同一个 VM 先算 brief 和要续接的会话，再放这一轮的会话，轮次结束后放回。
- 审批：runner 的 turn 实现 `AgentTurnRequests` 时，`Messages` 里可以有中立请求行 `{"td":1,"type":"request","request":{…}}`，编辑器回答经 `POST P/delegate/{id}/respond` 到 `Respond`；先经路径闸门（`.design/agent-scope.md`）：Web、MCP、Task 等直接放行，路径在外的拒绝，等人回答的（提问、计划）编辑器来的问人、命令行和 MCP 来的立即拒绝。shell 的请求要带 `blockedPath`、`reasonType`（Claude Code 的 `blocked_path`、`decision_reason_type`），否则看不出范围的命令被拒。没实现它的 runner 不会问。
- 宿主自己的 agent：`Handler.Brief` / `Handler.Lease` 与 `P/agent/brief`、`P/agent/lease` 不需要 `Options.Agent`（[agent-host-integration.md](./agent-host-integration.md) §9.1 第 3 期）。
- 工作目录固定为项目目录（`ProjectsDir` 的真实路径 + 已校验名），与“在目录里用 Claude Code”一致；Node 另用一个临时工作区是为了避开产品仓库的 CLAUDE.md，Go 没有这个问题。
- 鉴权、项目名与路径校验沿用现有路由；无 Runner 时这些路由都不注册（404）。health 的 `agent` 与 `claudeCli` 随 Runner 为真。
- 编辑器打开项目时还会读 `image-gen`：Go 回答“未配置”，而不是 404。
- 引用（`go/references.go`，[folder-groups.md](./folder-groups.md)）：`GET`/`PUT P/references` 与 Node 同一个本机文件 `.references.json`、同一格式（绝对路径），所以独立版与共享项目目录的宿主读到同一份。Go 不对外暴露项目目录，请求里一个引用写**项目名**（也收项目目录里的绝对路径），回答里 `path` 就是名字、没有 `abs`；Go 打不开的条目（Node 的文件夹组、目录外的项目）原样保留、不列出。每次运行把仍存在的被引用项目给成只读目录（`AddDirs`、Edit/Write 拒绝），提示词里那段 “Reference folders” 与 Node 是同一份 core 代码（`referenceBrief`）。health 的 `references` 随 Runner 为真，编辑器据此才显示请求栏的“引用”入口。

## 与 Node 的差异（有意）

- 没有 `tingly-design check/export/motion` 命令行、图片生成、新建子项目脚本、`settingsProject`；引用只有项目目录里的项目（没有文件夹组与外部目录）：对应提示段落不出现，系统提示走 Node 在“无命令行”时的同一分支，并如实说明 skill 里的 `tingly-design …` 命令、`node scripts/new-project.mjs` 和（看板）`node scripts/dash-query.mjs` 在这里不存在、不要去跑；看板改用手头的工具只读查询 SQLite（例如机器上有的 `sqlite3`）。工具本身和 Node 一样是 Claude Code 的整套默认工具（`--tools default`）。这些能力要在 Go 里可用，需要 Go 各自实现对应的路由或命令（check 可在 Goja 里跑 core 的检查），不在本次范围。
- `aiConfig` 等 AI 设置接口不提供：模型与连接是宿主的事。
- `setImageState` 不提供，编辑器不显示对应开关。Go 的拒绝只回错误码（`{error, code, params?}`），措辞由编辑器按 `errors.<code>` 补上（`apps/editor/src/serverError.ts`），缺参数或不认识的码说成通用的一句带码。

## 验证

- `go test -race ./...`：`TestAgentSessionSteps` 让工具调用经 Goja 里的会话变成步骤；`TestAgentSessionCost` 记一轮流式（965 个输入）的耗时；`go/agent_test.go` 用 `go/agentfake`（脚本化 Runner：`FAIL`、`HANG`、`WAIT`、`SLOW`、`EDIT <file>`、`Lost` 会话）对照 Node 契约测试覆盖事件序列、停止、插话、排队下一轮、续接、会话丢失重试、transcript、中断标记、会话清除、无 Runner 时不变。
- `python3 -I apps/editor/test/backend_agent.py`：真实 Chromium + Vite 编辑器 + `td-server -fake-agent`：请求 → 流式 → Agent 写文件 → 文档实时刷新 → 对话栏 → 刷新后续接同一会话。

## 未决

- 是否要把 `settingsProject` 移到 Goja 或生成数据里，使 Go 提示也带“Project settings now”。
- 宿主是否需要 `check` 一类自检工具（目前只有 `.runs.json`）。
