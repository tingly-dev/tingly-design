# 拆包发布：要不要拆、怎么拆

状态：讨论中，未决定。现行约定不变：npm 只发主包 `tingly-design`（另以 `@tingly-dev/tingly-design` 同名发布同一份 tarball），workspace 包全部 `private`；Go 模块单独打 `go/vX.Y.Z` tag。

## 1. 问题

"TD 提供积木，TB 灵活组合，再加 Go"：要让用户随时在 Design 里交互，同时也能把 Design 交给 Projects 线程（skills、MCP、hooks）用。问题是这些积木应该是独立的 npm 包，还是主包的子路径加上 Go 包。原则是包尽可能少，每个包都要有明确的用处。

## 2. 现状（2026-12-30 实测，npm `0.261228.1632`、Go `go/v0.8.0`）

### 2.1 发布物

主包**没有任何 `dependencies`**：服务端、编辑器、SDK 全部预先打包；`react` / `react-dom` 是可选 peer。tgz 15.6 MB，解包 33 MB。

| 部分 | 体积 | 谁会用到 |
|---|---|---|
| `sdk/`（`react`、`react/preview`、`react/portal`、`react/create`、`react/document`、`client`、`contract`、`kinds`、`styles.css`） | 9.9 MB | TB 前端、其他 React 宿主 |
| `assets/*.sf3`（音色库） | 9.1 MB | 只有 Node 服务端的 `/api/score-bank` |
| `editor/`（独立运行的 SPA） | 8.5 MB | `npx tingly-design`、Node 宿主 |
| `cli.mjs`（命令行、MCP，`server.mjs` 也走它） | 2.6 MB | 命令行用户、Node 宿主 |
| `sandbox/` | 1.9 MB | 所有宿主 |
| `.claude/skills` | 0.4 MB | Node 委派的 Claude Code；Go 模块另外 embed 了一份 |

Go 模块用 Goja 跑从 `packages/core` 生成的 `core.js`，embed 了 skills、卡片和尺寸表，提供 `NewHandler`、`Brief`、`Lease`、`Options.Agent` / `Pages` / `Git`。check、export、look、MCP 和音色库**只有 Node 实现**。

### 2.2 消费方实际用到的部分

| 消费方 | 用到的部分 |
|---|---|
| TB 前端 | 只 import `client`、`kinds`、`react/create`、`contract`、`react/preview`、`styles.css`、`react`、`react/portal`、`sandbox/*`；完全不用 `cli.mjs`、`editor/`、`assets/`。Vite 只把被 import 的部分打进产物 |
| TB 后端 | 只用 Go 模块，不跑 Node |
| TB 版本对齐 | `task design:update` 同时锁定 npm 版本（exact）和 Go 版本，并核对 `sandbox/runtime.js` 的 sha |
| 用户的 Claude Code / `npx -y tingly-design` | 命令行、MCP、独立编辑器、skills |
| Projects 集成（讨论中） | skills（经 Go `Brief().AddDirs`）、MCP、hooks |

## 3. 拆包的动因，逐条看

| 动因 | 是否真实存在 | 不拆包能否解决 |
|---|---|---|
| 安装体积 | 部分存在：TB 前端多装约 21 MB 用不到的东西，`npx` 多下约 10 MB 的 SDK | 只是磁盘和下载字节，不进 TB 的构建产物，不影响正确性 |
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
     - 稳定：`client`、`contract`、`kinds`、`react`、`react/preview`、`react/create`、`styles.css`、`sandbox/*`
     - 实验：`react/portal`、`react/document`
  2. 插件单元：仓库里放一个 Claude Code 插件目录（skills、`.mcp.json` 指向 `npx -y tingly-design mcp`、hooks），内容复用现有的 `.claude/skills`，不再拷第二份。从三个出口提供：npm 子路径、Go embed（把 `writeSkills` 扩展成写出整个插件）、git marketplace。
  3. Go 补接口：先做 check 和 MCP 工具描述（纯 core 逻辑，可以走 Goja）；export 要以宿主提供 Chrome 为前提另行设计。
  4. 版本对齐：`tingly-design.json` 写明兼容的最低 Go 模块版本和协议号，由 TB 的 `design:update` 校验。
- **依赖方向**：不变。
- **发布成本**：零新增，`release.yml` 和 Trusted Publishing 都不动。
- **TB 迁移**：没有。Projects 集成时改为使用插件出口。
- **风险**：TB 的 `node_modules` 多出约 21 MB；`npx` 首次启动多下约 10 MB。

### B：最少拆成 2 个 npm 包

- **包**：
  - `tingly-design`：命令行、服务端和独立编辑器（`cli.mjs`、`server.mjs`、`editor/`、`assets/`、`sandbox/`、skills），约 22 MB
  - `@tingly-dev/design-sdk`：浏览器 SDK（`sdk/`、`sandbox/`），react 为 peer，约 12 MB
- **依赖方向**：两者都从同一棵源码树预打包，彼此没有运行时依赖；sandbox 要么各带一份，要么命令行包依赖 SDK 包来取。
- **发布成本**：同一个 tag 和版本号，`release.yml` 打两个 tarball，publish 从 2 次变成 3–4 次；每个新包名都要单独配置 Trusted Publisher（需要维护者用一次性密码操作）；`check-sdk.mjs` 要拆开验证。
- **TB 迁移**：前端所有 import、vite 配置、`design:update` 和 sha 校验都改成新包名，没有功能变化。
- **收益**：TB 安装少约 21 MB，`npx` 少约 10 MB。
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

## 6. 待定问题

1. 插件单元的形态：在本仓库放一个 Claude Code 插件目录，由 npm 子路径、Go embed 和 git marketplace 三处出口共用，可以吗？hooks 具体放什么，要和 Tingly Box 的 Projects 集成讨论（其 `.design/projects-design.md`）对齐。
2. Go 补接口的顺序：建议 check 加 MCP 工具描述，然后 look（服务端截图），最后 export（宿主提供 Chrome）。音色库（9 MB）要不要给 Go 宿主？
3. 子路径分级：`react/portal`、`react/document` 先标为实验性，可以吗？
4. 版本对齐：要不要在 `tingly-design.json` 写明最低 Go 模块版本和协议号，由 TB 的 `design:update` 校验？

## 7. 未验证

- B 的体积是按目录粗略分割估算的，没有实际打包。
- `npx` 首次启动的耗时没有实测。
- TB 构建产物里不含 `editor/` 和 `cli`，是根据 Vite 只打包被 import 的部分推断的，没有逐个文件核对。
