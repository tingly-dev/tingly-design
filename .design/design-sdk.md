# Tingly Design SDK：宿主与独立后端的总体契约
状态：**Go 已支持六类工程的受管新建、读写、回收恢复、资源与外部同步**。见[套件架构](./suite-architecture.md)、[主包分发](./sdk-package.md)、[React 接入](./react-sdk.md)与[独立宿主](../examples/sdk-host/README.md)。下文区分源码能力与验收要求，不表示已对外发布。

## 1. 宿主拿到什么

宿主画内容页、导航、登录与项目选择，决定 API 和静态资源部署位置。选定项目即可挂载，不要求先跑 Portal、写 `?p=`、启动 Design 的 Node 服务或模拟 iframe 消息。默认打开工作面，不让使用者选择后端或技术模式。官方 SPA 自己就是另一个宿主。

| 主包入口 | 对外职责 | 内部边界 |
|---|---|---|
| `tingly-design/contract` | 共享 DTO、能力判断、路径与传输契约 | 从 core 挑选；不加载 React、DOM、Node 或服务器 |
| `tingly-design/client` | 公开薄工厂 `createDesignClient({baseUrl, token?})`，内部调用 `createApi(transport, server)` | 复用 `@dc/api-client` 和契约；无编辑器状态，导入不读页面地址 |
| `tingly-design/kinds` | 项目类型顺序、名称、简介、色调与图标 | 与独立门户共用，只有 React peer，不需要会话或 DOM |
| `tingly-design/react` | 具名 `DesignProvider`、`DesignEditor` | 入口 `apps/editor/src/sdk/index.ts`；复用客户端、编辑器和 kind loaders，不启动 SPA 或门户 |
| `tingly-design/styles.css`、`tingly-design/sandbox/*` | 样式引入一次，复制完整 sandbox 目录 | React 与 ReactDOM 19 由宿主提供；同页嵌入，SDK 样式仅作用于编辑器和专属浮层，宿主全局规则仍可能影响编辑器 |

可选 `/core` 只在有独立消费者时暴露所需纯函数。不把私有 `@dc/*` 变成安装步骤，不把 store、Hono、CLI 或整套内部 API 变成稳定公共面。[bundle 脚本](../scripts/bundle.mjs)目前构造 CLI/服务与静态目录；[发布流程](../.github/workflows/release.yml)有同一主包的 scoped 和 unscoped 名称。SDK 以 `tingly-design` 为消费名，不新增独立发布物，也不在此改变现有发布通道。

**调用关系**：`DesignProvider` 接收稳定的 `client`、可选 `assetBase`（包含 sandbox 目录的根）、`onNavigate` 与 `features`；`DesignEditor` 接收 `project`，即项目键而非路径或标题。连接和可选凭据只在客户端配置一次。宿主负责路由，不依赖门户、全局身份或 iframe 消息。

## 2. 先约定线上的最小行为

`baseUrl` 是部署根，可含前缀，**不含 `/api`**。例如 `https://example.org/apps/design/` 归一化后请求 `https://example.org/apps/design/api/health`。直接加载的文件 URL、SSE 与请求走同一部署前缀；静态资源根独立，不能用宿主页路由或打包后的模块路径猜测。跨源部署由宿主配置允许的来源、请求头和资源策略，不靠关闭 sandbox 隔离解决。 推荐同源代理；sandbox 的字体与 fetch 策略仍可能需要在资源根代理 API。详见[实际 HTTP 子集](../docs/integration/backend-contract.md)。

| 级别 | 最少行为与验收 |
|---|---|
| 读（必选） | `GET /api/health` 和 `GET /api/projects/:p/files`，后者返回 `{files: Record<string, FileState>}`。只有这两个 API 也能显示无外部资源的已有 Canvas；不需要建项目、列目录、resolve、journal、会话或 SSE。静态 runtime 另计。 |
| 写（`write`） | `PUT /api/projects/:p/file?path=…` 带 `content`、`baseVersion`、`actor`。版本按不透明值比较，空基线表示预期文件不存在；相同内容保持版本，Node 还报 `unchanged`。过期回 409 `{error:'conflict', current: FileState 或 null}`，不得覆盖；重开读取持久化内容。删除、批量操作不能由一次改字成功推断。 |
| 资源与通知（`assets`、`events`） | 分开声明。验证真实文件字节、路径限制；事件验证 SSE 首帧、写入后的 `file`、关闭订阅与重连。未启用时不请求对应服务，不把断流显示成保存成功或失败。 |
| 扩展（`agent`、`git`、`export`、`history`） | 分别约束委托、仓库、服务端导出、历史行为。未提供就不暴露依赖它的操作，不妨碍独立的浏览器功能。细分路由和测试夹具由 HTTP 契约统一维护。 |

字段 `health.backendCapabilities` **可选**。整项目复制是显式授权的例外：能力表存在时只认表内 `duplicateProject` 与 `write` 同为 true；整表缺失时才读顶层 `health.duplicateProject === true`，不破坏旧 Node 的链接和导入。详见[复制契约](../docs/integration/backend-contract.md#independent-managed-copies)。缺字段时沿用旧端行为与既有健康事实；返回对象时仅显式 `true` 开启该项，`{}` 即只读，未知项忽略。探测失败不是旧端成功响应。宿主限制只能收窄能力，最终授权由后端执行。它不是 [protocol 2](./embedding-platform.md) 的 `hello` / `ready.capabilities`，也不改变 `Health.protocol`。最小端要显式返回对象。组件宿主按能力跳过可选请求；旧客户端的兼容要求见 HTTP 子集。

**身份**：宿主负责登录、续期和项目授权。无 token 不加头，有则 API 请求用 Bearer；401 交回宿主，不降级为匿名重试。现有 [Node 可选 token](./api-token.md) 是部署级凭据；EventSource 兼容 `?token=`，GET raw/entry 豁免。不能据此宣称资源私有。敏感部署需在代理或服务端保护直连资源和事件流；避免长期凭据进入 URL、日志、错误和页面存储。不得向静态资源域发送 API token。

## 3. 活动实例与故障边界（验收要求）

现有入口会清理订阅和会话，health 失败可重试。卸载不撤回已发出的写入；宿主应等待保存，再切换项目。以下要求不等于已有自动排空队列或通用渲染错误边界。

- 同一页面只允许一个活动编辑器。重复挂载明确报错，不替换先前实例；开发模式的挂载、清理、重挂必须可重复。Provider 的导入和渲染本身不应抢占实例。
- 切换项目或身份前处理待保存队列：等待保存或明确报告未保存并让宿主决定离开，不能以卸载当作保存。每次打开绑定项目、连接和本次加载标识；撤销、选择、事件、迟到的加载与写回结果都不跨实例。显式关闭事件流，清理定时器、监听器、快捷键、浮层、主题与挂载点；不只清空 React 树。
- 项目加载、网络和保存错误沿异步路径交付；渲染异常由编辑器局部错误边界隔离。宿主内容页仍可用，可重试或换项目。保留阶段、项目、状态和稳定错误码，不带密钥；409 交重放流程，不以重挂丢掉本地编辑。就绪以当前项目实际可用为准，不以 health 成功为准。

## 4. 第二个实现不是代理

[Go 模块](../go/README.md)以 `design.NewHandler(Options)` 返回标准 HTTP Handler，供[独立宿主](../examples/go-host/)和 `cmd/td-server` 共用。根包不依赖路由框架，也不读环境或监听端口。宿主将完整路径交给 Handler，只在内部剥一次 `BasePath`；鉴权中间件包住整个挂载点，覆盖 SSE 和 raw。每个实例独立持有项目根、会话和执行并发预算，宿主调用 `Close` 停止流并释放目录。

六类工程按 core `INDEX_PRIORITY` 的首个普通索引文件识别，快照只暴露该类允许的文本和受支持的嵌入，不把 Node 的全局路径并集开放给每个项目。目录生命周期锁先于会话锁；事件流登记后即释放目录和读锁，避免长连接阻塞项目移除。`dropSession` 在独占锁下断开旧订阅，防止同名项目继承旧会话。

Handler 负责 HTTP、路径约束、版本比较、原子写、资源和事件。[Goja](../go/card.go) 只在列项目时执行嵌入的可信 `card.js`，从 Canvas 索引或 Motion 索引与场景起始标签计算摘要，不参与保存；每次新建 VM，限制并发、栈和时间，不执行项目脚本。验证 Goja 要实际请求列表，不能只测 PUT。开启 token 后 Go 不声明浏览器直读 assets，私有资源由宿主代理授权。无需 Node 或 Hono，浏览器 sandbox 仍负责绘制。

Go 的健康声明与[操作矩阵](../docs/integration/backend-contract.md)对应。`projects` 只负责发现；空白创建、改标题、回收、列出回收站与恢复逐项声明，不开放永久删除。`entries`、`assetList`、`upload`、`keepUpload` 互不推导，变更还要有 `write`。带凭据时 `assets` 为假，客户端仍可用 Bearer 读取条目。`journal` 不授予版本恢复能力。

用同一组 HTTP 样例约束实现，而不是把 TypeScript 接口逐个翻译成 Go 接口或引入通用插件框架。Node 保持完整参考实现和官方 CLI；Go 不自带 AI：宿主可通过 `Options.Agent` 接入执行后台，编排与 Node 同格式（[go-agent.md](./go-agent.md)）；Git 同样由宿主经 `Options.Git` 提供运行器，Go 负责范围与协议（[go-git.md](./go-git.md)）；不要求 Go 支持 Chrome/ffmpeg 或 MCP。不设计登录系统、多租户协作、同时多编辑器或另一套文件格式。

### Go 运行 core 自身的纯函数（core.js）与看板查询

Go 要与 Node 一致的规则（SQL 是否只读、`{{filter}}` 怎样绑定、路径是否在 `data/` 下）不逐行翻译成 Go，而是由 `go/script/core.mjs` 用 esbuild 把 `go/script/core-entry.ts` 引用的 core 函数打成 `go/core.js`，嵌入后在 Goja 里执行（`runCore`：输入只作 JSON 解析、不编译，限时，VM 池复用，出错的 VM 丢弃）。手写的 `card.js` 是更早的做法，规则少时保留。`--check` 比对生成物，同一脚本还用 Node 的 `connectors.ts` 跑一组样例写出 `go/testdata/query.json`，Go 测试逐条比对答案与报错原文，所以两端由同一份用例约束。Go 只做 I/O：打开数据库、执行、按列序拼行、8 MB 与 200 000 行上限。

看板实时查询（`POST P/query`、`GET /api/connectors`）是 `query` 能力：Go 用 `mattn/go-sqlite3` 以 `mode=ro` 打开 `data/` 下的数据库，路径经与其它读取相同的 `checkPath`（不跟随链接、不进隐藏目录或嵌套工程）。该驱动需要 cgo；Go 在启动时试开内存库，打不开（`CGO_ENABLED=0` 的构建）就不声明 `query`，编辑器回到“这里不能实时查询”。选它而不是纯 Go 的 modernc 驱动，是因为主要宿主 Tingly Box 已链接同一版本，不再增加依赖。运行报告（`writeRuns`）仍是 Node 独有。

同一做法补齐了版本历史（`history`）、设计系统安装（`designSystems`）、起始模板（`templates`）、Convert to Motion（`convertMotion`）、Claude Design 包（`claudeDesign`）和整个项目 ZIP（`archiveFull`）；每项一个能力键，编辑器按能力显示，不再看 `legacyBackend()`。关联页面（`linkedPages`）由宿主提供渲染器（`Options.Pages`），协议仍在 Go 内，见 [go-linked-pages.md](./go-linked-pages.md)；没有渲染器时不声明。

### Go 的外部同步与变更日志

只监测有 SSE 订阅的项目。相较监测整个根目录或引入平台文件通知库，共享 400 ms 定时器复用 `files` 的边界与内容版本，代价是每轮读取受管文本、短时多次变更可能合并。首订阅在 hello 前建基线；每轮按 lifecycle → session 加锁，核对会话及目录身份，不跨轮保留目录句柄。服务写入在同一临界区更新基线，避免回声。最后退订停止；断开期间没有补录，重连重读文件。资源与普通条目不在此轮询内。

`GET journal` 是按时间从旧到新的变更元数据，不是版本历史。Go 单写者在 `.history/go-journal.json` 原子替换最近 100 条（上限 1 MiB），复用本地历史的 git 与打包排除规则，不截断 Node 的 `.journal.jsonl`。只存标识、时间、来源、相对路径、项目可见摘要与可选版本；不存请求、提示词、正文或客户端标识。日志写失败不撤回文件，只发文件事件；服务写响应标记 `journalSaved:false`。无跨进程锁和回放。

## 5. 合入与联合验收

[离线验收脚本](../scripts/check-sdk.mjs)负责主包安装检查，[HTTP 探针](../script/backend-contract.py)验证跨端行为，独立宿主页验证实际消费。下列清单用于回归与验收，不是全部通过的声明；HTTP 409 测试不等于 UI 自动重放测试。

1. **契约**：对可指定部署根的真实服务跑最小读；只在显式隔离项目上做写测试。验证前缀、旧端缺字段、空对象、选择性开启、凭据缺失/错误、过期版本及文件已消失的冲突。区分未声明、未测与通过。
2. **Go**：停止依赖 Node 的服务，在独立 Go 进程重复上述适用用例；验证 Goja 执行、重启后读回、资源与 SSE。记录启动方式与能力响应，不把进程内单测当成联调。
3. **官方 SPA**：项目路由必须复用与外部宿主相同的编辑器实现和生命周期，不接受两份复制的 Console。验证门户未加载项目 store、六类打开及基本编辑、预览不落盘、iframe `ready/open`、CLI 启动与代表性读写/导出；保留官方 URL、主题语言和无 token 行为。
4. **独立消费**：从最终主包目录 `npm pack`，在仓库外空目录安装该 tarball 和声明的 peers；禁 workspace 链接、源码 alias、私有包解析和 dev server 兜底。检查声明文件、浏览器生产构建、单份 React、全局 CSS 对宿主页的影响、嵌套路由下懒加载和 sandbox 资源实际返回正确内容；检查原 CLI bin 仍工作。
5. **关闭条件**：使用上一步同一宿主产物，分别直连 Node 与 Go，在自有页面打开 Canvas、改字、保存、重开，制造并处理冲突；再验仅两条读 API、无权限、A→B 快切、卸载重挂和宿主错误恢复。附版本、命令、结果、未覆盖项与失败复现。源码工作区 demo、HTTP 全绿或任何单个子项合入都不等于联合通过。
