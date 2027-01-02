# 重而可选的功能：要不要做成插件，怎么做

状态：已决定；试点（配乐音色库）已实施。其余功能的拆分不做，除非出现第 6 节写的情况。体积数字和其余候选见 [bundle-size-options.md](./bundle-size-options.md)，单包约定见 [package-split.md](./package-split.md)。

## 1. 结论

- **只发布一个包**：npm 上仍然只有主包 `tingly-design`（另以 `@tingly-dev/tingly-design` 同名发布），“只发布主包”的约定没有例外。隔离发生在**构建**这一步：重而可选的部分放在仓库里自己的私有 workspace 包中，主包的构建默认不打进去，由构建参数打开。
- **试点是配乐的音色库**：9.44 MB，压缩后 7.91 MB，占 tgz 的 61%。它是数据，不是代码，只服务一个实验性、默认关闭的功能。默认构建不带它以后，主包从 13.05 MB / 24.9 MB 降到 **5.1 MB / 15.5 MB**（`npm pack` 实测）。
- 前端的隔离本来就做到了：mermaid、KaTeX、PPTX、配乐合成器都是动态 `import()` 出来的独立块，视频编码在单独的 sandbox 脚本里，首屏一个也不带。其余功能的代码合计压缩后约 1.4 MB，都是常用功能或某个 kind 的核心能力，**不做通用的代码插件机制**。
- 新的 kind 不做成插件：kind 靠 `Record<ProjectKind, …>` 表在编译期保证“每个跨类型功能都接上了每个 kind”（[kind-registry.md](./kind-registry.md)），Go 的 `core.js` 也是由同一份 core 生成的，运行时加载的 kind 会丢掉这层保证。

“插件”一词在本仓库还有另一层意思：Claude Code 插件（skills、MCP、hooks）。那一层的建议见 [package-split.md](./package-split.md) 第 6 节问题 1：TD 只提供内容和装配函数，由宿主装配。两者只有一个交点：一个功能面向 agent 的说明，由这个功能自己的开关控制（第 3.5 节）。

## 2. 边界：哪些可以做成插件，哪些留在核心

判断依据有四条：体积、使用频率、依赖是否独立、是否实验性。体积是 2027-01-02 用 sourcemap 把 `sdk/` 的输出字节归到来源包测出来的，gzip 体积按块内字节比例分摊；sandbox 和 `cli.mjs` 用 esbuild 的 metafile 测。

| 功能 | 体积（解开 / 压缩） | 在哪 | 使用频率 | 依赖独立 | 实验性 | 结论 |
|---|---|---|---|---|---|---|
| 配乐：音色库 | 9.44 / 7.91 MB | 私有包 `packages/score-bank`，由服务端提供 | 低 | 是（纯数据） | 是，默认关闭 | **默认不打进包，构建开关打开（已实施，试点）** |
| 配乐：合成器 | 浏览器 644 / 205 KB；`cli.mjs` 约 648 KB | 懒加载块；服务端打包进 cli | 低 | 是（spessasynth、stb-vorbis） | 是 | 留在主包，继续懒加载（见 3.3） |
| mermaid | 2463 / 920 KB | 懒加载，只有文档里出现图时才取 | 中（文档） | 是 | 否 | 留在核心；可以裁掉冷门图种（[bundle-size-options.md](./bundle-size-options.md) ③） |
| PPTX 导入导出 | 浏览器 523 / 173 KB；runtime 的 `pptxDom` 35 KB；cli 约 170 KB | 懒加载 | 中（slides、启动页导入） | 否，core 的 `pptx*` 也供服务端和命令行导入 | 否 | 留在核心 |
| KaTeX | 236 / 70 KB，另有字体 260 KB | 懒加载，字体按需请求 | 中（文档、公众号导出） | 是 | 否 | 留在核心 |
| 视频导出（mediabunny、gifenc） | 276 KB，在 `sandbox/export.js` 里（整个文件 377 / 107 KB） | 独立 IIFE，导出时才加载 | 中（motion） | 是 | 否 | 留在核心，已经隔离 |
| 生图 | 可以忽略（一个脚本、一条路由） | 服务端 | 看配置 | 调的是外部服务 | 否 | 已经是“配了才有”的能力，不需要变 |
| 新 kind | — | — | — | — | — | 不做插件（见第 1 节） |

留在核心的判断标准：某个 kind 或常用导出离不开它；或者它的依赖和 core 共用（PPTX）；或者拆出去之后压缩体积省不到 1 MB。

## 3. 机制（已实施）

### 3.1 私有包与构建开关

- 音色库放在私有 workspace 包 `packages/score-bank`（`@dc/score-bank`，`private: true`）里，包含 `score-bank.sf3`、钢琴包 `score-piano.sf3`、许可 `LICENSE.md`，以及一个很小的入口 `index.js`：列出每个文件的路径、字节数和 sha256，由包里的测试核对。重新生成音色库的脚本（`scripts/build-score-bank.mjs`、`build-score-piano.mjs`）直接写到这里。
- 选独立的私有包，而不是把文件留在 `packages/export/assets/` 只加一个开关，理由有两点。一是“可选的部分”有了一个名字清楚的归属，许可、校验和重建说明都跟着它。二是构建脚本只认这一个位置。成本只是一次移动文件，外加 workspace 多一个没有依赖的包。
- `scripts/bundle.mjs` 默认不复制它。`pnpm bundle --with-score-bank`（或环境变量 `DC_BUNDLE_SCORE_BANK=1`）把三个文件复制进产物的 `assets/`。两种产物除了 `assets/`，其余完全相同。
- SDK 和编辑器本来就不带音色库：浏览器在第一次放出乐谱声音时请求 `api/score-bank`。合成器代码仍是主包里懒加载的独立块（压缩后约 0.2 MB），不受开关影响。
- Go 模块不带音色库。把 9 MB 放进模块会让每个 Go 宿主的二进制都变大，而 Go 的模块 zip 里又不能放只在构建时才出现的文件，所以 Go 侧的“开关”是宿主提供的选项：`Options.ScoreBank{Bank, Piano}`（两个文件路径）。给了就注册 `GET /api/score-bank`（以及 `?pack=piano`），health 里报 `addons.scoreBank: 'ready'`；不给就没有这条路由。

### 3.2 Node 端去哪里找

`apps/server/src/scoreBank.ts`，先找到的为准：

1. 配置文件里的 `tools.scoreBank`：一个放着 `score-bank.sf3`（可以带 `score-piano.sf3`）的文件夹。设了就只在这里找，所以部署方能准确指定用哪份音色库；文件夹里没有音色库，就算作“没有”，并记一条日志。
2. 产物自己的 `assets/`：只有用 `--with-score-bank` 构建的包才有。
3. 从源码运行时的 `packages/score-bank/`。

找到的位置会缓存；没找到时下次再找，所以服务端运行期间放进去的文件也能被看到。`/api/score-bank`、服务端渲染（`renderScoreFile`）和命令行 `score render` 都通过这一个函数拿文件。

### 3.3 前端：只用动态 import，不从远端取代码

代码留在主包里，以独立块懒加载。不从远端下载 JS：宿主的打包器（TB 的 Vite）只认已经安装的包，CSP 和完整性校验也会更复杂；能省下的也只有压缩后约 0.2 MB 的合成器。

### 3.4 没有音色库时怎么降级

| 状态 | 编辑器 | 服务端、命令行 | agent |
|---|---|---|---|
| 开关关闭（默认） | 不显示入口 | 不提供路由，health 不提 `addons` | 不给配乐的说明（`delegate` 的 `scoreNote`） |
| 开关打开，没有音色库 | 乐谱片段照常标“配乐”，但画成缺失的声音，悬停说明“这个服务端没有音色库”，以及音色库从哪来（用 `--with-score-bank` 构建，或设置 `tools.scoreBank`）；乐谱面板顶部也有同样一句；浏览器导出照常完成，只是不含配乐，完成后用一条提示说明 | health 报 `addons.scoreBank: 'missing'`；`/api/score-bank` 回 404，错误里写着音色库从哪来；服务端导出跳过配乐并记警告（`score.skip`）；`score render` 拒绝，说明同上 | 照常给说明：乐谱是源文件，没有音色库也能写、能检查 |
| 就绪 | 现状 | health 报 `ready` | 现状 |

health 里没有 `addons` 时（旧版服务端，或没给 `ScoreBank` 的 Go 宿主），编辑器仍像以前一样请求音色库，失败就把片段画成缺失的声音。所有文案都有中英两份。

### 3.5 面向 agent 的部分

一个功能给 agent 的说明由这个功能自己的开关控制：现在是 `experimentalOn.score()` 决定给不给 `scoreNote`，和有没有音色库无关，因为写乐谱用不到音色库。以后如果 Claude Code 插件由宿主装配，装配函数也读这个开关。

## 4. 分发方式的比较与选择

| 方式 | 主包大小 | 要不要改“只发布一个主包” | 结论 |
|---|---|---|---|
| 仍在主包内，只做懒加载 | 不变 | 不用 | 前端已经是这样；包体不减 |
| **构建参数控制打不打进主包** | 默认 −7.9 MB（13.05 → 5.1 MB） | 不用 | **选用** |
| 单独的可选 npm 包 | 主包 −7.9 MB | 要改 | 不做：要多配一个 Trusted Publisher、两个包的版本要锁在一起；`npx` 不会自动装它，TB 走 Go 也用不上 |
| GitHub release 附件，按需下载 | 主包 −7.9 MB | 不用 | 先不做，见下 |

**要不要再提供下载（评估，未做）**：现在想用配乐的人有两条路，用 `--with-score-bank` 自己构建，或者把 `tools.scoreBank` 指向一份音色库（从源码仓库的 `packages/score-bank/` 拷出来就行）。只有当用户装的是默认的 npm 包、又不想自己构建时，下载才有用。做起来需要四样东西：一个长期不变的下载地址（例如一个专门的 release，由维护者创建）、在 `cli.mjs` 里记下 sha256、一条下载命令或编辑器里的按钮，以及离线时的说明。工作量中等，对一个实验功能来说偏多；建议等配乐转正、或者确实有用户提出时再做。

## 5. 对 TB 嵌入的影响

- SDK 子路径不变，TB 前端不需要改动。TB 用的 npm 包（默认构建）不含音色库，本来也用不到：TB 的后端是 Go。
- TB 的 Go 后端不给 `Options.ScoreBank`，所以没有这条路由，health 也不提 `addons`，和改动之前的行为一样（Go 后端本来就没有音色库路由）。TB 将来想要配乐时，给这个选项两个文件路径，再在 Design 的设置里加一个开关，打开时才给。

## 6. 以后什么时候再拆

其余功能留在核心。出现下面任何一种情况时，再照同样的办法（私有包加构建开关，或者宿主选项）拆分：有第三方要加功能；某个功能压缩后超过 1 MB、依赖独立，而大多数用户用不到。

## 7. 验证与未验证

- 已验证：
  - `npm pack` 实测：默认 5.1 MB / 15.5 MB，435 个文件；带开关 13.0 MB / 24.9 MB，438 个文件。
  - 两种产物都能像宿主那样启动；打开配乐时 health 分别报 `missing` 和 `ready`。
  - `motion_score` 在有音色库和没有音色库（`DC_SCORE_BANK=<空文件夹>`，runner 把它写成 `tools.scoreBank`）两种情况下都跑过。
  - Go 的选项有单测；TB 对着新的 Go 模块能照常构建。
- 各功能的 gzip 体积是按块内字节比例分摊的估算。
