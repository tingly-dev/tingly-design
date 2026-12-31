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

## React 编辑器导入导出

浏览器导出默认可见。`features={{ export: false }}` 隐藏导出入口，不影响导入。使用 npm `0.261214.1700` 时，后端不提供服务端导出需显式设 `export: true` 才能打开本地导出菜单。这不会启用服务端 PDF、项目归档或精确视频渲染；PDF 可通过浏览器打印保存。

新版编辑器按存储权限开放本地文件导入。例如，向打开的幻灯片追加 PowerPoint 只需 `write` 和 `keepUpload`（Go v0.1.0 单文件上传上限 20 MiB，包括原件）。这不会给宿主自建的门户增加项目导入入口。

## React 编辑器作为页面渲染器

Go 服务端的关联页面（`Options.Pages`，见 `go/README.md`）需要一个页面：打开项目，并把导入 / 导出菜单作为 `window.tinglyDesign`（`exports()`、`pick(what)`、`run(id)`）提供出来。嵌入 React SDK 的宿主不必为此再托管独立版编辑器：给渲染器单独一个路由，在其中挂载带 `features.headless` 的 SDK 编辑器即可：

```tsx
// 例如 /design/render?p=<project>&lang=<lang>，只给渲染器的浏览器打开
const q = new URLSearchParams(location.search);
<DesignProvider client={client} language={q.get('lang') ?? undefined} features={{ headless: true, agent: false, git: false }}>
  <DesignEditor project={q.get('p')!} />
</DesignProvider>
```

把渲染器指向这个路由（参考实现 `ChromeRenderer` 的 `Editor`）；它会加上 `?p=` 与 `&lang=`，等 `window.tinglyDesign` 出现后运行菜单项。保留顶栏（菜单在顶栏里），`export` 不要设。`headless` 默认关闭：脚本 API 只在要求它的挂载存在期间可用，卸载即移除。它不带来任何新权限：菜单项就是菜单自己的那些，用页面已有的会话调用 API，作品仍在沙箱 frame 里绘制。这个路由与编辑器使用同一会话，不必放进导航。`apps/editor/test/render-host.tsx` 就是这样一个页面，`LINKED_EDITOR=sdk python3 -I apps/editor/test/backend_linked.py` 用 Go 服务端实测它。

## React 编辑器的语言与页面样式

在 `DesignProvider` 上用 `language`（BCP 47 标签，如 `zh-CN`）传入控制台的语言；挂载期间编辑器跟随它，无法识别的标签保持编辑器自己的语言。用 `theme` 传入浅色/深色模式（预设 id，如 `light`、`dark`、`claude`、`ds`，或 `system`）：编辑器只在自己的元素和弹层上按它绘制，不改动宿主页面。请在宿主的全局重置之后引入 `styles.css`（懒加载的编辑器分块自然如此）：编辑器在自己的范围内恢复控件的浏览器默认外边距和内边距，使用自带的 Inter 副本（`styles.css` 以相对路径引用 `sdk/fonts/` 里的 woff2 文件：Vite 构建时会自动复制，esbuild 需配置 `loader: { '.woff2': 'file' }`），按键和对话框只在编辑器内生效，因此在宿主导航旁的表现与独立版一致。

## React 新建弹窗

使用 React 19 的宿主可以从小卡片直接打开原生弹窗。保持 client 实例稳定，不用挂载编辑器、Provider 或 iframe，也不用部署 sandbox。`tingly-design/react` 同样导出该组件及其属性类型。

```tsx
import { useState } from 'react';
import { createDesignClient } from 'tingly-design/client';
import { DesignCreateProjectDialog, type DesignCreateProjectDialogProps } from 'tingly-design/react/create';
import 'tingly-design/styles.css';

const client = createDesignClient({ baseUrl: '/design' });
type Kind = NonNullable<DesignCreateProjectDialogProps['initialKind']>;

function Cards({ cards, open }: { cards: { kind: Kind; label: string }[]; open(name: string): void }) {
  const [draft, setDraft] = useState<{ kind: Kind; id: string }>();
  return <>
    {cards.map(({ kind, label }) => <button key={kind} type="button"
      onClick={() => setDraft({ kind, id: crypto.randomUUID() })}>{label}</button>)}
    {draft && <DesignCreateProjectDialog client={client} initialKind={draft.kind}
      projectName={draft.id} language="zh" onCancel={() => setDraft(undefined)}
      onCreated={name => { setDraft(undefined); open(name); }} />}
  </>;
}
```

`initialKind` 默认为 `design`，另有 `slides`、`motion`、`docs`、`dashboard`、`design-system`。`language` 只控制弹窗语言（默认 `en`，可选 `zh`），不改变 HTTP 请求语言。省略 `projectName` 时展示原生目录名字段，有列表权限才预查重名。传入时使用固定目录名，不读取列表，标题独立；名字由 1–64 个 ASCII 字母、数字、连字符或下划线组成，首字符为字母或数字。

弹窗先检查服务能力，自行提交受管空白项目，失败保留输入供重试。有能力表时须同时允许 `createProject` 和 `write`。仅画布、幻灯片和动效可选尺寸（每边 1–7680 整数像素）。有上传和写入权限时，看板可导入 CSV、TSV 或 JSON。若创建后导入失败，可仅重试导入，或打开已创建的看板。服务能力含 `templates`（或未给能力表）时，画布、幻灯片和文档还会列出起始模板，卡片是静态预览；选中模板会预填标题并隐藏尺寸。路径、Git、起始风格及安装设计系统仅在独立版按能力提供。取消或成功时由宿主卸载；用**返回的名称**打开项目，不要再次提交。

## 1. 打包

```bash
pnpm bundle        # 先构建，再写出 dist/tingly-design/
```

| 路径 | 是什么 |
|---|---|
| `cli.mjs` | 打进了全部依赖的 `tingly-design` 命令（npm 包的 `bin`，见[命令行](./cli.md)），只需要 Node（版本见清单里的 `node`）。 |
| `server.mjs` | 就是 `tingly-design serve`：只起服务端，给宿主用。 |
| `tingly-design.json` | `{ name, version, protocol, entry, node }`：启动前先核对 `protocol`。 |
| `editor/`、`sdk/`、`sandbox/` | 独立编辑器页面（运行 `sdk/spa.js` 的外壳）、编辑器唯一的一份构建（也是 React SDK）和画板运行时。 |
| `scripts/`、`.claude/skills/` | 交给 Claude Code 时它要读的格式说明和要跑的脚本。 |

包里不带示例项目，服务端也不会自己往里放任何项目：项目文件夹里就是宿主或用户放进去的东西。

这个文件夹可以拷到任何地方，不需要本仓库，也不需要 `node_modules`。

发布过的版本有现成的：GitHub release 上的 `tingly-design-<ver>.tgz` 和它的 `.sha256`，或者 npm 包 `@tingly-dev/tingly-design`（也以 `tingly-design` 发布，内容相同）。解开后是 `package/`，就是这个文件夹，另外带 `LICENSE`（Apache-2.0）、`NOTICE` 和 `THIRD_PARTY_LICENSES.txt`（打进包里的依赖的许可证声明）。

示例是同一个 release 上单独的下载：`tingly-design-examples-<ver>.tar.gz` 和它的 `.sha256`，由 `pnpm examples` 从仓库的 `projects/` 生成。解开后把想要的项目复制进 `DC_PROJECTS`（归档里的 `examples/` 文件夹就是它们）；服务端不会自己安装。见 `.design/packaging-examples.md`。

## 2. 启动

用下面这些环境变量运行 `node <包>/server.mjs`：

| 变量 | 宿主设成 |
|---|---|
| `PORT` | `0` 让服务端自己挑空闲端口（从就绪行读出来），或固定端口；配置里的 `server.port` 是默认值。 |
| `DC_HOST` | 不用设：服务端只监听 `127.0.0.1`（或配置里的 `server.host`），对外的是宿主。 |
| `DC_BASE_PATH` | 挂载的前缀，如 `/design`。可以是多段（`/apps/design/<key>`）；所有路由、编辑器和资源都挪到完整前缀下面；只访问前缀本身会跳到 `前缀/`。转发时路径原样保留。 |
| `DC_PROJECTS` | 宿主数据目录里的一个文件夹，如 `~/.tingly-box/design/projects`。不存在时会建一个空文件夹；服务端从不往里放项目。不设时，包把项目放在 `~/.tingly-design/projects`，不放在包自己的文件夹里（升级会替换它）。运行期间服务端会在那里放一个 `.server.json`，同一个文件夹上的 `tingly-design open` 和 `new` 会交给它（见[命令行](./cli.md#编辑器已经打开时)）。 |
| `DC_CONFIG` | 唯一的配置文件（见下）。默认是 `DC_PROJECTS` 旁边的 `.tingly-design/config.json`；没设 `DC_PROJECTS` 时是 `~/.tingly-design/config.json`。 |
| `DC_EXIT_WITH_STDIN` | 设为 `1`，并把 stdin 接成宿主一直开着的管道：管道一关服务端就退出，宿主崩溃也不会留下孤儿进程（配置里的 `server.exitWithStdin` 是默认值）。 |
| `DC_ROOT` | 很少用：包不在 `server.mjs` 所在目录时，指到包目录。 |
| `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_API_KEY` | 宿主的模型网关和它的令牌。当网关是 Tingly Box 时，「交给 Claude Code」用同一个令牌让 `claude` 走 Box 的 `claude_code` 路由，Box 的配置档、用量和额度才生效。 |
| `DC_CLAUDE_API_KEY`、`DC_IMAGE_API_KEY` | 部署注入的 Claude Code 自己的 endpoint 密钥和 ImageGen 密钥；配置的 `ai` 分区也能存，环境变量优先。 |
| `DC_API_TOKEN` | 可选。设置后每个 API 请求都要带上它（`Authorization: Bearer <token>`）；不设时请求和以前逐字一致。见[API token](#api-token)。 |

其余设置——编辑器的主题和语言、日志、Chrome 和 ffmpeg、版本保留、AI 连接和模型——都在 `DC_CONFIG` 里。旧的 `DC_THEME`、`DC_LANG`、`DC_LINKS`、`DC_FRAME_ANCESTORS`、`DC_LOG_*`、`DC_CHROME*`、`DC_FFMPEG`、`DC_VERSIONS_*`、`DC_CLAUDE_*`（密钥除外）和 `DC_IMAGE_*`（密钥除外）已经不再读取：改到文件里。

## 配置文件

`DC_CONFIG` 是一个 JSON 文件。启动契约字段（`PORT`、`DC_HOST`、`DC_BASE_PATH`、`DC_EXIT_WITH_STDIN`）和注入的密钥以环境为准，其余都来自文件。

```json
{
  "version": 1,
  "editor": { "theme": "dark", "lang": "zh" },
  "server": {
    "links": true,
    "frameAncestors": "'self' https://box.example",
    "port": 8787,
    "host": "127.0.0.1",
    "basePath": "/design",
    "exitWithStdin": true
  },
  "log": { "level": "info", "format": "text" },
  "tools": { "chrome": "/usr/bin/chromium", "chromeSandbox": true, "ffmpeg": "ffmpeg" },
  "versions": { "everyMs": 300000, "debounceMs": 1500, "keep": 30, "days": 30 },
  "ai": {
    "claudeMode": "box",
    "claudeBoxKey": "…",
    "claudeBoxModel": "cc",
    "claudeProfile": "",
    "claudeCommand": "/usr/local/bin/claude",
    "imageBaseUrl": "http://localhost:12580/tingly/imagegen/v1",
    "imageKey": "…",
    "imageModel": "tingly",
    "imageEnabled": true,
    "delegateModel": "cc"
  }
}
```

- **`editor`**：`theme` 是预设名、内联 JSON 或 `.json` 文件路径；`lang` 是 `en`、`zh` 或 `zh-CN` 这类标签。
- **`server`**：`links: false` 让所有项目都只在 `DC_PROJECTS` 里；`frameAncestors` 是 CSP 列表；其余四项是启动默认值，环境变量优先。
- **`log`**：`level` 是 `error`、`warn`、`info`（默认）、`debug` 或 `silent`；`format: "json"` 让 stderr 每行一个对象。见[开发](./development.md#服务端日志)。
- **`tools`**：Chrome / Edge、是否使用它的沙箱、ffmpeg；没设时按常见目录和 PATH 找。
- **`versions`**：项目版本历史的保留；默认 5 分钟、1.5 秒、30 个版本、30 天。
- **`ai`**：AI 模型设置（和设置对话框写的是同一份值），外加 `delegateModel`——所有 Claude Code 标签都没有自己的模型时用它。部署注入的 `ANTHROPIC_*` 和密钥变量优先。

首启时 `DC_CONFIG` 不存在会写一份带全部默认分区的文件（`ai` 为空）；旧版扁平的 `ai.json` 会迁移一次到 `ai` 并重写。设置对话框只写 `ai`，其它分区原样保留。文件可能含密钥，所以只有所有者可读。宿主把它挂成只读时服务照常跑，密钥改从环境变量来。

开始监听时它打印一行：

```
TINGLY_DESIGN_READY {"port":41873,"basePath":"/design","version":"0.1.0","protocol":2}
```

`GET <前缀>/api/health` 返回同样的 `version`、`protocol`、`basePath`，以及 `claude` 命令是否可用。`SIGTERM`（或关闭 stdin）会停掉它和它启动的 Claude Code。

Claude Code 在包的文件夹里运行，从那里找到格式说明；项目文件夹在包外时会加上 `--add-dir`，从别处打开的项目也会。项目文件夹在 git 仓库里时可以提交，不在时会说明原因。

## 3. 转发请求

把 `<前缀>/*` 转发到 `http://127.0.0.1:<端口><前缀>/*`，路径、查询串和请求体原样不动，响应不要缓冲：`<前缀>/api/projects/<p>/events` 是 SSE 流。

服务端自己没有登录。宿主有登录的话，在转发层检查。画板跑在不透明源的沙箱 iframe 里，它们的请求不带 cookie：`GET <前缀>/sandbox/*`（开源的运行时）和 `GET <前缀>/api/projects/<p>/raw/*`（项目的图片和字体）要免检放行，否则画布画不出来。

### API token

`DC_API_TOKEN` 是给想要一层防护的部署准备的可选开关，不是登录：背后没有会话、账号或页面。不设（默认）时什么都不变——编辑器不发 token 请求头，所有地址都和以前一样。设了以后，每个 `/api/*` 请求和 `/mcp` 都要带上：

```http
Authorization: Bearer <token>
```

缺失或错误时返回 `401`，带稳定的 `code` 和一句可读的说明，和其他拒绝的响应形状一致：

```json
{ "error": "这个服务端需要 API token。请在 Authorization: Bearer 请求头里带上它。", "code": "unauthorized" }
```

有两个 GET 地址保持开放，因为浏览器加载它们时加不了请求头：`GET <前缀>/api/projects/<p>/raw/*`（图片、字体、沙箱 iframe）和 `GET <前缀>/api/projects/<p>/entry`（文件面板的预览和缩略图）。`GET <前缀>/sandbox/*` 是静态资源，和以前一样开放。项目事件流（`…/events`）还接受 `?token=<token>`，因为 `EventSource` 设不了请求头；编辑器只有带 token 时才附加它。

客户端这边 token 是可注入的数据，不是写死的常量：`apps/editor/src/api.ts` 的 `browserTransport({ token })` 把它加到每个请求上（契约客户端 `createApi(transport, server)` 在 `@dc/api-client`，不关心认证）；自己构建包的宿主在第一个请求之前设置 `apiAuth.token`。没有 token 时这个请求头就不存在。命令行和走 stdio 的 MCP 在进程内直接调用服务端，不走这层校验；走 HTTP 的 MCP 和其他请求一样带请求头。

## 4. 和嵌入的编辑器通信

嵌入 `<前缀>/`（或 `<前缀>/?p=<项目>` 直接打开一个）。消息是带 `type` 的普通对象；编辑器只听父窗口（或打开它的窗口）。

宿主发：

| 消息 | 作用 |
|---|---|
| `{ type: 'tingly-design:open', project: 'tingly-box-console-canvas', surface: 'console' }` | 打开一个项目；`project: null` 回到启动页。可选的 `surface`（`portal`、`console`、`preview`）说明宿主指的是哪个产品面：完整的 `search` 优先，合法的 `project` 打开它的控制台，没有项目则回门户。这一版展示不了的面（没有项目的 `console`、缺少预览地址的 `preview`）保持不动；不认识的值忽略。 |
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

`ready.surface` 说明这一帧挂的是哪个产品面：`portal`（首页）、`console`（一个项目的编辑器），或 `preview`（`?kind=<kind>&preview=1`）。`kind` 是 `design`、`slides`、`design-system`、`dashboard`、`docs`、`motion` 之一；没有打开项目、或项目文件认不出类型时省略。控制台在项目的类型确定（或打开失败）之后才发 `ready`，所以每次页面加载仍只有一条，信息是完整的。忽略这些字段的旧宿主行为与以前完全一致。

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
- **嵌入策略。** 在配置里设置 `server.frameAncestors` 为宿主的源；不设就不发 CSP 头。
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

## 无需编辑器的项目类型

侧栏只需 React 即可使用 `tingly-design/kinds`，不用挂载编辑器或导入其样式。`PROJECT_KINDS` 按启动页顺序排列，`ProjectKind` 与客户端共用。`getProjectKindInfo(kind, { locale, label, description })` 返回 `kind`、`label`、`description` 和语义色调 `tone`。选项均可省略，中文区域使用中文，其余默认英文。每次调用都可以覆盖文案；也可通过 `icon` 传入接收 `size`、`className` 和 `aria-hidden` 的组件。请给外层控件标注名称。

```tsx
import { PROJECT_KINDS, ProjectKindIcon, getProjectKindInfo } from 'tingly-design/kinds';

const rows = PROJECT_KINDS.map(kind => (
  <li key={kind}><ProjectKindIcon kind={kind} /> {getProjectKindInfo(kind).label}</li>
));
```

## 不需要项目的 Markdown 文档（`tingly-design/react/document`）

宿主自己持有一段 Markdown（README、笔记、自家数据库里的一个字段）时，用 `DesignDocument`：就是文档项目标签页用的那个编辑器，单独拿出来，不需要项目、后端、client、Provider 或 Portal。宿主把文本传进来、再拿回去；它不存储也不发请求。

```tsx
import { useState } from 'react';
import { DesignDocument } from 'tingly-design/react/document';
import 'tingly-design/styles.css';

function Note({ initial, save }: { initial: string; save(text: string): void }) {
  const [text, setText] = useState(initial);
  return <DesignDocument value={text} onChange={setText} onSave={save}
    readOnly={false} language="zh" theme="light" style={{ height: 600 }}
    resolveAsset={(src) => `/files/notes/${src}`}
    uploadImage={async (file) => (await myUpload(file)).path} />;
}
```

- `value` / `onChange`：受控。与上次 `onChange` 报出的不同的 `value` 会原地载入；宿主回传自己的值不会重置光标。顶部的 front matter 不进编辑器，每次 `onChange` 都原样带回。
- `onSave`：⌘S / Ctrl+S，带当前的 Markdown。保存、冲突、带着未保存修改离开，都由宿主处理。
- `readOnly`：同一个组件当查看器用：不能输入，没有工具栏、菜单和图片表单。
- `resolveAsset(src)`：相对文本写的图片（`img/a.png`）从哪个地址画；网页地址、`data:` 和 `blob:` 照原样画。不给时，相对图片照原样画。
- `uploadImage(file)`：保存用户拖入、粘贴或选择的图片，返回要写进 Markdown 的地址。不给时不能添加图片。
- `language`（`en` / `zh`）、`theme`（`light` / `dark`）、`toolbar`（默认开）、`className`、`style`、`onError`。

给这个元素一个高度（它会填满并在内部滚动）。图表（`mermaid`）和公式（`latex`）第一次用到时才加载。评论、标签页、历史、关联页面和 Claude Code 属于文档项目，不在这个入口里。`apps/editor/test/document-host.tsx` 是一个完整的宿主；`scripts/check-sdk.mjs` 把打好的 SDK 装在它旁边，做类型检查、构建，并在 Chrome 里画出来。

## 静态项目卡片

宿主自绘项目卡片时，从 `tingly-design/react/preview` 导入 `ProjectPreview` 和 `projectPreviewFromFiles`。卡片可见时在已定尺寸的容器内挂载 `<ProjectPreview kind={card.kind} preview={card.preview} fallback={icon} />`。摘要不全时可改传 `await projectPreviewFromFiles(card.kind, (await client.files(card.name)).files)` 的结果，失败则保留列表预览。无需 Provider、编辑器样式或沙箱文件；静态预览不执行脚本、不播放动画、不加载外部资源。

## 项目列表、回收站、新建菜单与 ZIP（`tingly-design/react/portal`）

宿主保留自己的页面时，可以只挂载门户的部件，不要启动页外壳、编辑器、Provider 或 `styles.css`：`import { ProjectList, ProjectToolbar, ProjectTrash, NewProjectMenu, createArchiveHelper, isPreviewComplete } from 'tingly-design/react/portal'`。只需要 React 与 `react-dom`；入口不加载编辑器代码块（`scripts/check-sdk.mjs` 检查依赖图）。独立版启动页与它共用同一套行、卡片和菜单代码（`packages/portal`）。

- **权限只来自传入的内容。** 用 `projectActions(client, { backendCapabilities: caps ?? {} })` 绑定后传给 `actions`：没有的动作就没有对应的 ⋯ 菜单项（受管文件夹之外的项目只能重命名），没有能力表则什么都不授予。`NewProjectMenu` 需要 `write` 和 `createProject`，`canCreateProject(caps)` 可直接判断。
- **`ProjectList`**（`projects`、`view: 'list' | 'grid'`、`onOpen`、`actions`、`newName`、`confirm`、`onChanged`、`onError`、`disabled`、`busy`）。行里显示标题，没有标题时显示「未命名」（标题是生成的 id 时也按未命名），除非 `showPath`，不显示名称或路径；`renderMeta(card)` 可加一行，`extraActions(card)` 可在内置项之后加宿主自己的菜单项（`{ id, label, danger?, disabled?, onSelect(card) }`，用于下载、分享等）；只有宿主项的项目也会显示 ⋯。`previews`：`'hover'`（鼠标悬停或键盘聚焦时浮出预览）、`'visible'`（行接近视口时显示缩略图，触屏可用）或 `'none'`；预览由 `renderPreview(card, width)` 绘制，例如 `ProjectPreview`。⋯ 按钮常驻且为 44 px，菜单是不出视口的浮层。`onChanged` 每次成功只触发一次，并带真实结果（`renamed {name, title}`，只改标题；`duplicated {source, name}`；`trashed {name, id}`），列表自己不重新拉取；`onError({ action, status, error, name })` 区分 401、403、409。只有传了 `confirm({ action: 'trash', project })` 才会询问（否则不问，以宿主的撤销为退路）。`newName()` 提供副本的文件夹名（例如 UUID），名称从不由标题推导。
- **`ProjectToolbar`** 是启动页自己的那条工具栏，受控：带数量的类型页签（`kinds`、`tab` / `onTab`、`counts`，给了 `onNew(kind | undefined)` 就在页签后多一个“+”）、搜索框（`query` / `onQuery`，Enter 走 `onSubmitQuery`，Esc 清空，`/` 键聚焦，`shortcut={false}` 关掉，`searchRef`）、`sort` / `onSort`（同时导出 `parseProjectSort`、`PROJECT_SORTS`）、`view` / `onView`（`'list' | 'grid'`）和“最近删除”按钮（给了 `onOpenTrash` 且 `trashCount` 大于 0 才画）。它没有自己的状态、地址或存储：`tab`、`q`、`sort` 放在宿主自己的路由里，用 `filterProjects({ kind, query, sort })` 过滤。文字来自 `locale` 与 `labels`，外观来自 `--tdp-*` 变量。放在 `ProjectList` 上方。
- **`ProjectTrash`** 直接接收 `trash()` 的结果和 `actions.restore`；`onChanged({ type: 'restored', id, name })` 带服务端实际给的名称。永久删除留给宿主。
- **`NewProjectMenu`**（`capabilities`、`variant: 'menu' | 'cards' | 'chips'`（`chips` 只有图标和名称，手机上两列）、`kinds`、`onSelect(kind)`）：六类入口；把 kind 作为 `initialKind` 传给 `DesignCreateProjectDialog`。
- **`createArchiveHelper(client, { capabilities, newName })`**（`newName()` 是导入项目的文件夹名；Go 服务端采用它，Node 服务端自行命名）返回 `can`（`exportZip` 需要 `archive`，`exportFull` 还需要 `archiveFull`，`exportClaudeDesign` 需要 `claudeDesign`（没有这一位的旧能力表沿用 `archive` 加 `export`），`import` 需要 `importArchive`、`write` 和 `createProject`，`importClaudeDesign` 还需要服务端的 `importClaudeDesign`；只读项目 ZIP 的服务端没有这一位）、`accept`、`exportZip(name, { full })`、`exportZip(name, { full, title, filename })`（保存的文件按 `title` 命名，没有才用文件夹名）、`exportClaudeDesign(name, { title, filename })` 和 `importFile(file)`（项目 ZIP、Claude Design 包或 PowerPoint 演示稿）。`.pptx` 在页面里转换（转换器首次用到时才加载）后作为项目 ZIP 导入，所以任何能导入项目 ZIP 的服务端都能收，Go 服务端也不例外；`pptx: 'server'` 则原样上传。它不显示也不通知任何内容：`importFile` 返回 `{ name, source, systems, notes, pptx? }`，其中 `notes` 为 `{ key, params }`，由宿主用自己的话说明（键见 `ARCHIVE_NOTE_KEYS`：`archiveJournalSkipped`、`archiveSystemsSkipped`、`archiveFilesSkipped {count}` 以及 Claude Design 的各项），`pptx` 是带诊断的报告；失败时以 `ArchiveError`（含 `status`、PowerPoint 的 `diagnostics`，以及助手自己拒绝时的 `key`：`unavailable`、`pptxRefused`，服务端不收 Claude Design 包时是 `claudeDesignUnsupported`：助手从文件本身认出这种包，在上传前就拒绝；见 `ARCHIVE_ERROR_KEYS`）拒绝。
- **外观。** 唯一的样式表只注入一次（可传 `nonce`），每条规则都从组件自己的 `.tdp` 根开始，不会改动外部元素。颜色、圆角、字体和菜单 `z-index` 是带默认值的 CSS 变量，可设在任意祖先元素上或通过 `tokens` 传入，切换主题无需重新挂载：`--tdp-bg`、`-paper`、`-hover`、`-text`、`-text-2`、`-text-3`、`-line`、`-primary`、`-danger`、`-focus`、`-radius`、`-font`、`-mono`、`-font-size`、`-z`。可把 MUI 调色板映射到这些变量（`background.default`、`background.paper`、`action.hover`、`text.primary`、`text.secondary`、`divider`、`primary.main`、`error.main`、`shape.borderRadius`、`typography.fontFamily`、`zIndex.modal + 1`）。尺寸角色沿用 Tingly Box 档位的名字，默认值就是它的数值：`--tdp-radius-card`（12px：卡片视图的卡片、搜索框）、`-radius-row`（8px：行、按钮、页签；未设时退回 `-radius`）、`-radius-chip`（6px：缩略图、菜单项、输入框、按键提示）、`-font-size-micro` / `-sm` / `-md` / `-base`（11 / 12 / 13 / 14px）、`-motion-fast`（120ms）和 `-ease`；用同一套档位的宿主把 `radiusPx`、`fontSizes`、`motion` 直接传入即可。`icon(kind, size)` 可替换类型图标。悬停样式只对真实指针生效，触屏点按后不会留下高亮。
- **文案。** `locale`（`en`、`zh`、`ru`）与 `labels` 可替换任何内置文字；`getProjectKindInfo(kind, { locale: 'ru' })` 也返回俄语。
- **不完整的预览。** 只列出项目的服务端（Go v0.2.0 没有幻灯片封面、动效静帧、设计系统色板和画板源码，也没有 `updatedAt`）返回的卡片不完整：`isPreviewComplete(card)` 会告诉你（`previewCompleteness(card).missing` 说明缺什么），再用 `tingly-design/react/preview` 的 `loadProjectPreview(client, card)` 读取文件并得到可绘制的预览。

## 项目 ZIP

用 `tingly-design/contract` 的 `backendSupports(health.backendCapabilities, key)` 判断能力。整张能力表缺失时兼容旧 Node；有表时每项单独授权。React 宿主设置 `features.export: true` 即可显示共享菜单，无需打开后端 `export`。

- `archive`：`client.archive(name, false)` 只下载项目文件。`archiveFull`：`client.archive(name, true)` 还带改动记录和设计系统。命令面板优先用完整包，不支持时只下载文件。
- `importArchive` 同时要求 `write`。调用 `client.importArchive(file, uuid)`，自动命名时省略 `uuid`。按返回的 `name` 打开项目，不要假定请求名生效。展示 `notes` 中跳过改动记录（`archiveJournalSkipped`）、独立设计系统（`archiveSystemsSkipped`）和文件（`archiveFilesSkipped`，数量为 `params.count`）的提示，保留原有 Claude Design 提示。
