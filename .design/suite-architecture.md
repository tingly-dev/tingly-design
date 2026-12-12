# 套件架构：门户、控制台与可替换的后端契约

状态：**术语读法已确认（2026-12-11）：控制台 = 产品面，另设 kind 预览。已落地：产品面定义与薄包装接入（§2.3）、第 1 期（API 契约类型层 + `API_ROUTES` / `projectRoute` 路由构造器）、第 2 期（门户/编辑器入口拆分 + kind 懒加载）、第 3 期第一版（kind 预览：对磁盘只读、内存内可编辑）、第 4 期（宿主 `ready.surface` / `ready.kind` / `open.surface`，纯增量）、第 5 期中的 HTTP 契约一致性测试与 `Transport` 可替换传输层（P2，#752），以及 P6（store-free 门户：门户入口的构建图不再包含 `store/index.ts`，#754）。仍未落地：“可替换后端”整体（第二个实现）仍为方案。** 相关的现行契约见 [embedding-platform.md](./embedding-platform.md)（宿主边界，protocol 2）、[tingly-box-integration.md](./tingly-box-integration.md)（未来在 TB 里接入）、[launcher.md](./launcher.md)（今天的首页）、[project-kinds.md](./project-kinds.md)（六种项目类型）。

## 0. 术语：先把“控制台”和“kind”分开

用户语境里的“各个 kind 控制台”有两种可能的读法，本文用两个精确的词各指一件事，避免同一句话里“控制台”忽大忽小：

| 词 | 含义 | 今天的对应物 |
|---|---|---|
| **产品面（surface）** | 套件里一个可单独挂载、可被门户接入的产品外壳：门户、td 控制台、tb 控制台，以及未来新增的。它负责路由、外层导航、身份与主题，不重新实现编辑器 | 今天没有：门户和编辑器在同一个 `App` 里 |
| **项目类型（kind）** | 仓库既有的六种编辑对象：画布、幻灯片、设计系统、看板、文档、动效（`ProjectKind`） | `apps/editor/src/App.tsx` 的 `KIND_APP` |
| **kind 预览（kind preview）** | 把**一种 kind 的编辑器**单独挂载到一个地址上，不需要先走门户、不需要在门户里点开 | 今天没有：必须先有 `?p=` 指向一个已存在的项目 |

**本文采用的读法（已确认 2026-12-11）**：用户说的“各个 kind 控制台”同时包含两件事——(1) 套件级的**产品面**（门户、td 控制台、tb 控制台及未来新增），(2) 单个 **kind 可以单独预览使用**。前者按“产品面”处理，后者按“kind 预览”处理。二者都要能被门户接入。

## 1. 历史基线与硬假设（为什么现在还不“能拆开”）

今天整个产品是一个 Vite 应用加一个 Hono 服务：`main.tsx` 永远渲染同一个 `App`，`App` 用 URL 上的 `?p=` 决定画首页还是某个 kind 的编辑器；服务端用 `serveStatic` 把同一个 `index.html` 回给所有路径。门户、六种编辑器、后端因此共享一个入口、一个 store、一个静态资源根和一个 `?p=` 地址模型。下面是需要拆开的连接点，按层列，带文件证据。

### 1.1 入口：门户和编辑器没有分界

| 事实 | 位置 | 影响 |
|---|---|---|
| 一个 `App` 同时是首页和编辑器 | `apps/editor/src/App.tsx:61` 的 `App`，`:110` 的 `if (!project) return <Launcher/>`，`:143` 的 `KIND_APP[kind]` | 门户无法单独部署，也无法在没有编辑器代码时存在 |
| 六种编辑器在入口静态 import | `App.tsx:7-19` 的 import 与 `:192` 的 `KIND_APP` | 打开首页会连带加载全部编辑器代码；单 kind 预览无法只加载一种 |
| 项目靠 `?p=`，切换是整页加载 | `App.tsx:71`、`apps/editor/src/host.ts:79` 的 `goTo` | 没有客户端路由；“门户 → 控制台”只能是页面跳转或整页加载 |
| 第二种特殊入口 `?presenter=1` | `App.tsx:74`、`:142` | 已经有“同一个 HTML 演不同角色”的先例，可延续，但目前是 if 分支而不是路面 |

### 1.2 状态：一个 store 装着门户和编辑器

| 事实 | 位置 | 影响 |
|---|---|---|
| 只有一个 zustand store | `apps/editor/src/store/index.ts`（约 330 行） | 门户读 `health.links`（`launcher/Launcher.tsx:72`），编辑器读项目/文件/选择；两者共享同一份状态生命周期 |
| `kind` 在文件加载后才确定 | `store/index.ts` 的 `openProject`、`App.tsx:76` 的 `kind` | 没有“先知道要挂哪种 kind”的入口，kind 预览要先造项目 |
| 切片已经做过一轮 | [store-slices.md](./store-slices.md)（已实施） | 切片降低了单文件复杂度，但仍是**一个** store，不改变门户/编辑器的分界 |

**P6 实施后**：这一节的门户耦合已解除——门户入口不再静态 import `store/index.ts`；toast 队列自成一个 store（`toasts.ts`），`Console` 独立成动态 chunk，`Launcher` / `NewDialog` 只接收 `Portal` 传入的健康事实（#754）。

### 1.3 宿主边界：只认识“项目”，不认识“产品面”

| 事实 | 位置 | 影响 |
|---|---|---|
| 只监听 `message` 的地方 | `apps/editor/src/host.ts:95` 的 `onHostMessage` | 宿主只能 `open` 一个项目或回首页，不能点名“打开某个控制台/预览” |
| `EMBEDDED = window.parent !== window` | `host.ts:14` | standalone / embedded 的判定成立，但嵌入的是“整个应用”，不是某个产品面 |
| `ready` / `location` 只带 `?p=` | `host.ts:59`、`:72` | 宿主无法在地址里表达“哪个产品面” |
| protocol 2 | `apps/server/src/layout.ts:74` | 已有能力握手，扩展可以纯增量 |

### 1.4 地址与静态资源：一个根、一个 HTML

| 事实 | 位置 | 影响 |
|---|---|---|
| `DC_BASE_PATH` 一个前缀 | `apps/server/src/layout.ts:50` | 门户、控制台、预览要么共享一个前缀，要么各起一个服务 |
| `BASE` 从 `import.meta.url` 推出 | `apps/editor/src/base.ts:8` | 资源相对路径成立，但“应用内不同产品面”没有各自的路由前缀 |
| 所有路径回同一份 `index.html` | `apps/server/src/app.ts:425-428` | 现在无法给“预览”一个独立的 HTML 入口；翻页也靠这一条 |
| Vite 代理 `/api`、`/sandbox` | `apps/editor/vite.config.ts` | 开发期的地址模型和线上一致，拆入口时要保持 |

### 1.5 后端：契约和实现粘在一起

| 事实 | 位置 | 影响 |
|---|---|---|
| 路由按 area 分文件，但全部挂在同一个 `/api` | `apps/server/src/app.ts:365-378` 的 `register*` | 资源边界清楚，但没有一份“契约”描述它们；换实现要照着 14 个路由文件反推 |
| 前端一个 `api` 对象约 80 个方法 | `apps/editor/src/api.ts:184` 起 | 前端直接依赖 HTTP 形状、路径拼接和错误体；换后端要改这个文件里的每一处 |
| 线上类型部分收到 core | `packages/core/src/apiTypes.ts`（`FileState` / `ServerEvent` / …） | 已有共享 DTO 的地基，但没有“操作名 + 请求 + 响应 + 事件”的契约层 |
| 项目发现靠文件夹 | `apps/server/src/store/paths.ts` 的 `kindOf`；`serve.ts:132` 的 watcher | 项目身份是文件夹名，前端不应自己拼路径（`projectDir` 是唯一入口） |
| 环境事实混进 health | `app.ts:70` 的 `/api/health` 返回 `projectsDir`、`links`、`theme`、`lang` | 编辑器直接读服务端环境；换后端时这些字段的语义要写清 |
| AI 密钥只在服务端 | `apps/server/src/aiconfig.ts`、`delegate.ts` | 契约必须保证浏览器拿不到密钥；这是一条不能松的边界 |

### 1.6 一张表：今天的组件 → 目标层

| 今天的组件 | 现在的角色 | 目标层 |
|---|---|---|
| `components/launcher/*`、`launcher.ts`（core） | 首页 + 项目卡片 + 新建 | **门户** |
| `App.tsx` 的 `KIND_APP` + 六个 `components/<kind>/*` | 某项目的编辑器 | **编辑器 / kind 挂载** |
| `TopBar`、`ProjectMenu`、`RequestBar`、`ChatPane` | 每个 kind 共享的编辑器外壳 | **编辑器外壳**（不属门户） |
| `host.ts` + `packages/core/src/embed.ts` | 宿主边界 | **产品面 / 宿主契约** |
| `apps/editor/src/api.ts` | 唯一 HTTP 客户端 | **契约客户端**（实现一种 `Transport`） |
| `apps/server/src/app.ts` + `routes/*` | 服务实现 | **契约的参考实现** |
| `layers.ts`（BASE_PATH）、`sink`/`serveStatic` | 部署面 | **部署层** |

**第 2 期实施后**：§1.1 的“六种编辑器在入口静态 import”已不成立——入口分成 `Portal` / `Console`，六种编辑器按需加载（见 §3 第 2 期）；其余假设不变。

**第 3 期实施后**：`?kind=<k>&preview=1` 已能只挂一种 kind 的编辑器、不经门户，并使用真实项目（§2.3）；“kind 预览要先造项目”也不再成立。写入仍关闭。

## 2. 目标分层与边界

### 2.1 分层

```
宿主（Tingly Box 控制台 / 桌面壳 / 普通浏览器 / iframe）
  │  hello / open / set-theme / set-language     ready / location / theme-changed / language-changed
  ▼
门户 Portal（首页：项目发现、卡片、新建、导入、设置、最近、身份）
  │  只依赖“项目曝光”契约，不 import 任何编辑器组件
  ▼
控制台 Console（产品面：td 控制台、tb 控制台、未来新增；外层导航与身份）
  │  只做路由与外壳，kind 编辑器仍是同一份代码
  ▼
编辑器 Editor（共享外壳 + 一种 kind 的挂载；kind 预览也走这里）
  ▼
页面运行时 Sandbox（画板 / 幻灯片 / 动效的 iframe 运行时）

                ║ 后端契约（资源 + 行为 + 事件），前端只依赖它
                ▼
实现 A：本地 fs + Hono（现在）   实现 B：远端服务 / 另一后端（将来）
```

四条边界：

1. **门户不 import 编辑器。** 门户只需要“项目列表、卡片摘要、新建/导入/删除、AI 设置入口、健康与能力”。今天它读 `useStore` 和六个 `KIND_APP` 的入口都要挪走（§3 第 2 期）。
2. **编辑器不 import 门户。** 打开一个项目、或单独挂一种 kind，只需要 `?p=`（或预览参数）+ 契约客户端；不需要首页先加载。
3. **控制台只做外壳。** 产品面负责品牌、外层导航、身份/会话和路由，不复制 `TopBar`、请求栏或任何 kind 的实现。
4. **前端只依赖契约。** 组件不 import `apps/server` 的任何东西；`api.ts` 是契约客户端的一种实现，契约类型和操作名放在 core。

### 2.2 门户（Portal）

- **它负责**：项目发现（`ProjectCard`）、分组/文件夹/回收站、新建与导入、AI 模型设置入口、外观与语言、最近打开、“继续上次”。
- **它只依赖**：`GET /api/projects`（卡片）、`POST /api/projects`、`/api/trash`、`/api/links`、`/api/folders`、`/api/ai-config`、`/api/health`。
- **可独立**：门户可以作为套件的首页单独挂载；即使没有门户，编辑器也能靠 `?p=` 打开项目（今天已经如此，本文只是把它变成设计约束）。
- **不负责**：编辑、选择、保存、导出、Claude Code 运行——这些都属于编辑器。

### 2.3 控制台（Console）与 kind 预览

**现行契约**：core 的 `surface.ts` 用 `SurfaceDefinition` 区分本地产品 `id` 和协议 2 的 `mount`。不把品牌写进协议，也不按产品复制编辑器。`resolveSurface` 先选挂载目标，再按登记顺序选该目标下 `matches(query)` 命中的产品，未命中使用内置定义：

- `preview=1` 优先，即使 kind 无效也保留只读提示；`presenter=1` 例外，沿用地址的只读保护。其次非空 `p` 选 `console`，否则 `portal`。门户不加载编辑器；控制台和有效预览共用懒加载 Console。`kinds` 限制可挂载的编辑器，预览在查找项目前检查，控制台按文件确认后再加载 kind；这不是服务端鉴权。
- `surfaceSearch` 将宿主 `open` 转成上述地址：有效 search（合法项目或有 kind 的预览）优先，合法 project 次之；缺少目标的 console/preview 和非法项目不导航；没有项目且提示缺失、未知或 portal 时回首页。`ready.surface` 始终报实际挂载类型，不报本地 id。
- `apps/editor/src/surface.ts` 每页只解析一次。新增 td/tb 控制台，在 `variants` 登记 `{ ...BUILTIN_SURFACES.console, id, matches, brand, identity, capabilities, Frame }`。`brand` 是初始标题，`theme` / `language` 替代服务端默认值，不盖过 URL、个人选择和宿主设置。内置面继承 HTML 标题与既有默认值，匿名、服务端能力、全部 kind。薄包装按 `identity` / `capabilities` 选择自己的身份接入和能力来源，接收 `host`、`health` 和 `children`；协议没有身份消息，不从 URL 信任身份。内置面没有包装。宿主身份实现和具体品牌导航尚未接入。
- 门户只通过 [PortalDeps](./portal-package.md) 收项目操作、导入导出、预览、对话框和必要事实。新依赖需有门户消费点，优先由已有能力组合；不接收 store、身份或编辑器内部状态。`TopBar`、`RequestBar` 和六种 kind 始终共享。

**后续目标**：**产品面**：td 控制台就是今天这套“首页 + 六种编辑器”的外壳；tb 控制台是将来在 TB 里的同一层。一个产品面至少提供：

| 关注点 | 做法 | 复用 |
|---|---|---|
| 路由 | 产品面拥有自己的路径（`/`、`/p/:name`、`/preview/:kind`），编辑器不假设自己挂在根 | `history.replaceState` 继续用于 kind 内部的页/标签切换 |
| 外层导航 | 产品面自己画（TB 侧栏、td 顶栏），编辑器不画第二层（UX 原则 9） | 现有 `TopBar` 是编辑器自己的栏，不属产品面 |
| 身份 | 第一期沿用“宿主在代理层校验”（[embedding-platform.md](./embedding-platform.md) §2.5）；产品面不引入登录 | — |
| 主题与语言 | 沿用 `set-theme` / `set-language` 与 `?theme=` / `?lang=` | `theme.ts`、`i18n.ts` |
| 能力探测 | `hello.capabilities` + `ready.capabilities` + `/api/health` | 已有 |

**kind 预览**：把一种 kind 的编辑器挂在 `?kind=<k>&preview=1`（实际采用的地址；不用 `/preview/:kind` 这个路径，因为构建出的 `index.html` 用相对资源路径，放在没有尾斜杠的嵌套路径下会取错 `assets/`），用于：

- 单独预览、单独使用（用户的第 2 条诉求）；
- 在产品面里嵌入一种编辑器（例如 TB 只想要“文档”）；
- 开发与 e2e 时不需要先建一个项目。

预览的落点有两种，本文倾向第一种：

| 方案 | 做法 | 取舍 |
|---|---|---|
| **A. 真实项目 + 预览参数**（已实施） | `?kind=<k>&preview=1&p=<项目>`；没有 `p` 时打开该 kind 里最近改过的项目，没有就说明还没有可预览的项目 | 复用现有加载、写回、导出；预览就是“打开一个项目”，不新增数据模型 |
| B. 临时/空白项目 | 预览时在内存或临时目录造一个最小项目 | 要新增“未命名项目”的生命周期、保存与清理，第一期不做 |
| C. 只画外壳 | 不加载项目，只画编辑器骨架 | 不能“使用”，只够截图；不满足“可单独使用” |

**已实施的第一版（只读，2026-12-11）**：

- 入口在 `apps/editor/src/App.tsx` 的 `Surface` / `Preview`：`preview=1` 时先于门户判断；`kind` 在地址里就确定，所以只 import 那一种 kind 的 loader（`KIND_LOADERS`），门户和别的编辑器都不加载。`useServerHealth` 由 `Surface` 统一探测一次，预览的 `ready` 报 `surface: 'preview'`（`kind` 在知道项目后补上），与第 4 期的 `surface` 契约一致。
- 只读的作用域是**真实项目**：编辑器的改动仍然可见、可撤销，但停在 `store.previewEdits`（`display()` 优先读它），不排队、不 PUT，刷新即消失；`api.ts` 的 `call()` 拒绝一切写请求，只放行作品自己的 `render` / `pdf` / `export-report` 与两个只读检查（设计系统来源、链接页）。请求栏因此不可发送（Claude Code 会经服务端写项目）。
- 这是**客户端约束**，不是服务端权限：预览是开发者/嵌入路径，身份仍由宿主代理层负责（§2.5）。真正的只读保证要等第 5 期的契约层带权限。
- 地址里声明的 kind 与项目实际类型不符时拒绝并说明（不会把文档画成幻灯片）；`presenter=1`（放映的第二窗口）优先于预览，仍走 `Console` 的演讲者控制台。
- `TopBar` 在每个 kind 的栏里显示“预览”标记和“编辑”（同一项目去掉预览参数），预览在宿主 iframe 里与普通页面一样工作（`EMBEDDED` 不需要额外分支）。
- 提交/引用/版本/导入等写入口仍然可见，但请求会被拒绝并显示“只读预览：改动不会保存”；把写入口逐一隐藏不在第一版范围内。
- e2e 是 `e2e/preview.py`：六种 kind 各用预览地址渲染并完成一个基本操作、不出现门户、编辑不落盘、请求栏只读、类型不符/未知 kind/无项目的说明、自动挑项目和宿主 iframe。

### 2.4 后端 API 契约

**目标**：前端只依赖一份契约；今天的本地 fs + Hono 只是它的一个实现，将来可以替换成远端服务或另一个后端。契约分三层，都在 core 里（core 已被 editor 与 server 同时依赖，且 `apiTypes.ts` 已有先例）：

```ts
// packages/core/src/apiTypes.ts —— 已有的共享 DTO（FileState / ServerEvent / …）
// packages/core/src/apiContract.ts —— 新增：资源、操作名、请求与响应、事件、错误码
export const API_ROUTES = { ... } as const;      // 纯字符串构造，不碰 fetch
export interface ApiClient { ... }                // 契约客户端接口，约 80 个方法按资源分组
export type ApiError = { status: number; code?: string; message: string };
// 服务端实现同样的资源与行为；editor 的 api.ts 实现 ApiClient 的 HTTP 版本
```

**资源与行为**（现行实现，作为契约基线）：

| 资源 | 操作 | 关键约束 |
|---|---|---|
| 发现 | `GET /api/health`、`GET /api/resolve/:p` | 返回 `version`、`protocol`、`basePath`、`capabilities`、`links`；**不含**密钥 |
| 项目 | `GET/POST /api/projects`、`PATCH/DELETE /api/projects/:p`、`/api/links`、`/api/folders`、`/api/references`、`/api/trash` | 身份是文件夹名/`resolveKey`；重命名不改文件夹 |
| 文件 | `GET /api/projects/:p/files`、`PUT/DELETE /api/projects/:p/file` | 版本是内容哈希；`PUT` 带 `baseVersion`；冲突回 409 + 当前内容 |
| 事件 | `GET /api/projects/:p/events`（SSE） | 事件联合 `ServerEvent`；宿主代理不得缓冲 |
| 记录 | `GET /api/projects/:p/journal`、`/transcript`、`/conversation` | 项目级；journal 进 Claude 的上下文 |
| 委托 | `POST/DELETE /api/projects/:p/delegate[/:id]`、`/:id/message` | 一轮 Claude Code；密钥只在服务端；可停止、可插话 |
| 资产 | `POST/PUT/GET/DELETE …/assets`、`…/uploads`、`…/entries`、`…/entry` | 人带来的文件进 `uploads/`；`entry` 只读 |
| 版本/历史 | `…/versions`、`…/history` | 项目级快照与文档标签页历史 |
| 导出 | `…/archive`、`…/claude-design`、`…/render`、`…/pdf`、`…/export-report` | 浏览器侧导出不依赖 Node；服务端负责 Chrome/ffmpeg |
| 设计系统/链接页 | `…/design-systems`、`…/link-*` | 副本 + 来源；不改原作品 |
| 配置 | `GET/PUT /api/ai-config`、`…/image-gen`、`…/image-gen` | 全局设置；浏览器不保存密钥 |
| 管理 | `POST /mcp` | 命令行命令作为 MCP 工具；来源受限 |

**四条不变量**：

1. **一条项目作用域的地址模型**：项目资源全在 `/api/projects/:p/*`，全局资源在 `/api/*`；`p` 是 `resolveKey` 解析后的文件夹名。
2. **写入是乐观的、可重放的**：`baseVersion` + 409 + 当前内容；实现可以换，这条语义不能换（[architecture.md](../docs/en/architecture.md) §4）。
3. **事件是推送的**：SSE 一条连接，事件形状是 `ServerEvent`；换后端时要么同样推，要么在适配层转成它。
4. **密钥只服务端**：契约的任何响应、URL、`ready` 都不含模型密钥；图像生成、Claude Code 都经服务端。

**考虑过的契约做法**：

| 方案 | 做法 | 结论 |
|---|---|---|
| A. 只写文档，保留 `api.ts` | 成本最低，但没有类型强制 | 不够：换实现时编译器帮不上忙 |
| **B. 类型 + `ApiClient` 接口收进 core**（推荐） | `apiContract.ts` 放操作名、请求/响应、错误码；`api.ts` 实现它；server 照契约实现 | 用编译器守住边界，复用已有 `apiTypes.ts`，不新增包、不破 depcheck |
| C. OpenAPI / 生成客户端 | 机器可读，可对外 | 第一期不值得引入生成链；等真有第二个后端再说 |
| D. 新开 `packages/contract` | 边界最干净 | core 已经同时被两端依赖，先放 core；真有第二个消费者再抽 |

**可替换性**：客户端在 core 定义 `Transport`（`call` + `events`）与 `requestJson` / `requestWrite` / `subscribeEvents`；`apps/editor/src/api.ts` 用 `createApi(transport = browserTransport())`，默认仍是 `fetch` / `EventSource`，行为不变（#752）。远端实现只需换一个 `Transport` 或换一套路由基址。服务端侧，`app.ts` 的 `register*` 是参考实现，契约测试只打 HTTP，不 import 服务端模块。

### 2.5 宿主接入（门户相关的接入）

沿用 protocol 2，只做**纯增量**：

| 消息 | 现在 | 第 4 期（已实施，纯增量） |
|---|---|---|
| 宿主 → 编辑器 `hello` | `{protocol, capabilities}` | 不变 |
| 编辑器 → 宿主 `ready` | `{version, protocol, project, search, language, capabilities}` | 追加 `surface: 'portal' \| 'console' \| 'preview'` 与可选 `kind`；无项目为 `portal`，有项目为 `console` 并在 kind 确定后带上它；预览报 `preview` |
| 宿主 → 编辑器 `open` | `{project?, search?}` | 追加可选 `surface`；完整地址优先，其次项目，没有项目回门户；本版展示不了的面不动作，旧宿主不发就按整应用处理 |
| `set-theme` / `set-language` / `location` / `theme-changed` / `language-changed` | 已有 | 不变 |

地址：`DC_BASE_PATH` 继续是一个前缀；产品面在应用内用路径区分（`/`、`/p/:name`、`/preview/:kind`），不要求宿主给每个产品面各一个前缀。身份继续由宿主代理层负责（TB 的 capability 前缀方案不变）。

## 3. 分期实施计划

每一期独立合入、行为保持、可单独回退；每期都跑 `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`，涉及界面的加 `pnpm e2e --smoke` 与相关套件。第一期尽量小。

### 第 1 期：抽出 API 契约层（纯类型与路由构造器，行为不变，已实施）

- **改什么**：新增 `packages/core/src/apiContract.ts`（操作名、请求/响应、`ApiClient`、错误码，纯类型与字符串构造）；`apps/editor/src/api.ts` 的每个方法标注实现 `ApiClient`；`apiTypes.ts` 里已有的 DTO 归位。不新增、不改任何路由。
- **为什么先做**：它是后面所有期的基础，也是“后端可替换”的最小承诺；纯类型改动风险最低。
- **路由构造器**：`API_ROUTES` / `projectRoute` 是服务端路径的唯一拼法，`api.ts` 只经它们发请求（#746）；契约形状与路径在同一处维护。
- **验证**：`typecheck`、`test`、`knip`、`depcheck`；`api.ts` 的调用方零改动；`pnpm e2e launcher` + 任一 kind 冒烟。
- **风险/回退**：只有类型；单 commit `git revert` 即回。

### 第 2 期：门户与编辑器入口拆分（同一份构建，行为不变，已实施）

- **改什么**：`main.tsx` / `App.tsx` 把“门户”和“控制台”分成两个入口组件；`KIND_APP` 改为按需加载（`React.lazy`），首页不再连带加载六种编辑器；门户不再从 `useStore` 读编辑器状态（只读 `health` 与项目列表）。仍然是同一份 `index.html`、同一个 `?p=`、同样的 DOM。
- **验证**：视觉零变化（六种 × 明暗 × 英文与今天对比）；`launcher`、六种 kind 套件、`embed` 全部通过。
- **风险/回退**：懒加载的挂载时序；门户不再依赖 store 后要确认没有遗漏的读取。按入口回退。

**现行做法**（实施时确定，不采用 `React.lazy`）：

- `App.tsx` 按 `?p=` 分成 `Portal`（首页）与 `Console`（一个项目的编辑器），两者共用 `useServerHealth`；`CanvasApp` 移到 `components/canvas/CanvasApp.tsx`，`Toasts` 移到 `components/Toasts.tsx`；六种编辑器由 `KIND_LOADERS` 动态 import，首页一个都不加载。
- **不用 `React.lazy`**：模块已缓存时它在同一个 render 里同步挂载，暴露了文档编辑器在 tiptap view 尚未挂载时读取 `view.dom` 的竞态（同一地址反复整页加载时第二次可能白屏）。改用 `useLoadedComponent`（import 解析后再 `setState` 挂载），恢复与首次加载相同的挂载时机。
- **画布打开后的定位与 `fitAll`** 从 `openProject().then` 移到 `KindApp` 挂载后的 effect；否则 chunk 稍晚到达时 fit 发生在舞台挂载之前，画布的框选 / 拖拽坐标会偏。
- 首屏仍是一个 `index.html`、同一个 `?p=`、同样的 DOM；`pnpm build` 为每种 kind 产出自己的 chunk（`CanvasApp-*`、`DocsApp-*`……），入口 `index-*` 不再包含它们。

### 第 3 期：kind 预览（真正能“单独预览使用”，第一版已实施：对磁盘只读、内存内可编辑）

- **改了什么**：`?kind=<k>&preview=1`（可带 `&p=<项目>`）挂载单一 kind 的编辑器；用**真实项目 + 预览参数**（§2.3 方案 A），没有 `p` 时挑该 kind 最近改过的项目。写入默认关闭：编辑器的改动在内存里可见、可撤销，但不排队、不 PUT，刷新即消失——即**对磁盘只读、内存内可编辑**（§2.3 的“已实施的第一版”）。
- **验证**：`e2e/preview.py`（六种 kind 的渲染与基本操作、只读、不加载门户、宿主 iframe）；`embed` 冒烟；typecheck / test / knip / depcheck。
- **风险/回退**：预览的“能不能写”边界由 `previewReadOnly()` 一处控制；第一版不写任何东西。回退到普通 `?p=` 路径只需删掉 `Preview` 分支和写保护。

### 第 4 期：宿主契约扩展产品面（已实施，纯增量）

- **改什么**：`ready` 追加 `surface` / 可选 `kind`；`open` 接受可选 `surface`；`host.ts` 分发；`docs/*/embedding.md`、[embedding-platform.md](./embedding-platform.md) §2.6 与协议兼容策略更新。`PROTOCOL` 不变（可忽略新增）。
- **现行做法**：`Surface` 与 `isSurface` 在 core 的 `embed.ts`；`Portal` 发 `ready` 时带 `surface: 'portal'`，`Console` 等项目的 kind 确定（或打开失败）后再发，保证每次页面加载一条完整 `ready`。`open` 的 `surface` 只做校验与路由提示：完整 `search` > 合法 `project` > 无项目回门户；缺地址的 `preview` 与无项目的 `console` 不动作。
- **验证**：`e2e embed` 的 mock 宿主断言 `ready.surface`（门户 / 控制台 / 回门户）与 `kind`，并断言展示不了的面不导航；旧宿主（不发 `hello`）行为不变。
- **风险/回退**：宿主钉死旧消息；新增字段可忽略，回退只需去掉字段。

### 第 5 期：可替换后端（契约测试与 `Transport` 已实施；第二个实现仍为方案）

- **契约测试（已实施）**：一套只打 HTTP 的**契约一致性测试**覆盖 `ApiClient` 的每个资源组：健康与发现、项目与文件 409、事件与日志、委托生命周期、项目版本、资源/上传与文件面板、设计系统、链接页面、页面与 deck 转换、复制资源、git 与阶段、AI 配置与图像开关、文档标签历史；需要本机 Chrome / ffmpeg / PPTX / 编辑器窗口的路由留给各自的 e2e。测试与覆盖清单见 `apps/server/test/contract.test.ts`，本地实现已全绿。
- **`Transport`（已实施，P2，#752）**：客户端在 core 定义 `Transport`（`call` + `events`）与 `requestJson` / `requestWrite` / `subscribeEvents`；`apps/editor/src/api.ts` 用 `createApi(transport = browserTransport())`，默认仍是 `fetch` / `EventSource`，行为不变。第二个实现（远端或另一后端）按同一套契约测试验收。
- **风险/回退**：契约测试变成第二个真相来源；只把已实现的行为写成测试，不发明新接口。

### 第 6 期：门户脱离编辑器 store（已实施，#754）

- **改了什么**：toast 队列移到 `toasts.ts`；`Console` 及其搜索、快捷键、版本历史与编辑器 AI 设置宿主独立成动态 chunk；健康探测移出 store（`serverHealth.ts`），`Launcher` / `NewDialog` 由 `Portal` 以 props 传入 `linksOn` / `projectsPath` / `projectsInRepo`。
- **验证**：`pnpm build` 的入口 `index-*` 静态图不含 `store/index.ts`（store 只在动态加载的 `Console-*` 里）；`pnpm typecheck` / `test` / `knip` / `depcheck`；`e2e launcher` 130/130、`ai_settings` 11/11、`preview` 19/19。
- **风险/回退**：宿主与 toast 的挂载点从 `main.tsx` 移到各产品面；按 commit 回退即可（toast、对话框事实、Console 拆分三步）。

### 仍在进行 / 未落地

- **可替换后端的第二个实现**：仍为方案；`Transport` 缝已在，第二个实现按现有契约测试验收。

### 分期与诉求的对应

| 用户诉求 | 落在哪一期 |
|---|---|
| 1 门户相对独立、抛开门户仍能用核心功能 | 第 2 期拆入口；第 3 期 kind 预览保证不经门户也能用 |
| 2 各控制台可单独预览、并支持门户接入 | 第 3 期 kind 预览；第 4 期宿主产品面消息 |
| 3 后端定接口、可替换 | 第 1 期契约层；第 5 期 Transport + 契约测试 |

## 4. 明确不做与非目标

- **不拆仓库、不拆成多个 npm 包或多份 Vite 构建**（本阶段）。先在同一份 bundle 里做“产品面 / 编辑器 / 契约”的代码与路由边界；真有分发需求再拆。
- **不实现第二个后端、不做 Go 化、不做远端服务**；只把契约和 `Transport` 缝留出来。
- **不改写回引擎、文件格式、store 结构、sandbox 运行时**。
- **不在编辑器里加登录/鉴权**；身份仍由宿主代理层负责。
- **不改 protocol 2 的现有消息语义**；第 4 期只加可忽略的新字段。
- **不重做门户 UI**；门户仍是今天的启动页，只是从编辑器入口里分出来。
- **不做 tb 控制台的界面**；TB 的接入步骤仍以 [tingly-box-integration.md](./tingly-box-integration.md) 为准。
- **不在这里决定多人协作 / 团队部署 / 远程项目共享**（[embedding-platform.md](./embedding-platform.md) §5 已明确不做）。

## 5. 待确认问题（需要用户拍板）

术语读法已于 2026-12-11 确认（控制台 = 产品面，另设 kind 预览），不再列为问题。其余：

1. **是否拆仓库 / 包 / 构建**：本阶段建议不拆；如果目标里包含“td 与 tb 分开发版、各自独立安装”，则第 2 期要改成“两份构建”，计划要重排。
2. **门户的部署形态**：门户是同一份 bundle 的首页路由（推荐，成本最低），还是必须能单独部署成一个站点/进程？后者影响第 2 期。
3. **kind 预览的写入语义**：第一版是**对磁盘只读、内存内可编辑**；以后是否允许保存、写到临时副本还是真实项目，仍待拍板。第 3 期其余部分不受影响。
4. **后端替换的目标形态**：同机另一进程、远程 HTTP、还是离线单机？是否需要契约层带会话/鉴权？这决定第 5 期的边界。
5. **身份归属**：未来 tb 控制台的身份由 TB（宿主）提供、还是产品面自己持有？本文沿用宿主负责。

## 6. 与既有 embedding-platform / tingly-box-integration 的关系

**是延续，不是替代。**

- [embedding-platform.md](./embedding-platform.md) 定义了**编辑器作为可复用应用**的宿主契约（HostAdapter、protocol 2、capability 探测、standalone/embedded）。本文在它之上加一层“产品面”的概念：宿主嵌的不只是“整个编辑器”，还可以是门户、控制台或单个 kind 预览。它的第 1、2、6 步与 G7/G8/G12 继续有效；第 3–5 步（保存文件、外链、选择/运行状态/通知）与本文不冲突，可以按宿主需要再做。
- [tingly-box-integration.md](./tingly-box-integration.md) 是 **TB 侧**怎么接，仓库没改。能力前缀（`/apps/design/<key>`）、子进程、主题联动、地址镜像全部保留。本文带来的增量只有“宿主可以点名打开哪个产品面”（第 4 期，可选）；需要改的既有步骤是它的 §4.7（地址与导航）和 §4.8（入口与状态页）——从“打开一个项目”扩成“打开一个产品面/项目”，且是纯增量字段。
- [kind-registry.md](./kind-registry.md) 与 [store-slices.md](./store-slices.md) 是内部重构，本文不重复：第 2 期的懒加载直接复用 `KIND_APP` 表；store 切片保持不变。
- [launcher.md](./launcher.md) 描述的首页，就是本文的**门户**；行为不变，只是归属层变清楚。

## 7. UX 原则自检

| 原则 | 本方案 |
|---|---|
| 2 消解模式选择 | 门户直接进项目列表；kind 预览是开发者/嵌入路径，不在普通用户的主流程里加选择器 |
| 3 命名统一 | “项目”仍指 `projects/<name>`；“控制台/产品面”“kind 预览”各有定义，不混用 |
| 4 正交轴分开 | 产品面（谁的外壳）与 kind（编辑什么）是两条轴，不压成一个下拉框 |
| 9 降噪 | 产品面不套第二层顶栏；编辑器自带 `TopBar`；预览只在既有的顶栏里加一个“预览”标记和一个“编辑” |
| 11 把成品交给下一步 | 预览的“编辑”直接打开同一项目的真实编辑器，不需要先回门户再找一次 |
| 12 副作用限于当前表面 | 门户不因打开首页而加载六种编辑器；预览只加载一种、且不写项目 |

---

相关：[architecture.md](../docs/en/architecture.md)（现行结构）、[embedding.md](../docs/en/embedding.md)（宿主契约）、[project-kinds.md](./project-kinds.md)（六种类型的登记与矩阵）。

## 附录 A：当前实现架构图（2026-12-12）

以下是 main 上当前实现的模块与调用关系，不是分期提案；图中的文件、消息和参数以代码为准，只描述现状。

```
宿主 / 普通浏览器
  │  URL: ?p=<project> · ?kind=<kind>&preview=1 · ?presenter=1
  │  postMessage(protocol 2): hello · open(project?, surface?) · set-theme · set-language（host → app）
  │  ← ready(surface, kind?) · location（app → host）
  ▼
apps/editor (Vite SPA)
  main.tsx —— 不静态 import 编辑器 store（仅 DEV 下动态 import './store' 取 __dc）
    └─ App.tsx : Surface
         ├─ Portal（没有 ?p=）
         │    ├─ launcher/*：项目卡片、分组/文件夹、回收站、新建/导入
         │    │   （health/links 等事实由 Portal 以 props 传入，Portal 不读编辑器 store）
         │    ├─ Toasts（components/Toasts.tsx，读自己的 toasts store）
         │    └─ AiSettings（门户自己的入口；控制台从请求栏 / 项目菜单打开）
         ├─ ConsoleRoute（?p=<project>）→ import("./Console") 动态加载
         │    ├─ Console.tsx 宿主：ChatSlots · SearchHost · ShortcutsHost
         │    │                     · VersionHistoryHost · AiSettingsHost · Toasts
         │    ├─ 各 kind 的 App：TopBar · ProjectMenu · RequestBar · Inspector / 侧栏
         │    ├─ KIND_LOADERS[canvas|slides|design-system|dashboard|docs|motion] 按需 import
         │    └─ 编辑器 store（zustand，只在这个 chunk 的模块图里）
         └─ Preview（?kind=<kind>&preview=1）
              └─ 同一套 KIND_LOADERS，只挂一种 kind；对磁盘只读
                 编辑只写 store.previewEdits，写请求被拒（403 preview-readonly）
  页面运行时：sandbox iframe（画板 / 幻灯片 / 动效），postMessage 协议

        │ 组件不 import apps/server；所有 HTTP 只经过契约客户端
        ▼
contracts（packages/core）
  apiContract.ts
    ApiClient（86 个操作）· ApiError
    API_ROUTES / projectRoute(p) —— 纯字符串路由，URL 与旧实现逐字一致
    Transport { call(path, init), events(path, onData, onStatus) }
    requestJson / requestWrite(baseVersion→409) / subscribeEvents
  apiTypes.ts —— 线上 DTO（FileState、ServerEvent、Turn、Health …）
  embed.ts    —— SURFACES / isSurface / protocol 2

        │ apps/editor/src/api.ts: createApi(transport = browserTransport())
        │ browserTransport = 默认 fetch + EventSource（可替换；内存 transport 见 core 测试）
        ▼ HTTP /api/... + SSE

implementation A：apps/server（Hono）
  app.ts
    /api/health · /api/projects · /api/folders · /api/links · /api/trash
    /api/projects/:p/file（baseVersion → 409）· versions · journal/SSE
    delegate（claude CLI，每项目一条会话）· transcript/conversation
    render/export（本机 Chrome、ffmpeg）· git/stages · archive/import
    design systems · linked pages · conversions · assets/uploads · ai-config
  routes/* 按资源分文件 · store/* 文件系统项目发现
  AI 密钥只在服务端（契约保证浏览器拿不到）

        ▼
projects/<name>/ 纯文件即真相：canvas.json + *.dc.html · deck.json + slides/ ·
                 design-system.json + tokens.json · dash.json + datasets/ ·
                 doc.json + tabs/ · motion.json + scenes/
```

**四条边界**

- **门户不 import 编辑器**：`App.tsx` 的 `Portal` 只用 `launcher/*`、`Toasts`、`AiSettings` 与 `api`；编辑器 store 不在门户的模块图里（#754）。
- **编辑器不 import 门户**：`Console.tsx` 不 import `launcher/*`；打开一个项目或一种 kind 只需要 `?p=` / `?kind=<k>&preview=1` 与契约客户端。
- **控制台只做外壳**：`Console.tsx` 负责项目加载、共享宿主（`ChatSlots` / `SearchHost` / `ShortcutsHost` / `VersionHistoryHost` / `AiSettingsHost` / `Toasts`）、`KIND_LOADERS` 与预览/演讲者的分流；每种 kind 自己的栏与面板留在该 kind 的 App 里。
- **前端只依赖契约**：组件不 import `apps/server`；HTTP 与 SSE 只经 `apiContract.ts` 的 `ApiClient` / `Transport`，`apps/server` 是其中一个实现。

**一次典型路径**

`Portal` 打开一张卡片 → `?p=<project>` → `ConsoleRoute` 动态 import `./Console` → `KIND_LOADERS[<kind>]` 挂载该 kind 的编辑器 → 舞台上的 sandbox iframe 画页面 → 一次编辑 `PUT /api/projects/:p/file`（带 `baseVersion`；版本不符回 409 与当前内容，编辑器重放）→ 服务端广播 `file` SSE 事件，所有打开的项目窗口更新。
