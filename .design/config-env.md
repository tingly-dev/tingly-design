# 环境变量收敛：`DC_*` 盘点，以及 `DC_CONFIG` 能不能配一切

状态：**方案（未实施）**。本文只做审查和建议，不改代码、不改现有配置行为。

## 1. 要解决的问题

服务端、命令行、编辑器默认值和本机工具一共读了 20 多个 `DC_*` / `ANTHROPIC_*` 环境变量，另有十余个只在 e2e 里用的同名变量。它们散落在 `layout.ts`、`aiconfig.ts`、`serve.ts`、`cli.ts`、`log.ts`、`versions.ts`、`chrome.ts` 和 `packages/import` 里，文档只覆盖了其中一部分。结果是：

- **认知负担**：宿主和用户要先知道哪个变量在哪个文件、什么时候读、默认值是什么；同名变量有的在启动时读一次，有的每次请求都读。
- **重复与别名**：`DC_CLAUDE_COMMAND` / `DC_CLAUDE_BIN`、`DC_CLAUDE_API_KEY` / `DC_CLAUDE_AUTH_TOKEN`、`ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`；`DC_ROOT` / `DC_PROJECTS` / `DC_CONFIG` 三个路径各管一段。
- **文档漂移**：`DC_FAST_MODEL` 已随 #666 删除快速 AI，但 `projects/tingly-design-guide-doc/tabs/workflow.md` 和 `.design/tingly-box-integration.md` 还写着；`DC_EXAMPLES` / `DC_SAMPLES` 已删除，`scripts/bundle.mjs` 的注释还提到。
- **测试变量混入产品命名空间**：`DC_E2E_OFFSET`、`DC_URL`、`DC_MOCK_*`、`DC_SHOTS` 等只属于 e2e，却和服务端配置共用 `DC_` 前缀。

目标：把「宿主/进程必须注入的」压到最小，其余收进一个 `DC_CONFIG` 指向的 JSON 文件；旧环境变量继续接受并告警。

## 2. 现状盘点

「读取时机」决定一项能不能移进文件：模块加载时读的，必须在文件读完之后；每次请求/调用时读的，文件改了重启即可生效（本方案不要求热加载）。

### 2.1 服务端启动与路由

| 变量 | 读取位置 | 用途 | 默认 | 时机 | 每实例 | 敏感 | 文档 |
|---|---|---|---|---|---|---|---|
| `PORT` | `apps/server/src/index.ts:9`、`cli.ts:149,163`、`apps/editor/vite.config.ts:14` | 监听端口；`0` 交给系统选 | 8787（Vite 5173） | 启动 | 是 | 否 | README、embedding |
| `DC_HOST` | `index.ts:11`、`cli.ts:149,163` | 监听地址 | `127.0.0.1` | 启动 | 是 | 否 | README、embedding |
| `DC_BASE_PATH` | `layout.ts:50` | 挂载前缀，所有路由和资源在其下 | `''` | 模块加载 | 是 | 否（靠 CSP 兜底） | embedding |
| `DC_EXIT_WITH_STDIN` | `serve.ts:115` | stdin 关闭时退出，防止服务比宿主活得久 | 关 | 启动/信号 | 是 | 否 | embedding |
| `DC_FRAME_ANCESTORS` | `layout.ts:81` | CSP `frame-ancestors`，拒绝未点名的嵌入方 | 不发头 | 模块加载 | 是 | 否（安全策略） | embedding |
| `DC_LINKS` | `store/state.ts:48` | `0` 时禁止打开/新建项目文件夹以外的项目 | 开 | 模块加载 | 是 | 否 | embedding |

### 2.2 数据与路径

| 变量 | 读取位置 | 用途 | 默认 | 时机 | 每实例 | 敏感 |
|---|---|---|---|---|---|---|
| `DC_ROOT` | `layout.ts:24` | 仓库/打包根目录，Claude Code 在这里找 `.claude/skills` 和 `scripts/` | 仓库根或 bundle 目录 | 模块加载 | 每个安装 | 否 |
| `DC_PROJECTS` | `layout.ts:33`、`cli.ts:75`（`--projects` 写它）、`packages/import/src/cli.ts:449`、`scripts/dash-query.mjs` | 项目根 | 源码跑 `projects/`；bundle 跑 `~/.tingly-design/projects` | 模块加载 | 是 | 否（但是用户数据位置） |
| `DC_CONFIG` | `layout.ts:35` | AI 设置文件（含密钥）的路径 | 项目根旁 `.tingly-design/ai.json`；bundle 且无 `DC_PROJECTS` 时 `~/.tingly-design/ai.json` | 模块加载 | 是 | **是**（文件内 0600） |

### 2.3 编辑器默认值（经 `/api/health` 交给编辑器）

| 变量 | 读取位置 | 用途 | 默认 | 时机 | 每实例 | 敏感 |
|---|---|---|---|---|---|---|
| `DC_THEME` | `apps/server/src/app.ts:40`（`/api/health`）、编辑器 `theme.ts` | 人没有选过时的外观；预设名、内联 JSON 或 `.json` 路径 | `system` | 模块加载 | 是 | 否 |
| `DC_LANG` | `apps/server/src/i18n.ts:5`、`cli.ts:16`、`packages/import/src/cli.ts:20` | 没有 URL、没有人的选择、没有 `Accept-Language` 时的语言 | 英文/浏览器 | 模块加载 | 是 | 否 |

编辑器的优先级：启动时 URL > 人存的选择 > `DC_THEME`/`DC_LANG` > `system`/浏览器；之后以最近一次改动为准（`docs/en/theming.md:50`、`apps/editor/src/i18n.ts:39`）。

### 2.4 日志

| 变量 | 读取位置 | 用途 | 默认 | 时机 | 每进程 | 敏感 |
|---|---|---|---|---|---|---|
| `DC_LOG_LEVEL` | `log.ts:16`；`cli.ts:78` 给非 `serve/open` 命令设 `warn` | `error`/`warn`/`info`/`debug`/`silent` | `info` | 模块加载（阈值只取一次） | 是 | 否 |
| `DC_LOG_FORMAT` | `log.ts:21` | `json` 时一行一个对象 | 文本 | 模块加载 | 是 | 否 |

### 2.5 AI 连接

`aiconfig.ts` 的 `env()` 每次调用都读 `process.env`；保存的文件在模块加载时读一次并缓存，保存后替换缓存（`aiconfig.ts:27-39`）。手工改文件要重启才生效。

| 变量 | 读取位置 | 用途 | 敏感 | 现状文档 |
|---|---|---|---|---|
| `ANTHROPIC_BASE_URL` | `aiconfig.ts:15` | 宿主的模型网关 | 否 | README、embedding、ai-settings |
| `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` | `aiconfig.ts:16` | 网关密钥 | **是** | 同上 |
| `DC_CLAUDE_BASE_URL` | `aiconfig.ts:17` | 只给 Claude Code 的 endpoint | 否 | README、embedding |
| `DC_CLAUDE_API_KEY` / `DC_CLAUDE_AUTH_TOKEN` | `aiconfig.ts:18` | 该 endpoint 的密钥 | **是** | README、embedding |
| `DC_DELEGATE_MODEL` | `aiconfig.ts:19` | Claude Code 的模型名 | 否 | README、embedding |
| `DC_CLAUDE_COMMAND` / `DC_CLAUDE_BIN` | `aiconfig.ts:20` | `claude` 命令的路径或名字 | 否 | README、embedding |
| `DC_IMAGE_BASE_URL` | `aiconfig.ts:21` | OpenAI 风格生图地址 | 否 | README、embedding |
| `DC_IMAGE_API_KEY` | `aiconfig.ts:22` | 生图密钥 | **是** | README、embedding |
| `DC_IMAGE_MODEL` | `aiconfig.ts:23` | 生图模型 | 否 | README、embedding |
| `DC_IMAGE_ENABLED` | `aiconfig.ts:24` | `0/false/off/no` 全局关闭生图 | 否 | README、embedding |

优先级现状（`packages/core/src/aiConfig.ts`）：逐项是「环境 > 已保存 > 默认」，但有一个刻意的例外——**显式保存的 Claude Code 模式/地址压过环境**（`claudeMode`、`claudeMode === 'custom'` 时的 `claudeBaseUrl`；见 `resolveAi` 与 `.design/claude-endpoint.md`）。也就是说，宿主用环境变量强制 endpoint 时，如果人保存过另一条，环境变量会输。

### 2.6 本机工具

| 变量 | 读取位置 | 用途 | 默认 | 敏感 |
|---|---|---|---|---|
| `DC_CHROME` | `chrome.ts:12`、`packages/import/src/cli.ts:73` | Chrome/Edge 的可执行文件 | 各平台常见目录，再找 Playwright | 否 |
| `DC_CHROME_SANDBOX` | `chrome.ts:42` | `0` 时给 Chrome 加 `--no-sandbox`（root、受限 CI） | 按需 | 否 |
| `DC_FFMPEG` | `render.ts:25` | ffmpeg 可执行文件 | PATH 上的 `ffmpeg` | 否 |

### 2.7 版本保留（未写进公开文档）

| 变量 | 读取位置 | 默认 | 时机 |
|---|---|---|---|
| `DC_VERSIONS_EVERY_MS` | `versions.ts:38` | 300000 | 每次调用 |
| `DC_VERSIONS_DEBOUNCE_MS` | `versions.ts:39` | 1500 | 每次调用 |
| `DC_VERSIONS_KEEP` | `versions.ts:40` | 30 | 每次调用 |
| `DC_VERSIONS_DAYS` | `versions.ts:41` | 30 | 每次调用 |

只在 `.design/version-history.md:50` 提了一句，公开文档没有。

### 2.8 内部/派生变量（不是用户配置）

| 变量 | 位置 | 说明 |
|---|---|---|
| `DC_SERVER_URL` | `serve.ts:55` 写入；`scripts/image-gen.mjs:21`、`scripts/new-project.mjs:30` 读 | 服务端启动后写进环境，给 Claude Code 的子脚本用 |
| `DC_EDITOR_URL` | `serve.ts:62` | `pnpm dev` 下编辑器（Vite）的地址，默认 `http://localhost:5173/` |
| `DC_SERVER_PORT` | `apps/editor/vite.config.ts:5` | 开发时 Vite 代理到服务端的端口 |
| `DC_PROJECT_ARG` | `cli.ts:103`；`delegate.ts:412` 设为 `name` | 让委托启动的 Claude Code 按名字读项目参数 |
| `NODE_ENV` | `serve.ts:62`、`cli.ts:81`、`app.ts:425`、`packages/sandbox/build.mjs:23` | 标准 |

### 2.9 测试与工具变量（不属于产品配置）

| 变量 | 位置 | 用途 |
|---|---|---|
| `DC_E2E_OFFSET` | `e2e/run.py:30`、各套件 | 并行 lane 的端口偏移 |
| `DC_URL`、`DC_API` | 多数 e2e 套件 | 被测编辑器 / API 地址 |
| `DC_MOCK_URL`、`DC_MOCK_IMAGES_URL`、`DC_MOCK_LOG` | `e2e/run.py:153`、`image_gen.py` | 模拟模型 / 生图服务 |
| `DC_SHOTS` | `e2e/common.py:54` 等 | 截图输出目录 |
| `DC_BASELINES`、`DC_RECORD` | `e2e/baseline.py:22,50` | 截图基线的比较/录制 |
| `DC_ONLY` | `e2e/dialogs.py:86` | 只跑某个对话框 |
| `DC_PROJECT`、`DC_PERF_PROJECTS` | `e2e/image_gen.py:15`、`scripts/make-perf-projects.mjs:24` | 指定测试项目 / 性能项目目录 |
| `DC_PPTX_CLI_ROOT` | `e2e/pptx.py:25` | PPTX 测试用命令行根目录 |
| `DC_LANG`、`DC_DEBUG`、`DC_CHROME`、`DC_PROJECTS` | `packages/import/src/cli.ts` | 导入工具（不随 bundle 发布）自己的输入 |

### 2.10 已失效或只在文档里

- `DC_FAST_MODEL`：代码已不读（#666 删除快速 AI）；`projects/tingly-design-guide-doc/tabs/workflow.md:34`、`.design/tingly-box-integration.md:27,133` 仍提到。
- `DC_EXAMPLES`、`DC_SAMPLES`：代码已删除；`scripts/bundle.mjs:13` 的注释仍提到 `DC_EXAMPLES`，`.design/packaging-examples.md` 记录它们被移除。
- `DC_DELEGATE`：不是变量；`e2e/ds_ask.py:29` 只是把以 `DC_DELEGATE` 开头的键从子进程环境里剔掉。

## 3. 分类

### 3.1 必须留在环境（硬约束）

只有两项是「文件里写不了」的：

- **`DC_CONFIG`**：它自己就是「配置文件在哪」，不能由文件回答。
- **`DC_ROOT`**：它定位 bundle/仓库根，而配置文件的位置又依赖它（未知 bundle 布局时）。

### 3.2 建议留在环境（启动/进程契约或多实例差异）

这些理论上能写进文件，但不该：它们描述的是**这一次启动**，不同实例可能不同，或者宿主必须在启动时就知道。

- `PORT`（尤其 `0`：宿主从 ready line 读实际端口）、`DC_HOST`
- `DC_BASE_PATH`（挂载前缀，ready line 和所有路由都用它）
- `DC_PROJECTS`（数据根；默认 `DC_CONFIG` 路径由它推出，见 §4）
- `DC_EXIT_WITH_STDIN`（宿主生命周期契约）
- 部署注入的密钥：`ANTHROPIC_*`、`DC_CLAUDE_API_KEY` / `DC_CLAUDE_AUTH_TOKEN`、`DC_IMAGE_API_KEY`（环境优先，文件也允许）
- 标准变量：`NODE_ENV`、`PATH`、`HOME`、代理、`PLAYWRIGHT_BROWSERS_PATH`

### 3.3 可移入配置文件（env 继续接受）

- 编辑器默认：`DC_THEME`、`DC_LANG`
- 服务行为：`DC_LINKS`、`DC_FRAME_ANCESTORS`、`DC_LOG_LEVEL`、`DC_LOG_FORMAT`
- AI：`ANTHROPIC_*`、`DC_CLAUDE_*`、`DC_DELEGATE_MODEL`、`DC_IMAGE_*`（密钥也可在文件里）
- 本机工具：`DC_CHROME`、`DC_CHROME_SANDBOX`、`DC_FFMPEG`
- 版本保留：`DC_VERSIONS_*`

### 3.4 应删除或合并

| 项 | 建议 |
|---|---|
| `DC_CLAUDE_BIN` | 与 `DC_CLAUDE_COMMAND` 合并；先接受并告警，下个版本删 |
| `DC_CLAUDE_AUTH_TOKEN` | 与 `DC_CLAUDE_API_KEY` 合并；同上 |
| `DC_FAST_MODEL` | 删除文档/示例里的残留（代码已不读） |
| `DC_EXAMPLES` / `DC_SAMPLES` | 删除 `bundle.mjs` 注释里的残留（代码已删） |
| `DC_DEBUG`（导入工具） | 改名为 `DC_IMPORT_DEBUG` 或保持未文档化；导入工具不随 bundle 发布 |
| 测试用 `DC_*` | 不改行为，但明确标成测试专用；能改名时收进 `DC_E2E_*` 命名空间，避免和产品配置混在一起 |
| `DC_ROOT`、`DC_SERVER_URL`、`DC_EDITOR_URL`、`DC_SERVER_PORT`、`DC_PROJECT_ARG` | 保留为内部变量，写进文档的「内部」一栏，不当作配置项 |

## 4. 核心问题：`DC_CONFIG` 单独够不够？

### 4.1 结论

**不够单独配一切，但足够承载「所有偏好和连接」。** 一个文件可以放主题、语言、日志、AI、本机工具、版本保留、链接开关、frame-ancestors；它不能放：

1. 它自己的路径（`DC_CONFIG`）；
2. bundle 根（`DC_ROOT`）；
3. 每次启动可能不同的端口/监听地址/挂载前缀（`PORT`、`DC_HOST`、`DC_BASE_PATH`）；
4. 进程生命周期（`DC_EXIT_WITH_STDIN`）；
5. 数据根 `DC_PROJECTS`——因为默认配置文件路径是从它推出来的，让文件再反过来决定它就成了循环依赖；
6. 部署时注入的密钥（可以在文件里，但环境必须继续可用）。

所以推荐的说法不是「只靠 `DC_CONFIG`」，而是「**一个配置文件放所有设置，环境只留启动契约和密钥注入**」。用户/宿主从 20 多个变量降到 6–9 个。

### 4.2 优先级

建议统一为：

```
命令行参数 > 环境变量 > DC_CONFIG 文件 > 代码默认值
```

现状有一处例外（§2.5）：显式保存的 Claude Code 模式/地址压过环境。这个例外要不要保留，是本次要拍的板：

- **保留**：尊重「人明确选过」，和 `claude-endpoint.md` 一致；但宿主无法用环境变量强制 endpoint，且配置文件如果由宿主管理，价值和人的选择混在一起。
- **改成环境优先**：宿主可强制，规则统一；但这是行为变化，人和文档都要跟着改。

建议：**第一期保持现状不动**，把配置文件先当作「默认值 + 人的保存值」，在实现前单独确认这一条。

### 4.3 多实例 / 多宿主

- **偏好可以共用一个文件**（主题、语言、AI、日志、版本保留），前提是这些实例确实想共享。
- **每实例不同的值不能共用**：端口、监听地址、挂载前缀、数据根、stdin 退出。这些留在环境（或命令行参数）。
- 一个宿主跑多个实例时，给每个实例一个 `DC_CONFIG` 最清楚；共用一个文件时，实例差异只走环境。

### 4.4 密钥：文件还是环境

| | 环境变量 | 文件 |
|---|---|---|
| 可见性 | 同用户可读 `/proc/<pid>/environ`；会被子进程继承 | 0600，仅所有者；不自动传给子进程 |
| 容器/CI | 标准做法 | 需要挂载可写卷 |
| 只读挂载 | 可用 | 不能保存，只能读 |
| 现状 | 已在用 | `ai.json` 已 0600、临时文件 + rename 写入 |

建议：

- 文件默认 **0600**，和现在的 `ai.json` 一样；不把密钥写进日志。
- 宿主注入密钥继续走环境，环境优先；文件里的密钥用于「人自己填」和「单机安装」。
- 宿主如果把 `DC_CONFIG` 挂成只读，密钥必须走环境；服务端启动时检测到不能写，应在设置对话框里明确说「配置由宿主只读管理」，而不是静默失败。
- 是否把密钥拆到单独文件（配置可分享、密钥不可分享）留到需要时再做；本期不拆，避免两个路径。

### 4.5 首启、无文件与生成策略

- 没有文件：全部用默认值，**启动不创建文件**（只读挂载、升级、容器都不该被写）。
- 第一次在设置对话框保存时创建文件（连同父目录），权限 0600；写入用临时文件 + rename。
- 文件存在但 JSON 读不了：记一条 warn，按默认值继续，**不覆盖**；下次保存前先备份或明确报错，不能静默丢配置。
- 手工改文件不热加载；重启生效。设置对话框保存的 AI 值按现有路径立即生效（`aiconfig.ts` 的缓存替换）。

### 4.6 现有格式与迁移

现有 `DC_CONFIG` 文件是扁平的 `AiSaved`（`claudeMode`、`claudeBaseUrl`、…），更早的版本是共用连接（`baseUrl`、`apiKey`、`claudeRoute`，由 `migrateSaved` 读成卡片）。方案：

- 新文件加 `version` 和分区（§5.1）。
- 读到**没有 `version` 的扁平文件**：把整个对象当作 `ai` 分区（现有 `migrateSaved` 继续处理旧形状）；其它分区取默认。
- 读到**有 `version` 的新文件**：按分区读；未知分区保留不丢（设置对话框只写 `ai` 分区，其它分区原样保留）。
- 保存时写新形状。因为项目还没有正式发布（`.design/release.md`），不需要保证「旧二进制读新文件」；但仍加 `version`，未来发布后可以拒绝写不认识的大版本。
- e2e 现在把 `DC_CONFIG` 指向临时文件（`e2e/run.py:125,154`），临时文件可能是空的或扁平的；迁移逻辑必须接受这两种。

## 5. 推荐方案

### 5.1 文件形状（提案，未实现）

```jsonc
{
  "version": 1,
  "editor": { "theme": "light", "lang": "zh" },
  "server": {
    "links": true,
    "frameAncestors": "'self' https://box.example"
    // 可选：basePath/host/port/exitWithStdin。设了也只是默认，环境/命令行优先。
  },
  "log": { "level": "info", "format": "text" },
  "tools": { "chrome": "/path/to/chrome", "chromeSandbox": true, "ffmpeg": "ffmpeg" },
  "versions": { "everyMs": 300000, "debounceMs": 1500, "keep": 30, "days": 30 },
  "ai": {
    // 就是今天的 AiSaved，原样搬进来
    "claudeMode": "box",
    "claudeBoxKey": "…",
    "claudeBoxModel": "cc",
    "claudeProfile": "",
    "imageBaseUrl": "…",
    "imageKey": "…",
    "imageModel": "…",
    "imageEnabled": true,
    "claudeCommand": "…"
  }
}
```

`server.port` / `server.host` / `server.basePath` / `server.exitWithStdin` 可以写，但只作为默认值；环境变量和命令行参数始终优先。这样单机用户也能只靠文件，宿主仍能按实例覆盖。

**为什么不是两个文件**（宿主配置 + 用户设置）：两个文件把「配置在哪」变成两个问题，且现有 `DC_CONFIG` 已经是一个可写、0600、含密钥的文件；拆分的唯一强理由是「宿主只读挂载 + 人还要保存密钥」，这个场景可以先靠「只读时密钥走环境」覆盖，留到真有需求再拆。

### 5.2 最小环境变量集

**用户/宿主需要知道的：**

1. `DC_CONFIG` — 配置文件路径（必须）
2. `DC_PROJECTS` — 数据根（必须；也是默认配置路径的来源）
3. `PORT` — 端口，`0` 表示系统分配（宿主契约）
4. `DC_HOST` — 监听地址（宿主契约）
5. `DC_BASE_PATH` — 挂载前缀（宿主契约）
6. `DC_EXIT_WITH_STDIN` — 生命周期（宿主契约）
7. 密钥：`ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY`、`DC_CLAUDE_*_KEY/TOKEN`、`DC_IMAGE_API_KEY`（部署注入时；可被文件覆盖，环境优先）
8. `DC_ROOT` — 只在非常规 bundle 布局时需要（内部）

其余（`DC_THEME`、`DC_LANG`、`DC_LINKS`、`DC_FRAME_ANCESTORS`、`DC_LOG_*`、AI 的非密钥项、`DC_CHROME*`、`DC_FFMPEG`、`DC_VERSIONS_*`）写进文件；环境变量继续接受，启动时记一条「已弃用，请改用 DC_CONFIG 的 X」的 warn。

### 5.3 兼容与弃用

- 旧环境变量**不删除**，至少保留两个发布周期；能合并的别名先告警再删。
- 配置文件的读写集中到一个新模块（例如 `apps/server/src/config.ts`），在 `layout.ts` 之后、`log.ts` 之前加载；`cli.ts` 已经在导入 `layout` 之前处理 `--projects`（`cli.ts:75,86`），顺序天然成立。
- 设置对话框只写 `ai` 分区，其它分区保留（现在的 `persist` 只写 `AiSaved`，实现时要改成合并）。
- 文档只保留最小集 + 一句「其余见 DC_CONFIG」；embedding 的宿主表缩到启动契约。

### 5.4 分期

- **第 0 期（本文）**：盘点、方案、issue；不改代码。
- **第 1 期**：新增配置读取模块和新形状；`ai` 分区 + 扁平文件迁移；行为不变；e2e 补一个「旧扁平文件被读成 ai」的用例。
- **第 2 期**：把主题、语言、日志、链接、frame-ancestors、工具、版本保留搬进文件；环境变量保留并告警。
- **第 3 期**：文档（README、embedding、theming、cli、development，中英）；删别名和残留。
- **第 4 期（按需）**：只读配置的分密钥方案；配置热加载。

## 6. 风险与成本

- **宿主契约**：Tingly Box 现在只设环境变量；必须保证所有旧变量继续工作，否则嵌入方升级会坏。这是本期最大的兼容成本。
- **文档**：`README.md` / `README.zh-CN.md`、`docs/{en,zh}/embedding.md`、`theming.md`、`cli.md`、`development.md`，以及 `.design/ai-settings.md`、`project-folders.md`、`embedding-platform.md`、`server-log.md`、`version-history.md`、`cli.md` 都要跟着改；`CLAUDE.md` 里的环境变量描述也要核对。
- **e2e**：`DC_CONFIG` 临时文件、`DC_*` 测试变量、`e2e/embed.py` 的启动契约都要保持；新增迁移用例。
- **只读/容器**：启动不能写文件；配置不可写时设置对话框要能说清楚。
- **顺序**：`log.ts` 的阈值在模块加载时取，配置必须在它之前读；`DC_THEME` 支持 `.json` 路径，读文件是异步的，现有 `app.ts` 已经是顶层 `await`，可以沿用。
- **安全**：配置含密钥时权限 0600；拒绝把密钥写进日志；不把整份配置传给 Claude Code 子进程。
- **行为变化**：如果最终决定「环境优先」覆盖掉 Claude Code 模式例外，需要单独评审并同步 `claude-endpoint.md`。

## 7. 明确不做

- 不做 `.env` 加载器，不引入 TOML/YAML；只用 JSON。
- 不把配置放到项目文件夹里（它是机器/宿主级，不是作品的一部分）。
- 不做多文件合并、配置继承或 profile。
- 本期不做配置热加载。
- 不删除任何旧环境变量（先告警）。
- 不动 skills、PR #471、打包线程的改动。

## 8. 本次审查怎么做的

- 用 `grep` 扫 `apps/ packages/ scripts/ e2e/` 里的 `process.env.*` 与 `DC_`，再逐个读 `layout.ts`、`aiconfig.ts`、`serve.ts`、`cli.ts`、`index.ts`、`log.ts`、`versions.ts`、`chrome.ts`、`render.ts`、`store/state.ts`、`packages/core/src/aiConfig.ts`、`packages/import/src/cli.ts`。
- 对照 `docs/{en,zh}/embedding.md`、`README.md`、`docs/en/theming.md`、`.design/ai-settings.md`、`.design/version-history.md`、`.design/project-folders.md`、`.design/embedding-platform.md`、`e2e/run.py`。
- 未核对：Tingly Box 仓库里实际设置了哪些变量（按本仓库的契约推断）；生产部署的容器清单。
