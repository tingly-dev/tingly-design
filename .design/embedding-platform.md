# 编辑器平台化：可复用与嵌入的宿主契约

状态：**第 1、2、6 步及 G7/G8/G12 已实施**：宿主边界收进 `host.ts`，`PROTOCOL = 2`，`hello` 与 `ready.capabilities` 已落地，多段前缀（`/apps/design/<key>`）已进 `e2e/embed.py`；来源校验/可选 `frame-ancestors`、宿主要求清单、独立运行与嵌入的差异都已在文档写明。**产品面字段（`ready.surface` / `ready.kind` / `open.surface`）已按纯增量实施，见 §2.6。** 第 3–5 步（保存文件、外链、选择/运行状态/通知）按宿主真实需要再做。现行契约见 [docs/en/embedding.md](../docs/en/embedding.md) / [docs/zh/embedding.md](../docs/zh/embedding.md)。

相关说明：[tingly-box-integration.md](./tingly-box-integration.md)（宿主侧怎么接，TB 仓库未改）、[theming.md](../docs/en/theming.md)（主题值）、[architecture.md](../docs/en/architecture.md)（服务器与沙箱）。

## 1. 现状盘点

### 1.1 已经成立的部分

- **独立打包**：`pnpm bundle` 产出 `dist/tingly-design/`，只需要 Node ≥ 20.11；清单 `tingly-design.json` 带 `version`、`protocol`、`entry`、`node`。
- **挂在前缀下**：`DC_BASE_PATH` 让所有路由、编辑器、沙箱都在前缀下；Vite 用相对资源路径（`base: './'`），`apps/editor/src/base.ts` 从 `import.meta.url` 推出服务器根，`at()` 拼路径；`serve.ts` 的 `underBase` 把前缀剥掉，裸前缀 308 到 `prefix/`。
- **进程托管**：`PORT=0` 时打印 `TINGLY_DESIGN_READY {port, basePath, version, protocol}`；`/api/health` 回同样的版本、协议、前缀，外加 `claude` / 图像生成是否可用；`DC_EXIT_WITH_STDIN=1` 或 SIGTERM 退出。
- **数据目录可指**：`DC_PROJECTS` 决定项目根；不存在时建一个空目录，服务端不播种任何项目（示例是 release 上的单独下载）；`server.links: false` 让所有人只能在项目根里建/放项目；`DC_CONFIG` 是唯一的配置文件（AI 设置、主题、语言、日志、工具、版本保留都在里面，见 [config-env.md](./config-env.md)）。
- **主题与语言**：URL（`?theme=` / `?lang=`）> 个人选择 > 配置（`editor.theme` / `editor.lang`）> 浏览器；宿主可用 `set-theme` / `set-language` 覆盖，编辑器回报 `theme-changed` / `language-changed`。
- **地址镜像**：编辑器在项目内用 `history.replaceState` 改自己的 `search`，并给宿主发 `location`；宿主把 `search` 镜像进自己的地址，刷新时把 `search` 拼回 iframe 的 `src`。
- **宿主消息**：`open`（宿主→编辑器）、`ready` / `location`（编辑器→宿主）。只听 `window.parent` 和 `window.opener`，未知消息忽略。
- **浏览器侧能力**：下载走 `<a download>`，外链走 `window.open`，全屏、剪贴板、Popup、SSE 都已经是浏览器原生用法，没有 Node/Electron 专属依赖。

### 1.2 宿主/环境硬假设

| 假设 | 现在的做法 | 位置 | 嵌入时的风险 |
|---|---|---|---|
| 页面在前缀下 | 资源相对、`at()`、`SERVER = location.origin + BASE` | `apps/editor/src/base.ts`、`apps/server/src/serve.ts`、`layout.ts` | 多段前缀（如 `/apps/design/<key>`）没有 e2e；深链接必须带前缀 |
| 一个服务器进程 | `PORT` / `DC_HOST`，项目根 `DC_PROJECTS` | `serve.ts`、`layout.ts` | 同一项目根起两个进程时 `.server.json` 后写者赢，文件没有锁 |
| 一个窗口一个编辑器 | 一个 zustand store、`window.tinglyDesign` 脚本 API | `store/index.ts`、`theme.ts`、`i18n.ts`、`headless.ts` | 多个 iframe 各自一份 window，天然隔离；同一 tab 的两个 iframe 共享 `sessionStorage` |
| 浏览器允许下载 | `download()` / `downloadUrl()` 用 `<a download>`；CLI 导出先走 `catchFile` | `local.ts`、`headlessSink.ts` | 被 sandbox 的 iframe 没有 `allow-downloads` 时静默失败；宿主无法接管 |
| 浏览器允许开新窗口 | `window.open(url, '_blank', 'noopener')`；演示者控制台 `window.open`；PDF 打印窗 `window.open('', '_blank')` | `presentState.ts`、`components/canvas/view.ts`、`docs/DocEditor.tsx`、`docs/FormatControls.tsx`、`canvas/FilesPane.tsx`、`slides/exportDeck.tsx`、`pdfExport.ts` | sandbox 没有 `allow-popups` 时被挡；外链可能在宿主里被错误地当成自己的路由 |
| 浏览器允许全屏 | `document.documentElement.requestFullscreen()` | `shortcuts.ts`、`presentState.ts`、`slides/exportDeck.tsx` | 跨源 iframe 需要 `allow="fullscreen"`，否则静默失败 |
| 浏览器允许剪贴板 | `navigator.clipboard.writeText/write` | `imageExport.ts`、`docs/wechatExport.ts`、`docs/markdownExport.ts`、`@tingly/transcript`（消息与代码块的复制）、`canvas/FilesPane.tsx`、`clipboard.ts` | 跨源 iframe 需要 `allow="clipboard-write"`；非安全上下文没有 `navigator.clipboard`（`@tingly/ui` 的 `writeToClipboard` 有隐藏文本框回退，其余只报错） |
| `localStorage` / `sessionStorage` 可用 | 主题、语言、侧栏宽度、最近项目、批注、页面剪贴板 | `theme.ts`、`i18n.ts`、`sideWidth.ts`、`launcher/recent.ts`、`clipboard.ts`、`store/review.ts` | 第三方 iframe 的存储被分区或拒绝；写入已被 try/catch 包住，但两个嵌入实例共享同一 origin 的偏好 |
| `BroadcastChannel` 同源 | 双屏演示按项目名建频道 | `components/slides/presenterBus.ts`、`Present.tsx` | 同一浏览器里同一项目的两个编辑器会互相同步演示（边缘情况） |
| 客户端无路由 | `?p=`、`?s=`、`?t=`、`?l=`、`?v=`、`?f=`、`?presenter=1`；项目切换是整页加载 | `App.tsx`、`store/project.ts`、`docs/DocsApp.tsx`、`ds/ds.ts`、`motion/MotionApp.tsx` | 宿主必须镜像 `search`；整页加载会重发 `ready` |
| `history.replaceState` 可改地址 | 项目内切页只 replace，不压历史 | `host.ts`、`store/project.ts`、`pageClipboard.ts` | iframe 改的是自己的地址，宿主看不见，必须靠 `location` 消息 |
| SSE 不被缓冲 | `/api/projects/:p/events` | `docs/en/embedding.md` §3 | 宿主代理缓冲会破坏实时更新和流式回答 |
| 服务端拥有模型密钥 | 密钥只在服务器环境（`ANTHROPIC_*`、`DC_CLAUDE_API_KEY`、`DC_IMAGE_API_KEY`）或 0600 的配置文件里 | `apps/server/src/aiconfig.ts`、`delegate.ts` | 浏览器侧没有密钥；宿主不要在 iframe 参数里传 token |
| 项目根之外不读文件 | 链接项目、文件夹组、引用 | `store/paths.ts`、`serve.ts` | 宿主若要“只用自己目录”，需 `server.links: false`；引用功能仍可读其它已链接项目 |
| 编辑器不碰宿主 DOM | 没有 `parent.document`；只用 `postMessage` | 全仓库 | 保持这个约束，平台化不加宿主 DOM 访问 |

### 1.3 现行协议（protocol 1）

| 方向 | 消息 | 用途 | 校验 |
|---|---|---|---|
| 宿主 → 编辑器 | `tingly-design:open { project?, search? }` | 打开项目 / 回启动页 / 恢复镜像地址 | 只认 `window.parent`、`window.opener`；`project` 匹配 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`；`search` 必须以 `?` 开头且 `p` 合法 |
| 宿主 → 编辑器 | `tingly-design:set-theme { theme }` | 覆盖主题 | 值经 `resolve()` 白名单校验 |
| 宿主 → 编辑器 | `tingly-design:set-language { language }` | 覆盖语言 | 只认已发布语言 |
| 编辑器 → 宿主 | `tingly-design:ready { version, protocol, project, search, language }` | 每次页面加载 | — |
| 编辑器 → 宿主 | `tingly-design:location { project, search }` | 项目内地址变化 | — |
| 编辑器 → 宿主 | `tingly-design:theme-changed { theme: { id, mode, scheme, name } }` | 任何主题变化 | — |
| 编辑器 → 宿主 | `tingly-design:language-changed { language }` | 任何语言变化 | — |

发送目标一律是 `'*'`；来源只校验 `e.source`。协议号出现在清单、ready 行和 `/api/health`，但没有握手，也没有能力协商。

### 1.4 缺口

- **G1 保存文件**：跨源/受限 iframe 里 `<a download>` 可能不可用；宿主没有任何接管点。现有 `catchFile` 只服务 CLI 导出。
- **G2 外链**：所有外链直接 `window.open`，宿主无法决定在新标签、系统浏览器还是自己的内嵌浏览器里打开。
- **G3 能力协商**：只有协议号，没有“宿主支持什么、编辑器支持什么”的握手；宿主只能试错。
- **G4 选择上下文**：宿主不知道当前打开的是哪个项目、哪一页、选了什么，无法做外层导航、标题或操作。
- **G5 运行状态**：Claude Code 是否在跑只有 iframe 内知道，宿主无法显示忙碌或完成状态。
- **G6 通知**：toast 只画在 iframe 里；宿主 chrome 或系统通知拿不到。
- **G7 来源与嵌入边界**：`postMessage` 目标是 `'*'`，来源只看 `e.source`；没有 `frame-ancestors` 配置，任何站点都能框住编辑器。
- **G8 宿主要求散落**：iframe 的 `allow`、sandbox、focus、快捷键作用域、下载、剪贴板、Popup、全屏要求只零散写在 `docs/*/embedding.md` 的段落里，没有一张可执行的清单。
- **G9 边界代码分散**：`open` 在 `host.ts`，主题消息在 `theme.ts`，语言消息在 `i18n.ts`；再加消息会继续散。
- **G10 base path 覆盖不足**：e2e 只测了 `/design`，没测多段前缀（TB 方案要用 `/apps/design/<key>`）。
- **G11 下载旁路**：`downloadUrl()` 直接 `<a download>`，画布导出的图片走这条；未来的保存桥会漏掉。
- **G12 运行模式不显式**：只有 `EMBEDDED = window.parent !== window`；哪些行为在嵌入时不同没有一处写清。

**范围分级**（避免路线图铺得太宽）：

| 级别 | 缺口 | 为什么 |
|---|---|---|
| 平台化必须 | G3、G7、G8、G9、G10、G12 | 没有能力协商、来源/嵌入边界、宿主要求清单、单一边界、多段前缀和显式模式，“可复用”就不成立；都是小改动或纯文档 |
| 仅当宿主真的需要 | G1、G2、G4、G5、G6、G11 | `<a download>`、`window.open`、页内 toast 在普通跨源 iframe 里已经可用；只有宿主受限、或明确要接管这些体验时才做。G11 是 G1 的子项，随 G1 一起做 |

路线图据此分两层：第 1、2、6 步属于“必须”，第 3、4、5 步按宿主需求单独启用；不做第 3–5 步也能得到一个可嵌入、可协商、边界清楚的编辑器。

## 2. 目标设计

### 2.1 一条边界：HostAdapter

把“和宿主有关”的判断收进一个模块（`apps/editor/src/host.ts` 扩成边界，纯解析放 core 以便单测）：

```ts
// packages/core/src/embed.ts —— 纯函数，可单测，不含浏览器 API
export const HOST_CAPABILITIES = ['saveFile', 'openExternal', 'notify', 'selection', 'runState', 'theme', 'language'] as const;
export type HostCapability = (typeof HOST_CAPABILITIES)[number];
export type HostCapabilities = Partial<Record<HostCapability, boolean>>;
export interface HostHello { protocol: number; capabilities: HostCapabilities }
export function parseHello(value: unknown): HostHello | null;     // 未知能力忽略，坏值整体返回 null
export function isHostMessage(value: unknown): value is { type: string };
```

```ts
// apps/editor/src/host.ts —— 唯一监听 message 的地方
export const EMBEDDED = window.parent !== window;
export function installHost(): void;                               // main.tsx 调用一次
export function hostHas(cap: HostCapability): boolean;             // hello 到达前一律 false
export function announceReady(health): void;                       // ready 带 capabilities
export function replaceUrl(url: URL): void;
export function goTo(project: string | null): void;                // 仍是整页加载
export function saveFileWithHost(name: string, type: string, blob: Blob): boolean;
export function openExternalWithHost(url: string): boolean;        // 只接受 http/https/mailto
export function notifyHost(text: string, level: 'info' | 'error' | 'ok'): void;
export function selectionToHost(ctx: SelectionContext): void;      // 节流
export function runStateToHost(state: RunState): void;
```

- **能力探测**：宿主在 iframe 加载后立即发 `hello`；编辑器收到前 `hostHas()` 全为 false，行为与今天完全一样。这样没有“等 500ms 再决定”的竞态。
- **可选实现**：每个能力独立；没声明就回退浏览器行为，编辑器不因为宿主缺能力而报错。
- **统一入口**：`download()` / `openExternal()` / `toast()` / 选中变化 / 运行状态都只调 HostAdapter，不直接碰 `parent`。
- **主题与语言**：`installHost()` 收 `set-theme` / `set-language` 并调用 `theme.ts` / `i18n.ts` 已有的 setter；两个模块不再各自挂 `message` 监听。

### 2.2 协议版本：hello / ready / 版本与兼容

**已选 2**：能力协商需要一代标记，TB 尚未按 1 发布，升级没有现网成本。编辑器对不发 `hello` 的旧宿主保持原行为（全部回退浏览器）；宿主仍应拒绝它不认识的 `protocol`。以后新增能力名或可忽略的消息不再改号。

下面的消息表是现行契约。

| 方向 | 消息 | 字段 | 规则 |
|---|---|---|---|
| 宿主 → 编辑器 | `tingly-design:hello` | `{ protocol, capabilities }` | 加载后立即发；`protocol` 未知时编辑器仍工作，只按已知能力走；未知能力忽略 |
| 编辑器 → 宿主 | `tingly-design:ready` | 现有字段 + `capabilities: HostCapability[]` + `surface` + 可选 `kind` | 告诉宿主编辑器这一版能发什么、当前挂的是哪个产品面；`protocol` 是 2 |
| 编辑器 → 宿主 | `tingly-design:save-file` | `{ id, name, type, data: Blob }` | 只在 `hello.saveFile` 时发；Blob 走结构化克隆 |
| 宿主 → 编辑器 | `tingly-design:save-file-result` | `{ id, ok }` | `ok:false` 时编辑器回退 `<a download>`；不回也可，视为宿主接管 |
| 编辑器 → 宿主 | `tingly-design:open-external` | `{ url }` | 只在 `hello.openExternal` 时发；编辑器已校验 scheme |
| 编辑器 → 宿主 | `tingly-design:notify` | `{ level, text }` | 只在 `hello.notify` 时发；页面内 toast 照常显示 |
| 编辑器 → 宿主 | `tingly-design:selection` | `{ project, kind, page, count, primary }` | 只在 `hello.selection` 时发；节流 120ms；不含文件源码 |
| 编辑器 → 宿主 | `tingly-design:run-state` | `{ project, running, id?, kind? }` | 只在 `hello.runState` 时发；开始/结束各一次 |

兼容策略：

- 不认识的 `type` 一律忽略（现在就是这样，保持）。
- 不认识的字段忽略；新字段只增不改。
- `hello.protocol` 小于编辑器协议：按旧宿主处理，只启用它声明且编辑器认识的能力。
- `hello.protocol` 大于编辑器协议：编辑器仍工作，忽略未知能力；宿主应看 `ready.protocol` 决定是否降级。
- 宿主应拒绝它不认识的 bundle 协议（文档已有）；编辑器对宿主宽容。
- 破坏性变更才把 `PROTOCOL` 再 +1；可忽略的新增消息不再改号。

### 2.3 运行模式

| | standalone | embedded |
|---|---|---|
| 判定 | `window.parent === window` | `window.parent !== window` |
| `ready` / `location` / `theme-changed` / `language-changed` | 不发 | 发 |
| 宿主能力 | 全部 false | 来自 `hello` |
| 主题/语言入口 | 编辑器自己的外观菜单 | 默认仍显示；宿主声明 `theme`/`language` 时**后续阶段**隐藏对应入口（见 §6） |
| 保存文件 | `<a download>` | 有 `saveFile` 交宿主，否则 `<a download>` |
| 外链 | `window.open` | 有 `openExternal` 交宿主，否则 `window.open` |
| 地址 | `location.href` | 同样是整页加载；宿主镜像 `search` |
| 快捷键 | 窗口聚焦时生效 | 窗口/iframe 聚焦时生效；宿主不得在全局快捷键里穿透 iframe（文档要求，不改代码） |

**base path**：保持 `DC_BASE_PATH` + 相对资源；e2e 增加多段前缀。编辑器不硬编码 `/`。

**项目根**：宿主用 `DC_PROJECTS`；要限定只能用它时设 `server.links: false`。编辑器不自己拼 `PROJECTS_DIR`（`projectDir(name)` 已经是唯一入口）。

**主题/语言**：沿用现有优先级和消息；`hello.theme` / `hello.language` 只表示“宿主拥有这项”，本阶段不改变 UI。

**快捷键作用域**：编辑器只在焦点落在自己的 window 时收到键；沙箱 iframe 里的键由运行时转发。宿主侧要求：全局快捷键先判断 `document.activeElement` 是否是编辑器 iframe，是则不处理；不要用 capture 监听抢键。写进 `docs/*/embedding.md`，不新增消息。

### 2.4 多实例与全局状态

- 每个 iframe 一个 window、一个 store、一份 `CLIENT_ID`；服务端事件按窗口回传 `by`，live pointer 不串。
- `window.tinglyDesign` 是**显式的脚本 API**（CLI/headless 用），不是宿主契约；不新增隐式全局。
- `localStorage` 按 origin 共享：同一 origin 下两个嵌入实例共享主题、语言、侧栏宽度、最近项目。这是“同一个人的偏好”，保留；文档写明。
- `sessionStorage` 按 tab 共享：两个 iframe 共用 `dc.lang.session`、`dc.convertToast`、页面剪贴板。页面剪贴板本来就跨项目粘贴，保留；文档写明“同一 tab 的多个编辑器会共享页面剪贴板”。
- `BroadcastChannel` 按项目名：同一项目两个窗口会互相同步演示；这是刻意行为（双屏），文档写明。
- 不引入共享 worker、不把 store 挂到 `window` 上做跨实例通信。

### 2.5 安全与容量边界

- **来源校验**（已实施）：仍以 `e.source === window.parent || window.opener` 为主；在能拿到父窗口 origin 时（`location.ancestorOrigins[0]`，取不到则 `document.referrer` 的 origin）额外校验 `e.origin`，并把 `postMessage` 的 `targetOrigin` 从 `'*'` 换成该 origin；取不到时保持 `'*'`（`wails://`、`file://`、`null` origin 不误杀）。
- **frame-ancestors**（已实施）：`DC_FRAME_ANCESTORS`（如 `'self' https://box.example`），设了才发 `Content-Security-Policy: frame-ancestors …`；不设保持现状，避免破坏独立预览和多源 e2e。
- **认证**：沿用“宿主在代理层校验”；编辑器没有登录。能力前缀（`/apps/design/<key>`）是宿主侧方案，本仓库只保证多段前缀可用。
- **宿主 DOM**：编辑器不读 `parent.document`；`open-external` / `save-file` 只发消息，不代替宿主操作。
- **文件容量**：`save-file` 用结构化克隆传 Blob；大视频（MP4）可能几十 MB，宿主应直接写盘或流式处理。编辑器保留 `ok:false` 回退，不无限缓存：待回执的 Blob 最多保留 60 秒。
- **不暴露密钥**：模型 key 只在服务器进程；iframe URL、`ready`、`hello` 都不带 token。

### 2.6 产品面（surface）

门户 / 控制台 / kind 预览的划分见 [suite-architecture.md](./suite-architecture.md) §2.5。宿主契约只多两个可忽略的字段，`PROTOCOL` 仍是 2：

| 方向 | 消息 | 字段 | 规则 |
|---|---|---|---|
| 编辑器 → 宿主 | `tingly-design:ready` | 现有字段 + `surface: 'portal' \| 'console' \| 'preview'` + 可选 `kind` | `surface` 是当前挂的产品面：没有项目为 `portal`，有项目为 `console`；`kind` 是六种项目类型之一，项目文件认不出类型时省略。`?kind=<kind>&preview=1` 上报 `preview`。控制台等项目的 kind 确定（或打开失败）后才发 `ready`，所以每次页面加载仍只有一条，且信息完整。 |
| 宿主 → 编辑器 | `tingly-design:open` | `{ project?, search?, surface? }` | 完整 `search` 优先；其次合法 `project` 打开它的控制台；没有项目时回门户。本版展示不了的面（没有项目的 `console`、缺少预览地址的 `preview`）不动作，宿主从下一条 `ready` 得知实际 `surface`；未知 `surface` 值按缺省处理。 |

兼容：旧宿主不发 `surface` 时行为不变；旧编辑器只按 `type` 分发，忽略新字段。名字表与判断在 core 的 `embed.ts`（`SURFACES` / `isSurface`），只做纯校验。

## 3. 能力矩阵

| 能力 | 现状 | 缺口 | 目标 | 无宿主回退 | 阶段 |
|---|---|---|---|---|---|
| 下载 / 保存文件 | `<a download>`；CLI 用 `catchFile` | 受限 iframe 静默失败，宿主无法接管（G1） | `hello.saveFile` + `save-file` / `save-file-result` | `<a download>` | 3 |
| 外链 | `window.open(..., '_blank', 'noopener')` | 宿主无法选择打开方式（G2） | `hello.openExternal` + `open-external` | `window.open` | 4 |
| 导航 / 地址 | `location.href` 整页加载；`location` 消息镜像 | 没有显式导航消息；这是刻意的（避免双地址源） | 保持现状，文档写清 | 整页加载 | 文档 |
| 选择上下文 | 无 | 宿主不知道在编辑什么（G4） | `hello.selection` + 节流的 `selection` | 不发 | 5 |
| 运行状态 | 只有 iframe 内的 RunFeed / toast | 宿主无法显示忙碌/完成（G5） | `hello.runState` + `run-state` | 不发 | 5 |
| 通知 | 页内 toast | 宿主 chrome / 系统通知拿不到（G6） | `hello.notify` + `notify`；页内 toast 保留 | 页内 toast | 5 |
| 全屏 | `requestFullscreen` | 跨源 iframe 需要 `allow="fullscreen"` | 宿主清单要求，不加消息 | 浏览器静默失败 | 文档 |
| 弹窗 | 演示者控制台、PDF 打印窗 | sandbox 需要 `allow-popups`；已有降级 | 宿主清单要求；演示者已有单屏降级 | 单屏演示 / 报错 toast | 文档 |
| 剪贴板 | `navigator.clipboard` | 需要 `allow="clipboard-write"` 和安全上下文 | 宿主清单要求 | `execCommand`（Markdown）/ 报错 | 文档 |
| 快捷键 | window keydown；帧内转发 | 宿主全局快捷键会穿透 | 文档要求宿主判断焦点 | 仅聚焦时生效 | 文档 |
| 主题 | URL / `set-theme` / `theme-changed` / `editor.theme` | 嵌入时编辑器仍有自己的入口（UX 原则 2/12） | `hello.theme` 只作能力声明；隐藏入口留到后续 | 编辑器自己的菜单 | 文档 / 后续 |
| 语言 | URL / `set-language` / `language-changed` / `editor.lang` | 同上 | 同上 | 编辑器自己的菜单 | 文档 / 后续 |
| 存储 | localStorage / sessionStorage，已容错 | 第三方 iframe 被分区/拒绝；多实例共享 | 文档写明，不改代码 | 仅内存 | 文档 |
| 协议 | protocol 1，无握手 | 没有能力协商（G3） | 选定版本 + `hello` / `ready.capabilities` | 按无 hello 处理 | 2 |
| 多段 base path | 代码支持，e2e 只测 `/design` | 覆盖不足（G10） | e2e 加 `/apps/design/<key>` | `/` | 6 |

## 4. 分阶段计划

每一步一个 commit，先做行为不变的整理，再加消息；任何一步都能单独回退。

### 4.0 公共验证清单与环境

新 worktree 先准备一次：

```bash
pnpm install
export CHOKIDAR_USEPOLLING=true   # 机器忙时避免 watch 报 EMFILE
# 机器上没有 Playwright 浏览器时，指向项目缓存：
# export PLAYWRIGHT_BROWSERS_PATH=<项目缓存>/ms-playwright
```

`pnpm e2e` 的套件会自起服务；并行跑时用唯一的 `DC_E2E_OFFSET`（默认端口常被别的线程占用），不要杀别人的进程。

每一步都跑：

```bash
pnpm typecheck
pnpm test
pnpm knip
pnpm depcheck        # no-circular 必须为 0
```

涉及页面或消息的步骤，先 `pnpm bundle`，再：

```bash
python3 e2e/embed.py          # 或 pnpm e2e embed（它先 pnpm bundle）
```

**mock 宿主落点**：`e2e/embed.py` 现有的内联 `HOST_PAGE`——`window.got` 记录收到的消息，`window.send` 发消息。逐步在页内加：

- 第 2 步：`hello` 与能力声明，断言 `ready.capabilities`；
- 第 3 步：`save-file` 回执（读 Blob 的 `name` / `type` / `text()`），以及 `ok:false`；
- 第 4 步：`open-external` 记录；
- 第 5 步：`selection` / `run-state` / `notify` 断言；
- 第 6 步：若多个套件复用，抽到 `e2e/fixtures/embed-host.html`；否则保持内联，避免多一份要同步的页面。

### 第 1 步：把宿主边界收进一个模块（行为不变，已实施）

- **改动**：新增 `packages/core/src/embed.ts`（能力名、`parseHello`、消息类型判断，纯函数）；`apps/editor/src/host.ts` 成为唯一 `message` 监听，分发 `open` / `set-theme` / `set-language`（`hello` 暂不处理）；`theme.ts` / `i18n.ts` 删掉自己的监听，暴露 setter；`main.tsx` 调 `installHost()`。
- **接口**：`hostHas()` 恒 false；`ready` 不变；不发任何新消息。
- **验证清单**：
  - [ ] `pnpm typecheck`
  - [ ] `pnpm test`（新增 `packages/core/test/embed.test.ts`：合法/非法 hello、未知能力忽略、未知消息忽略、协议比较）
  - [ ] `pnpm knip`
  - [ ] `pnpm depcheck`（`no-circular` 0）
  - [ ] `pnpm bundle && python3 e2e/embed.py`（现有检查全绿；消息收发与今天一致）
- **风险/回退**：来源校验只收紧到“已知 origin 才比较”，不改变 `e.source` 主判断；若 e2e 发现消息被丢，回退本 commit 即可。

### 第 2 步：协议版本与 hello / ready 能力协商（已实施）

- **改动**：`apps/server/src/layout.ts` 的 `PROTOCOL = 2`；`host.ts` 处理 `hello`，`ready` 加 `capabilities`；`docs/en|zh/embedding.md` 更新；`e2e/embed.py` 改协议断言并新增 hello 用例。
- **接口**：§2.2 的 `hello` / `ready`。
- **验证清单**（先跑 4.0 的公共命令）：
  - [ ] 清单、ready 行、`/api/health` 的 `protocol` 都是 2
  - [ ] mock 宿主发 `hello` 后，`ready.capabilities` 含编辑器支持的能力
  - [ ] `hello` 里的未知能力、未知消息都不引发错误，也不改变行为
  - [ ] 不发 `hello` 时，`open` / `set-theme` / `set-language` / `location` 与第 1 步完全一致
  - [ ] `pnpm bundle && python3 e2e/embed.py`
- **风险/回退**：宿主若钉死 1，改回常量即可；消息仍是可忽略新增。

### 第 3 步：`save-file` 桥（按需，未实施）

- **改动**：`local.ts`：`catchFile` → `saveFileWithHost` → `<a download>`；`downloadUrl` 只对能拿到 Blob 的调用走宿主（画布导出改成传 Blob）；`host.ts` 管理 `id`、待回执 Blob、`save-file-result` 回退。
- **接口**：`save-file` / `save-file-result`。
- **验证清单**（先跑 4.0 的公共命令）：
  - [ ] mock 宿主声明 `saveFile` 后点“导出 PNG”：宿主收到 `{ name, type, data }`，`data.text()` / `arrayBuffer()` 能读出内容
  - [ ] 宿主回 `save-file-result { ok: false }`：编辑器回退，Playwright `page.wait_for_event('download')` 收到文件
  - [ ] 不发 `hello`：仍是下载事件，不出现 `save-file`
  - [ ] `pnpm e2e export_image`（图片导出回归）
  - [ ] `pnpm bundle && python3 e2e/embed.py`
- **风险/回退**：大 Blob 内存、对象 URL 提前 revoke；待回执最多 60 秒，失败即回退；出问题去掉宿主分支即可。

### 第 4 步：`open-external`（按需，未实施）

- **改动**：新增 `openExternal()` 统一入口（校验 `http`/`https`/`mailto`），替换 `presentState.ts`、`canvas/view.ts`、`docs/DocEditor.tsx`、`docs/FormatControls.tsx`、`canvas/FilesPane.tsx`、`slides/exportDeck.tsx` 的 `window.open` 外链；演示者控制台和 PDF 打印窗保持原样（需要窗口句柄）。
- **接口**：`open-external`。
- **验证清单**（先跑 4.0 的公共命令）：
  - [ ] mock 宿主声明 `openExternal`，点文档外链：宿主收到 `{ url }`，页面不弹新窗口
  - [ ] 不声明能力：Playwright 的 `page.on('popup')` 捕到新窗口（与今天一致）
  - [ ] `javascript:` / `data:` 等非法 scheme 不发送
  - [ ] `pnpm e2e docs slides`（文档与演示中的外链回归）
  - [ ] `pnpm bundle && python3 e2e/embed.py`
- **风险/回退**：宿主声明但不处理会让链接“没反应”；能力即承诺，文档写明；回退为 `window.open`。

### 第 5 步：`selection` / `run-state` / `notify`（按需，未实施）

- **改动**：`host.ts` 订阅选中与页变化（节流 120ms）发 `selection`；在 Claude Code 运行开始结束处发 `run-state`（用 store 订阅，不 import store 由 host 直接读，避免循环）；`toast()` 额外发 `notify`。
- **接口**：§2.2 三条消息。
- **验证清单**（先跑 4.0 的公共命令）：
  - [ ] 选中一个元素后收到 `selection`：`project` / `kind` / `page` / `count` / `primary` 正确，且节流后不刷屏
  - [ ] 用假 `claude` 跑一次：收到 `run-state { running: true }` 与随后的 `{ running: false }`
  - [ ] 一次错误 toast：收到 `notify { level: 'error', text }`；页内 toast 照常显示
  - [ ] 未声明能力时三条消息都不发
  - [ ] `pnpm e2e fast chat_panel`
  - [ ] `pnpm bundle && python3 e2e/embed.py`
- **风险/回退**：消息太吵；节流 + 只在能力声明时发；各条独立，可单独回退。

### 第 6 步：宿主示例页与 e2e 扩面（已实施）

- **改动**：`e2e/embed.py` 的宿主页升级为可复用 fixture：发 `hello`、接收已启用的能力消息，记录消息；增加多段前缀 `/apps/design/<key>`、两个 iframe 两个项目的隔离、主题/语言、"未知消息忽略"。第 3–5 步没启用时，只断言已启用的部分，不给未实现的能力写空用例。
- **验证清单**（先跑 4.0 的公共命令）：
  - [ ] 多段前缀 `/apps/design/<key>` 下：编辑器页面、`prefix/sandbox/*`、`prefix/api/projects/<p>/raw/*` 都能取到
  - [ ] 同一宿主页里两个 iframe 打开两个项目：`selection` 的 `project` 不串，主题/语言各自生效
  - [ ] 未知消息、错误 `hello`、宿主回 `ok:false` 都不影响另一个 iframe
  - [ ] `docs/en|zh/embedding.md` 与本文同步，`docs/en|zh/development.md` 的套件行更新
  - [ ] `pnpm bundle && python3 e2e/embed.py`
  - [ ] `pnpm e2e docs slides motion`（跨类型回归）
- **风险/回退**：e2e 自起服务、不占固定端口；不与他人进程冲突。

### 回退与总则

- 本地验证优先，不依赖夜间 CI；e2e 用唯一的 `DC_E2E_OFFSET`，新 worktree 先 `pnpm install`，不动别人的进程。
- 每步独立 commit；协议常量、消息分支、`hello` 能力表都可单独去掉；没有数据迁移。
- 一条新消息只有在宿主声明对应能力时才发；删掉能力声明就退回浏览器行为。

## 5. 明确不做

- 后端 Go 化、端口隔离、反向代理实现；这些是宿主侧（TB）的事，本仓库只保证前缀和流式响应可用。
- 编辑器自己的登录/鉴权、多人协作、远程部署。
- 不改任何一类的 UI、文件格式、写回引擎；不动 chat/composer（#94）和 core（#95）的文件。
- 不动 skills、PR #471、CI 基线配置。
- 不引入系统 `Notification` API；只给宿主一条 `notify` 消息，由宿主决定怎么显示。
- 不把编辑器改成可嵌入的 React 组件；仍是 iframe + HTTP 子进程。
- 不新增“导航”消息：整页加载 + `location` 镜像已经够用，多一条会形成第二个地址源。
- 不在本阶段隐藏编辑器自己的主题/语言菜单（那是 UI 变更，且需要 `hello.theme/language` 作为依据）。
- 桌面端是否要求“不装 Node”属于另一条产品决策，不在本方案内；本方案的协议选择不依赖它。

## 6. 待定问题

1. **`save-file-result` 超时**：宿主弹保存对话框可能很久；本文不设超时、只认 `ok:false`，60 秒后释放待回执 Blob。是否接受？
2. **`selection` 的深度**：只发项目/页/数量/主选中的 id 与类型，不发源码、不发名称；宿主需要更多时再扩。
3. **宿主拥有主题/语言时隐藏编辑器入口**：UX 原则 2/12 支持隐藏，但属于 UI 变更；放在后续独立 PR，用 `hello.theme` / `hello.language` 驱动。
4. **`DC_FRAME_ANCESTORS` 默认值**：默认不发（兼容独立预览），宿主显式设置；是否要在 bundle 的宿主说明里列为“强烈建议”。
5. **同一 tab 两个编辑器的 `sessionStorage`**：页面剪贴板共享是刻意行为；是否需要按实例命名空间隔离（会破坏跨项目粘贴），暂不隔离，文档写明。
