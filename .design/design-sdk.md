# Tingly Design SDK：宿主与独立后端的总体契约
状态：**方案**。以下是交付条件，不是当前 npm 使用说明。现状见[套件架构](./suite-architecture.md)。以已有 Canvas 的一次真实改字保存为首条跨端路径，不以 Go 实现全部 Node 路由为前提。

## 1. 宿主拿到什么

宿主画内容页、导航、登录与项目选择，决定 API 和静态资源部署位置。选定项目即可挂载，不要求先跑 Portal、写 `?p=`、启动 Design 的 Node 服务或模拟 iframe 消息。默认打开工作面，不让使用者选择后端或技术模式。官方 SPA 自己就是另一个宿主。

| 主包入口（目标） | 对外职责 | 内部边界 |
|---|---|---|
| `tingly-design/contract` | 共享 DTO、能力判断、路径与传输契约 | 从 core 挑选；不加载 React、DOM、Node 或服务器 |
| `tingly-design/client` | 公开薄工厂 `createDesignClient({baseUrl, token?})`，内部调用 `createApi(transport, server)` | 复用 `@dc/api-client` 和契约；无编辑器状态，导入不读页面地址 |
| `tingly-design/react` | 具名 `DesignProvider`、`DesignEditor` | 计划入口 `apps/editor/src/sdk/index.ts`；复用客户端、编辑器和 kind loaders，不启动 SPA 或门户 |
| 样式和 sandbox 静态文件 | 显式引入样式；可复制、可独立托管的运行时 | 发布构建给出实际导出名与复制清单；懒加载 chunk 随包可达，不从源码目录取文件 |

可选 `/core` 只在有独立消费者时暴露所需纯函数。不把私有 `@dc/*` 变成安装步骤，不把 store、Hono、CLI 或整套内部 API 变成稳定公共面。[bundle 脚本](../scripts/bundle.mjs)目前构造 CLI/服务与静态目录；[发布流程](../.github/workflows/release.yml)有同一主包的 scoped 和 unscoped 名称。SDK 以 `tingly-design` 为消费名，不新增独立发布物，也不在此改变现有发布通道。

**最小调用关系**（语义示意，不冻结尚未交付的 prop 名称）：Provider 接收连接配置或已配置客户端，Editor 接收 `project` 项目键。连接只配置一次，至少能指定 `baseUrl`、可选 token 和独立 sandbox 资源根；宿主可处理导航、就绪与错误。不要同时要求传入客户端和一套重复的网络配置。`project` 不是路径或标题；kind 从项目文件判定。不要默认改宿主 URL、接管整个 document、加载门户列表或把身份塞进全局变量。

## 2. 先约定线上的最小行为

`baseUrl` 是部署根，可含前缀，**不含 `/api`**。例如 `https://example.org/apps/design/` 归一化后请求 `https://example.org/apps/design/api/health`。直接加载的文件 URL、SSE 与请求走同一部署前缀；静态资源根独立，不能用宿主页路由或打包后的模块路径猜测。跨源部署由宿主配置允许的来源、请求头和资源策略，不靠关闭 sandbox 隔离解决。

| 级别 | 最少行为与验收 |
|---|---|
| 读（必选） | `GET /api/health` 和 `GET /api/projects/:p/files`，后者返回 `{files: Record<string, FileState>}`。只有这两个 API 也能显示无外部资源的已有 Canvas；不需要建项目、列目录、resolve、journal、会话或 SSE。静态 runtime 另计。 |
| 写（`write`） | `PUT /api/projects/:p/file?path=…` 带 `content`、`baseVersion`、`actor`。版本按不透明值比较，空基线表示预期文件不存在；相同内容保持版本并报 `unchanged`。过期回 409 `{error:'conflict', current: FileState 或 null}`，不得覆盖；重开读取持久化内容。删除、批量操作不能由一次改字成功推断。 |
| 资源与通知（`assets`、`events`） | 分开声明。验证真实文件字节、路径限制；事件验证 SSE 首帧、写入后的 `file`、关闭订阅与重连。未启用时不请求对应服务，不把断流显示成保存成功或失败。 |
| 扩展（`agent`、`git`、`export`、`history`） | 分别约束委托、仓库、服务端导出、历史行为。未提供就不暴露依赖它的操作，不妨碍独立的浏览器功能。细分路由和测试夹具由 HTTP 契约统一维护。 |

目标字段 `health.backendCapabilities` **可选**。缺字段时沿用旧端行为与既有健康事实；返回对象时仅显式 `true` 开启该项，`{}` 即只读，未知项忽略。探测失败不是旧端成功响应。宿主限制只能收窄能力，最终授权由后端执行。它不是 [protocol 2](./embedding-platform.md) 的 `hello` / `ready.capabilities`，也不改变 `Health.protocol`。最小端要显式返回对象；编辑器必须改造[当前加载路径](../apps/editor/src/store/project.ts)，不能要求后端伪造空日志或让每次打开都产生一串 404。

**身份**：宿主负责登录、续期和项目授权。无 token 不加头，有则 API 请求用 Bearer；401 交回宿主，不降级为匿名重试。现有 [Node 可选 token](./api-token.md) 是部署级凭据；EventSource 兼容 `?token=`，GET raw/entry 豁免。不能据此宣称资源私有。敏感部署需在代理或服务端保护直连资源和事件流；避免长期凭据进入 URL、日志、错误和页面存储。不得向静态资源域发送 API token。

## 3. 活动实例与故障边界

- 同一页面只允许一个活动编辑器。重复挂载明确报错，不替换先前实例；开发模式的挂载、清理、重挂必须可重复。Provider 的导入和渲染本身不应抢占实例。
- 切换项目或身份前处理待保存队列：等待保存或明确报告未保存并让宿主决定离开，不能以卸载当作保存。每次打开绑定项目、连接和本次加载标识；撤销、选择、事件、迟到的加载与写回结果都不跨实例。显式关闭事件流，清理定时器、监听器、快捷键、浮层、主题与挂载点；不只清空 React 树。
- 项目加载、网络和保存错误沿异步路径交付；渲染异常由编辑器局部错误边界隔离。宿主内容页仍可用，可重试或换项目。保留阶段、项目、状态和稳定错误码，不带密钥；409 交重放流程，不以重挂丢掉本地编辑。就绪以当前项目实际可用为准，不以 health 成功为准。

## 4. 第二个实现不是代理

Go 拥有 HTTP、项目作用域、权限、持久化、版本比较与原子写、资源及事件。Goja 在真实请求中运行受信任的纯领域逻辑，用固定输入输出样例验证与参考实现一致；应能证明实际调用而非仅导入依赖。Go 限制执行预算和可用宿主函数，脚本异常或超时不得留下半次写入。不开 Node 子进程、不转发到 Hono，不在 Goja 执行项目 HTML、用户脚本或任意文件系统操作。浏览器 sandbox 仍负责绘制。

用同一组 HTTP 样例约束实现，而不是把 TypeScript 接口逐个翻译成 Go 接口或引入通用插件框架。Node 保持完整参考实现和官方 CLI；不要求 Go 首期支持全部 kind、AI、Git、Chrome/ffmpeg 或 MCP。不设计登录系统、多租户协作、同时多编辑器或另一套文件格式。

## 5. 合入与联合验收

各项可独立合入。HTTP 契约维护者负责能力语义与最小黑盒用例，Go 复用用例；React 维护者负责 SDK 入口、可选请求降级与 SPA 接线；构建维护者统一处理 `Health.backendCapabilities` 共享类型、客户端薄工厂、exports、锁文件、CSS 和 runtime 清单。未通过的子路径不发布占位。回退时保留 Node、原 SPA 路由与 iframe，不迁移项目文件。

1. **契约**：对可指定部署根的真实服务跑最小读；只在显式隔离项目上做写测试。验证前缀、旧端缺字段、空对象、选择性开启、凭据缺失/错误、过期版本及文件已消失的冲突。区分未声明、未测与通过。
2. **Go**：停止依赖 Node 的服务，在独立 Go 进程重复上述适用用例；验证 Goja 执行、重启后读回、资源与 SSE。记录启动方式与能力响应，不把进程内单测当成联调。
3. **官方 SPA**：项目路由必须复用与外部宿主相同的编辑器实现和生命周期，不接受两份复制的 Console。验证门户未加载项目 store、六类打开及基本编辑、预览不落盘、iframe `ready/open`、CLI 启动与代表性读写/导出；保留官方 URL、主题语言和无 token 行为。
4. **独立消费**：从最终主包目录 `npm pack`，在仓库外空目录安装该 tarball 和声明的 peers；禁 workspace 链接、源码 alias、私有包解析和 dev server 兜底。检查声明文件、浏览器生产构建、单份 React、CSS 不污染宿主页、嵌套路由下懒加载和 sandbox 资源实际返回正确内容；检查原 CLI bin 仍工作。
5. **关闭条件**：使用上一步同一宿主产物，分别直连 Node 与 Go，在自有页面打开 Canvas、改字、保存、重开，制造并处理冲突；再验仅两条读 API、无权限、A→B 快切、卸载重挂和宿主错误恢复。附版本、命令、结果、未覆盖项与失败复现。源码工作区 demo、HTTP 全绿或任何单个子项合入都不等于联合通过。
