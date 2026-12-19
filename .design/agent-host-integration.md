# 可自定义的 Agent 交互层：宿主接管会话、对话 UI 与 IM

状态：**方案**（未实施）。本文所有新接口（`AgentSessionClient`、`agent/brief`、`agent/lease`、`AgentTurnRequests` 等）都还不存在；"现状"一节描述的是已实施的契约。

相关：[go-agent.md](./go-agent.md)（Go 的 `Options.Agent`）、[react-sdk.md](./react-sdk.md)（`features.agent` / `builtinAgent` / `onOpenChat` / `contextRef`）、[chat-panel.md](./chat-panel.md)、[agent-panel.md](./agent-panel.md)、[chat-interject.md](./chat-interject.md)、[live-pointers.md](./live-pointers.md)、[design-sdk.md](./design-sdk.md)、[api-token.md](./api-token.md)。

## 1. 问题

需求：第三方（首先是 Tingly Box，下称 TB）可以接入自己实现的会话面板、聊天窗和 IM bot，换言之整个"agent boot"都可以自定义。TD 带一套默认实现，宿主可以只替换其中一层；UI 是宿主的事，TD 留位置。另一条思路是 TD 自己把 session 与对话组件做得更丰富，向 tingly-projects 的 profile 等能力靠拢，并直接接 TB 的 agentboot。

今天能做到的只有两头：

| 方式 | 宿主拿到什么 | 缺什么 |
|---|---|---|
| **全内建**（默认；TB 现在的做法：`features.agent: true` + Go `Options.Agent` 交一个 agentboot runner） | TD 的请求栏、运行卡、对话页签、`.transcript.jsonl`，TB 只负责起 Claude Code | 对话是 TD 私有的一份：不出现在 TB Projects 的线程列表、不能从 IM 发、TB 的 profile / 模型选择只能经 `ThreadEnv` 隐式生效；runner 收到的审批和提问**一律自动拒绝**（接口里没有审批通道）；`Send` 返回 `ErrAgentNotInjectable`，插话只能排到下一轮；runner 只能转发 Claude 的 stream-json 行，换别的 agent 要伪造这种格式 |
| **全接管**（`onOpenChat` + `builtinAgent: false` + `contextRef`） | 宿主自己的聊天窗；按动作时 `lease.read()` 拿当前目标 | 宿主拿不到 TD 的提示词、skills、项目设置事实（`settingsProject`）、校验通道，agent 只能"在目录里裸跑"；TD 的并发规则（运行中拒绝 content set、回收、恢复版本，变动记成 `claude`）看不到宿主的 agent；请求栏里指向元素、附件、批阅一键发送、跟进提议这些 TD 侧的入口全部消失 |

中间缺的是：**TD 继续负责"项目这边的事"（上下文、提示、工具、锁、撤销），宿主负责"对话这边的事"（会话、谁在跑、审批、渠道、UI）**，两边按一份协议对接，每层可以单独换。

## 2. 现状（已实施，供对照）

### 2.1 TD

- **HTTP**（Node `apps/server/src/routes/delegate.ts`，Go `go/agent.go`，契约 `packages/core/src/apiContract.ts`）：`POST P/delegate`（`DelegateRequest`：`prompt`、`file`、`pointed`、`journal`、`context`、`attachments`、`resume`、`fresh`、`source`；`settings` 由服务端从文件重算，不信任调用方）、`DELETE P/delegate/:id`、`POST P/delegate/:id/message`（插话，`sent | queued`）、`GET P/transcript`（`Turn[]`）、`GET|DELETE P/conversation`。
- **事件**：项目 SSE 的 `{type:'delegate', id, state: start|progress|done|error|stopped, text, step, session, continued, source, interjection, stream, toolError, verification}`（`apiTypes.ts`）。
- **记录**：`Turn{ id, agent:'claude', prompt, source: editor|cli|mcp, state, continued, steps: TurnEntry[], answer, verification, files }`，`TurnEntry` = step / say / interject / toolError / omitted（`core/transcript.ts`）。一个项目一段对话（`.claude-session.json`）。
- **Go 执行接口**：`AgentRunner.Start(ctx, AgentRun) (AgentTurn, error)`，`AgentRun{Dir, Prompt, SystemPrompt, Resume, AllowedTools, AddDirs}`，`AgentTurn{Messages() <-chan json.RawMessage /* Claude stream-json */, Send, Stop, Wait}`。提示词、skills、会话文件、事件在 Go 内与 Node 同格式。
- **能力**：health 的 `backendCapabilities.agent`（Go 随 runner 为真）；SDK `features.agent`（否决，含回调与 HTTP）、`builtinAgent`（只关内建 UI）、`onOpenChat`（宿主打开自己的对话）、`contextRef`（拉取式只读目标，不授权执行）。
- **Agent 怎么拿上下文、怎么改文件**：内建路径把提示（类型的 system prompt、"Project settings now"、指向元素、journal、附件、引用、子项目说明）拼好交给 Claude Code，工作目录是项目目录，允许 `Read/Edit/Write/Glob/Grep` + 少量 `Bash(tingly-design …)`；外部 agent 走 skills + CLI 或 MCP（`commands.ts` 一张表同时是 CLI 与 MCP 工具，`motion edit`、`content set` 等是带校验的类型化编辑）。
- **并发**：Node 的 `activeDelegates` / Go 的 `agentBusy` 在内建 Agent 运行时拒绝 `content set/adopt/rename`（409 `contentRunning`）、`motion edit`、版本恢复与 git 提交（`delegateRunning`）、回收（`projectBusy`），并把这期间的文件变化记为 `claude`。**只认内建 Agent**：宿主自己的 agent 写同一目录，变化记成 `external`，没有任何锁。指针（`POST P/pointer`）可以由任何参与者声明位置，但与锁无关。

### 2.2 TB（只读 `origin/main`）

- **Design 接入**：`internal/server/module/design/agent.go` 的 `Agent` 实现 `sdk.AgentRunner`：校验 `Dir` 是根下的直接子目录，构造 `agentboot.ExecutionOptions{SessionID, Resume, OutputFormat: stream-json, AppendSystemPrompt, PermissionMode: "acceptEdits", AllowedTools}`，`AddDirs` 经 `RenderSessionConfig` 写进临时 settings，env 与模型来自 projects 的 `Host.ThreadEnv`（TB 网关），调 `svc.Execute(...)`；`ApprovalRequestEvent` / `AskRequestEvent` 回 "not allowed in the Design agent"。前端 `frontend/src/pages/design/Editor.tsx` 以 `features={{agent: true, git: false, export: true}}` 挂 `DesignEditor`。
- **agentboot**（独立 Go 模块）：`Agent.Execute → ExecutionHandle{Events() <-chan StreamEvent; Respond(reqID, ControlResponse); Wait; Cancel}`，常驻 `PersistentSession{Send, Inject, Respond, Interrupt, SetModel, SetPermissionMode, Status}`；事件 `MessageEvent / TurnStart / TurnComplete / SessionState / Compact / ApprovalRequestEvent / AskRequestEvent / ErrorEvent`；中立记录 `transcript.Entry{Role, Content, Kind, RequestID, Payload, Parent, Timestamp}`（kind：thinking、tool_use、tool_result、approval_request/response、ask_request/response、task、usage、compact、system、error…）；上层 `agentboot/engine`（Start / Inject / Stop / Retry / Respond / Ask / Answer）。目前只有 Claude Code 后端。
- **tingly-projects**：`Project`（`CoordinatorProfile`、`ThreadProfile`、模型、权限模式、沙箱…）→ `Thread`（`Agent`、`Status` working/waiting/failed/ready/idle/resolved、`WaitKind` approval/ask、`SessionID`、`Cwd`、`Profile` / `ProfileOverride`…）→ `ThreadEvent`（user、assistant、file、tool_use、tool_result、approval、ask、decision、queued、error、usage…，带 `Source` / `SourcePlatform` / `SourceChatID`）。路由 `/api/v1/threads/:id/messages`（`Mode: insert | next_turn`，附件）、`/respond`（`RequestID, Allow, Scope once|thread, Answer`）、`/stop`、`/retry`；项目 SSE `thread_event`。IM：`ChannelBinding{Platform, ChatID, ThreadID, Profile…}` 把一个 IM 会话绑到项目 / 线程，`ChatBridge` 进出；平台有 telegram、slack、discord、飞书、lark、钉钉、企业微信、微信、whatsapp。审批工具 `request_permission` 在 Web 与 IM 上都出卡片。前端 `@tingly/projects/transcript`：`Transcript`、`PendingRequestCard`、`buildTranscript`、`Respond` 回调，**只吃 props，不发请求**。
- Profile 在 projects 里是不透明的名字，由宿主（`Launcher.LaunchEnv(ctx, profile)`）翻译成环境与 settings。

**结论**：TB 已经有一套完整的"会话 + 审批 + 渠道 + profile"体系，TD 已经有一套完整的"项目 + 上下文 + 工具 + 锁"体系；现在的接缝（runner）切在了执行层，把会话层留在 TD，于是 TB 的会话体系用不上，审批也只能拒绝。

## 3. 分层

```
┌──────────── 渠道层 ────────────┐  Web 编辑器 · 宿主页面 · 桌面 · IM bot · CLI/MCP
├──────────── UI 层 ─────────────┤  请求栏 / 运行卡 / 对话页签 / 审批卡（TD 默认，可按插槽替换）
├──────────── 会话协议层 ─────────┤  会话、轮次、记录条目、审批与决定、插话、停止、新对话、事件流
├──────────── Agent 运行层 ───────┤  谁起进程：Node 内建 claude、Go Options.Agent、宿主 agentboot
└──────────── 项目层（TD 独有）────┘  文件与写回、上下文与提示（brief）、skills、类型化工具、校验、锁、撤销
```

规则：**项目层永远是 TD 的**，别人不重写提示词、不绕开写回；其余四层各有 TD 的默认实现，宿主可以只换其中一层。

## 4. 两条思路

### 4.1 思路 A：TD 开放插槽，宿主接管 Agent 交互

TD 把"会话"定义成一份协议，默认实现就是今天的内建 delegate；宿主提供自己的实现，TD 只要求宿主在**发起前向 TD 要 brief、运行时持有 lease**。

- 项目层新增两个服务端接口（Node 与 Go 同形）：
  - `POST P/agent/brief`：把一次请求（与 `DelegateRequest` 同字段：prompt、file、pointed、context、attachments、journal）编译成**启动参数**——`prompt`、`systemPrompt`、`allowedTools`、`addDirs`（skills 目录）、`dir`、`mcp`（可选，TD 的 MCP 地址与只限本项目的工具）——不执行任何东西。提示文本就是今天 `delegatePromptText` / `delegateSystemText` 的结果，Go 用已有的生成数据。
  - `POST P/agent/lease` / `DELETE P/agent/lease/:id`（带 TTL 与心跳）：宿主声明"参与者 X 的 agent 正在改这个项目"。持有期间 TD 的锁、变化归属（记成该参与者而不是 `external`）、指针与内建 Agent 完全相同。
- 浏览器侧：`DesignProvider` 接受 `agent.session: AgentSessionClient`。TD 的请求栏、运行卡、对话页签、批阅"一次发送"、跟进提议都改为经由这个接口；默认实现包着现有的 `/delegate` 路由。TB 的实现把它映射到一个 TB 线程：`send` = `brief` + 建/续线程（`/threads/:id/messages`），事件从 TB 的 `thread_event` 翻译回来。
- UI：插槽替换记录、审批卡、运行卡；或者干脆整面接管（现有的 `onOpenChat` + `builtinAgent: false`，加上 `useAgentSession` 让宿主的聊天窗也能用 TD 的 brief 与 lease）。
- IM：TD 不做。会话在 TB 线程里，TB 的 `ChannelBinding` 照常把 IM 会话绑到这个线程，IM 发的话、IM 里点的审批与编辑器里看到的是同一段对话。

**TB 工作量**：中。Go 侧调 `Handler.Brief` / `Handler.Lease`（进程内，无需 HTTP），把 Design 请求开成 projects 的线程（profile、模型、权限、审批、IM 全部现成）；前端写一个 `AgentSessionClient` 适配器（约一个文件，事件翻译）和可选的插槽（直接用 `@tingly/projects/transcript` 的 `Transcript` / `PendingRequestCard`）。
**TD 维护成本**：低到中。协议与两个接口一次做好；之后 TD 不需要知道 profile、IM、多线程。
**与 profile 的统一**：天然统一——profile 就是 TB 线程的 profile，TD 只把它当一个不透明字符串展示/透传。

### 4.2 思路 B：TD 做更丰富的会话组件，接 TB 的 agentboot

TD 自己长出 tingly-projects 的一部分：一个项目多段会话（线程）、每段会话一个 profile、审批与提问卡、更细的记录条目（thinking、usage、compact），Go 的 runner 换成接近 agentboot `ExecutionHandle` 的接口（事件里带审批、可 `Respond`、可 `Inject`），Node 用 `--permission-prompt-tool` 走 TD 自己的 MCP 实现审批。对话组件从 TB 的 `@tingly/projects/transcript` 移植进 `@dc/ui/session`（与现有 composer、transcript 的移植方式一样）。

**TB 工作量**：小。继续用 `Options.Agent`，把 runner 换成新接口、透传审批；前端不动。
**TD 维护成本**：高。TD 要维护第二套会话 / profile / 审批模型，并跟着 agentboot 与 projects 的演进同步；独立版没有 profile 的来源（只有 AI 设置里的一个连接），需要另造。
**与 profile 的统一**：只能"形似"：TD 的会话与 TB 的线程是两份数据，TB Projects 列表、IM、调度、协调者都看不到 TD 的会话，除非 TB 再写一层桥把 `.transcript.jsonl` 同步成线程——等于又回到思路 A，还多了一份状态。

### 4.3 对比

| | A：开放插槽，宿主接管 | B：TD 自带丰富会话 | 推荐：A 为骨架 + B 的薄片 |
|---|---|---|---|
| TB 工作量 | 中（Go 调两个方法 + 前端一个适配器 + 可选插槽） | 小（换 runner 接口） | 中，可分期：先只升级 runner（同 B），再切到线程 |
| TD 维护 | 低：协议 + brief + lease，一次性 | 高：多线程、profile、审批、IM 之外的整套会话 | 低到中：协议、两个接口、runner 的可选审批 |
| 与 tingly-projects 的统一 | 同一份数据（TB 线程即会话） | 两份数据，需要桥 | 同 A |
| IM | TB 现成 | 做不到（或再造） | TB 现成 |
| 审批 | TB 现成（Web + IM 卡片） | TD 新做 | 默认路径也补上，宿主路径用宿主的 |
| 独立版 TD 体验 | 不变 | 变丰富（多会话、审批） | 不变 + 审批卡 |
| 风险 | 协议设计不当会把 Claude 的格式泄漏进契约 | 两套会话模型长期漂移 | 协议要稳；分期降低一次性改动 |

## 5. 推荐：协议为骨架，三处接缝，默认实现只补审批

1. **一份中立的会话协议**（core `agentSession.ts`），条目种类对齐 agentboot `transcript.Entry` 与 projects `ThreadEvent`，是今天 `Turn` / `TurnEntry` / delegate 事件的超集（旧字段原样保留）。
2. **三处接缝**，各自可以单独换：
   - **项目接缝**（服务端）：`brief` + `lease`，供任何不走内建 delegate 的 agent 使用（宿主线程、外部 agentboot、未来的别的 agent）。
   - **会话接缝**（浏览器）：`AgentSessionClient`，默认实现包住 `/delegate`；宿主实现映射到自己的会话系统。
   - **执行接缝**（服务端，已有）：Go `Options.Agent`，加一个可选的审批扩展；Node 抽出同形的内部 runner 接口（不对外，作为将来"转发到外部 agentboot"的位置）。
3. **UI 插槽 + headless hook**：TD 的默认 UI 只是 `useAgentSession()` 的一个消费者；宿主可以整面接管、只换记录或审批卡、或完全不画。
4. **从 B 只拿一片**：默认路径支持审批与提问（Go runner 可选扩展、Node permission prompt），profile 作为不透明字符串透传。**不**在 TD 里做多线程、IM、协调者。

理由：需求的本质是"Agent 交互只是 API，UI 宿主自己做"，A 直接回答它；B 的价值（审批）可以用一个可选扩展拿到，而它的代价（第二套会话模型）没有必要付。这与产品原则"AI 干活、人掌控"一致：人掌控的那部分（审批、停止、撤销）在两种实现里都在，且在 TB 里扩展到 IM。

## 6. 接口草案

以下全部是**提案**，名字可以改。

### 6.1 会话协议（core，TypeScript）

```ts
// packages/core/src/agentSession.ts（提案）
import type { Turn, TurnEntry } from './transcript';

/** 一次请求要交给 agent 的项目上下文；与 DelegateRequest 的同名字段同义。 */
export interface AgentAsk {
  prompt: string;
  file?: string;
  pointed?: { handle: string; tag: string; label: string; snippet?: string } | null;
  context?: string;
  journal?: string[];
  attachments?: { name: string; path: string }[];
  /** 'continue'（默认）接项目当前会话；'new' 开新会话 */
  mode?: 'continue' | 'new';
  /** 宿主的 profile 名，TD 不解释，只透传、显示 */
  profile?: string;
  source?: 'editor' | 'cli' | 'mcp' | 'host' | 'im';
}

/** agent 停下来等人：审批一个工具调用，或回答一个问题。 */
export interface AgentRequest {
  id: string;
  kind: 'approval' | 'ask';
  tool?: string;
  input?: unknown;
  reason?: string;
  /** ask：可选的答案 */
  options?: string[];
}
export interface AgentDecision {
  allow: boolean;
  /** 'once' 只这一次；'session' 本会话内同类不再问 */
  scope?: 'once' | 'session';
  answer?: string;
  /** 谁决定的（显示用；鉴权由后端做） */
  by?: { name?: string; channel?: 'web' | 'im' | 'host' };
}

/** TurnEntry 的超集：旧条目原样，新加审批/决定与宿主自定义条目。 */
export type AgentEntry =
  | TurnEntry
  | { request: AgentRequest; at: number }
  | { decision: AgentDecision & { id: string }; at: number }
  | { custom: { type: string; data: unknown }; at: number };

export type AgentTurn = Omit<Turn, 'agent' | 'steps' | 'state'> & {
  agent: string;                // 'claude' 或宿主的 agent 名
  state: Turn['state'] | 'waiting';
  steps: AgentEntry[];
  profile?: string;
};

export interface AgentSessionInfo {
  id: string | null;            // 没有可接的会话时为 null（对应栏头 "+" 不出现）
  title?: string;
  profile?: string;
  /** 宿主页面的链接，例如 TB 的线程页；TD 在对话页签里给一个"在 … 中打开" */
  href?: string;
}

/** 和今天的 delegate SSE 事件同构，多了 waiting/request/decision。 */
export interface AgentSessionEvent {
  turn: string;
  state: 'start' | 'progress' | 'waiting' | 'done' | 'error' | 'stopped';
  entry?: AgentEntry;
  stream?: string;
  session?: AgentSessionInfo;
  files?: string[];
}

export interface AgentSessionCaps {
  interject: boolean;           // 运行中插话（否则排到下一轮）
  approvals: boolean;           // 会发 AgentRequest，并接受 respond
  attachments: boolean;
  newSession: boolean;
  profiles?: string[];          // 可选的 profile 名；缺省不显示选择
}
```

### 6.2 浏览器会话接缝与 React（SDK）

```ts
// tingly-design/react（提案）
export interface AgentSessionClient {
  readonly caps: AgentSessionCaps;
  /** 打开项目时：当前会话与记录 */
  load(project: string, signal: AbortSignal): Promise<{ session: AgentSessionInfo; turns: AgentTurn[] }>;
  subscribe(project: string, on: (e: AgentSessionEvent) => void): () => void;
  send(project: string, ask: AgentAsk): Promise<{ turn: string }>;
  interject?(project: string, turn: string, text: string): Promise<'sent' | 'queued'>;
  stop(project: string, turn: string): Promise<void>;
  respond?(project: string, requestId: string, d: AgentDecision): Promise<void>;
  newSession?(project: string): Promise<void>;
}

/** 默认实现：包住 /delegate、/transcript、/conversation 与项目 SSE。 */
export function builtinAgentSession(client: DesignClient): AgentSessionClient;

export interface AgentSlots {
  /** 对话页签里的记录；缺省 TD 的 ChatBody */
  Transcript?: ComponentType<{ view: AgentSessionView }>;
  /** 一条等待中的审批/提问；缺省 TD 的卡片（底部运行卡与对话页签共用） */
  RequestCard?: ComponentType<{ request: AgentRequest; respond(d: AgentDecision): void }>;
  /** 底部运行卡；null = 不画 */
  RunCard?: ComponentType<{ view: AgentSessionView }> | null;
}

<DesignProvider client={client}
  agent={{ session: tbThreadSession(project), slots: { Transcript: TbTranscript } }}>
  <DesignEditor project={id} />
</DesignProvider>

/** headless：宿主自己的聊天窗也能用，DesignProvider 内任意位置可调 */
export function useAgentSession(): AgentSessionView;
export interface AgentSessionView {
  caps: AgentSessionCaps;
  session: AgentSessionInfo;
  turns: AgentTurn[];
  running: AgentTurn | null;
  pending: AgentRequest[];
  draft: string; setDraft(s: string): void;
  /** 发送时由 TD 补上当前目标（与 contextRef 同一份读取），宿主只给文字和附件 */
  send(prompt: string, opts?: { attachments?: AgentAsk['attachments']; mode?: AgentAsk['mode']; profile?: string }): Promise<void>;
  interject(text: string): Promise<void>;
  stop(): void;
  respond(id: string, d: AgentDecision): Promise<void>;
  newSession(): Promise<void>;
}
```

- 门控不变：`features.agent: false` 仍是总否决（不调用任何会话、也不出 hook 的发送）；`builtinAgent: false` 仍只关 TD 的 UI；`onOpenChat` 仍是"打开宿主自己的对话"。有 `agent.session` 时，TD 的 UI 以 `session.caps` 决定显示什么（插话、审批卡、新会话、profile 选择），而不是 `backendCapabilities.agent`——**宿主提供的会话不要求 TD 后端有 runner**。
- `send` 在浏览器里只带"人说的话 + 当前目标"；`brief` 由宿主的服务端向 TD 要，浏览器永远不把提示词转手。

### 6.3 项目接缝（服务端：Node 与 Go 同形）

HTTP（health 新能力 `agentBrief`、`agentLease`，与 `agent` 互相独立）：

```
POST   P/agent/brief        AgentAsk → AgentBrief
POST   P/agent/lease        { participant, ttlMs } → { id, expiresAt }   （409 projectBusy：已有别的 agent）
POST   P/agent/lease/:id    心跳续期
DELETE P/agent/lease/:id    结束；结束时 TD 记一条运行（文件、校验）进 journal
```

```ts
export interface AgentBrief {
  dir: string;                  // 项目目录（宿主进程内调用时为绝对路径；HTTP 时可省略）
  prompt: string;               // 第一条用户消息（含指向、附件、journal、项目设置）
  systemPrompt: string;         // 追加的系统提示
  allowedTools: string[];       // 与内建路径同一份
  addDirs: string[];            // skills 等只读目录
  mcp?: { url: string; tools: string[] };   // 可选：TD 的 MCP（只限本项目）
}
```

Go：

```go
// 进程内宿主不必走 HTTP。
func (h *Handler) Brief(ctx context.Context, project string, ask AgentAsk) (AgentBrief, error)
func (h *Handler) Lease(project string, p Participant) (release func(), err error) // err == ErrProjectBusy

type AgentBrief struct {
	Dir, Prompt, SystemPrompt string
	AllowedTools, AddDirs     []string
}
type Participant struct{ ID, Name, Color string } // 与 core Participant 同义，Actor 固定为 agent

// 执行接缝的可选扩展：runner 的 AgentTurn 若实现它，Go 不再自动拒绝。
type AgentTurnRequests interface {
	Requests() <-chan AgentRequest
	Respond(id string, d AgentDecision) error
}
type AgentRequest struct {
	ID, Kind, Tool, Reason string // Kind: "approval" | "ask"
	Input   json.RawMessage
	Options []string
}
type AgentDecision struct {
	Allow  bool
	Scope  string // "once" | "session"
	Answer string
}
// AgentRun 增加（零值 = 今天的行为）：
//   Profile string            // 宿主 profile 名，透传
//   Attachments []string      // uploads/ 下的相对路径
```

TB 的 runner 把 agentboot 的 `ApprovalRequestEvent` / `AskRequestEvent` 送进 `Requests()`、把决定转成 `Respond(id, ApprovalResponse{...})`，就从"一律拒绝"变成"出卡片等人"。Go 新增路由 `POST P/agent/request/:id`（`AgentDecision`）供 TD 的默认 UI 回答，并在 delegate 事件里多一个 `request` 字段。

Node：`delegate.ts` 里 spawn `claude` 的部分抽成内部的 `DelegateRunner`（与 Go 同形），不作为公开扩展；审批通过 `--permission-prompt-tool` 指向 TD 自己 MCP 上的一个工具，把请求变成同一个 `request` 事件。

## 7. TB 的落地形态（推荐方案下）

1. **Go**：Design 模块打开时仍给 `Options.Agent`（独立页面、未迁移的入口继续工作），并把 runner 升级到 `AgentTurnRequests`。
2. **线程即会话**：一个 Design 项目对应 TB Projects 里的一个线程（见 §10 的问题 2），`Cwd` = TD 项目目录。TB 前端的 `tbThreadSession` 实现 `AgentSessionClient`：
   - `send` → 后端 `Handler.Brief` → 新建/续线程（`CreateThreadRequest{Content: brief.prompt, Profile}`，系统提示与 `AllowedTools` / `AddDirs` 走 `ExecutionOptions`）→ `Handler.Lease` 在线程 working 期间持有，idle/failed 时释放；
   - `subscribe` ← `thread_event`（kind → `AgentEntry` 的一张表；`approval`/`ask` → `request`，`decision` → `decision`）；
   - `interject` → `/messages` `Mode: insert`；`respond` → `/respond`；`stop` → `/stop`。
3. **UI**：在 TD 的对话页签里用插槽放 `@tingly/projects/transcript` 的 `Transcript` 与 `PendingRequestCard`（它们本来就只吃 props），请求栏、指向元素、附件、批阅、跟进提议仍是 TD 的；`session.href` 链到 TB 的线程页。
4. **IM**：TB 的 `ChannelBinding` 绑这个线程即可。IM 发来的消息在 TB 侧也要经 `Brief`（否则 agent 没有 TD 的上下文）：ChatBridge 发现目标线程的 `Cwd` 是 TD 项目时调 `Handler.Brief`（不带指向元素，`source: 'im'`）。

## 8. 安全、权限与并发

- **鉴权**：所有新路由与现有 `/api/*` 一样受 `DC_API_TOKEN` / 宿主代理保护；`brief` 只含项目内容与提示，不含任何凭据，仍视作私有项目数据。宿主在进程内调用时由宿主自己授权；TD 不建用户体系（[api-token.md](./api-token.md) 的边界不变）。
- **只读**：`contextRef` 与 `useAgentSession` 报告 `readOnly`；`readOnly` 的项目 `brief` 返回 403，`lease` 也拒绝。浏览器侧的门控从不授予权限，服务端每个请求都要授权（与 react-sdk.md 一致）。
- **审批（人掌控）**：默认工具集不变（`Read/Edit/Write/Glob/Grep` + 受限的 `Bash(tingly-design …)`，`acceptEdits`）；超出的调用**有审批通道时出卡片、没有时拒绝**（今天 Go 的行为）。决定写进记录（谁、在哪个渠道、once/session）。撤销整轮、停止、版本恢复仍是 TD 的，与谁实现会话无关。
- **并发与锁**：一个项目同时最多一个持有 lease 的 agent（内建运行也占同一把锁），第二个 `lease` / `delegate` 得到 409 `projectBusy`；宿主应排队（TB 的 next_turn 队列）而不是并行。lease 有 TTL（建议 30 s，心跳续期），宿主进程崩溃后自动释放；`GET P/transcript` 的"超过 20 秒仍 running 就判失败"规则同样适用于过期 lease。人手改与 agent 改的冲突沿用现有写回与版本机制，不新增。
- **多端同时操作**：Web 与 IM 同时往同一线程发话，由宿主的会话后端串行（insert / next_turn）；TD 只看到一个 lease 持有者。两个 TD 窗口同时看同一会话，经事件流同步（现状）。

## 9. 兼容与迁移

- 什么都不传：行为不变（默认 `builtinAgentSession` 包住今天的路由，UI 不变）。
- `features.agent`、`builtinAgent`、`onOpenChat`、`contextRef` 语义不变；`agent.session` 是新增的第三种组合。
- Go `Options.Agent` 不变；`AgentTurnRequests`、`AgentRun.Profile/Attachments` 都是可选的，零值即旧行为。TB 现在的接入不用改就能继续工作。
- `Turn.agent` 从字面量 `'claude'` 放宽为 `string`，`state` 加 `'waiting'`：旧文件可读；旧版本编辑器读到新记录时，未知条目按 `custom` 忽略（需要在 `isTurn` / `parseTranscript` 里先放宽，再写新条目）。
- 迁到宿主会话后，旧的 `.transcript.jsonl` 仍在项目里；TD 不迁移，宿主可以只读展示或导入（见 §10 问题 3）。

## 10. 分期

| 期 | 内容 | 可单独合并 | 验证 |
|---|---|---|---|
| 0 | 本文；core `agentSession.ts` 类型与 `Turn`/事件 ↔ 协议的纯函数映射；`isTurn` 放宽 | 是，无行为变化 | 单测 |
| 1 | 项目接缝：Node 与 Go 的 `brief`、`lease`（含锁与变化归属接入 lease），health `agentBrief` / `agentLease`；Go 的 brief 与 Node 逐字一致 | 是 | Go 测试 + Node 路由测试 + `backend.py` |
| 2 | 浏览器会话接缝：`AgentSessionClient`、`builtinAgentSession`，`store/agent.ts` 与 `claude.ts` 改走接口；`useAgentSession` | 是，默认实现行为不变 | 现有 `run_feed`、`chat_panel`、`chat_interject`、`delegate` e2e 不变即通过 |
| 3 | UI 插槽（Transcript / RequestCard / RunCard）与默认审批卡；`session.href` | 是 | e2e：模拟宿主会话（mock client）+ 截图 |
| 4 | 执行接缝审批：Go `AgentTurnRequests`、`P/agent/request/:id`；Node permission prompt | 是 | `agentfake` 加审批脚本；mock 模型 e2e |
| 5 | TB：runner 升级（只依赖 4）；线程适配器、插槽、IM 的 brief（依赖 1–3） | TB 侧 | TB 的 design 浏览器测试 |

每一期都可以停：做到 1 就已经能让 TB 的外部 agent 拿到 TD 的提示与锁；做到 2 就能让 TB 线程驱动 TD 的 UI。

## 11. 风险

- **协议泄漏 Claude 的格式**：今天 runner 吐 stream-json，解析在 TD。协议层只用中立条目（`AgentEntry`），runner 层保留 stream-json 作为 Claude 的一种实现；别的 agent 要接入时再加一个中立的 runner 事件形态，不提前做。
- **brief 与真实提示漂移**：brief 必须与内建路径同一个函数生成；Go 已有逐字比对的生成机制，沿用。
- **IM 路径漏掉 brief**：IM 消息如果不经 brief 直达线程，agent 会"裸跑"。缓解：TB 侧以线程 `Cwd` 识别 TD 项目统一走 brief；TD 侧 lease 未持有时的写入继续记 `external`，在变化日志里看得出来。
- **两套记录并存**：迁移期 TD 的 `.transcript.jsonl` 与 TB 线程各有一份；明确"宿主会话时 TD 不写 transcript"（问题 3）可避免。
- **锁过粗**：一个项目一把 lease 会阻止"一个人改画布、另一个 agent 改文案"的并行；与 agent-panel.md §5 的"一个项目一段对话"一致，等真实需求再细化到文件级。

## 12. 待用户决定

1. 是否采用推荐方案（A 为骨架 + B 只取审批与 profile 透传），而不是 B 的"TD 自带多会话"。
2. TB 里一个 Design 项目对应什么：TB Projects 中**每个 Design 项目一个线程**（推荐，IM 绑定粒度清楚），还是一个"Design"项目下多个线程。
3. 宿主接管会话后 TD 是否还写 `.transcript.jsonl`：**不写，宿主是唯一记录**（推荐）；或镜像一份供独立版打开时阅读。
4. 默认（独立版）超出允许集的工具调用：**出审批卡**（推荐，第 4 期）还是保持自动拒绝。
