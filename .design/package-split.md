# 拆包发布：要不要拆、怎么拆

状态：讨论中，未决定（2027-01-02 按最新代码重测并更新了建议）。现行约定不变：npm 只发主包 `tingly-design`（另以 `@tingly-dev/tingly-design` 同名发布同一份 tarball），workspace 包全部 `private`；Go 模块单独打 `go/vX.Y.Z` tag。

## 1. 问题

"TD 提供积木，TB 灵活组合，再加 Go"：要让用户随时在 Design 里交互，同时也能把 Design 交给 Projects 线程（skills、MCP、hooks）用。问题是这些积木应该是独立的 npm 包，还是主包的子路径加上 Go 包。原则是包尽可能少，每个包都要有明确的用处。

## 2. 现状（2027-01-02 实测，origin/main；Tingly Box 锁定 npm `0.270101.0`、Go `go/v0.9.0`）

### 2.1 发布物

主包**没有任何 `dependencies`**：服务端、编辑器、SDK 全部预先打包；`react` / `react-dom` 是可选 peer。tgz 13.05 MB，解开 24.9 MB（独立页面已改为复用 SDK 那一份构建，字体是文件）。构成和还能省什么见 [bundle-size-options.md](./bundle-size-options.md)。

| 部分 | 体积（解开） | 谁会用到 |
|---|---|---|
| `sdk/`（`react`、`react/preview`、`react/portal`、`react/create`、`react/document`、`client`、`contract`、`kinds`、`styles.css`，以及独立页面的 `spa.js`） | 9.7 MB | TB 前端、其他 React 宿主、独立页面 |
| `assets/*.sf3`（音色库） | 9.4 MB | 只有 Node 服务端的 `/api/score-bank`（实验功能，默认关闭） |
| `cli.mjs`（命令行、MCP，`server.mjs` 也走它） | 2.7 MB | 命令行用户、Node 宿主 |
| `sandbox/` | 1.9 MB | 所有宿主 |
| `editor/`（独立页面的壳：HTML、样式、React 的 ES 模块） | 0.4 MB | `npx tingly-design`、Node 宿主 |
| `.claude/skills` | 0.3 MB | Node 委派的 Claude Code；Go 模块另外 embed 了一份 |

Go 模块用 Goja 跑从 `packages/core` 生成的 `core.js`（约 0.9 MB），embed 了 skills、卡片和尺寸表，提供 `NewHandler`、`Brief`、`Lease`、`Options.Agent` / `Pages` / `Git`。check、export、look、MCP 和音色库**只有 Node 实现**；health 里 `export` 恒为 false。

### 2.2 消费方实际用到的部分

| 消费方 | 用到的部分 |
|---|---|
| TB 前端 | import `client`、`contract`、`kinds`、`react`、`react/create`、`react/portal`、`react/preview`、`styles.css`；vite 插件把 `sandbox/*` 复制进产物。**不用** `react/document`、`cli.mjs`、`editor/`、`assets/` |
| TB 后端 | 只用 Go 模块：`NewHandler`、`Options`（`Agent` 由 agentboot 实现，`Pages` 由 TB 的 Chrome 实现，`Git`），不跑 Node |
| TB 版本对齐 | `task design:update` 分别锁定 npm 版本（exact）和 Go 版本，并**打印** `sandbox/runtime.js` 的 sha256（不比对）；两者是否配套没有检查，只在运行时由 `Health` 的 `protocol` 协商 |
| 用户的 Claude Code / `npx -y tingly-design` | 命令行、MCP、独立编辑器、skills |
| Projects 集成（TB `.design/projects-design.md`，讨论中） | skills（经 Go `Brief().AddDirs`）、MCP、hooks；TB 的方案是由 TB 从绑定的 Go 模块生成 design plugin、以 `--plugin-dir` 挂上，MCP 由 TB 进程提供 |

### 2.3 设计 agent 的启动方式变了

TD 的设计 agent 现在和 TB 的 Projects 线程一样启动（[agent-scope.md](./agent-scope.md)）：加载用户自己的 settings、CLAUDE.md、plugins、hooks 和 MCP，不传 `--tools` / `--allowedTools` / `--disallowedTools`，限制只由权限模式（默认 `auto`）决定。这影响下面第 6 节的插件问题：用户装了的插件也会在 TD 自己的设计运行里生效。

## 3. 拆包的动因，逐条看

| 动因 | 是否真实存在 | 不拆包能否解决 |
|---|---|---|
| 安装体积 | 部分存在：TB 前端多装约 13 MB 用不到的东西（9.4 MB 是音色库）；`npx` 现在要 `sdk/`（它就是独立页面的脚本），多下的只有 esbuild 小入口和 `.d.ts`，约 1.3 MB | 只是磁盘和下载字节，不进 TB 的构建产物，不影响正确性；大头是音色库，现在默认构建已经不带它（[optional-features.md](./optional-features.md)，tgz 13.05 → 5.1 MB 实测） |
| 依赖隔离（只要预览组件的人不该装服务端依赖） | 不存在：包本身零依赖，服务端只是一个不会被 import 的 `cli.mjs` | 已经由"预打包 + 子路径 + 可选 peer"解决，`scripts/sdk.mjs` 还限制了预览入口能引用的模块 |
| 版本独立 | 弱：SDK、sandbox、服务端协议、Go 后端一起变化，真正的兼容轴是 `protocol` 和 `backendCapabilities`，由 `Health` 协商 | 拆开反而会多出"哪个 SDK 配哪个服务端"的对齐问题 |
| 类型导出 | 存在，但已由 `check-sdk.mjs` 和 d.ts 映射覆盖 | 子路径就能解决，和拆不拆无关 |
| agent 资源（skills、插件） | **存在，是新出现的需求**：skills 分散在 npm 的 `.claude/skills` 和 Go 的 embed 两处，MCP 要靠 `npx`，hooks 还没有着落 | 不需要 npm 包。插件是一份清单（skills、`.mcp.json`、hooks），可以作为仓库里的插件目录交付 |
| Go 宿主缺能力 | **存在，是主要瓶颈**：check、export、MCP 只有 Node 实现 | 拆包解决不了。要把逻辑移进 core 并经 Goja 暴露（一份实现，后端只做 I/O）；要浏览器的部分由宿主提供，和 `Options.Pages` 一样 |

## 4. 候选方案

### A：不拆，整理子路径，补插件单元和 Go 接口

- **包**：npm 仍是一个 `tingly-design`（加同名别名），Go 仍是一个 `…/go` 模块。
- **整理内容**：
  1. 子路径分级，写进集成文档和 `tingly-design.json`：
     - 稳定：`client`、`contract`、`kinds`、`react`、`react/preview`、`react/create`、`react/portal`、`styles.css`、`sandbox/*`（TB 都在用）
     - 实验：`react/document`（目前没有宿主在用）
  2. 插件内容：TD 只提供内容和一个装配函数（skills 复用 `.claude/skills`，MCP 工具描述来自 `commands.ts`），由宿主装配成插件目录：Go 侧 `design.Plugin(dir, opts)` 写出 skills 和指向宿主 MCP 地址的 `.mcp.json`，npm 侧给 `tingly-design plugin <dir>` 写出指向 `npx -y tingly-design mcp` 的版本。见第 6 节问题 1。
  3. Go 补接口：先做 check 和 MCP（工具描述加 Go handler 上的 HTTP MCP 端点，纯 core 逻辑经 Goja），再做 look（走已有的 `Options.Pages`），export 最后。
  4. 版本对齐：`tingly-design.json` 写明兼容的最低 Go 模块版本和协议号，由 TB 的 `design:update` 校验。
- **依赖方向**：不变。
- **发布成本**：零新增，`release.yml` 和 Trusted Publishing 都不动。
- **TB 迁移**：没有。Projects 集成时改为使用插件出口。
- **风险**：TB 的 `node_modules` 多出约 13 MB（做了音色库按需下载后约 3.8 MB）。

### B：最少拆成 2 个 npm 包

- **包**：
  - `tingly-design`：命令行、服务端和独立编辑器（`cli.mjs`、`server.mjs`、`editor/`、`assets/`、skills）
  - `@tingly-dev/design-sdk`：浏览器 SDK（`sdk/`、`sandbox/`），react 为 peer，约 11.6 MB
- **依赖方向**：独立页面现在直接运行 `sdk/spa.js`，所以命令行包必须依赖 SDK 包（exact 版本），或者再带一份 `sdk/`；前者让 `npx` 装两个包，后者把拆包省下的字节又加回去。
- **发布成本**：同一个 tag 和版本号，`release.yml` 打两个 tarball，publish 从 2 次变成 3–4 次；每个新包名都要单独配置 Trusted Publisher（需要维护者用一次性密码操作）；`check-sdk.mjs` 要拆开验证。
- **TB 迁移**：前端所有 import、vite 配置、`design:update` 和 sha 校验都改成新包名，没有功能变化。
- **收益**：TB 安装少约 13 MB（和音色库按需下载的效果几乎重合）；`npx` 几乎不省，因为独立页面本来就要 SDK。
- **风险**：两个包可能装成不同版本；两份 sandbox 要保持一致；文档和 README 要分开写。收益只是字节数，成本却是长期的。

### C：拆成 3 个以上（另拆 agent 插件包或契约包）

不建议。插件只有约 0.4 MB 的文本，而且 MCP 本来就要靠命令行包运行；契约只有几 KB，已经是子路径。单独发包只多一层间接，Go 侧照样要 embed 一份。

## 5. 推荐：A

npm 包数是 1（Go 模块另算，插件目录作为非 npm 的交付单元）。包数应当由"有没有不同的依赖图或不同的发布节奏"决定，目前两者都没有：依赖全部打包在内，各部分一起发版，兼容性靠协议和能力协商。TB 前端只 import 自己要的入口，构建产物里不会有命令行和编辑器，所以"灵活组合"在子路径上已经能做到。真正卡住组合的是 Go 侧能力和插件单元，这两件事都在 A 里做。

插件任何时候都不需要单独的 npm 包；要独立分发时，走 git marketplace 或 Go embed 就够了。

### 什么情况下值得改成 B

1. 出现 TB 以外的第三方 SDK 宿主，并且明确要求控制安装体积或按 semver 发版（而不是日期版本加 exact pin）。
2. SDK 需要和编辑器分开发版，例如 SDK 稳定后按 semver 发，编辑器仍然天天发。
3. 实测 `npx -y tingly-design` 首次启动确实太慢，而瘦身（例如音色库按需下载）不够。
4. tarball 接近 npm 的尺寸警戒线，或者 `sdk/`、`assets/` 继续快速增长。

## 6. 待定问题（2027-01-02 按最新情况更新了建议）

1. **插件单元的形态和 hooks。**
   - 变化：TD 的设计 agent 现在加载用户自己的 plugins、hooks、MCP（2.3 节）；TB 的 Projects 方案是 TB 从绑定的 Go 模块生成 plugin、`--plugin-dir` 挂上、MCP 由 TB 进程提供。
   - 因此原来“仓库里放一个插件目录，`.mcp.json` 写死 `npx -y tingly-design mcp`，从 npm、Go embed、git marketplace 三处出口”要调整：在 TB 里，这个 `.mcp.json` 会另起一个 Node 服务端，看的是 `~/.tingly-design` 而不是 TB 的项目目录；用户若把它装成全局插件，它还会在 TD 自己的每次设计运行里加载，skills 会出现两份（`--add-dir` 带来的和插件命名空间下的）。
   - 建议：仓库里不放现成的插件目录，只放内容（skills、MCP 工具描述），插件由宿主装配：Go 提供 `design.Plugin(dir, opts)`，`.mcp.json` 指向宿主给的 MCP 地址（`${VAR}` 展开）；Node 提供 `tingly-design plugin <dir>`，MCP 指向 `npx -y tingly-design mcp`（它经 `.server.json` 连到正在跑的服务端）。git marketplace 先不做。
   - hooks：第一版不放。权限已经交给权限模式，锁（`Lease`）和指针（`POST …/pointer`）由宿主根据线程生命周期和工具事件做，比 hook 可靠；离开 TB 时要不要一个转发指针的 `PostToolUse` hook，等有这种用法再定。
   - 待冒烟：插件的 skills 和 TD 用 `--add-dir` 给的 skills 同时存在时，模型会不会读错版本；要不要在 TD 的设计运行里跳过同名插件。
2. **Go 补接口的顺序。** 建议 check（纯 core，经 Goja；skills 里写着 `tingly-design check`，Go 宿主里的运行现在只能被告知“没有命令行”）→ MCP（工具描述加 Go handler 的 HTTP MCP 端点，TB 的插件需要它）→ look（可以走 TB 已经实现的 `Options.Pages`，比原来估计的便宜）→ export（仍以宿主提供 Chrome 为前提）。音色库不给 Go：配乐仍是实验功能、默认关闭；Go 宿主想要时，经 `Options.ScoreBank` 提供文件（[optional-features.md](./optional-features.md) 3.1）。
3. **子路径分级。** 建议改为：`react/portal` 标稳定（TB 已经在用两处，且 exact 锁版本、同步升级），只有 `react/document` 标实验（没有宿主在用）。
4. **Go 版本兼容校验。** 建议做，成本小：`tingly-design.json` 已有 `protocol`，release 再写入配套的 Go 模块版本；TB 的 `design:update` 比对 `go.mod` 里的版本和它，不一致就失败，并顺手把现在只打印的 `sandbox/runtime.js` sha 改成比对。TD 与 TB 各改一处。

## 7. 未验证

- B 的体积是按目录粗略分割估算的，没有实际打包。
- 第 6 节问题 1 里“插件的 MCP 在 TB 里另起 Node 服务端、skills 出现两份”是按启动方式推出来的，没有实测。
- `npx` 首次启动的耗时没有实测。
- TB 构建产物里不含 `editor/` 和 `cli`，是根据 Vite 只打包被 import 的部分推断的，没有逐个文件核对。

## 8. workspace 包结构（2027-01-02 盘点）

全部 `private`，只在仓库内部划边界；依赖方向由 `.dependency-cruiser.cjs` 守着（`pnpm depcheck`：944 个模块 0 违规，无环），`pnpm knip` 无未用文件、导出或依赖。

| 包 | 规模 | 职责 | 依赖 | 被谁用 |
|---|---|---|---|---|
| `@dc/core` | 137 个文件，约 3.8 万行 | 格式、写回、各类型逻辑、协议契约；也生成 Go 的 `core.js` | 无 | 几乎所有 |
| `@dc/export` | 18 / 3.4 千 | 浏览器导出（图片、视频、PPTX、docx、配乐） | 无 | editor、server、sandbox、api-client |
| `@dc/i18n` | 66 / 1 万 | 全部界面文案 | 无 | editor、server、editor-kit、import、portal |
| `@dc/import` | 12 / 3.8 千 | HTML、SVG 导入 | core、i18n | editor、editor-kit |
| `@dc/api-client` | 3 / 0.4 千 | 契约客户端 | core、export | editor；SDK 的 `client` |
| `@dc/editor-kit` | 23 / 2.6 千 | 不依赖 store 的编辑器部件、i18n 初始化、主题 | core、i18n、import、三个 `@tingly/*` | editor、portal |
| `@dc/portal` | 17 / 2.2 千 | 启动页 | core、editor-kit、i18n | editor；SDK 的 `react/portal` |
| `@dc/sandbox` | 24 / 6.2 千 | 画板、看板、动效运行时（IIFE） | core、export | 没人 import，按构建产物使用 |
| `@dc/ui` | 4 / 0.2 千 | TD 自己按 TB 样式画、TB 不导出的部件 | `@tingly/ui` | editor（`css-tokens`、`permission-mode` 两个子路径） |
| `@tingly/ui` | 95 / 7.9 千 | TB 的主题、图标、页面部件，原样同步 | 无 | editor、editor-kit、composer、transcript、ui |
| `@tingly/composer` | 10 / 1.3 千 | TB 的输入框，原样同步 | `@tingly/ui` | editor、editor-kit（只取文案） |
| `@tingly/transcript` | 37 / 5.7 千 | TB 的会话记录，原样同步 | `@tingly/ui` | editor、editor-kit（只取文案） |

结论：**边界清楚、方向单一，不建议调整**。原则是包少而且各有用处，不为拆而拆：

- `@tingly/*` 与 `@dc/ui` 的分界是“原样同步的”与“TD 自己的”，这条规则本身有用处（同步脚本只碰前者），即使 `@dc/ui` 只有 200 行也值得留着；并进 editor-kit 会让同步来的文件与自己的文件混在一个包里。
- editor-kit 依赖 composer 和 transcript 只为注册它们的文案，方向没问题。
- core 体量大，但内部的“家族”边界已经由 depcheck 守着，拆成多个包没有新的收益。
- 两处小清理已做，不影响体积：`@dc/ui` 没有根入口了（没人用的 `RunFold`、`MessageCopy` 删掉，`knip.json` 不再把那个文件列为入口，并对 `packages/ui` 开了 `includeEntryExports`，入口里没人用的导出也会报）；编辑器 `chatMarkdown.ts` 只剩模板预览用的 `chatMarkdown()`，`CHAT_MARKDOWN`、`chatLink` 和没人用的 `.conv-md` 样式删掉。
