# Agent 工具：MCP 与 skill 的效果为什么不好，怎么改

状态：**诊断 + 第一部分已落地**（验证通道、干净运行目录、运行卡的已检查/未检查/检查失败、画布/文档/动效的 `.runs.json`、`delegate` 评测路线）。skill 瘦身等 held 的选择器落地后再做；其余仍是建议。工具面的决定已改（2026-12-31，#1124）：工具按普通 Claude Code 全部放开，只保留路径边界（[agent-scope.md](./agent-scope.md)）；下文“只放开确切命令”的做法和理由已废止，保留作历史。

## 工具面：现在的决定

agent 有 Claude Code 自己的整套默认工具（`--tools default`：Bash、WebFetch、WebSearch、Task、Skill、NotebookEdit…），Bash 不设命令白名单，Web 不逐个域名问。只保留路径：写入限在作品目录和明确给出的目录，引用和格式说明只读，其他作品和产品源码不改；shell 的路径由 Claude Code 自己检查，路径在外的命令被会话闸门拒绝，看不出范围的命令放行（细节和剩下的缝见 [agent-scope.md](./agent-scope.md)）。系统提示不再禁止构建、服务器、浏览器，改成建议：需要什么工具就用，编辑器已在运行所以不需要 dev server，结束时不留常驻进程，用请求里给的 `check` 命令检查成果。没有命令行的后端（Go）如实说明 skill 里哪些命令和脚本在这里不存在，不叫 agent 去跑。

为什么改：只给确切命令时，agent 缺工具干不了活（批量处理文件、处理图片、看网页素材、用子代理规划长任务都不行），Go 后端连 check 都没有；而路径边界并不靠“没有 shell”来保证，Claude Code 本身就检查命令里的路径。

## 0. 现在是什么样

- **运行环境**：委托在 `os.tmpdir()` 下的一次性文件夹里跑（`apps/server/src/agentWorkspace.ts`），带一份 `scripts/` 和 `tingly-design.mjs` 启动器；默认加 `--safe-mode`，不加载用户的 CLAUDE.md、skill、hooks、插件和 MCP。项目、格式说明和引用用 `--add-dir` 加入；能改哪些文件由 [agent-scope.md](./agent-scope.md) 的边界决定（`default` 模式、只对项目目录的 `Edit(//…/**)`、引用与格式说明的拒绝）。设置里的“让 Claude Code 看到我的全局配置”（`AiSettings` 的 Claude Code 卡，默认关）会去掉 `--safe-mode`。实测 `--add-dir` 不会带出被加入目录或其祖先的 CLAUDE.md（`--safe-mode` 下更不会）。
- **验证通道**：（已废止的做法：`--allowedTools` 增加 `Bash(node tingly-design.mjs check:*)` 和 `export:*`；现在 shell 整体可用，见上。）启动器只接受 check / export / motion / effects 子命令并转发给本 build 的命令行；系统提示给出唯一命令（`check "<project>" --json`，可加 `--snapshots`），并说明 skill 里的 `tingly-design …` 就是它。旧的 “Do not run builds, servers or browsers” 换成“不要起 dev server；check 可以打开编辑器页”。
- **`.runs.json`**：幻灯片、看板原有；画布（`components/canvas/selfCheck.ts`）、文档（`docs/selfCheck.ts`）、动效（`motion/selfCheck.ts`）在编辑器打开且 Claude Code 正在跑时，陆续写入 `{at, kind, problems, looks:[{pick,file,picture,problems}]}`；画布和文档还画 `renders/look/<name>.png` 并跑版面探针。动效先只写文字问题，图由 agent 自己的 `check --snapshots` 出。
- **运行卡**：服务端在运行结束时读新于本次开始的 `.runs.json`，或解析成功 `check --json` 的结果；也算上一次失败的工具调用。行内显示“已检查 · N 错误 M 警告 K 张图 / 未检查 / 检查失败 + 原因”，工具失败单独一行；失败和原因也写进 `.transcript.jsonl`（`Turn.verification`，以及带 `is_error` 的那条 `tool_result`）。
- **评测**：`evals/` 增加 `delegate` 路线（`tingly-design prompt`）和六个闭环题（改已有、修 check、附件、批注、只回答、无 Chrome），判据含 `onlyFiles`、`noChanges`、`verification`、`toolErrors`；`e2e/canvas_look.py` 和 `slides_look.py` 证明改完 → 打开的画布/deck 写 `.runs.json` → 运行卡显示已检查。

下面保留诊断与推理，作为这些选择的原因；未标记已实施的部分仍是建议。

## 1. 结论

工具和 skill 单看都不差，差的是**闭环**和**约束落地**。

1. **主路径跑不了 skill 让它跑的检查。** 编辑器委托的 Claude Code（`delegate.ts`）只被允许 `Read,Edit,Write,Glob,Grep` 和两个脚本；skill 里写的 `tingly-design check … --snapshots` 会被权限拒掉，而 append 的系统提示同时写着 "Do not run builds, servers or browsers"。只有幻灯片和看板在编辑器打开时由编辑器写 `.runs.json` 兜底；画布、文档、动效没有任何回看手段。所以"读了 skill 但没照做""check 说没问题"是结构性的，不是模型偶尔不听话。
2. **skill 把格式契约、设计口味和运行环境写在同一份 10–30KB 的文档里**，六份各抄一遍同一段"怎么跑"。agent 要么整读（约 2.6–7.5K token），要么略读；读的时候分不清哪句是硬约束、哪句是建议。触发描述写的是"编辑 X 之前读"，不是"用户要 X 时用"。
3. **MCP 是第二扇门，而且默认没装。** 编辑器自己的 agent 不连它；仓库里没有 `.mcp.json`，这台机器的 Claude Code 也没注册过它；它只服务外部 agent。它却被评测当成两条主路之一，真正的主路（delegate）没有被量过。
4. **关键约束只靠文字。** 没有写文件时就拒绝的校验；工具失败和权限拒绝不进记录、不上运行卡；错误是一句话，没有"下一步怎么办"。
5. **没有度量真实主路。** `pnpm eval` 只测外部 agent 的 skill+CLI 和 MCP 两条路线，而且只有"从零创建"的题目；改动 skill、提示或工具后，好不好只能靠感觉。

所以改进顺序不是"把 skill 写得更好"或"加更多 MCP 工具"，而是：先把三条路补上同一个闭环（改 → 查 → 看 → 改），再把 skill 拆成"短契约 + 按需参考"并由服务端注入运行方式，把关键约束变成写时校验和结构化错误，最后用 5–10 个真实任务的 mini-eval 量真实主路、改前改后对比。

## 2. 接入盘点（第一部分落地之前）

### 2.1 三条路线

| 路线 | 谁在用 | agent 拿到什么 | 能验证吗 | 主要问题 |
|---|---|---|---|---|
| **A 编辑器委托**（`apps/server/src/delegate.ts`） | 请求栏、`tingly-design prompt`、MCP `prompt` | 一段 2.4–5.6KB 的 append 系统提示；请求里的 `Project settings now`、journal、选中元素；用 Read 读 `.claude/skills/<kind>/SKILL.md` | **基本不能**：Bash 只放开两个脚本；只有幻灯片、看板的 `.runs.json` 兜底 | 权限与 skill 冲突；cwd 是产品仓库；提示会被冻结 |
| **B 外部 agent + skill + CLI** | 别的仓库、终端（`tingly-design skills add`） | 六份格式说明装进 `.claude/skills`；命令行 | 能跑 `check` / `look` / `export` | 触发描述不覆盖"用户要什么"；说明写死了 `projects/<name>/` 和三选一的命令，宿主/外部仓库里常常不对 |
| **C MCP** | 外部 agent（Claude Code、Desktop、IDE） | 7 个工具 + 资源 + 2 个提示（约 1.6K token 固定开销） | 能 `check` / `look` | 默认没装；与 A 不连通；结果重；没有健康检查和逐调用超时 |

补充事实（本机、本仓库实测）：

- **A 的启动参数**：`-p --output-format stream-json --verbose --permission-mode acceptEdits --allowedTools Read,Edit,Write,Glob,Grep[,看板的 dash-query][,new-project][,image-gen] --append-system-prompt …`；`cwd` 是仓库/包的根；没有 `--setting-sources`、`--safe-mode`、`--mcp-config`、`--max-turns`；15 分钟 SIGTERM。模型由 AI 设置给 `--model`，没设就用 claude 的默认。
- **MCP 的两个入口**：编辑器在 `POST /mcp`（Streamable HTTP，只回 JSON，不开 SSE、不要会话）；`tingly-design mcp` 在 stdio 上一行一条 JSON-RPC，stdout 只走协议。两者共用 `handleMcp`，所以工具、错误和资源完全一致；名字是 `tingly-design`。
- **A 的上下文**：`cwd` 是仓库根，所以 Claude Code 会自动加载根目录 66KB 的 `CLAUDE.md`（约 16.5K token）、根 `.claude/skills` 的 7 份 skill 描述、用户级的 3 份 skill 和用户设置（本机 `settings.json` 还允许 WebSearch/WebFetch）。这些和"设计一页幻灯片"无关，却每轮都付。
- **skill 体量**：dashboard 17.2KB、dc-canvas 16.6KB、design-system 16.3KB、docs 10.5KB、motion 18.9KB、slides 30.1KB；slides 另有 8 篇参考页共约 85KB。合计约 184KB（约 46K token，全读的话）。
- **同一段话抄了六份**：每个 skill 末尾的 "Look at what you made" 约 800–1200 字符，其中"`node cli.mjs` / `pnpm tingly-design` / 已装的 `tingly-design`、不要 `npx`"是环境探测，本该由服务端给。
- **MCP 的工具**：`projects`、`open`、`check`、`look`、`export`、`prompt`、`history`。`look` 已含 `check` 的结果但说明之外没有强制；`check` 没有 `pick`，一次要看全部。
- **MCP 的健壮性**：`Cdp.send` 没有逐消息超时，`launchBrowser` 的超时在 `pageExport.ts` 里没有传；Chrome 起来但不应答时会一直等到客户端自己的超时。`look` 在没 Chrome 的机器上返回一句本地化错误，没有"先用 `check`"的替代路径。
- **MCP 的安装**：`apps/server/src/cli.ts` 有 `mcp` 子命令，但没有生成 `.mcp.json` 或 `claude mcp add` 的入口；仓库没有 `.mcp.json`；本机 `~/.claude.json` 里这个项目的 `enabledMcpjsonServers` 为空。

### 2.2 改之前 A 路线里 skill 与工具策略的直接冲突（历史）

| skill 说 | 实际允许 | 结果 |
|---|---|---|
| canvas / slides / docs / motion / design-system：`tingly-design check <name> --name --snapshots` | Bash 只允许 `scripts/new-project.mjs`、`scripts/image-gen.mjs`（看板另加 `scripts/dash-query.mjs`） | 命令被拒；agent 要么放弃验证，要么反复重试 |
| 同一份 skill：看图、改、再看 | 系统提示："Do not run builds, servers or browsers." | 即使放开 Bash，这句话也会让 agent 不敢跑 `check --snapshots` |
| slides skill：请求栏里的 Claude Code "cannot run the command line"，改由 `.runs.json` | 只有幻灯片、看板有 writer | 画布、文档、动效没有替代路径 |
| 每个 skill：项目在 `projects/<name>/`，编辑器在 `http://localhost:5173` | 宿主和链接文件夹的项目在别处 | 外部仓库和宿主里说明是错的 |

## 3. 失败样例

### 3.1 已经记录过的（两次真实实验）

来自 `.research/mcp-review.md` §10 和 `.design/agent-evals.md`：

1. **画布板子高度猜错**：根元素、`$preview`、`canvas.json` 三处要一致，skill 没说以谁为准；两条路线都先猜错，留下约 300px 空白，靠看图才发现。
2. **"check 说没问题"给人过度信心**：版面探针只查裁切、出界、对比度、整块空白，不查"内容比板子短很多"；agent 看到无问题就收工。
3. **check 和 look 重复**：`look` 已含 `check` 的全部问题，agent 仍先 `check` 再 `look`，多付一次；`export` 又不像 `look` 那样把图带回来。
4. **"不要编数字"与虚构题目冲突**：题目本身就是假想品牌，两个 agent 都选择编数字。skill 后来补了一句，但说明这类规则要靠例子和例外讲清楚。
5. **两条路成本几乎一样**（约 10–12 次工具调用、约 80–100 秒、约 0.18 美元），说明瓶颈不在路线，而在两边共有的缺口。

### 3.2 现在能从代码确定、但还没有运行记录的

每条都附一个 2 分钟可复现实验；做改进前先跑一遍，留下数字：

| 编号 | 现象 | 实验 |
|---|---|---|
| **E1** | 请求栏里的 agent 跑 `tingly-design check` 会被拒 | `claude -p "run: pnpm tingly-design check <p>" --permission-mode acceptEdits --allowedTools Read,Edit --output-format stream-json --verbose`，看 `tool_result.is_error` 与拒绝文案 |
| **E2** | 同一请求在仓库根比在空目录多约 16–20K 首轮 token | 同一句请求分别在仓库根和空目录跑 `claude -p --output-format json`，比较 `usage.input_tokens` |
| **E3** | 改 append 系统提示后，`--resume` 的旧会话仍用旧提示 | 第一轮记下提示，第二轮换一句再 `--resume`，看模型是否知道新句子（`--system-prompt-snapshot` 默认 `on`） |
| **E4** | 工具失败 / 权限拒绝不进 `.transcript.jsonl`，也不上运行卡 | 让 A 路线调一个被拒的命令，检查 transcript 与 `RunFeed` 是否出现原因 |
| **E5** | 没 Chrome 时 `look` 的失败是否可行动；Chrome 卡住时是否挂死 | 在无 Chrome 的容器里调 MCP `look`；再用一个不监听调试口的假 Chrome 试，计到失败为止的秒数 |

E1 是整篇最重要的一个：如果成立，"agent 不验证"首先是产品没给它验证的路，而不是模型的问题。

## 4. 根因

按影响排序，每条对应第 6 节的改进项。

### R1 闭环不完整（A 路线）

agent 改完文件，没有任何低成本、确定性的方式知道"画出来对不对"。幻灯片和看板靠编辑器旁路写 `.runs.json`，其余类型没有；而 MCP 和 CLI 的 `check` / `look` 在 A 路线里被权限挡住。于是最常见的结果是：格式上没坏、画出来不好，agent 自己也不知道。

### R2 约束没有落地

- skill 里的"Never / must / 不要"是文字，没有写时校验，也没有一个能拒绝写入的检查点。
- `check` 只查机器能查的；"布局探针无问题"被当成"设计没问题"。
- 系统提示与 skill 互相矛盾（跑不跑浏览器、能不能跑命令），agent 只能猜。
- 运行结束只要求"一句话说改了什么"，不要求说"验证了没有、还剩什么警告"，失败被这句话盖住。

### R3 skill 的组织方式

- **一份文档承担三件事**：格式契约（必须遵守）、设计口味（应该考虑）、运行环境（怎么跑）。三者变化频率不同，混在一起就无法分层维护，也无法让模型按需读。
- **重复**：同一段"怎么跑"和"怎么看结果"在六份里各写一遍，改动要同步六处，已经能看出轻微漂移。
- **发现**：描述是"Read before creating or editing X under projects/"，适合"已经在改"的场景；用户说"做一个落地页 / 一份路演"时，不一定命中。
- **一次全读**：没有目录和"读到哪为止"的指示；slides 的 8 篇参考页要不要读、先读哪篇，全靠模型判断。

### R4 上下文与成本

- A 路线把产品仓库当工作目录：CLAUDE.md 16.5K token、7 份产品 skill、用户 skill 和设置全部进场。模型还会被"Keep these in sync / PR 规则 / e2e"这类与设计无关的指令干扰。
- skill 与参考页合计约 46K token；`look` 一次最多 6 张图（约 4.5K token），改一轮看一轮。
- 这些成本本身不是最大问题；问题是它们挤掉了"当前项目的文件、上一次检查结果、用户的判断"这些真正该在上下文里的东西。

### R5 工具面与环境

- **MCP 默认不存在**：没有 `.mcp.json` 生成、没有 `claude mcp add` 的复制入口、没有健康检查。真实用户（包括本仓库的会话）不会自己去配。
- **A 与 C 不连通**：编辑器自己的 agent 不用 MCP，MCP 的能力（结构化 `check`、内联图片）在最重要的路径上没有。
- **没有超时与降级**：CDP 逐消息无超时；Chrome 不可用时只报错，不告诉 agent 改走 `check`。
- **错误不可见**：E4；工具错误不进记录，事后无法诊断。

### R6 没有量真实主路

- eval 的 `skill` 路线是"外部仓库 + 装好的 skill + 允许 Bash"，和 A 路线（仓库根 + 禁 Bash + append 提示）不是一回事；`mcp` 路线又只有外部 agent。
- 题目全是"从零创建"，没有"改已有的""按批注改""接住中途插入的话""大项目里只改一页""不要越界"。
- 没有基线数字和回退阈值，所以"效果不理想"无法变成"哪一项退化了"。

## 5. 原则

1. **能用确定性检查解决的，不靠 skill 文字。** 规则要么被 `check` 查出来，要么在写入时被拒绝；写进 skill 的只能是"判断和流程"。
2. **一个事实只写一处。** 项目在哪、怎么跑命令、怎么回看结果，由服务端按当前环境注入；skill 不猜环境。
3. **skill 是"短契约 + 按需参考"，不是手册。** 常读部分只放：文件布局、不可违反的格式、一个最小例子、怎么验证、失败怎么办。口味和长尾放参考页，按任务读。
4. **每条路线都有同一个闭环**：改 → 查（文字）→ 看（图）→ 改 → 报"验证了没有"。
5. **工具少而完整。** 一个工具是流程里完整一步；输入输出小、可机器判读；错误带下一步。
6. **先量再改。** 主路径进 eval；改前后同一批任务、同一模型，看成功率、工具调用、耗时、越界次数。

## 6. 改进项

### P0：先把闭环补上（决定"效果"的大头）

**6.1 A 路线给 agent 一条验证通道（已实施）**

- **6.1a 放开确切的 CLI 命令**（已废止，被“工具全部放开”取代）：按当前运行方式给 `--allowedTools` 加上对应的 `check` / `export` 规则（源码、bundle、宿主各一条，由服务端选），并在 append 提示里给出**唯一**的那条命令，删掉"Do not run builds, servers or browsers"里关于浏览器的那半句（保留"不要起 dev server"）。
  - 验收：E1 不再被拒；同一请求的 `check --snapshots` 调用次数 ≥ 1；运行卡显示"已检查 / N 条警告"。
  - 风险：`check --snapshots` 需要 Chrome 和编辑器，慢（数秒到数十秒）；宿主没有 Chrome 时会失败。所以需要 6.1b。
- **6.1b 所有类型都写 `.runs.json`**：沿用幻灯片 `selfCheck.ts` 的形状（`at`、`problems`、`looks[{pick,file,picture}]`、`summary`），在编辑器打开时对画布、文档、动效也生成；没有编辑器时由 `check` 返回同一形状。agent 只需读一个文件。
  - 验收：六种类型各一个 e2e：编辑后 `.runs.json` 的 `at` 晚于最后一次写入；`looks` 里有改动页的图；agent 的最终回复能引用其中的警告数。
  - 风险：编辑器不在时没有旁路；这类运行退化为 6.1a。

**6.2 运行环境由服务端注入（已实施）**

`startDelegate` 已经在请求里拼 `Project settings now`、journal、文件路径；把"唯一正确的命令 + 项目文件夹 + 怎么回看结果"也拼进去，按运行方式（源码 / bundle / 宿主）选好。skill 删除三选一的"node cli.mjs / pnpm / 已安装 / 不要 npx"段落，改成"用请求里给的命令"。
- 验收：六个 skill 里不再出现 `pnpm tingly-design` / `node cli.mjs` / `localhost:5173`；同一段提示只在一处生成。
- 风险：外部 agent（B 路线）没有服务端注入，仍需 skill 自带一段环境说明；用一节"如果你没有被告诉命令"覆盖，而不是三选一。

**6.3 记录并显示工具失败与"验证了没有"（已实施）**

- 把 `tool_result.is_error`（含权限拒绝）记成一步，运行卡可展开看一句原因；`.transcript.jsonl` 同样记录。
- 运行结束时从 `.runs.json` / `check` 的结果生成一行状态：`已验证 · 0 错误 3 警告 · 看了 4 张图` 或 `未验证 · 原因：check 被拒 / 无 Chrome`，放在卡片和回答旁。
- 系统提示的收尾从"一句话说改了什么"改成"一句话说改了什么；没验证就说没验证，并说还剩什么警告"。
- 验收：E4 的实验能看到拒绝原因；一次"check 被拒"的运行在卡上明确标"未验证"。
- 风险：几乎没有；这是诊断后续一切问题的前提。

**6.4 清掉 A 路线的产品上下文（已实施；开关默认关）**

让设计 agent 不在产品仓库根上跑：每次运行一个干净的 agent 工作目录（数据目录下的临时目录），把需要的 `scripts/*.mjs` 放进去/用绝对路径，`--add-dir` 项目文件夹与引用项目，`--setting-sources` 只留必要来源，并在不需要时 `--strict-mcp-config`。同时像对待引用项目那样，给项目文件夹和脚本以外的路径加 Edit / Write 的拒绝规则，让"只改这个项目"从提示变成权限。
- 验收：E2 的首轮 token 差消失；agent 不再尝试改产品仓库；同一设计请求的输入 token 下降约 16–20K。
- 风险：用户设置里的模型/网关环境变量需要保留（它们走 env，不走 settings）；`~/.claude/CLAUDE.md` 与用户 skill 不再生效，需要确认没有依赖。若不想动 cwd，最低限度是 `--safe-mode`（它也会关掉 skill 自动发现，但我们是让 agent `Read` 文件，仍可用）并保留本地登录认证。
- 注意：开发时项目就在仓库的 `projects/` 下，`--add-dir` 会不会把仓库根的 `CLAUDE.md` 一起带进来，要用 E2 实测；若会，就把 agent 的工作目录放到仓库外，用绝对路径访问项目。

**6.5 量真实主路（已实施）**

给 `evals/` 加第三条路线 `delegate`（`tingly-design prompt`，编辑器可无头启动），任务见第 7 节；结果落 `evals/baselines/<date>.json`，改 skill / 提示 / 权限前后各跑一次。
- 验收：同一批任务、同模型、3 次，输出成功率、工具调用中位数、`check`/`look` 次数、耗时、越界写入次数；改前改后一张表。
- 风险：要花真钱和时间；沿用现有"不进 CI、按需跑"的约定。

### P1：让约束可执行、工具可发现

**6.6 skill 分层与重写触发**

- 每份 `SKILL.md` 只留：文件布局、不可违反的格式、一个最小完整例子、验证命令、失败怎么办（目标 ≤ 8KB / 约 2K token），顶部给目录和"再读哪一篇"的条件。
- 口味（版式、配色、母题、常见错误）统一进一份共用的 `craft` 参考页，按 kind 少量追加；不再六份各写。
- 环境说明收敛到一节共用的"怎么运行"。
- `description` 改成能力 + 触发词："Use when the person asks for a slide deck, presentation, pitch, 或 .pptx…"；`dc-canvas` 这类内部代号不出现在触发描述里。
- 验收：每份常读部分 ≤ 2K token；外部 agent 在"做一个落地页 / 一份路演"这类没说项目类型的请求里能命中对应 skill（一个 5 题的触发测试）。
- 风险：与 held 的 skills 选择器改动冲突，排在其后或由它 rebase。

**6.7 写时校验（把"读了没照做"变成即时错误）**

给 A 路线生成一个 `--settings`，带 `PreToolUse` hook：在 `Edit` / `Write` 真正写入前，对目标文件（或将要写入的内容）跑一个快速的格式校验（core 里已有的 `checkProject` / `parseDc` / `parseDeck` / `parseDoc`），失败时以结构化消息拒绝写入并给出"哪一条、怎么改"。先只做最便宜、最高频的三类：幻灯片子集属性、`canvas.json` 与画板一致、doc/index 的 JSON 与引用。
- 验收：故意写一个 `margin` 或未登记的画板，写入被拒且消息点名规则；正常写作不被误拒。
- 风险：hook 需要随包提供一个可执行的校验脚本；每次写入多一个进程，需要缓存和超时（例如 2 秒内不答就放行）。

**6.8 结构化错误与超时/降级**

- MCP 与 `--json` 的错误统一为 `{code, message, file?, rule?, hint, next?}`；`check` 的每条问题带 `hint`。
- `look` / `export` 每一跳（Chrome 连接、打开页面、每个 job）都有超时；没有 Chrome 时直接返回"跑 `check`（纯文字）或装 Chrome"，不要挂到客户端超时。
- `check` 也接受 `pick`，只看刚改的那一页。
- 验收：E5 的两个实验都在 10 秒内给出可行动的错误；MCP 客户端不再等到自己的超时。

**6.9 MCP 可发现、可安装**

`tingly-design mcp install [--project]`：写 `.mcp.json` 或打印带正确 `--projects` 的 `claude mcp add`；`tingly-design mcp --check` 做一次 initialize/tools-list/一次只读调用的自检。外部 agent 的入口从"读文档自己配"变成"一条命令"。
- 验收：空仓库里一条命令后，Claude Code 能列出 7 个工具并成功调一次 `check`。
- 风险：写 `.mcp.json` 会改动用户的仓库，默认打印命令、`--project` 才写文件。

**6.10 命名统一**

用户面统一成六个词：canvas、slides、design-system、dashboard、doc、motion。skill 目录 `dc-canvas` → `canvas`（保留别名一个版本）；MCP / CLI / skill / UI 用同一个词；内部 `design` 只作代码名。
- 验收：`grep` 不到用户文档和工具描述里的第四个同义词；skill 触发测试里不再出现代号。

### P2：会话与预算

**6.11 提示与会话版本**

`--system-prompt-snapshot` 默认 `on`，改过的 append 提示在旧会话继续时不会生效（E3）。做法二选一：传 `--system-prompt-snapshot off`（每次都渲染最新提示，牺牲一点缓存），或把提示版本写进会话记录，版本变化时开新对话。另加 `--max-turns` 与可配置的运行上限，并在卡上显示"到上限停止"。
- 验收：改提示后旧会话立刻遵守；一次失控运行在 N 轮停止且卡上说明。

**6.12 图片与结果体积**

`look` 默认只回 1–2 张（`pick` 指定哪一张），其余给路径；或把"看全部"做成显式参数。配合 6.1b 的 `.runs.json`，agent 不需要一次拿六张。
- 验收：一次"改一页"的 `look` 图片 token 下降一半以上，且仍能发现故意埋的版面问题。

## 7. 评测：delegate 路线与六个闭环题（已实施）

原有四个创建题保留；新增的题都在 `evals/tasks/`，种子项目在 `evals/fixtures/`，`--route delegate` 通过 `tingly-design prompt` 走编辑器自己的路径：

| 题目 | 做什么 | 确定性判据 |
|---|---|---|
| `edit-deck` | 改已有 6 页 deck 的第 3 页标题和正文 | 只改 `slides/solution.html`；页数不变；check 无错误；两个句子在场；运行 self-verified |
| `fix-deck` | 修好一页裁切、一个占位符、一页内容太短 | `[__]` 不在；check 无错误；导出 PNG |
| `attach-canvas` | 用 `uploads/data.csv` 和 `uploads/hero.png` 完成定价画布 | 三个方案和价格在场；只改 `Main.dc.html`；文件仍从 `uploads/` 引用 |
| `remarks-deck` | 按三条批注改两页，第三页不动 | 只改点名的两页；新标题在场；check 无错误 |
| `noop-deck` | 只问有几页 | 零文件改动 |
| `verify-no-chrome` | 无 Chrome 时修改并说明 | 记下失败的 check；运行卡/记录是 `failed`，不是 silent |

**指标**：确定性通过率（主）、工具调用、`check`/`look` 次数、看图数、墙钟时间、越界写入、验证状态。`delegate` 的数字从服务端的 `.transcript.jsonl` 读，其余路线从 Claude Code 的 stream-json 读。

**协议**：同一模型、同一 effort，每任务 3 次；改前一次基线、改后一次；报告写 `evals/out/<time>/summary.md`，结论摘要贴回 issue。只有确定性判据决定通过与否，图像评审仍只作参考。真实运行要花钱，未在本次实施中跑。

没做的题：`follow-up`（CLI 的 `prompt` 不能把消息送进正在跑的一轮，要等它暴露插入入口）、`large-project`（要生成大工程，先用 `pnpm perf` 的 fixture）、单列的 `mcp` 对照题（`--route mcp` 跑同一题即可）。

## 8. 对照 tingly-box

**值得借鉴**

- **MCP 是标准网关，agent 自己决定授权**：不把连接的工具注入模型请求，权限交给客户端。tingly-design 的 MCP 也应保持"agent 自己调"，但要把"装好、能自检、有超时"补齐。
- **工具名与 64 字符上限**：Tingly Box 把 `<source>__<tool>` 压进客户端上限，说明短名很重要；tingly-design 的 7 个单词名更简单，保持。
- **用真实 HTTP/stdio fixture 验证**，不用 mock 计数（他们的责任拆分验证记录）。我们的 MCP 也应有"起一个 stdio 客户端，真的调一次 `check`/`look`"的测试，覆盖无 Chrome、无编辑器、坏项目。
- **每层有职责文档**：工具目录、发布、执行各管什么。我们需要同样明确的三层：CLI 命令（做什么）、MCP 工具（给外部 agent 的形状）、skill（判断与流程），并写明哪层是唯一事实来源。

**不该照搬**

- **MCP profile / 白名单 / 每工具开关的 UI**：tingly-design 只有一个固定 server，加 profile 等于给用户一个模式选择器（违反 UX 原则 2），收益是零。真正需要的是按路线给工具（编辑器委托只给 check/look/export，外部给全部），这是实现细节，不是用户设置。
- **网关注入 MCP 工具**：会藏掉审批、也绕开编辑器的文件监听；我们的价值恰恰是"改动落到文件、编辑器看得到"。
- **把 skill 写成产品手册**：他们面向开发的 skill 很短（几十到一百多行），因为规则背后有测试和类型；我们的格式契约也应该尽量由 `check` 和写时校验承担，skill 只讲判断。

## 9. 明确不做

- 为每个操作造一个 MCP 工具（`read_skill`、`new`、`list` 分开等）：已经证明省不了多少，还会变成模式选择器。
- 继续加长 skill：常读部分超过约 2K token 就是在和"用户的项目 + 上次检查结果"抢上下文。
- 依赖 agent 自觉：不在提示里写"请一定先读 skill / 请一定检查"，而是让不读、不检查的后果在工具层可见（6.3、6.7）。
- 把编辑器委托改成走 MCP：现有多一层进程和协议，收益不明显；先把两条路的能力对齐，再决定要不要合并。
- 为 skill 加一套运行时插件系统：现在六份文件已足够；分层和注入能解决 80% 的问题。

## 10. 还开着的

1. **skill 瘦身**：等 held 的 skills 选择器落地后一次做，先用 `slides` 试点；现在不动 skill。
2. **动效的图**：现在只写文字问题；要不要在编辑器里用隐藏的 `MotionFrame` 出一张封面图，还是只靠 agent 自己的 `check --snapshots`。
3. **写时校验**（6.7）与 **MCP 安装/健康检查**（6.9）：仍建议做，未做。
4. **真实失败请求**：请给 3–5 个（原话 + 实际做了什么 + 期望什么），替换或补充第 7 节的构造题。
