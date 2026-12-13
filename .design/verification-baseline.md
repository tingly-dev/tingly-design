# 验证基准：把一次改动接到它必须跑的检查上

状态：阶段 1、2、3 已实施（`e2e/impact.json`、`pnpm verify`、`pnpm test` 的 map 校验、只读 `baseline-debt`；PR 的 e2e 作业经 `script/check` 跑 smoke ∪ impact，计划与预算写进作业摘要，PR 模板有 `## Verification` 段）。截图基线仍不自动录制。

## 1. 问题

仓库已经有一整套验证资产：单元测试、typecheck、死代码检查、包边界与循环依赖、bundle 冒烟、71 个 e2e 套件、跨类型覆盖矩阵、版面探针、编辑器截图基线、性能基准。缺的不是检查，而是**一次具体改动和它应该触发的检查之间的链接**：

- PR 只跑固定的 11 个 smoke 套件，与这次改了哪里无关；
- 全量 e2e 只在每晚和发布 tag 上跑，红了已经在 main 上；
- 截图基线是警告、手动录制，什么时候录、录哪些，没有一张债务清单；
- 改哪些套件、要不要看画面、哪些契约必须守住，主要靠人和 AI 临场判断。

结果是两类漏验证：改了请求栏却没跑 `attach`（#667），改了图层树却没跑 `delete`（#695）；以及截图基线在界面批量迁移后长期不对（#663）。本文要回答的是：**怎样把“改动 → 必须跑的验证”做成可执行、可检查的链接，以及哪些东西应该固化成脚本/规则/流程，哪些仍必须留给人。**

## 2. 先把词定清楚

| 词 | 含义 |
|---|---|
| 验证基准（verification baseline） | 这个仓库要求一个改动通过的**全部检查**：`pnpm test`、typecheck、knip、depcheck、architecture、bundle、相关 e2e、版面检查、性能阈值、截图比对。不是单指截图。 |
| 截图基线（screenshot baseline） | `e2e/baseline.py` 的 60 张黄金图，存在 `e2e-baselines` 分支。 |
| 改动链接（impact link） | 从“改了哪些路径/哪个区域”推导出“必须跑哪些检查、是否影响截图基线”的机器可读映射。 |

链接分三层，缺一层就会退化成口头约定：

1. **声明层**：一张机器可读的表（路径/区域 → 套件 + 基线标记）。
2. **执行层**：一个入口同时给人、AI 和 CI 用，**CI 真正跑的就是它算出来的集合**，不是 PR 描述里写的字。
3. **审计层**：表本身在 `pnpm test` 里校验；CI 打印每个改动文件命中了哪条规则、哪些落到兜底；截图基线有“自上次录制以来欠了哪些改动”的清单。

## 3. 现状盘点

### 3.1 入口与资产

| 入口 / 资产 | 检查什么 | 什么时候跑 | 自动？ | 谁决定跑 | 缺口 |
|---|---|---|---|---|---|
| `pnpm test` | core/import/i18n/export/server 单元测试、i18n 键与占位符、覆盖矩阵与套件表一致、evals 自身测试 | 每个 PR、每次发布 | 是 | 自动 | 缺配置契约用例、e2e helper 的静态检查 |
| `pnpm typecheck` | 全仓类型 | 每个 PR、每次发布 | 是 | 自动 | — |
| `pnpm knip` | 未使用的文件/导出/依赖 | 每个 PR | 是 | 自动 | — |
| `script/check/architecture` | 首屏、按需加载、浏览器、工作区与 SDK 边界 | 每个 PR | 是 | 自动 | — |
| `pnpm depcheck` | 包边界、`no-circular` | 每个 PR | 是 | 自动 | — |
| `pnpm bundle` + `smoke-bundle.sh` + `npm pack --dry-run` | 宿主拿到的包能启动 | 每个 PR、每次发布 | 是 | 自动 | — |
| e2e smoke（`SMOKE`，11 个） | 每种类型打开/编辑/写回，加搜索、命令面板、运行反馈 | 改了 `apps/`、`packages/`、`e2e/`、`projects/` 的 PR | 是，但集合固定 | 自动 | 与 diff 无关，窄区域改动容易被漏 |
| e2e 全量（71 个，4 片，`WEIGHTS` 配平；`delegate` 只在 `--real`） | 全部交互与跨类型功能 | 每晚、发布 tag | 是 | 自动 | 红了已在 main 上；不拦合并/发布 |
| `baseline`（60 张图） | 编辑器外壳与六种示例的明暗 × 中英，加两个外壳状态 | 每晚/tag 单独作业 | 比较自动，**录制手动** | 人看差异后手动录 | 警告不失败；没有债务清单；当前 54 张不对（#663） |
| `check --snapshots` 版面探针 | 裁切、出界、对比度、空白、`NaN`、标签重叠 | 跑 `check_snapshots` 套件时、打开着的 deck 运行 Claude Code 时 | 套件内自动 | 决定跑套件的人 | 依赖套件被选中 |
| `pnpm perf` / `e2e/perf.py` | 大项目打开与编辑帧率、阈值 | 手动或夜间 | 是（阈值） | 人/夜巡 | 不进 PR |
| `pnpm eval` | agent 用 skill/MCP 完成设计任务 | 手动，约每周 | 部分（黑盒评分） | 人 | 花钱，不进 CI |
| Windows `claude` 查找 | PATH/PATHEXT、cmd.exe 转义 | 每个 PR | 是 | 自动 | — |
| PR 模板 | 概要、改动、截图 | 每个 PR | 否 | 人/AI | 没有验证声明；也没有东西核对声明 |
| `CLAUDE.md` / `.design/` | 约定与设计同步 | 每个 PR | 否 | 人/AI | 靠自觉 |

### 3.2 结论

- **确定性、静态、全仓的东西已经自动化得很好**：单元、类型、死代码、包边界、覆盖矩阵、文档套件表。
- **“这次改哪里”与“跑哪些交互检查”之间没有链接**：PR 的 e2e 集合是固定 smoke。
- **“这次改哪里”与“要不要看画面/录基线”之间没有链接**：只靠 PR 作者和 reviewer 记得。
- **验证资产自身也会漂移**：`WEIGHTS`、文档里的耗时、截图基线、矩阵覆盖都会过期（#642 记录过一次集中刷新）。

## 4. 漏验证案例

| 案例 | 发生了什么 | 本可被什么拦住 |
|---|---|---|
| #667（由 #658 引入） | 请求栏改成一条书写线后，窄列里回车提示换行；mousedown 移走焦点使卡片变矮，Send 在 mouseup 前移开，第一次点击丢失。`attach.py` 因此 red on main。 | 改动 `RequestBar` / `agent.css` 的 PR 自动带上 `attach`、`side_resize`、`chat_panel`、`chat_interject`、`follow_up`、`run_feed`。`#658` 当时跑了 `side_resize`、`chat_panel`、`chat_interject`、`follow_up`，恰好没跑 `attach`。 |
| #695 / #696（由 #691 引入） | 图层树空状态改用共享 `EmptyState`，`delete.py` 还在等 `.layers .empty`，套件在菜单检查后停住。 | 改动图层树/侧栏的 PR 自动带上 `delete`、`files`、`layers`、`multi_select`、`cross_kind_pages`。`#691` 的验证集合里没有 `delete`。 |
| #663 / #519 | 界面批量迁移后 54/60 张截图与基线不同；比较只是警告，录制手动，没有“欠了哪些改动”的清单。 | 编辑器路径标 `baseline: true`；一条 `baseline-debt` 报告列出上次录制（2026-12-07，来自 `7ddbc2a`）之后触及这些路径的提交，供一次性批量录制。**不自动录**。 |
| #680 / #683 | `loadConfig` 在没有配置文件时跳过环境覆盖；`saveAiSection` 把整个已解析对象写回文件，把启动环境持久化。都是纯逻辑，却没有契约用例。 | 不是 impact map 能解决的；需要补 server 的配置契约测试（无文件时的环境优先级、只替换 `ai` 段）。 |
| #625 / #629 | e2e helper 重构把 `src(path=默认)` 改成必填，两个套件的无参调用在运行时才崩。 | `e2e/common.py` 之类 helper 的改动映射到全部套件（夜间兜底），再加一个 Python AST 签名/调用检查进 `pnpm test`。 |
| #622 | 三个 CSS 类名在多个样式表里重名，规则串到别的组件；人工盘点发现。 | 可选的重复选择器检查（见 §7，P2）；不是 P0。 |
| #642 | 验证资产自身漂移：`WEIGHTS` 过期、文档耗时过期、44 张基线不同。 | 套件表一致性已经是 `pnpm test`；权重/耗时和基线日期需要轻量审计（见 §7）。 |

这些案例说明：**impact map 能覆盖“忘了跑某个套件”，覆盖不了“根本没有这条测试”**。后者要靠 issue first + 契约测试 + 覆盖矩阵，不能用同一张表解决。

## 5. 候选机制对比

| 方案 | 能拦住什么 | 维护成本 | CI 成本 | 误报/绕过 | 结论 |
|---|---|---|---|---|---|
| A. 维持现状：固定 smoke + 夜间全量 + 人判断 | 宽范围回归；窄区域靠运气 | 低 | 低 | 漏跑无人知道 | 作为安全网保留，不能作为唯一链接 |
| B. 机器可读 impact map + `pnpm verify --changed` | 改动路径/区域 → 必跑套件、基线标记；CI 与本地同一套逻辑 | 中：一张表 + 校验 | 中：PR 多跑几个套件，可设预算 | 规则写太宽会慢，写太窄会漏；兜底与 `--explain` 让漏处可见 | **推荐为主线** |
| C. PR 模板声明“我跑了什么”，CI 核对文字 | 作者忘写、写错 | 低 | 低 | 文字可编造；解析模板脆弱；不能证明真的跑了 | 只作为人看的记录，不做硬门禁 |
| D. 用 issue 的 `area/*` 标签 → 套件 | 粗粒度区域 | 低 | 低 | 一个区域太宽（`editor` 几十个套件）；子模块仍靠猜 | 可作为 map 的区域名来源，不单独用 |
| E. coverage ratchet（只许增不许减） | 覆盖格子被删 | 中 | 低 | 拦不住“新功能没登记”；对改动无感知 | 暂缓；现有矩阵校验已够第一阶段 |
| F. 让 AI 每次读文档临场列检查 | 非结构化的遗漏 | 低 | 低 | 不可检查、不可复现、随上下文漂移 | 不作为门禁；AI 应调用 B 的同一入口 |
| G. 自动跑全量 e2e | 一切交互回归 | 低 | 很高（约 35 分钟） | 太慢会被绕过 | 不做；夜间已覆盖 |

**推荐组合**：B 作为唯一的“改动 → 检查”来源；A 继续做夜间安全网；C 只做 PR 里给人看的验证记录；D 的命名用来做 `verify <area>`；E/F 不作为门禁。

## 6. 推荐的最小方案

### 6.1 一张表：`e2e/impact.json`

```json
{
  "version": 1,
  "budget": { "maxSeconds": 900, "maxImpactSuites": 8 },
  "fallback": {
    "why": "没有专门规则的路径：跑 smoke，并把兜底打印出来，提醒补规则",
    "baseline": true
  },
  "rules": [
    {
      "area": "editor/composer",
      "why": "请求栏的焦点、换行与高度会吃掉点击",
      "paths": [
        "apps/editor/src/components/RequestBar.tsx",
        "apps/editor/src/components/Attachments.tsx",
        "apps/editor/src/styles/agent.css"
      ],
      "suites": ["attach", "side_resize", "chat_panel", "chat_interject", "follow_up", "run_feed"],
      "baseline": true
    },
    {
      "area": "editor/panels",
      "why": "共享侧栏 / 图层树 / 文件列表的空状态与语义选择器",
      "paths": ["apps/editor/src/components/panel/layers/**"],
      "suites": ["delete", "files", "layers", "multi_select"],
      "baseline": true
    }
  ],
  "nightlyOnly": {
    "delegate": "调用真实 claude，PR 不跑",
    "perf": "独立基准，PR 不跑",
    "baseline": "PR 不可能先有对的基线，只在夜间/tag 单独跑"
  }
}
```

规则的含义与约束：

- `paths` 是仓库根相对 glob；一个文件可以命中多条规则，套件取并集。
- `suites` 必须是 `e2e/run.py` 的 `SUITES` 里的名字。
- `baseline` 表示“可能改变编辑器/示例截图”，用于债务清单，**不**表示 PR 要跑 `baseline`。
- 每个 `SUITES` 套件要么被至少一条规则提到，要么在 `nightlyOnly` 里写原因——照搬 `e2e/coverage.json` 的“没测也要写原因”原则，防止新套件永远只能夜间跑。
- 每条 glob 必须至少命中一个被 git 跟踪的文件；规则死掉时 `pnpm test` 报错。
- 没有命中的改动走 `fallback`：跑 smoke，打印 `FALLBACK`，CI 摘要里也列出来。第一阶段**不因兜底失败**，先让缺口可见；稳定后再决定是否收紧。

实施后是 44 条规则（composer、侧栏/图层树、各类型编辑区、server、core、export、import、sandbox、i18n、示例项目、脚本与 workflow 等），68 个套件由规则命中，`baseline` / `delegate` / `perf` 三个只在夜间跑；`scripts/check-impact.mjs` 保证没有孤儿套件和死 glob。

### 6.2 一个入口：`pnpm verify`

| 命令 | 作用 |
|---|---|
| `pnpm verify --changed` | 解析改动（工作区 + 已暂存 + 相对 `--base`），打印计划，跑 `pnpm test` / typecheck / knip / depcheck / architecture，再跑命中的 e2e 套件；最后指出基线影响（债务用 `baseline-debt`） |
| `pnpm verify --changed --dry-run`（或 `--plan`） | 只打印计划：每个文件命中哪条规则、兜底、套件、基线影响、预算 |
| `pnpm verify --changed --json` | 同一份计划输出为 JSON，给脚本用 |
| `pnpm verify --changed --list-suites` | 只输出一行套件名（包含 smoke 的并集） |
| `pnpm verify --changed --no-e2e` | 只跑静态/单元检查 |
| `pnpm verify --all` | 所有套件，但 `delegate`（真实 claude）除外 |
| `pnpm verify attach chat_panel` / `--suites attach,chat_panel` | 显式套件，不与 smoke 合并 |
| `pnpm verify --changed --base origin/main` | 指定比较基准 |
| `pnpm verify baseline-debt` | 列出上次录制以来触及 `baseline: true` 路径的提交，按区域汇总；**不录制**（阶段 3） |

实现要点：

- 与 CI 共用同一段解析逻辑（`scripts/verify-lib.mjs`；`e2e/run.py` 不需要知道 git）。
- 套件并集由脚本输出（`SMOKE ∪ impact`），不改 `run.py` 的 `picked = args or SMOKE` 语义。
- `--files` 用来在没有 git diff 的场景测试解析（`scripts/verify.test.mjs` 用它覆盖真实案例）。
- 预算超出只打警告并退出 0，不截断套件。
- 不新增依赖：glob 匹配自己写一个支持 `*` / `**` 的小函数。
- 失败即非零退出；兜底/未映射只打印，不让无关改动变红。
- 不碰 `projects/`；`run.py` 已有的“示例项目脏了不跑”保护继续生效。并行线程用 `DC_E2E_OFFSET`。

### 6.3 CI：PR 跑“smoke ∪ impact”，夜间继续全量（阶段 2，已接上）

- PR 的 e2e 作业先取到 base（`git fetch --depth=1 origin <base>`），`script/check/e2e --from-impact --base origin/<base>` 调 `pnpm verify --changed --json` 取套件（已含 smoke），原样打印计划；计划失败时退回 smoke 并只警告。
- 预算：`pnpm verify` 按 `WEIGHTS` 汇总，默认 900 秒 / 8 个 impact 套件；超出只警告、不截断、不失败。先观察两周，再考虑设为必过。
- 作业摘要打印 `--markdown` 计划：改动文件 → 规则 / 套件 / `FALLBACK` / 基线影响；让 reviewer 一眼看到有没有漏规则。
- 夜间与 tag 的全量、4 片、`baseline` 单独作业**不变**。PR 仍然不跑 `baseline`。
- 不在 CI 里解析 PR 描述来决定跑什么；PR 描述只记录人做的判断（见 §6.5）。
- `pnpm test` 里的 impact map 校验已实现：套件存在、每个套件有归宿或原因、glob 不落空、`nightlyOnly` 名字合法。

### 6.4 截图基线：只加“债务”，不恢复录制

用户当前明确暂停录制，本方案**不启动任何录制、不自动接受差异**：

- `baseline: true` 的规则只用来算债务。
- `pnpm verify baseline-debt` 从 `e2e-baselines` 分支最新提交的信息里取录制来源（提交说明里的 `from <sha>`），列出之后的提交；取不到来源时退化为按录制日期过滤。
- 债务按区域汇总（例如“界面/侧栏 12 个提交、composer 3 个”），作为一次“可视化批”的输入；录制仍然是人在巡逻 workflow 里手动勾选，录完债务清零。
- 现有的 `e2e-baseline` issue 与警告策略保持不变：比较警告、不失败、不拦发布。
- 不在每个 PR 上提示债务，避免变成噪音；只在 `verify` 输出和批量录制前看。

### 6.5 PR 模板：只放人该做的判断

在模板里增加一个简短的 `## Verification`（不作为门禁，不解析）：

```markdown
## Verification
- Commands: `pnpm verify --changed`（或 CI 实际跑的集合）
- E2E beyond smoke: <impact 选中的套件 / 无>
- Baseline: not affected | affected, deferred to the visual batch | reviewed screenshots attached
```

它回答的是脚本答不了的问题：截图对不对、UX 是否符合 `.design/ux-principles.md`、这次是否故意改变行为。CI 的强制来自“真的跑了”，不来自这段文字。

## 7. 哪些应该固化，哪些留给人

| 内容 | 现在 | 归宿 | 优先级 | 成本 |
|---|---|---|---|---|
| impact map 的合法性与新鲜度（套件存在、无死 glob、每个套件有归宿；已重命名的选择器不再被等待） | 无 | `scripts/check-impact.mjs`，接进 `pnpm test` | P0 | S |
| 改动 → 套件（本地与 CI 同一入口） | 人/AI 临场判断 | `e2e/impact.json` + `scripts/verify.mjs` + `pnpm verify` | P0 | M |
| PR 的 e2e 集合从 diff 推导 | 固定 smoke | `.github/workflows/e2e.yml` 调 `verify --list-suites`，带预算 | P0 | S（依赖上两项） |
| 截图基线债务清单 | 无 | `pnpm verify baseline-debt` | P1 | S |
| 配置契约：无文件时环境优先级、AI 保存只替换 `ai` 段 | 无 | server 单元测试（#680/#683 的回归） | P1 | S |
| e2e helper 的签名/调用一致性 | 无 | Python AST 检查，接进 `pnpm test`（#625/#629） | P1 | S |
| 套件权重与耗时 | 人工重测 | 至少校验“每个套件都有权重”；耗时仍人工 | P1 | S |
| 跨类型矩阵 ↔ 套件 ↔ 文档套件表 | 已自动 | 保持 `scripts/check-coverage.mjs` | 已有 | — |
| 重复 CSS 选择器 | 人工盘点（#622） | 可选脚本，先警告不失败 | P2 | M |
| coverage ratchet | 无 | 暂缓；现有“每个 ✓ 必须有归宿”已覆盖主要风险 | 不做（本阶段） | — |
| 画面是否可接受、截图差异是不是有意 | 人 | 永远保留在人；`baseline` 警告 + 手动录制 | 不固化 | — |
| 新功能是否需要矩阵行 / 新套件 | 人/AI 讨论 | issue first + 覆盖矩阵；AI 提议，人决定 | 不固化 | — |
| 测试层级与边界用例选择 | AI/人 | 保留判断；impact map 只保证“该跑的跑了” | 不固化 | — |
| 真实 Office 渲染、真实 Claude、跨平台字体 | 人/单独评测 | 保留为已知未验证项；不假装自动 | 不固化 | — |
| UX 12 条与 PR 叙事 | 人 | 人评审 | 不固化 | — |

一条原则：**只有“能稳定判定真/假”的规则才进脚本或 CI；需要品味、意图或外部环境的判断，明确留给人，并让缺口可见（issue、债务清单），而不是伪装成门禁。**

## 8. 落地阶段

### 阶段 0（本文）

- 只出 issue 与这份说明；不改代码、不改 CI、不录基线。
- 需要拍板：命名、PR 预算、是否先报告后强制、map 的位置与字段。

### 阶段 1（MVP，已实施）

- `e2e/impact.json`：44 条规则覆盖 68 个套件，`baseline`、`delegate`、`perf` 三个只在夜间跑并写明原因；兜底跑完整 smoke。
- `scripts/verify.mjs` + `scripts/verify-lib.mjs`：`--changed`（默认）、`--dry-run`/`--plan`、`--json`、`--list-suites`、`--markdown`、`--all`、`--suites`/显式套件名、`--base`、`--files`、`--no-core`、`--no-e2e`；打印每个文件的规则、每个套件的原因、兜底和预算。
- `scripts/check-impact.mjs` 接进 `pnpm test`，并钉住已重命名的选择器（旧选择器不得出现在套件里，新选择器要在套件和编辑器源码里都在）；`scripts/verify.test.mjs` 覆盖 RequestBar → attach/chat_panel、图层树 → delete/layers、文档 → docs、未知路径 → smoke、e2e 套件文件、显式列表和预算。
- 文档：`docs/{en,zh}/development.md` 增加 `pnpm verify` 一段；`.design/harness.md` 更新；`CLAUDE.md` 的 Build and test 段加一行。
- 验收（本地）：改 `RequestBar` 的计划里出现 `attach`；改图层树的计划里出现 `delete`；改文档出现 `docs`；未知路径落到 smoke 并标 `FALLBACK`；死 glob 让 `pnpm test` 失败。

### 阶段 2（PR/CI 接线，已实施）

- `script/check/changed` 调 `pnpm verify --changed`（`--dry-run` 用 `--json` 展示计划），不重复解析 diff。
- PR 作业跑 `smoke ∪ impact`，计划写进作业摘要；超预算只警告，不阻塞（`script/check/e2e --from-impact` 计划失败时退回 smoke）。
- PR 模板的 `## Verification` 段已加（命令、smoke 之外的套件、基线判断）；它只记录人的判断，不解析、不做硬门禁。
- 可选地由 CI 发一条摘要评论需要 `pull-requests: write`，是权限变更，单独决定，目前没做。

### 阶段 3（baseline-debt，已实施）

- `pnpm verify baseline-debt`：从 `e2e-baselines` 最新提交的说明里取录制来源（`from <sha>`），列出之后触及 `baseline: true` 路径的提交，按区域汇总；取不到来源时按录制日期过滤；只读，不录制。`--json` 给出机器可读的提交、区域和文件。
- `baselineDebt` 与 impact map 共用同一套规则，所以新增区域的 `baseline` 标记会自动进入债务清单。
- #680/#683 的配置契约测试；#625/#629 的 e2e helper AST 检查，作为独立的小改动。

### 阶段 4（可选）

- 重复 CSS 选择器检查；coverage ratchet；按区域的历史失败统计来校准规则（季度回看）。

## 9. 风险与对策

| 风险 | 后果 | 对策 |
|---|---|---|
| impact map 维护成本 | 新区域没人补规则，慢慢退化 | `pnpm test` 校验死规则/无归宿套件；`--explain` 与 CI 摘要暴露 `FALLBACK`；阶段 1 后统计兜底次数，必要时收紧 |
| 规则过宽 | PR e2e 变慢，最后被 `--skip` 绕过 | 预算 + 权重汇总；超预算明确写“留给夜间”；规则按子模块而非整个 `apps/editor` |
| 规则过窄 / 误判“这个套件测不到” | 给了虚假安全感 | map 是下限不是证明；夜间全量、覆盖矩阵、截图与人评审仍在；规则里写 `why`，review 时能质疑 |
| CI 时长上升 | PR 等待变长 | 预算上限、只加不减 smoke、权重来自真实测量；先报告两周再考虑设为必过 |
| PR 作者在同一次改动里删规则来绕过 | 检查变少 | map 变更按测试变更评审；规则要求 `why`；reviewer 看 CI 摘要的兜底与套件数；不设自动合并 |
| 并行线程改同一张表/同一个 workflow | rebase 冲突 | 表按路径排序、一条规则一块；实施 PR 尽量只碰 3 个文件并尽早合入；冲突取并集 |
| 套件本身不稳定 | 新加进 PR 的套件偶发红 | 不用自动重试掩盖；先修 flaky；预算里给余量；必要时短暂移出 PR 集合但保留夜间 |
| 基线债务越积越多 | 一次批录工作量过大 | 债务按区域汇总、定期小批；录制仍由人决定节奏；不自动接受差异 |
| “验证过了”变成形式 | 跑了一堆套件但没断言改动点 | 明确 map 只保证覆盖面；PR 的 `## Verification` 与截图仍要求人判断；覆盖矩阵回答“这个功能在哪些类型测过” |

## 10. 明确不做

- 不自动录制、不自动接受截图基线；本方案不恢复录制。
- 不在每个 PR 上跑全量 e2e，也不改变“e2e 不拦发布”的现有决定。
- 不解析 PR 描述作为硬门禁；CI 只跑它自己算出来的集合。
- 不做逐文件映射，也不从 import 图自动生成 map；按区域/子系统的 glob 是可维护的粒度。
- 不把“新功能要不要新套件/新矩阵行”自动化；这仍是 issue first + 人决定。
- 不替换人看截图、UX 评审、真实 Office/Claude 验证。
- 不在本提案里改 branch protection、required checks、skills、PR #471 或打包。
- 不新增外部服务、不引入 VModel；沿用 `.research/harness.md` §6 的“先做不依赖外部的部分”。

## 11. 与已有决定的关系

- `.research/harness.md` §6 把“对外的 `verify` 命令”列为暂不做；那指的是产品化/带编排的验证服务。本文的 `pnpm verify` 是**仓库内的改动解析入口**，只调用现有 `pnpm test`、静态检查和 `e2e/run.py`，不联网、不调模型。若担心重名，可以叫 `pnpm e2e --changed` + 一个 `pnpm check`，命名是待拍板项。
- `.design/harness.md` 是现行契约：全量 e2e 的节奏、基线警告策略、覆盖矩阵都保持不变。本方案只补“PR 跑哪些套件”和“基线债务可见”，实施时在同一个 PR 更新 harness.md。
- PR 模板现有的“前端改动带截图”要求不变；`## Verification` 是补充，不是替代。
- 用户暂停截图基线的决定被尊重：只加只读的债务报告，不触发录制。

## 12. 已拍板

1. 入口叫 `pnpm verify`；它是仓库内的改动解析入口，不是 `.research/harness.md` 里暂缓的对外 verify。
2. PR 预算先用 900 秒 / 8 个 impact 套件；超出只警告、不阻塞，先报告两周再考虑设为必过。
3. impact map 放在 `e2e/impact.json`，与 `e2e/coverage.json` 分开：一个回答“改动影响谁”，一个回答“功能在哪些类型测过”。
4. 没有规则的路径跑完整 smoke，并在输出里要求补规则或在 PR 里说明；第一阶段不因兜底失败。
5. 截图基线债只读（`pnpm verify baseline-debt`），录制仍由人手动触发，不自动录。
6. map 的改动暂不加 CODEOWNERS；按测试变更评审。

## 13. 还没定的

- 兜底什么时候从警告收紧为失败（看两周内的兜底次数）。
- 截图基线债务的批量处理时间（本方案只提供清单，不排期）。
- PR 模板是否加 `## Verification` 段；要不要由 CI 发一条摘要评论（需要 `pull-requests: write`）。
- 阶段 2 的 CI 接线已由 `script/check` 接上（见 §6.3）。
