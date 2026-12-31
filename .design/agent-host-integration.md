# 可自定义的 Agent 交互层：会话与 Agent 接入分离，每层只实现一次

状态：**方案，分期实施中**。TD 这边的第 0–4 期已实施（见 §9.1；会话引擎实际是 `AgentSession` 对象，不是 §6.2 草案里的 `sessionStep` 纯函数；§6.5 已按实现改写）；第 5 期（TB 的驱动）还没开始；§2 写的是实施前的现状。

相关：[go-agent.md](./go-agent.md)、[react-sdk.md](./react-sdk.md)、[chat-panel.md](./chat-panel.md)、[agent-panel.md](./agent-panel.md)、[chat-interject.md](./chat-interject.md)、[live-pointers.md](./live-pointers.md)、[design-sdk.md](./design-sdk.md)、[api-token.md](./api-token.md)。

## 1. 问题

需求：第三方能接自己的会话面板、聊天窗和 IM bot，整个 agent boot 都可以自定义；Tingly Box（TB）复用 TD 的 projects 与 agent boot，自己接管 Agent 交互；TD 带一套默认实现，调用方可以填自己的；UI 宿主自己做，TD 留位置。

真正的障碍不是缺插槽，而是**会话和 Agent 接入搅在一起，于是每个后端、每个宿主都得把整条链重写一遍**：

- Node 的 `apps/server/src/delegate.ts`（约 800 行）把起 `claude`、解析 stream-json、轮次与会话、插话、续接重试、transcript、事件、校验写在一处。
- Go 的 `go/agent.go` + `go/agent_text.go`（约 1270 行）是它的逐段移植：`attempts`/`attempt`/`finish`/`verification`/`send`/流合并/记录，步骤解析是 core `describeTool` 的手写 Go 版，提示词靠生成数据逐字比对来防漂移。
- 宿主要换会话（TB 的线程）就只剩“全接管”，提示词、上下文、锁全都拿不到，要么再抄一遍，要么裸跑。
- 加一个能力（例如审批）就要在 Node、Go、宿主三处各做一次。

基于 Claude Code 没有问题；问题在架构上没有把**会话（交互）**和 **Agent（执行）**分开。本文给出分离后的分层：每层一份实现，后端只做 I/O，宿主只换它要换的那一层。

## 2. 现状（已实施）

### 2.1 TD

- **会话 HTTP**：`POST P/delegate`（`DelegateRequest`：prompt、file、pointed、journal、context、attachments、resume、fresh、source；`settings` 由服务端从文件重算）、`DELETE P/delegate/:id`、`POST P/delegate/:id/message`（插话 `sent | queued`）、`GET P/transcript`、`GET|DELETE P/conversation`；事件是项目 SSE 的 `{type:'delegate', id, state, text, session, continued, source, entry, prepend, stream, verification}`，记录每多一条或改一条就带一个 `entry`；记录是 `Turn` / `TranscriptEntry`（`core/transcript.ts`，Tingly Box 的格式），一个项目一段对话（`.claude-session.json`）。
- **Go 执行接口**：`AgentRunner.Start(ctx, AgentRun) (AgentTurn, error)`，`AgentTurn{Messages() <-chan json.RawMessage, Send, Stop, Wait}`，行是 Claude stream-json。
- **SDK**：`features.agent`（总否决）、`builtinAgent`（只关内建 UI）、`onOpenChat`（宿主打开自己的对话）、`contextRef`（拉取式只读目标，不授权执行）。
- **锁**：Node `activeDelegates` / Go `agentBusy` 只认内建 Agent：运行中拒绝 content set/adopt/rename（`contentRunning`）、`motion edit`、版本恢复与 git 提交（`delegateRunning`）、回收（`projectBusy`），这期间的变化记为 `claude`。宿主自己的 agent 写同一目录记为 `external`，没有锁。
- **Go 已有“同一份 core 代码”机制**：`go/core.go` 在 Goja 里运行 `go/core.js`（由 `go/script/core-entry.ts` 打包 core 的纯函数），Go 测试对照 Node 记录的答案。本方案沿用它。

### 2.2 TB（只读 `origin/main`）

- **Design 接入**：`internal/server/module/design/agent.go` 实现 `sdk.AgentRunner`：用 `agentboot.ExecutionOptions{SessionID, Resume, stream-json, AppendSystemPrompt, PermissionMode: "acceptEdits", AllowedTools}`，`AddDirs` 写进临时 settings，env 与模型来自 projects 的 `Host.ThreadEnv`；`ApprovalRequestEvent` / `AskRequestEvent` 一律回拒绝（TD 接口里没有审批通道）；`Send` 返回 `ErrAgentNotInjectable`。前端以 `features={{agent: true, git: false, export: true}}` 挂 `DesignEditor`。
- **agentboot**：`Agent.Execute → ExecutionHandle{Events, Respond, Wait, Cancel}`，常驻 `PersistentSession{Send, Inject, Respond, Interrupt, …}`，事件含 `ApprovalRequestEvent` / `AskRequestEvent`，中立记录 `transcript.Entry{Role, Content, Kind, RequestID, Payload, Parent, Timestamp}`；上层 `agentboot/engine`。目前只有 Claude Code 后端。
- **tingly-projects**：`Project`（`ThreadProfile`、模型、权限模式…）→ `Thread`（`Status`、`WaitKind`、`SessionID`、`Cwd`、`Profile`）→ `ThreadEvent`（user、assistant、tool_use、tool_result、approval、ask、decision、queued…，带来源平台与会话）。`/threads/:id/messages`（`Mode: insert | next_turn`）、`/respond`（`Allow, Scope once|thread, Answer`）、`/stop`；IM 由 `ChannelBinding` 把一个 IM 会话绑到线程，平台有 telegram、slack、discord、飞书、钉钉、企业微信、微信等；`request_permission` 在 Web 与 IM 出卡片；前端 `@tingly/projects/transcript` 只吃 props。

### 2.3 重复清单

| 职责 | Node | Go | 宿主（TB） |
|---|---|---|---|
| 提示词与系统提示 | `delegatePromptText` / `delegateSystemText` | 生成的文本表 + 逐字比对 | 全接管时无从获得 |
| stream-json → 步骤 / 回答 / 会话号 | delegate.ts 内 | `attempt` + `describeTool` 移植 | agentboot 自己再解析一次 |
| 轮次、插话、排队、续接重试、停止 | delegate.ts 内 | agent.go 内 | projects 的 engine |
| transcript 与会话文件 | `transcript.ts` + delegate.ts | agent.go 内 | 线程事件 |
| 校验（`.runs.json`） | delegate.ts 内 | `countRuns` 移植 | — |
| 锁 | `activeDelegates` | `agentBusy` | 无 |
| 审批 | 无 | 无（runner 无通道） | 有，但到不了 TD |

## 3. 原则

1. **会话与 Agent 分开**。Agent 层只回答“怎么起一个 agent、它说了什么、怎么给它递话”；会话层回答“一轮怎么开始和结束、记什么、谁在等谁、能不能改项目”。两者之间是一个窄的、中立的事件接口。
2. **每个职责只有一份实现**，写成 core 的纯 TypeScript：Node 直接调用，Go 在 Goja 里调用（已有机制），宿主通过 Go `Handler` 方法或 HTTP 调用。没有第二份移植，也不需要逐字比对。
3. **后端只做 I/O**：起进程、读写文件、发 SSE、计时。Node 与 Go 各自只剩一层薄壳。
4. **宿主替换的是一层，不是重写一层**：换执行写一个驱动，换会话系统写一个协议适配，换 UI 用 hook；其余照用。
5. **Claude Code 是默认、也是第一个驱动**，不进入会话层与协议的类型。

## 4. 分层

```
渠道      Web 编辑器 · 宿主页面 · 桌面 · IM bot · CLI/MCP          ← 都是协议客户端
UI        默认请求栏/运行卡/对话页签/审批卡 = useAgentSession 的消费者；插槽可换
协议      一份 HTTP + SSE 契约 + 一个 TS 客户端                     ← 宿主可以自己实现这份契约
会话      core sessionStep：纯 reducer（输入 → 新状态 + 副作用）    ← Node 直调，Go 经 Goja
Agent     驱动：起 agent、吐原始输出、收 send/respond/stop          ← Node: claude CLI；Go: Options.Agent；TB: agentboot
          core decodeClaude：stream-json 行 → 中立 AgentEvent       ← 一份
上下文    core agentBrief：请求 + 项目文件 → LaunchSpec             ← 一份
```

| 层 | 唯一实现在哪 | Node 壳 | Go 壳 | 宿主可替换 |
|---|---|---|---|---|
| 上下文 `agentBrief` | core（纯） | 读文件、调函数 | Goja 调同一函数 | 不替换，只调用（`Handler.Brief` / HTTP） |
| 输出解码 `decodeClaude` | core（纯） | — | Goja | 有自己解析器的驱动可直接吐中立事件 |
| 驱动 | 各自（只做 I/O） | spawn `claude` | `Options.Agent` | **是**：agentboot、别的 agent |
| 会话 `sessionStep` | core（纯） | 执行副作用 | 执行副作用 | **是**：实现会话协议（TB 线程） |
| 协议 | core `apiContract` + 一个客户端 | 路由 | 路由 | 自己实现同一契约 |
| UI | editor：hook + 默认组件 | — | — | **是**：插槽或整面 |
| 渠道 | 协议客户端 | — | — | **是**：IM bot 等 |

锁（项目是否有 agent 在改）是会话状态的一部分（`busy(state)`），Node 与 Go 问同一个函数；不走 TD 会话的 agent 用同一会话层提供的显式 lease 输入（§6.3）。

## 5. 宿主怎么接：每种场景只写一件事

| 场景 | 宿主写什么 | 复用什么 |
|---|---|---|
| **只换执行**（TB 今天；任何 Go/Node 宿主） | 一个驱动，约百行：起 agentboot 会话、转发输出、`send` / `respond` / `stop` | 上下文、解码、会话、记录、锁、协议、UI 全部 |
| **换会话系统**（TB 线程、IM、profile 全在 TB） | 协议适配：把会话协议的几个动作映射到线程 API，线程事件映射回协议事件；发起前调 `agentBrief`，运行中持 lease | 上下文、锁、协议客户端、UI |
| **换 UI**（宿主自己的聊天窗） | 用 `useAgentSession()` 或直接用协议客户端画 | 其余全部 |
| **加渠道**（独立版的 IM bot、桌面通知） | 一个协议客户端 | 其余全部 |
| **全自己做** | `contextRef` + `agentBrief` + lease | 上下文与锁 |

TB 可以分两步：先做第一行（把现在的 runner 升级成能透传审批的驱动），再按需要做第二行。两步都不需要抄 TD 的任何逻辑。

## 6. 接口草案（提案）

### 6.1 core：中立事件、上下文、解码

```ts
// packages/core/src/agent.ts（提案）

/** 驱动吐出的中立事件；Claude 的 stream-json 由 decodeClaude 转成它。 */
export type AgentEvent =
  | { type: 'session'; id: string }                         // agent 自己的会话号（续接用）
  | { type: 'say'; text: string; partial?: boolean }        // 回答（partial = 流式片段，全文）
  | { type: 'tool'; id: string; name: string; input: unknown }
  | { type: 'toolResult'; id: string; ok: boolean; message?: string }
  | { type: 'request'; request: AgentRequest }              // 等人：审批 / 提问
  | { type: 'echo'; text: string }                          // 插话被 agent 读到
  | { type: 'usage'; input?: number; output?: number }
  | { type: 'end'; ok: boolean; text?: string; sessionLost?: boolean };

export interface AgentRequest { id: string; kind: 'approval' | 'ask'; tool?: string; input?: unknown; reason?: string; options?: string[] }
export interface AgentDecision { allow: boolean; scope?: 'once' | 'session'; answer?: string; by?: { name?: string; channel?: 'web' | 'im' | 'host' } }

/** 起一个 agent 所需的一切，与 agent 种类无关。 */
export interface LaunchSpec {
  dir: string; prompt: string; systemPrompt: string;
  permissionMode: string; addDirs: string[];
  resume?: string; profile?: string;                        // profile：宿主的不透明名字，TD 只透传
}

/** 一次请求：人说的话 + 当前目标；与 DelegateRequest 同名字段同义。 */
export interface AgentAsk {
  prompt: string; file?: string; pointed?: Pointed | null; context?: string; journal?: string[];
  attachments?: { name: string; path: string }[]; mode?: 'continue' | 'new'; profile?: string;
  source?: 'editor' | 'cli' | 'mcp' | 'host' | 'im';
}

/** 上下文层：唯一的提示词实现（今天 delegatePromptText / delegateSystemText 的去处）。 */
export function agentBrief(kind: ProjectKind, files: Record<string, string>, ask: AgentAsk, env: BriefEnv): Omit<LaunchSpec, 'resume'>;
/** BriefEnv：后端能提供什么（命令行、图片生成、引用、skills 目录、语言），缺的段落不出现——今天 Go 的“无命令行分支”变成一个参数。 */

/** 解码层：一行 Claude stream-json → 零到多个中立事件（今天 Node 与 Go 各写一遍的部分）。 */
export function decodeClaude(line: string, root: string): AgentEvent[];
```

### 6.2 core：会话引擎（纯 reducer）

```ts
// packages/core/src/agentSession.ts（提案）
export type SessionInput =
  | { type: 'ask'; ask: AgentAsk; turn: string; now: number; spec: Omit<LaunchSpec, 'resume'> }
  | { type: 'agent'; turn: string; event: AgentEvent; now: number }
  | { type: 'agentExit'; turn: string; error?: string; now: number }
  | { type: 'interject'; turn: string; text: string; now: number }
  | { type: 'respond'; requestId: string; decision: AgentDecision; now: number }
  | { type: 'stop'; turn: string; now: number }
  | { type: 'forget' }
  | { type: 'lease'; participant: Participant | null; now: number }   // 外部 agent 声明 / 释放
  | { type: 'tick'; now: number };                                    // 流合并、lease 过期

export type SessionEffect =
  | { type: 'launch'; turn: string; spec: LaunchSpec }      // 壳：让驱动起一轮
  | { type: 'send'; turn: string; text: string }            // 壳：driver.send，失败回 interject 排队
  | { type: 'respond'; turn: string; requestId: string; decision: AgentDecision }
  | { type: 'halt'; turn: string }
  | { type: 'persist'; turn?: Turn; conversation?: Conversation | null }   // 壳：写 .transcript.jsonl / .claude-session.json
  | { type: 'emit'; event: SessionEvent }                   // 壳：发 SSE（形状见 §6.4）
  | { type: 'verify'; turn: string };                       // 壳：读 .runs.json 后回送一个 agent end 补充

export function sessionStep(state: SessionState, input: SessionInput): { state: SessionState; effects: SessionEffect[] };
export function busy(state: SessionState): Participant | null;   // 唯一的锁规则
```

插话的 `sent → read / queued`、停止、续接失败就开新会话重试一次、排队到下一轮、审批的等待与超时、轮次记录裁剪，全部在这个 reducer 里，只有一份，用纯单测覆盖；今天 Go 的 `agentfake` 场景测试改为对 reducer 和两层壳各跑一遍。

### 6.3 驱动接口（Node 与 Go 同形，只做 I/O）

```ts
// Node（内部接口；宿主用 Node 时也可以传入）
export interface AgentDriver {
  start(spec: LaunchSpec, on: (e: { line: string } | { event: AgentEvent }) => void): DriverTurn;
}
export interface DriverTurn {
  send?(text: string): boolean;                             // false = 现在收不下，由会话层排队
  respond?(requestId: string, d: AgentDecision): void;
  stop(): void;
  done: Promise<{ error?: string }>;
}
```

```go
// Go：保留 AgentRunner / AgentTurn 不变（零改动兼容），加可选扩展。
type AgentTurnRequests interface {             // 实现它：Messages 里可以出现中立 request 事件，Go 不再自动拒绝
	Respond(requestID string, d AgentDecision) error
}
// AgentTurn.Messages() 的每一项可以是 Claude stream-json 行（core 解码），
// 也可以是中立事件 {"td":1,"type":"request",…}（有自己解析器的宿主直接给）。
// AgentRun 增加 Profile string（零值 = 今天）。

// 进程内宿主使用的上下文与锁（底下是 Goja 里的 agentBrief 与 sessionStep）：
func (h *Handler) Brief(ctx context.Context, project string, ask AgentAsk) (LaunchSpec, error)
func (h *Handler) Lease(project string, p Participant) (release func(), err error) // ErrProjectBusy
```

### 6.4 会话协议（唯一的 wire）

现有路由保持原样作为这份协议的第一版，新增的都是附加字段或附加路由：

```
POST   P/delegate               AgentAsk → { id }                        （已有）
POST   P/delegate/:id/message   插话                                       （已有）
DELETE P/delegate/:id           停止                                       （已有）
POST   P/delegate/:id/respond   AgentDecision + requestId                  （新增）
GET    P/transcript             Turn[]（条目多 request / decision）        （已有，扩展）
GET|DELETE P/conversation                                                   （已有）
POST   P/agent/brief            AgentAsk → LaunchSpec（不执行）             （新增，能力 agentBrief）
POST|DELETE P/agent/lease[/:id] 外部 agent 声明 / 续期 / 释放               （新增，能力 agentLease）
SSE    {type:'delegate', …, request?, decision?, profile?}                 （已有，扩展）
```

health 增加 `agentSession: { interject, approvals, profiles? }` 描述会话能力；`agent` 仍表示“有会话可用”，不论会话是 TD 的还是宿主实现的。

### 6.5 浏览器：一个客户端、一个 hook、几个插槽

```ts
// 协议客户端就是 api-client 里的那组方法，不另造“内建 / 宿主”两种抽象（core apiContract.ts）。
// 宿主实现了同一 HTTP 协议时，换 client 的 transport 即可；在浏览器侧自己接管会话的宿主，传一个满足同一接口的对象。
export type DelegateEvent = Extract<ServerEvent, { type: 'delegate' }>;
export interface AgentSessionApi extends Pick<ApiClient, 'delegate' | 'delegateMessage' | 'respondDelegate' | 'stopDelegate' | 'transcript' | 'conversation' | 'forgetConversation'> {
  subscribe?(p: string, on: (e: DelegateEvent) => void): () => void;   // 运行的事件，服务器 delegate 事件的形状
}

<DesignProvider client={client} agent={{ session?: AgentSessionApi; slots?: AgentSlots; composer?: { features?: ComposerFeature[]; omit?: string[] } }} />

export function useAgentSession(): AgentSessionView;   // turns, running, pending, continues, draft / setDraft,
                                                       // send(prompt)（TD 补上当前目标）, interject, stop, respond, newSession

export interface AgentSlots {
  Transcript?: ComponentType<{ view: AgentSessionView }>;                  // 对话页签里的记录；输入框仍是 TD 的
  RequestCard?: ComponentType<{ request; runId; respond(d): Promise<boolean> }>;  // 运行卡和对话里的那张卡
  RunCard?: ComponentType<{ view: AgentSessionView }> | null;              // null：工作区上不画运行卡
}
```

- **一个入口**：编辑器里所有关于 agent 的调用（发送、插话、停止、回答请求、新对话、打开项目时读记录与会话）都经 `agentApi()`：宿主给了 `agent.session` 就是它，否则是服务器的路由。请求栏、运行卡、对话页签、请求卡因此不分“内建 / 宿主”两套，画的是同一份 store。
- **事件**：宿主会话的 `subscribe` 送来的事件按服务器 `delegate` 事件的形状进同一个 `onEvent`；项目关闭时退订。
- **记录归宿主**：宿主接管会话时，服务器不跑 agent，也不写 `.transcript.jsonl` / `.claude-session.json`——这一点不靠开关，而是构造上成立：编辑器根本不向服务器发这些请求。记录由宿主的 `transcript` 返回。
- **门控**：有 `agent.session` 时，内建 agent 的 UI 不再看服务器的 `agent` 能力，只看 `features.agent` / `builtinAgent`；服务器的其它 agent 功能（图片生成、引用、AI 设置）仍按服务器能力门控。`session` 换了会重开项目，`slots` 随时可换。
- **插槽**：缺省的部分是 TD 自己的；插槽组件里用 `useAgentSession()` 读同一状态。
- **请求栏的控件是注册的**（[composer.md](./composer.md) §5）：宿主不替换 composer，只往里加自己的控件（模型 / profile 选择器、历史回填、命令），按 id 去掉 TD 的；没注册的就没有。两边的 composer 按这个契约逐步收敛，而不是一边内置另一边的功能。

`features.agent` / `builtinAgent` / `onOpenChat` / `contextRef` 语义不变。

## 7. 两条思路在这个分层里的位置

用户提出的两条思路不再互斥，而是同一套分层的两种用法：

- **思路 A（宿主接管交互）** = 宿主替换协议以上（或会话层），复用上下文、锁、UI。分层之后，宿主写的是一个**适配**，而不是一套重写。
- **思路 B（TD 提供更丰富的会话与组件，接 agentboot）** = 在 core 会话引擎里加能力（审批、profile 透传、usage），一次加完，Node 独立版、Go、TB 的驱动路径同时获得；agentboot 作为驱动接入。

| | A 单独做（旧草案） | B 单独做 | 分层后（推荐） |
|---|---|---|---|
| Node / Go 重复 | 新增 brief、lease、审批各两份 | 会话再加厚，两份都要改 | 只有 core 一份，两层薄壳 |
| TB 工作量 | 适配 + 两个方法 | 换 runner | 先一个驱动；要线程再加一个适配 |
| TD 维护 | 中 | 高 | 前期一次重构，之后加能力只改 core |
| 和 tingly-projects 的统一 | 线程即会话 | 两份数据 | 两种都支持：驱动路径用 TD 会话，适配路径用 TB 线程 |
| IM | TB 现成 | 无 | TB 现成；独立版可以写协议客户端 |

**推荐**：先做分层（§9 第 0–2 期，纯重构，行为不变，同时删掉 Go 的移植），再在 core 里加审批与 profile（B 的那一片），TB 先以驱动接入拿到审批，再视需要用适配接管线程与 IM。TD 不做多线程、IM 和协调者。

## 8. 安全、权限与并发

- **鉴权**：所有路由沿用 `DC_API_TOKEN` / 宿主代理；`P/agent/brief` 只含项目内容与提示，不含凭据，仍是私有数据；进程内调用由宿主授权；TD 不建用户体系。
- **只读**：只读项目的 `brief` 与 `lease` 拒绝；浏览器门控从不授予权限，服务端逐请求授权。
- **审批（AI 干活、人掌控）**：默认工具集按 [agent-scope.md](./agent-scope.md) 的文件边界（`default` 模式，只对项目目录的编辑规则 + 受限的 `Bash(tingly-design …)`）；边界外或无法判定影响范围的请求（shell、未知工具）一律自动拒绝，边界内超出时有审批通道就出卡片，没有就拒绝——这条规则在会话引擎里只写一次；决定写进记录（谁、哪个渠道、once/session）。撤销整轮、停止、版本恢复不变。
- **锁**：`busy(state)` 是唯一规则。内建轮次、外部 lease 共用一把；第二个得到 409 `projectBusy`，宿主应排队。lease 有 TTL（建议 30 s，`tick` 输入判过期），宿主崩溃后自动释放；变化在持锁期间记在持有者名下，指针也用它。
- **多端**：Web 与 IM 同时往同一会话说话时，由会话层串行（TD 引擎的插话 / 排队，或 TB 线程的 insert / next_turn）。

## 9. 分期与迁移

| 期 | 内容 | 行为变化 | 验证 |
|---|---|---|---|
| 0 | core `AgentEvent`、`decodeClaude`、`agentBrief`（从 delegate.ts 搬出纯函数） | 无 | 单测；Node 记录的样例答案 |
| 1 | core `sessionStep` + `busy`；Node 的 delegate.ts 拆成 claude 驱动 + 薄壳 | 无 | 现有 delegate、run_feed、chat_panel、chat_interject e2e 不变 |
| 2 | Go 改为 Goja 调 `agentBrief` / `decodeClaude` / `sessionStep`，删去 agent.go 的移植与 `go/agent.json` 文本表 | 无 | `go test -race`（`agentfake` 场景）、`backend_agent.py` |
| 3 | 协议扩展：`respond`、`request` / `decision` 条目、`agent/brief`、`agent/lease`、health `agentSession` | 新增 | 路由测试（Node 与 Go 同一组样例） |
| 4 | 浏览器：`useAgentSession`、插槽、默认审批卡；`agent.session` | 默认 UI 不变 | e2e：mock 协议实现 + 截图 |
| 5 | TB：驱动透传审批；之后可选的线程适配与 IM | TB 侧 | TB 的 design 浏览器测试 |

### 9.1 实施状态

- **第 0 期（已实施）**：core `agentBrief.ts` 是提示词的唯一实现：`agentPromptText`（请求的文字）、`agentSystemText`（各类型的系统提示）、`agentTools`（按后端能力 `AgentAbilities` 列出的允许工具）、`agentBrief`（三者合一，宿主与后端共用的 brief），以及 `interjectNote`、`pageLinkNote`、`newProjectNote`、`imageNote`、`agentFolderName` 等；回复语言那一句由后端用 @dc/i18n 写好传入（core 不依赖别的包）。core `agentDecode.ts` 是 Claude stream-json 的唯一解码：`decodeClaude(line) → AgentEvent[]`（`session`、`echo`、`toolResult`、`streamStart`、`streamDelta`、`blockEnd`、`say`、`tool`、`result`），以及 `parseCheck` / `isCheck`。Node 的 `delegate.ts` 改为调用它们，编排暂时不动；`go/script/agent.mjs` 改从 core 生成 Go 的文本表，生成结果逐字不变（`--check` 通过）。
- **第 1 期（已实施）**：core `agentSession.ts` 的 `AgentSession` 是一轮的唯一规则：输入（`start`、`launched`、`line` / `event`、`interject` + `delivery`、`stop`、`timer`、`exit`）进，副作用（`launch`、`send`、`halt`、`endInput`、`timer` / `cancel`、`publish`、`record`、`keep` / `forget`、`log`、`next`、`ended`）出，不做 I/O、不读时钟。状态留在对象里而不是每步传入传出（Go 在 Goja 里保留一个对象，免得每行都序列化整轮）。两种驱动只差几条规则（`driver`）：`stdin`（Node 自己的 `claude`：会话决定何时关输入、等回显 3 s、流式输入不受支持时退回一次性运行、写不进去的插话记为 `failed`）和 `runner`（宿主的 runner：最终结果即读到、收不下的插话排到下一轮）。Node 的 `delegate.ts` 只剩薄壳：起进程、写 stdin、按副作用发事件、写记录（至多每秒一次）、定时器。
- **第 2 期（已实施）**：Go 不再有移植：`go/agent.go` 在每个请求自己的 Goja VM 里保留一个 core `AgentSession`（`driver: runner`），只做 runner、文件、SSE 和定时器；提示词、允许的工具、transcript 的解析 / 裁剪 / 压缩、会话文件的读法都经 `go/core.js` 调 core。删掉的是 `go/agent.json` 文本表、手写的 stream-json 解析、`describeTool` / `countRuns` / `trimTurn` / `parseTranscript` 的 Go 版；`go/script/agent.mjs` 只剩复制 skills 和记录 Node 的 brief 样例（`go/testdata/agent.json`）。回复语言那一句移进 core（`replyLanguageLine`），语言表移到 @dc/i18n 的 `languages.ts`，让 Goja 包不带整套译文。
- **第 3 期（已实施）**：协议扩展。
  - **请求与回答**：core `AgentRequest`（`approval` / `ask`，带 `tool`、`input`、`reason`、`options`）与 `AgentDecision`（`allow`、`scope: once | run`、`message`、`answer`、`by: person | host | auto`）；`decodeClaude` 读 Claude Code 的 `control_request` / `can_use_tool`，`decodeAgentLine` 另读宿主 runner 的中立行 `{"td":1,"type":"request",…}`，`claudeControlResponse` 写回答（与 agentboot 同形）。`AgentSession` 记 `request` / `decision` 两种条目、在 `delegate` 事件上发 `request` / `decision`、等 5 分钟（`APPROVAL_WAIT_MS`）无人回答就拒绝、停止和结束时拒绝或记下没回答的、`scope: run` 让同一工具本次请求内不再问；没人能回答时（`approvals: deny`，命令行和 MCP 来的请求）立即拒绝。路由 `POST P/delegate/{id}/respond`（Node 与 Go），客户端 `respondDelegate`。
  - **Go 的执行接缝**：`AgentTurnRequests`（`Respond(requestID, AgentDecision)`），runner 的 turn 实现它就可以在 `Messages` 里发中立请求行；不实现的 turn 不会问。`agentfake` 有 `ASK <tool>`。
  - **brief 与 lease**：`POST P/agent/brief`（宿主自己的 agent 拿到与内建运行相同的提示、系统提示和工具，不带本服务的脚本和命令行；`{dir, prompt, systemPrompt, permissionMode, addDirs}`），`POST|DELETE P/agent/lease[/{id}]`（core `agentLease.ts`：一次一个、内建运行时拒绝、HTTP 的 1 s–5 min 过期、进程内的不过期；持有期间内建运行与等 agent 的外部编辑都答 409 `agentHeld`，变化记为 agent 的）。Go 不需要 `Options.Agent` 就提供这两项（health `agentBrief` / `agentLease`），进程内宿主用 `Handler.Brief` / `Handler.Lease`。
- **第 4 期（已实施）**：独立版的审批卡，和宿主接管会话。
  - **审批卡**：编辑器来的请求在流式运行时带 `--permission-prompt-tool stdio`（`approvalsFor(source)`；命令行、MCP 来的请求和退回一次性运行时不带，仍由 CLI 直接拒绝），Claude Code 的 `can_use_tool` 经会话层变成 `request`；运行卡在记录上方、对话里的这一轮各画同一张卡（`agent/RequestCard.tsx`：工具名、它要做的事、agent 的理由，三个按钮：允许 / 本次请求都允许 / 拒绝），回答走 `respondDelegate`，答过之后卡变成记录里的一行（已允许、本次请求已允许、已拒绝、已被自动拒绝、等你决定）。UI 画布 “Conversation transcript” 的第 6 节画了它；`e2e/agent_requests.py`。
  - **宿主接管会话**：按 §6.5 实现：`DesignProvider` 的 `agent={{ session, slots }}`、编辑器的 `agentApi()`（`apps/editor/src/agentApi.ts`）、`useAgentSession`（`agentSession.ts`）、三个插槽（`RunFeed`、`ChatBody`、`RequestCard` 各查一次 `agentSlot`）；SDK 导出 `useAgentSession`、`AgentSessionView`、`AgentSlots`、`AgentSessionApi`、`DelegateEvent`，以及请求栏的注册契约 `ComposerFeature`、`ComposerContext`、`ComposerSlot`、`ComposerConfig`（`agent.composer`）。`apps/editor/test/agent_host.py` 用页面里的假会话检查：默认 UI 走宿主会话（发送、请求卡、回答、记录）、宿主的记录与请求卡插槽、`RunCard: null`、关项目退订、服务器从没被问到 agent 的路由。
- **Goja 的实测耗时**：一轮流式（965 个输入：40 段回答各 20 个流式片段、40 次工具调用与结果、结果与结束）在 Goja 里约 65–70 ms，平均每个输入约 70 µs，最慢约 1 ms（80 核主机、负载约 3）；同一轮在 Node 里约 4–5 ms。差十几倍，但比 agent 吐行的间隔（几十毫秒）小两个数量级，所以采用“每个请求一个常驻 VM、状态不出 VM”，不需要再优化。新建一个装好 core 的 VM 约 70 ms：Go 留着最多两个用过的 VM（`agents.vms`，不用 `sync.Pool`，因为它在 GC 时清空），并在 `NewHandler` 时预热一个，所以请求通常不等 VM。

迁移说明：

- 什么都不传，行为不变；现有路由、事件、`.transcript.jsonl` / `.claude-session.json` 格式不变，只是由一份代码写出。
- Go `Options.Agent` 的接口零改动；TB 现在的 runner 不改也能继续工作。
- `Turn.agent` 放宽为 `string`、条目加 `request` / `decision` 之前，先放宽 `isTurn` / `parseTranscript` 让旧版本读新记录时忽略未知条目。

## 10. 风险

- **Goja 里跑会话 reducer 的开销**：今天 `runCore` 每次调用都 JSON 进出。会话状态要小（记录本身通过 `persist` 副作用增量写出，状态里只留当前轮的必要字段），或者给运行中的会话保留一个专用 VM。第 2 期先测流式一轮的耗时再定。
- **纯 reducer 与计时**：流合并（今天 90 ms）、lease 过期都用 `tick` 输入表达，壳负责定时；reducer 不读时钟。
- **重构面大**：第 0–2 期碰 Node 与 Go 的整条委托路径。用现有 e2e 与 Go 场景测试作回归网，每期单独合并。
- **中立事件不够用**：只覆盖今天用到的与审批；别的 agent 接入时再加种类，不提前设计。

## 11. 待用户决定

1. 是否按本文的分层推进：先做第 0–2 期的纯重构（core 一份实现，Node 与 Go 只做薄壳），再加审批与协议扩展。
2. TB 的第一步：先只把 runner 升级成能透传审批的驱动（推荐），还是直接上线程适配，接管会话与 IM。
3. 宿主用线程适配接管会话时，TD 是否还写 `.transcript.jsonl`：不写，以宿主为唯一记录（推荐）；或者镜像一份。
4. 独立版遇到超出允许集的工具调用：改为弹审批卡（推荐），还是保持自动拒绝。
