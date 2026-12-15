# 套件架构：宿主、编辑器与可替换后端
状态：**已实施**。官方 SPA 与 React 宿主共用项目编辑器；Node 为完整参考实现，Go + Goja 支持已有 Canvas 子集。见 [SDK 总体契约与联合验收](./design-sdk.md)。

宿主应能只取一个项目的编辑器，自己做内容页、导航、身份和存储。判据是同一编辑器既供官方 SPA 使用，又能装进仓库外的 React 页面，接独立 Go + Goja 服务。只换启动页、包一层 iframe 或替换 `fetch` 都不能单独证明这一点。

## 1. 实施状态与仍有的耦合

### 1.1 两条轴

产品面（surface）决定谁画外壳；项目类型（kind）决定编辑什么。现有 **portal** 是首页，**console** 打开一个项目，**preview** 为指定 kind 打开真实项目、只在内存编辑。它们是协议挂载目标，不是三种后端，也不是六种编辑器的分发单位。六类能力仍见[登记矩阵](./project-kinds.md)。

### 1.2 门户与编辑器

[App.tsx](../apps/editor/src/App.tsx) 选择产品面，门户入口不静态加载编辑器 store。`ConsoleRoute` 动态加载 [SpaEditor](../apps/editor/src/sdk/react.tsx)，经 `DesignEditor` 复用 [Console](../apps/editor/src/Console.tsx)，再按项目加载 kind。保留 `useLoadedComponent` 的异步挂载：缓存命中时同步挂载曾让文档在 view 就绪前读 DOM；画布定位也要等舞台挂载。取 chunk 失败或 20 秒仍未完成时，`useLoadedComponent` 把浏览器给的信息交给共用的 `LoadFailed`（`app.open.load*` 文案），不再一直显示“正在打开”。浏览器会把失败的动态 import 缓存在当前页面里，所以重试从错误信息里取出脚本地址、加 `dc-retry` 查询重新取同一个文件，不刷新页面；console 与 kind 两个 chunk 共用这一处。

[store/project.ts](../apps/editor/src/store/project.ts) 的 `openProjectIn` 以加载代次隔离迟到的响应和事件。组件宿主传入标准项目键，跳过 `resolve`，必读 `files`；`journal`、会话和事件分别受 `history`、`agent`、`events` 限制。官方 SPA 仍走原有解析和加载路径。切片仍组合为[单个 store](./store-slices.md)，[React 入口](./react-sdk.md)因此只允许一个活动编辑器。

### 1.3 地址和运行时

[base.ts](../apps/editor/src/base.ts) 从构建模块地址推导前缀，用当前页面 origin 拼 `SERVER`。这对整页部署合理，但宿主页面、API、sandbox 不一定同址。除 API 请求外还有浏览器直接加载的 raw、entry、frame 和静态脚本，例如[幻灯片导出](../apps/editor/src/components/slides/exportDeck.tsx)直接取 sandbox runtime；只替换 transport 会遗漏它们。 组件入口分别用 `bindClient` 和 `bindAssets` 绑定客户端与静态根，退出时恢复。

## 2. 当前边界

### 2.1 依赖方向

官方入口负责整页启动与路由；产品包装只做外层导航、品牌和身份。编辑器保留自己的 `TopBar`、请求栏、kind loader 和写回引擎。前端依赖契约，不 import `apps/server`。官方 CLI 仍可直接使用本地实现，不要求改为 HTTP 客户端。

### 2.2 门户（Portal）

`@dc/portal` 负责启动页、项目卡片、回收站等，依赖 editor-kit、core、i18n、ui。`PortalDeps` 只注入实际需要的项目操作、事实和插槽；预览、新建、导入仍由编辑器侧组装。不要把项目 store 或 SDK 生命周期放进门户。详见[门户包](./portal-package.md)。

### 2.3 控制台（Console）与 kind 预览

**现行契约**：core 的 `surface.ts` 用 `SurfaceDefinition` 区分本地产品 `id` 和协议 2 的 `mount`。不把品牌写进协议，也不按产品复制编辑器。`resolveSurface` 先选挂载目标，再按登记顺序选该目标下 `matches(query)` 命中的产品，未命中使用内置定义：

- `preview=1` 优先，即使 kind 无效也保留只读提示；`presenter=1` 例外，沿用地址的只读保护。其次非空 `p` 选 `console`，否则 `portal`。门户不加载编辑器；控制台和有效预览共用懒加载 Console。`kinds` 限制可挂载的编辑器，预览在查找项目前检查，控制台按文件确认后再加载 kind；这不是服务端鉴权。
- `surfaceSearch` 将宿主 `open` 转成上述地址：有效 search（合法项目或有 kind 的预览）优先，合法 project 次之；缺少目标的 console/preview 和非法项目不导航；没有项目且提示缺失、未知或 portal 时回首页。`ready.surface` 始终报实际挂载类型，不报本地 id。
- `apps/editor/src/surface.ts` 每页只解析一次。新增 td/tb 控制台，在 `variants` 登记 `{ ...BUILTIN_SURFACES.console, id, matches, brand, identity, capabilities, Frame }`。`brand` 是初始标题，`theme` / `language` 替代服务端默认值，不盖过 URL、个人选择和宿主设置。内置面继承 HTML 标题与既有默认值，匿名、服务端能力、全部 kind。薄包装按 `identity` / `capabilities` 选择自己的身份接入和能力来源，接收 `host`、`health` 和 `children`；协议没有身份消息，不从 URL 信任身份。内置面没有包装。宿主身份实现和具体品牌导航尚未接入。
- 门户只通过 [PortalDeps](./portal-package.md) 收项目操作、导入导出、预览、对话框和必要事实。新依赖需有门户消费点，优先由已有能力组合；不接收 store、身份或编辑器内部状态。`TopBar`、`RequestBar` 和六种 kind 始终共享。

**kind 预览**：把一种 kind 的编辑器挂在 `?kind=<k>&preview=1`（实际采用的地址；不用 `/preview/:kind` 这个路径，因为构建出的 `index.html` 用相对资源路径，放在没有尾斜杠的嵌套路径下会取错 `assets/`），用于：

- 单独预览、单独使用（无需先打开门户）；
- 在产品面里嵌入一种编辑器（例如 TB 只想要“文档”）；
- 开发与 e2e 时不需要先建一个项目。

预览的落点有两种，本文倾向第一种：

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A. 真实项目 + 预览参数**（已实施） | `?kind=<k>&preview=1&p=<项目>`；没有 `p` 时打开该 kind 里最近改过的项目，没有就说明还没有可预览的项目 | 复用现有加载、写回、导出；预览就是“打开一个项目”，不新增数据模型 |
| B. 临时/空白项目 | 预览时在内存或临时目录造一个最小项目 | 要新增“未命名项目”的生命周期、保存与清理，第一期不做 |
| C. 只画外壳 | 不加载项目，只画编辑器骨架 | 不能“使用”，只够截图；不满足“可单独使用” |

**已实施的第一版（只读，2026-12-11）**：

- 入口在 `apps/editor/src/App.tsx` 的 `Surface` / `Preview`：`preview=1` 时先于门户判断；`kind` 在地址里就确定，所以只 import 那一种 kind 的 loader（`KIND_LOADERS`），门户和别的编辑器都不加载。`useServerHealth` 由 `Surface` 统一探测一次，预览的 `ready` 报 `surface: 'preview'`（`kind` 在知道项目后补上），与 §2.5 一致。
- 只读的作用域是**真实项目**：编辑器的改动仍然可见、可撤销，但停在 `store.previewEdits`（`display()` 优先读它），不排队、不 PUT，刷新即消失；`api.ts` 的 `call()` 拒绝一切写请求，只放行作品自己的 `render` / `pdf` / `export-report` 与两个只读检查（设计系统来源、链接页）。请求栏因此不可发送（Claude Code 会经服务端写项目）。
- 这是**客户端约束**，不是服务端权限：预览是开发者/嵌入路径，身份仍由宿主代理层负责（§2.5）。真正的只读保证由服务端执行。
- 地址里声明的 kind 与项目实际类型不符时拒绝并说明（不会把文档画成幻灯片）；`presenter=1`（放映的第二窗口）优先于预览，仍走 `Console` 的演讲者控制台。
- `TopBar` 在每个 kind 的栏里显示“预览”标记和“编辑”（同一项目去掉预览参数），预览在宿主 iframe 里与普通页面一样工作（`EMBEDDED` 不需要额外分支）。
- 提交/引用/版本/导入等写入口仍然可见，但请求会被拒绝并显示“只读预览：改动不会保存”；把写入口逐一隐藏不在第一版范围内。
- e2e 是 `e2e/preview.py`：六种 kind 各用预览地址渲染并完成一个基本操作、不出现门户、编辑不落盘、请求栏只读、类型不符/未知 kind/无项目的说明、自动挑项目和宿主 iframe。

### 2.4 后端 API 契约

- [apiTypes.ts](../packages/core/src/apiTypes.ts) 定义 `FileState`、`Health`、`ServerEvent` 等；[apiContract.ts](../packages/core/src/apiContract.ts) 定义 `ApiClient`、`Transport`、相对路径构造器 `API_ROUTES` / `projectRoute` 与响应处理。
- [@dc/api-client](../packages/api-client/src/index.ts) 的 `createApi(transport, server)` 实现资源操作。`server` 是生成直接加载 URL 的服务根，不替代 `Transport.call` / `events` 自己的前缀处理。[api.ts](../apps/editor/src/api.ts) 组装单例、预览保护、语言与窗口头、可选凭据、fetch 和 EventSource。
- [Hono 参考实现](../apps/server/src/app.ts) 的 health 有 `links`、`claudeCli`、`imageGen` 等事实；`protocol` 指宿主协议。`GET /api/resolve/:p` 单独返回 `{name}`。[HTTP 测试](../apps/server/test/contract.test.ts) 覆盖项目、文件、SSE、委托、版本、资源、转换和配置等，但夹具启动本地 app，不能直接当作任意服务的最小验收器。 跨实现子集见[HTTP 契约与探针](../docs/integration/backend-contract.md)。

**四条不变量**（只对提供的操作要求对应行为）：

1. 项目文件以 `/api/projects/:p/` 为作用域，项目键不是显示标题；参数由路由构造器编码，部署前缀只加一次。Node 用 `resolveKey` 和 `projectDir` 处理别名和外部目录；客户端不解释磁盘路径。
2. 写入乐观并发：`baseVersion` 不符回 409 与 `current`（可空），`requestWrite` 转成 `{conflict}` 供写回引擎重放；不要当作普通成功或无条件覆盖。见[写回与重放](../docs/en/architecture.md)。
3. 项目事件按 `ServerEvent` 推送；SSE 代理不能缓冲，订阅返回解除函数。无事件能力不能假称已连接。
4. 模型密钥留在后端，不写入健康响应、URL 或宿主消息；[可选 API 凭据](./api-token.md)另有边界，不能替代用户权限。

### 2.5 宿主接入（门户相关的接入）

沿用 protocol 2，只做**纯增量**：

| 消息 | 原有字段 | 增量字段（已实施） |
|---|---|---|
| 宿主 → 编辑器 `hello` | `{protocol, capabilities}` | 不变 |
| 编辑器 → 宿主 `ready` | `{version, protocol, project, search, language, capabilities}` | 追加 `surface: 'portal' \| 'console' \| 'preview'` 与可选 `kind`；无项目为 `portal`，有项目为 `console` 并在 kind 确定后带上它；预览报 `preview` |
| 宿主 → 编辑器 `open` | `{project?, search?}` | 追加可选 `surface`；完整地址优先，其次项目，没有项目回门户；本版展示不了的面不动作，旧宿主不发就按整应用处理 |
| `set-theme` / `set-language` / `location` / `theme-changed` / `language-changed` | 已有 | 不变 |

`DC_BASE_PATH` 仍是整页部署前缀，官方地址用查询参数，不要求 `/p/:name` 路由。消息及来源校验以 [embedding-platform](./embedding-platform.md) 和[嵌入指南](../docs/zh/embedding.md)为准；[Box 集成](./tingly-box-integration.md)的 iframe 路线继续可用，不是组件宿主的先决条件。

## 3. 下一阶段与非目标

接口、依赖、Goja 执行边界、交接与回退以 [SDK 总体契约](./design-sdk.md) 为准。现有 Canvas 已有[独立宿主页](../examples/sdk-host/README.md)，其余 kind 按实际使用扩面。官方门户不改客户端路由，不拆六套 UI，不改变项目文件格式、预览持久化策略或 protocol 2。是否给预览另存副本、是否需要多实例，均留到有明确场景时决定。

## 4. UX 原则自检

| 原则 | 本方案 |
|---|---|
| 2 消解模式选择 | 门户直接进项目列表；kind 预览是开发者/嵌入路径，不在普通用户的主流程里加选择器 |
| 3 命名统一 | “项目”由项目键标识；“控制台/产品面”“kind 预览”各有定义，不混用 |
| 4 正交轴分开 | 产品面（谁的外壳）与 kind（编辑什么）是两条轴，不压成一个下拉框 |
| 9 降噪 | 产品面不套第二层顶栏；编辑器自带 `TopBar`；预览只在既有的顶栏里加一个“预览”标记和一个“编辑” |
| 11 把成品交给下一步 | 预览的“编辑”直接打开同一项目的真实编辑器，不需要先回门户再找一次 |
| 12 副作用限于当前表面 | 门户不因打开首页而加载六种编辑器；预览只加载一种、且不写项目 |

---

相关：[architecture.md](../docs/en/architecture.md)（现行结构）、[embedding.md](../docs/en/embedding.md)（宿主契约）、[project-kinds.md](./project-kinds.md)（六种类型的登记与矩阵）。
