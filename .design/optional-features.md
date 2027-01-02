# 重而可选的功能：要不要做成插件，怎么做

状态：讨论中，未决定。这份说明回答“把重而可选的功能隔离成插件，按需加载”的做法；体积数字和其余候选见 [bundle-size-options.md](./bundle-size-options.md)，单包约定见 [package-split.md](./package-split.md)。

## 1. 先说结论

- 前端的“隔离”**已经做完了**：mermaid、KaTeX、PPTX、配乐合成器都是动态 `import()` 出来的独立块，视频编码在单独的 sandbox 脚本里，首屏一个也不带。再拆成插件，首屏不会更小。
- 包体里真正可选又大的只有一项：**配乐的音色库**，9.44 MB，压缩后 7.91 MB，占 tgz 的 61%。它是数据，不是代码；所以第一个“插件”应该是**按需下载的资源包**，而不是可以单独安装的代码包。
- 其余功能的代码合计压缩后约 1.4 MB，并且都是常用功能或者某个 kind 的核心能力。拆出去省下的字节，抵不上多一个包带来的版本对齐、宿主接线和离线缺失等成本。**不做通用的代码插件机制**。
- 新的 kind 不做成插件：kind 靠 `Record<ProjectKind, …>` 表在编译期保证“每个跨类型功能都接上了每个 kind”（[kind-registry.md](./kind-registry.md)），Go 的 `core.js` 也是由同一份 core 生成的。运行时加载的 kind 会丢掉这层保证。

“插件”一词在本仓库还有另一层意思：Claude Code 插件（skills、MCP、hooks）。那一层的建议见 [package-split.md](./package-split.md) 第 6 节问题 1：TD 只提供内容和装配函数，由宿主装配。本文说的功能插件和它只有一个交点：功能面向 agent 的说明，由同一个能力开关控制（第 3.5 节）。

## 2. 边界：哪些可以做成插件，哪些留在核心

判断依据有四条：体积、使用频率、依赖是否独立、是否实验性。体积是 2027-01-02 用 sourcemap 把 `sdk/` 的输出字节归到来源包测出来的，gzip 体积按块内字节比例分摊；sandbox 和 `cli.mjs` 用 esbuild 的 metafile 测。

| 功能 | 体积（解开 / 压缩） | 在哪 | 使用频率 | 依赖独立 | 实验性 | 结论 |
|---|---|---|---|---|---|---|
| 配乐：音色库 | 9.44 / 7.91 MB | `assets/*.sf3`，由服务端提供 | 低 | 是（纯数据） | 是，默认关闭 | **做成资源包，试点** |
| 配乐：合成器 | 浏览器 644 / 205 KB；`cli.mjs` 约 648 KB | 懒加载块；服务端打包进 cli | 低 | 是（spessasynth、stb-vorbis） | 是 | 留在主包，继续懒加载（见 3.2） |
| mermaid | 2463 / 920 KB | 懒加载，只有文档里出现图时才取 | 中（文档） | 是 | 否 | 留在核心；可以裁掉冷门图种（[bundle-size-options.md](./bundle-size-options.md) ③） |
| PPTX 导入导出 | 浏览器 523 / 173 KB；runtime 的 `pptxDom` 35 KB；cli 约 170 KB | 懒加载 | 中（slides、启动页导入） | 否，core 的 `pptx*` 也供服务端和命令行导入 | 否 | 留在核心 |
| KaTeX | 236 / 70 KB，另有字体 260 KB | 懒加载，字体按需请求 | 中（文档、公众号导出） | 是 | 否 | 留在核心 |
| 视频导出（mediabunny、gifenc） | 276 KB，在 `sandbox/export.js` 里（整个文件 377 / 107 KB） | 独立 IIFE，导出时才加载 | 中（motion） | 是 | 否 | 留在核心，已经隔离 |
| 生图 | 可以忽略（一个脚本、一条路由） | 服务端 | 看配置 | 调的是外部服务 | 否 | 已经是“配了才有”的能力，不需要变 |
| 新 kind | — | — | — | — | — | 不做插件（见第 1 节） |

留在核心的判断标准：某个 kind 或常用导出离不开它；或者它的依赖和 core 共用（PPTX）；或者拆出去之后压缩体积省不到 1 MB。

## 3. 机制：只做资源包需要的那一点

### 3.1 接口：一张资源表和一个能力状态

- **core 里加一张 `ADDONS` 表**（纯数据），每项写明：`id`、包含的文件（名字、sha256、字节数）、下载地址、它解锁的能力。第一项是 `score`，含 `score-bank.sf3`；`score-piano.sf3` 作为同一项里的第二个文件，或者另起一个 `score-piano`（见第 6 节问题 2）。release 时写入 `tingly-design.json`，服务端和命令行都从这里读，不各写一份。
- **能力用现有的方式声明**：功能开关仍是 `experimental.score`（`DC_CONFIG`、`DC_EXPERIMENTAL`）；`Health` 在现有的 `experimental.score` 旁边报告资源状态，例如 `addons: { score: 'ready' | 'missing' | 'downloading' }`。编辑器照旧用 `scoreEnabled()` 决定显不显示入口，再根据状态决定能不能放声。不另建一套注册表或扩展点。
- **挂载点就是现有的代码**：配乐的入口本来就只在 motion 里（`SoundLane`、`MotionPanel`、`selfCheck`），由 `scoreEnabled()` 控制。资源包只在这几处多一种状态。

### 3.2 前端：只用动态 import，不从远端取代码

- 代码仍留在主包，用独立块懒加载（现状）。不从远端下载 JS：宿主的打包器（TB 的 Vite）只认安装了的包，CSP 和完整性校验也会变复杂；而且省下来的只有压缩后约 0.2 MB 的合成器。
- 浏览器拿资源的路径不变，仍是 `GET api/score-bank`；变的只是服务端从哪里读这个文件。

### 3.3 后端怎么发现和启用

- **Node**：按“配置里给的路径（`addons.scoreBank`）→ 缓存目录 `~/.tingly-design/addons/<sha>.sf3` → 从源码运行时的 `packages/export/assets/`”的顺序找文件。找不到时，只有在用户点了安装或运行 `tingly-design addons install score` 之后才下载，不在后台自动下。下载后校验 sha256，写临时文件再改名，不会留下半个文件。现有的 `/api/score-bank` 和服务端渲染都通过这一个函数拿文件。
- **Go**：模块里不 embed 9 MB。照 `Options.Pages` 的做法，由宿主提供：`Options.ScoreBank`（一个路径或 `io.ReaderAt`，外加可选的钢琴包）。没给就不注册路由，health 不报这项能力。现在的 Go 后端没有 `/api/score-bank`，所以在 TB 里即使用 `?score=1` 打开界面也放不出声；`music-score.md` §7 说的“Go 宿主里配乐照样能听”和实际不符，要在那份说明里改正。

### 3.4 缺失或被禁用时怎么降级

| 状态 | 编辑器 | 命令行、服务端渲染 | agent |
|---|---|---|---|
| 开关关闭（默认） | 不显示入口（现状） | 不提供路由（现状） | 不给配乐的说明（现状，`delegate` 的 `scoreNote`） |
| 开关打开、资源包缺失 | 显示入口；Sound 轨上的乐谱片段标“需要音色库（9 MB）”，旁边给一个“下载”按钮，下载中显示进度；失败时说明原因，并给出可以手动放文件的路径和命令 | 报错并给出 `tingly-design addons install score`；导出时跳过配乐，在导出报告里写一条警告，不让整个导出失败（需要确认，见第 6 节问题 3） | 照常给说明：乐谱是源文件，没有音色库也能写能检查 |
| 就绪 | 现状 | 现状 | 现状 |

所有文案都要中英各一份（i18n）。这和 UX 原则里的“诊断出现在真实路径上”一致：坏掉的地方就地说明原因，并给出下一步。mermaid 如果裁掉图种，用的是同一种降级：显示源码，加一句说明。

### 3.5 面向 agent 的部分

一个功能给 agent 的说明（skill 的参考文件、系统提示里的段落）由同一个能力控制：现在是 `experimentalOn.score()` 决定 `scoreNote` 给不给。以后如果 Claude Code 插件由宿主装配，装配函数也读这个能力，决定插件里带不带 `reference/score.md`。

## 4. 分发方式比较

| 方式 | 包体 | 首屏 | 要不要改“只发一个主包” | 代价 |
|---|---|---|---|---|
| 留在主包，独立块懒加载 | 不变 | 已经做到 | 不用 | 零（现状） |
| 可选 npm 包（如 `tingly-design-score`） | 主包 −7.9 MB | 不变 | **要改** | 每个包名都要单独配置 Trusted Publisher（维护者用一次性密码操作）；`release.yml` 多发布一次；主包和可选包要锁同一版本；`npx -y tingly-design` 不会自动装可选包，要另写 `-p`；TB 走 Go，用不上 |
| GitHub release 附件，按需下载 | 主包 −7.9 MB（实测 13.05 → 5.1 MB） | 不变 | 不用：和现在的示例包 `tingly-design-examples-<version>.tar.gz` 一样，是 release 上的附件，不是 npm 包 | 要有一个长期不变的下载地址；离线机器要预装；国内访问 GitHub 可能慢，要允许配置镜像地址（`addons.mirror`） |
| Go 模块 | 不 embed | — | 不涉及 | 宿主通过 `Options` 提供文件，TB 自己决定从哪里取 |

推荐用 release 附件。地址用**一个专门的 release**（例如 tag `assets/score-bank-v1`，只在音色库内容变化时新建），不要每个版本都重新上传。文件名里带 sha 的前 8 位，`ADDONS` 表按 sha 校验。这个 release 和 tag 由维护者亲自创建（见 [release.md](./release.md)）；CI 只负责校验 `ADDONS` 表里的 sha 和仓库里的文件一致。

## 5. 对 TB 嵌入的影响

- SDK 子路径不变，TB 前端不需要改动。
- TB 的 Go 后端现在不提供配乐，所以 TB 里配乐仍然不可用。TB 什么时候想要配乐，只需要实现 `Options.ScoreBank`（从 release 附件下载到 TB 的数据目录，或者随 TB 一起分发），并在 Design 的设置里加一个开关，打开时给这个 Option。关掉时不给，路由不注册，health 不报这项能力，编辑器就不显示入口。
- 如果 TB 想在前端强制关掉某个功能，可以给 SDK 的 `features` 加一项（例如 `score: false`）；现在没有这个需要，先不加。

## 6. 推荐路径与待定问题

**试点：音色库做成资源包。** 它同时就是 [bundle-size-options.md](./bundle-size-options.md) 的 ①。机制只做到下面这些：

1. core 的 `ADDONS` 表（一项）和它写进 `tingly-design.json` 的字段；
2. Node 端一个查找与下载的函数，`/api/score-bank` 和服务端渲染都用它；命令行 `tingly-design addons list|install`；
3. `Health` 报告资源状态；编辑器在 Sound 轨上的缺失提示和下载按钮；
4. `scripts/bundle.mjs` 不再拷贝 `*.sf3`；CI 校验 sha；e2e 里预放缓存文件，跑通现有的配乐用例，再加一个缺文件时提示的用例。

不做：通用的插件注册表、第三方插件、从远端加载代码、Go 端的配乐，以及 mermaid、PPTX、KaTeX、视频导出的拆分。等出现下面任何一种情况再重新考虑代码插件：有第三方要加功能；某个功能压缩后超过 1 MB、依赖独立、而大多数用户用不到。

需要用户拍板：

1. 同意“隔离”先只落在音色库这个资源包上、其余功能保持主包内的懒加载吗？
2. 钢琴包（1.41 MB）和主音色库一起下载，还是单独一项、乐谱用到钢琴时才下载？
3. 开关打开但资源包缺失时，服务端导出是跳过配乐并给出警告，还是直接失败？
4. 下载源用一个专门的 GitHub release 可以吗？要不要同时支持配置镜像地址？
5. 配乐仍是实验功能、Go 端暂不提供，对吗？（`music-score.md` §7 里关于 Go 宿主的那句要改正。）

## 7. 未验证

- 各功能的 gzip 体积是按块内字节比例分摊的估算，只有“去掉 `assets/`”做过实际重打包。
- `cli.mjs` 里合成器和 PPTX 的体积沿用上一轮用 metafile 测的数字；这次 `cli.mjs` 的总字节没有变化。
- “Go 后端下配乐放不出声”是读代码得出的：Go 没有 `score-bank` 路由，编辑器从 `api/score-bank` 取音色库。没有在 TB 里实际试过。
