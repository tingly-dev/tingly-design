# 可选的 API token

状态：**已实施**。实现见 `packages/core/src/apiContract.ts`、`apps/editor/src/api.ts`、`apps/server/src/app.ts`；测试在 `packages/core/test/apiContract.test.ts`、`packages/core/test/transport.test.ts`、`apps/server/test/contract.test.ts`。

## 1. 问题

编辑器与后端之间的契约（[suite-architecture.md](./suite-architecture.md) §2.4）原来没有身份概念：本地服务端只监听回环地址，谁都能调。宿主嵌入时通常由转发层做登录，但一个**独立的后端实现**（不是本地文件系统那一个）可能需要一条最小的凭证，用来区分“这个页面可以调 API”和“别的页面或进程也可以调”。要的是**可选**的一层，不是登录体系：不设时行为和地址逐字不变，设了才校验。

## 2. 契约

- 凭证只有一种形状：`Authorization: Bearer <token>`。core 提供 `authHeaders({ token })` 生成这个头（空 token 什么都不加），`bearerToken(header)` 反向读出（scheme 大小写不敏感）。服务端校验用常量时间比较。
- 客户端把 token 当数据注入：`browserTransport({ token })`（`apps/editor/src/api.ts`）给每个请求加头；`browserTransport({ tokenSource })` 用于会变化的来源；默认的单例 `api` 读 `apiAuth.token`（宿主或自定义构建在第一个请求前设置），默认无。`@dc/api-client` 的 `createApi(transport, server)` 保持与认证无关，换一个 transport 就换一种凭证。
- 没有 token 时不发这个头；路径、URL、请求体、响应形状都不变。
- 服务端 `DC_API_TOKEN` 每次请求读取（测试可以在同一个进程里开关）。未设置 → 一律放行；设置 → `/api/*` 和 `/mcp` 缺 token 或 token 错都返回 `401`，body 沿用 `HttpError` 的形状：`{ error, code: 'unauthorized' }`，`errors.unauthorized` 有中英文。

## 3. 为什么是头，不是 cookie 或查询串

- **cookie**：画板跑在不透明源的沙箱 iframe 里，本来就不带 cookie；桌面宿主是跨站 iframe，第三方 cookie 也不可靠（见 [tingly-box-integration.md](./tingly-box-integration.md) §4.2）。
- **查询串**：子资源（图片、字体、沙箱请求）不容易统一加上，而且会进日志和分享链接。
- **头**：普通 API 请求都能带；唯一的例外是 `EventSource`，它只能给 URL。所以事件流额外接受 `?token=`（`withTokenQuery`），编辑器只在有 token 时附加——否则地址和现在一模一样。

## 4. 范围与例外

校验覆盖 `/api/*` 和 `/mcp`（HTTP 的 MCP 与普通请求一样带头）。两类 **GET 文件地址保持开放**，因为浏览器加载它们时加不了请求头：

- `GET /api/projects/<p>/raw/*`：图片、字体，以及沙箱 iframe 自己拼出来的相对路径；
- `GET /api/projects/<p>/entry`：文件面板的预览和缩略图（`<img>`、`<a>`、`Image` 加载）。

`/sandbox/*` 本来就是静态资源，保持开放。服务端渲染产物的下载（`renderedBlob`）改走 transport，因此带得上头。只读预览的限制不变：客户端在发出写请求前就拦下，和 token 无关。

## 5. 非目标

- 不做会话、登录页、用户或权限体系；token 是部署级的一把钥匙，不是每个用户一把。
- 不改宿主消息协议（`hello` / `ready` 等），也不给 iframe 地址自动加 token。
- 不把 `DC_API_TOKEN` 放进 `DC_CONFIG`：它和注入的密钥同类，属于启动契约（见 [config-env.md](./config-env.md)）。

## 6. 还开着的

- 打包后的编辑器自己不会凭空拿到 token：需要宿主集成或自定义构建去设置 `apiAuth.token`，或直接构造 `browserTransport({ token })` 交给 `createApi`。Tingly Box 的“前缀即凭证”方案不依赖它，见 [tingly-box-integration.md](./tingly-box-integration.md) §4.2。
- 命令行里需要打开 Chrome 跑编辑器菜单的导出（`check --snapshots`、PPTX/PDF 等）用的是同一个窗口；服务端设了 token 时，这个窗口也必须拿到 token，否则它自己的 API 调用会被拒绝。进程内的命令（`open` / `new` / `check` / `list`）不受影响。交给 Claude Code 的脚本（`image-gen.mjs`、`new-project.mjs`）从继承的 `DC_API_TOKEN` 取 token，已经带上。
- token 轮换需要重启服务端或重设客户端；没有刷新机制。
