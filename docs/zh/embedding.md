<p align="right"><a href="../en/embedding.md">English</a> · <b>简体中文</b></p>

# 嵌入到其他应用

Tingly Design 可以跑在别的应用里，就像 Tingly Box 把它挂成自己控制台里的一页。宿主随自己发布一个打包好的文件夹，以子进程启动它，把一个路径前缀转发给它，再用 iframe 嵌入编辑器。编辑器不关心宿主是谁：一切都走下面的约定。

```
 宿主（如 Tingly Box，:12580）                          tingly-design 包（node server.mjs）
 ┌───────────────────────────────┐   /design/*  ──→    ┌───────────────────────────────────┐
 │ 自己的页面，里面一个 <iframe   │                     │ 编辑器、API、沙箱，全部            │
 │ src="/design/?theme=…">       │ ←── postMessage ──→ │ 在 DC_BASE_PATH=/design 之下       │
 └───────────────────────────────┘                     │ 文件在 DC_PROJECTS                 │
         模型网关  ←──── ANTHROPIC_BASE_URL ────────── │ Claude Code                        │
                                                       └───────────────────────────────────┘
```

## 1. 打包

```bash
pnpm bundle        # 先构建，再写出 dist/tingly-design/
```

| 路径 | 是什么 |
|---|---|
| `cli.mjs` | 打进了全部依赖的 `tingly-design` 命令（npm 包的 `bin`，见[命令行](./cli.md)），只需要 Node（版本见清单里的 `node`）。 |
| `server.mjs` | 就是 `tingly-design serve`：只起服务端，给宿主用。 |
| `tingly-design.json` | `{ name, version, protocol, entry, node }`：启动前先核对 `protocol`。 |
| `editor/`、`sandbox/` | 构建好的编辑器和画板运行时。 |
| `scripts/`、`.claude/skills/` | 交给 Claude Code 时它要读的格式说明和要跑的脚本。 |

包里不带示例项目，服务端也不会自己往里放任何项目：项目文件夹里就是宿主或用户放进去的东西。

这个文件夹可以拷到任何地方，不需要本仓库，也不需要 `node_modules`。

发布过的版本有现成的：GitHub release 上的 `tingly-design-<ver>.tgz` 和它的 `.sha256`，或者 npm 包 `@tingly-dev/tingly-design`（也以 `tingly-design` 发布，内容相同）。解开后是 `package/`，就是这个文件夹，另外带 `LICENSE`（Apache-2.0）、`NOTICE` 和 `THIRD_PARTY_LICENSES.txt`（打进包里的依赖的许可证声明）。

示例是同一个 release 上单独的下载：`tingly-design-examples-<ver>.tar.gz` 和它的 `.sha256`，由 `pnpm examples` 从仓库的 `projects/` 生成。解开后把想要的项目复制进 `DC_PROJECTS`（归档里的 `examples/` 文件夹就是它们）；服务端不会自己安装。见 `.design/packaging-examples.md`。

## 2. 启动

用下面这些环境变量运行 `node <包>/server.mjs`：

| 变量 | 宿主设成 |
|---|---|
| `PORT` | `0` 让服务端自己挑空闲端口（从就绪行读出来），或固定端口。 |
| `DC_HOST` | 不用设：服务端只监听 `127.0.0.1`，对外的是宿主。 |
| `DC_BASE_PATH` | 挂载的前缀，如 `/design`。可以是多段（`/apps/design/<key>`）；所有路由、编辑器和资源都挪到完整前缀下面；只访问前缀本身会跳到 `前缀/`。转发时路径原样保留。 |
| `DC_PROJECTS` | 宿主数据目录里的一个文件夹，如 `~/.tingly-box/design/projects`。不存在时会建一个空文件夹；服务端从不往里放项目。不设时，包把项目放在 `~/.tingly-design/projects`，不放在包自己的文件夹里（升级会替换它）。运行期间服务端会在那里放一个 `.server.json`，同一个文件夹上的 `tingly-design open` 和 `new` 会交给它（见[命令行](./cli.md#编辑器已经打开时)）。 |
| `DC_LINKS` | 设为 `0` 时所有项目都只在 `DC_PROJECTS` 里。否则可以在启动页打开这台机器上任意位置的项目文件夹，或在那里新建；这些文件夹记在 `DC_PROJECTS/.links.json`，留在原处。 |
| `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` | 宿主的模型网关和它的令牌。当网关是 Tingly Box 时，「交给 Claude Code」用同一个令牌让 `claude` 走 Box 的 `claude_code` 路由（`<box>/tingly/claude_code`），Box 的配置档、用量和额度才生效。人在 **AI 模型设置** 里显式保存的选择优先于它。 |
| `DC_CLAUDE_BASE_URL`、`DC_CLAUDE_API_KEY`（也接受 `DC_CLAUDE_AUTH_TOKEN`） | 给 Claude Code 单独的 endpoint，用于它不该跟随宿主网关或 Box 路由的时候；优先于上面的网关，低于已保存的选择。 |
| `DC_DELEGATE_MODEL` | 网关给 Claude Code 用的模型名。 |
| `DC_CLAUDE_COMMAND` | `claude` 命令的位置（路径或名字）；`DC_CLAUDE_BIN` 是别名。不设时服务端在 PATH（Windows 按 `PATHEXT`）和常见安装目录里找。 |
| `DC_IMAGE_BASE_URL`、`DC_IMAGE_MODEL`、`DC_IMAGE_API_KEY`、`DC_IMAGE_ENABLED` | 可选：OpenAI 风格的图片网关（`<base>/images/generations`、`<base>/images/edits`）、它的模型名和密钥。Tingly Box 的是 `http://localhost:12580/tingly/imagegen/v1`。不设时，ImageGen 那张卡有自己的地址和密钥，和 Claude Code 那张卡一样；只有宿主的 `ANTHROPIC_BASE_URL` 是 Tingly Box 时，图片用 Box 的图片地址和 `ANTHROPIC_AUTH_TOKEN`。 `DC_IMAGE_ENABLED=0` 对所有项目关闭图像生成，设置原样保留。|
| `DC_LOG_LEVEL`、`DC_LOG_FORMAT` | 服务端日志：`error`、`warn`、`info`（默认）、`debug` 或 `silent`；`json` 表示 stderr 每行一个对象。见[开发](./development.md#服务端日志)。 |
| `DC_CONFIG` | 编辑器“AI 模型设置”保存到哪个文件（默认是 `DC_PROJECTS` 旁边的 `.tingly-design/ai.json`；没设 `DC_PROJECTS` 时是 `~/.tingly-design/ai.json`）。宿主在上面设的值优先于它，设置对话框里那一项显示为“由宿主设定”，不可改。 |
| `DC_THEME` | 用户还没挑主题时的默认外观（预设名或 JSON，见[主题](theming.md)）。 |
| `DC_LANG` | 链接和用户都没定语言时的界面语言（`en` 或 `zh`，也认 `zh-CN` 这类写法）。不设时跟随浏览器，再退回英文。 |
| `DC_EXIT_WITH_STDIN` | 设为 `1`，并把 stdin 接成宿主一直开着的管道：管道一关服务端就退出，宿主崩溃也不会留下孤儿进程。 |
| `DC_FRAME_ANCESTORS` | 可选：CSP `frame-ancestors` 列表，如 `'self' https://box.example`。设了才拒绝未点名的嵌入方；不设不发这个头。 |

开始监听时它打印一行：

```
TINGLY_DESIGN_READY {"port":41873,"basePath":"/design","version":"0.1.0","protocol":2}
```

`GET <前缀>/api/health` 返回同样的 `version`、`protocol`、`basePath`，以及 `claude` 命令是否可用。`SIGTERM`（或关闭 stdin）会停掉它和它启动的 Claude Code。

Claude Code 在包的文件夹里运行，从那里找到格式说明；项目文件夹在包外时会加上 `--add-dir`，从别处打开的项目也会。项目文件夹在 git 仓库里时可以提交，不在时会说明原因。

## 3. 转发请求

把 `<前缀>/*` 转发到 `http://127.0.0.1:<端口><前缀>/*`，路径、查询串和请求体原样不动，响应不要缓冲：`<前缀>/api/projects/<p>/events` 是 SSE 流。

服务端自己没有登录。宿主有登录的话，在转发层检查。画板跑在不透明源的沙箱 iframe 里，它们的请求不带 cookie：`GET <前缀>/sandbox/*`（开源的运行时）和 `GET <前缀>/api/projects/<p>/raw/*`（项目的图片和字体）要免检放行，否则画布画不出来。

## 4. 和嵌入的编辑器通信

嵌入 `<前缀>/`（或 `<前缀>/?p=<项目>` 直接打开一个）。消息是带 `type` 的普通对象；编辑器只听父窗口（或打开它的窗口）。

宿主发：

| 消息 | 作用 |
|---|---|
| `{ type: 'tingly-design:open', project: 'tingly-box-console-canvas', surface: 'console' }` | 打开一个项目；`project: null` 回到启动页。可选的 `surface`（`portal`、`console`、`preview`）说明宿主指的是哪个产品面：完整的 `search` 优先，合法的 `project` 打开它的控制台，没有项目则回门户。这一版展示不了的面（没有项目的 `console`、还没有路由的 `preview`）保持不动；不认识的值忽略。 |
| `{ type: 'tingly-design:open', search: '?p=tingly-design-intro-slides&s=box' }` | 还原宿主记下的完整地址（见下面的 `location`）。 |
| `{ type: 'tingly-design:set-theme', theme }` | 应用一个主题直到页面刷新；`theme` 是预设名、令牌或 Tingly Box 的调色板（见[主题](theming.md)）。 |
| `{ type: 'tingly-design:set-language', language: 'zh' }` | 切换界面语言直到页面刷新；认 `zh-CN`、`en-US` 这类标签，不认识的语言忽略。也可以在嵌入地址上带 `?lang=zh`。 |
| `{ type: 'tingly-design:hello', protocol, capabilities }` | iframe 加载后尽快发：约定版本，以及宿主愿意代替浏览器做的事（`saveFile`、`openExternal`、`notify`、`selection`、`runState`、`theme`、`language`）。不认识的能力忽略；不发 `hello` 时编辑器保持浏览器行为。 |

编辑器发：

| 消息 | 时机 |
|---|---|
| `{ type: 'tingly-design:ready', version, protocol, project, search, language, capabilities, surface, kind? }` | 每次页面加载：启动页（`project: null`，`surface: 'portal'`）或某个项目（`surface: 'console'`，项目文件能认出类型时带 `kind`）；`language` 是当前界面语言，`capabilities` 是这一版编辑器认识的宿主能力。 |
| `{ type: 'tingly-design:location', project, search }` | 项目里的地址变了（换了幻灯片、标签页、视图）。 |
| `{ type: 'tingly-design:theme-changed', theme: { id, mode, scheme, name } }` | 任何主题变化，包括用户自己挑的。 |
| `{ type: 'tingly-design:language-changed', language }` | 任何语言变化，包括用户在外观菜单里选的。 |

`ready.surface` 说明这一帧挂的是哪个产品面：`portal`（首页）、`console`（一个项目的编辑器），或 `preview`（预留给预览路由，这一版没有，不会发出）。`kind` 是 `design`、`slides`、`design-system`、`dashboard`、`docs`、`motion` 之一；没有打开项目、或项目文件认不出类型时省略。控制台在项目的类型确定（或打开失败）之后才发 `ready`，所以每次页面加载仍只有一条，信息是完整的。忽略这些字段的旧宿主行为与以前完全一致。

宿主把 `search` 记进自己的地址（`/design?p=tingly-design-intro-slides&s=box`），返回键、刷新和分享链接就都能用：加载时嵌入 `<前缀>/` 加上这段 search 即可。

打开项目是 iframe 里的一次页面加载，所以每个 `open` 之后都会来一条 `ready`。

编辑器发出的消息，在浏览器能告诉它父页面源时（`location.ancestorOrigins`，取不到则用 referrer）只发给那个源；拿不到时（`wails://`、`file://`、referrer 被剥掉）退回 `'*'`。收到的消息只接受父窗口或打开它的窗口，知道源时还要求源匹配。

## 5. 宿主要提供什么

- **直接嵌入编辑器页面。** 画板自己会进沙箱；不要把编辑器这一帧放进不透明源的 `sandbox`。必须 sandbox 时保留 `allow-same-origin allow-scripts allow-downloads allow-popups allow-modals allow-forms`。
- **放开浏览器能力。** `allow="clipboard-write; fullscreen"`；演示者视图和打印降级会开新窗口，需要用户手势，sandbox 下还要 `allow-popups`。
- **键盘。** 打开项目后把焦点给 iframe；它聚焦时宿主不要再处理全局快捷键（编辑器只听自己的 window）。
- **安全上下文。** 用 HTTPS 或 localhost；剪贴板和全屏需要。
- **存储。** 第三方 iframe 的存储可能被分区或拒绝；编辑器照常工作，只是记得少一些。
- **流式响应。** `<前缀>/api/projects/<p>/events` 不要缓冲。
- **嵌入策略。** 设置 `DC_FRAME_ANCESTORS` 为宿主的源；不设就不发 CSP 头。
- **一个项目文件夹一个服务器进程。** 同一 `DC_PROJECTS` 上两个进程会争 watcher 和 `.server.json`。

## 6. 独立运行与嵌入

同一个包两种跑法；唯一的开关是 `window.parent !== window`。

| | 独立运行 | 嵌入 |
|---|---|---|
| 消息 | 无 | 发 `ready`、`location`、`theme-changed`、`language-changed`；收 `hello`、`open`、`set-theme`、`set-language` |
| 主题与语言 | 编辑器自己的外观菜单 | 宿主可以下发；编辑器的入口保留，后续版本才隐藏 |
| 保存与外链 | `<a download>`、`window.open` | 相同，直到宿主对应能力实现 |
| 地址 | `?p=` 和编辑器自己的 `replaceState` | 宿主用 `ready`/`location` 里的 `search` 镜像 |
| 存储 | 本源的 `localStorage` / `sessionStorage` | 相同，可能被顶层站点分区 |

每一帧有自己的 window 和 store。同源的多个 iframe 共享 localStorage，同一 tab 共享 sessionStorage。演示频道按项目名，所以两个窗口打开同一项目会同步演示。

## 版本

`protocol`（清单、就绪行和 `/api/health` 里都有）在加入 `hello` 握手和 `ready` 的 `capabilities` 后升到 **2**。不发 `hello` 的宿主仍能工作，走浏览器行为；但宿主遇到不认识的 protocol 应拒绝启动。老宿主可以忽略的新增不改这个数：`ready` 上的 `surface` / `kind` 和 `open` 上可选的 `surface` 就是这样加的。

---

返回 [README](../../README.zh-CN.md)
