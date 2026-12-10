# 打包：示例项目不随发布包发布

状态：已实施（2026-12-10）；需求 #662。当前契约由 `scripts/bundle.mjs`、`scripts/examples.mjs`、`apps/server/src/store/samples.ts` 和 `.github/workflows/release.yml` 保证；`e2e/embed.py` 与 `.github/scripts/smoke-bundle.sh` 覆盖行为。

## 问题

`pnpm bundle` 曾经把整个 `projects/` 复制成发布包里的 `samples/`，宿主第一次启动、且 `DC_PROJECTS` 指向的目录不存在时再复制进用户数据目录。示例是可选内容，却随每个版本发布且之后不会更新；复制后和用户项目没有区别，宿主的同步、统计和备份会把它当用户数据；升级逻辑还会在用户目录里重命名旧示例；编辑器自己的设计稿和开发用项目也一起发布；产品示例同时是 e2e 夹具，被同一份文件绑住。

## 现在的契约

### bundle 里有什么

`scripts/bundle.mjs` 只复制它点名的东西：`editor/`、`sandbox/`、`cli.mjs`、`server.mjs`、清单与 `package.json`、许可证、`scripts/` 下运行时用的 3 个脚本、`.claude/skills/`（排除 `issue-resolve`）。构建结束时它检查输出文件夹只含允许的条目，混进 `samples/`、`projects/` 或任何新文件夹都会失败。

示例项目不在包里，发布构建也不把 `projects/` 的任何文件写进 bundle。

### 启动不播种

`apps/server/src/store/samples.ts` 只剩启动页要用的项目列表和分组（`readGroups` / `setGroup` / `listProjects`）。`seedSamples()`、`renameSamples()`、`DC_SAMPLES`、`DC_EXAMPLES` 一整套入口都删掉了：服务端在启动和任何命令里都不往 `DC_PROJECTS` 写项目，也不会重命名或删除里面的东西。`DC_PROJECTS` 不存在时由列表代码建一个空文件夹，仅此而已。首启看到的是启动页现有的空状态，由宿主或用户自己决定放什么。

### 示例下载

发布时 `scripts/examples.mjs` 从 **git 跟踪的** `projects/` 生成 `tingly-design-examples-<ver>.tar.gz` 和 `.sha256`，与 bundle 一起挂到同一个 GitHub release；npm 上只发 bundle。脚本排除只在仓库开发时用的项目（`DEV_ONLY`：`tingly-design-ui-canvas`、`tingly-design-harness-motion`），本地的 `renders/`、未提交的夹具也不会进包。归档顶层是 `examples/`，只是一份下载：宿主或用户自己把想要的项目复制进 `DC_PROJECTS`，服务端不会安装它。

### 检查

- `.github/scripts/smoke-bundle.sh`：包里没有 `samples/`、没有开发项目、运行时文件齐全；空目录首次启动不产生任何项目；`list` 在没有项目时为空；之后原有的命令、MCP 和导出检查照跑。
- `e2e/embed.py`：bundle 没有示例；首次启动的项目文件夹保持为空；测试自己把仓库的 `projects/` 复制进去，确认服务端不再写入；已有的项目文件夹重启后不变。
- `pnpm test` 不再有播种相关的单测（逻辑已删除）。

## 包体

以发布包 `@tingly-dev/tingly-design@0.2612.819`（tag `v0.2612.0819`，即改动前的 main）为对照：

| | 改动前 | 现在 |
|---|---:|---:|
| 文件数 | 290 | 167 |
| unpacked | 14,096,221 B | 13,166,568 B |
| npm tarball | 4,268,308 B | 4,103,678 B |
| 示例 | `samples/` 926,024 B / 123 文件，压缩 158,160 B | release asset：8 个项目、83 个文件、77,399 B |

差值正好是 123 个示例文件；unpacked 少约 0.88 MiB（构建产物本身也会有一点点浮动），tarball 少约 157 KiB。示例 asset 比原来的 `samples/` 小，是因为它只带 git 跟踪的文件、并且排除了两个开发项目。

## 考虑过的方案

- **A（采用）示例完全出包**，作为同 tag 的独立下载：包体与发版内容解耦，宿主可镜像或预装，离线用户自己决定要不要。
- **B 仍随包、默认不播种**：改动最小，但没解决“示例在包里”；没采用。
- **C 首启生成欢迎项目**：写过一版，评估后去掉。产品不希望在用户的项目根里凭空造内容；首启就用现有空状态，引导内容之后由专门的内置帮助文档承担（#664）。
- **保留 `DC_EXAMPLES` 播种**：同样去掉，启动路径不再有“往用户目录写东西”的分支。
- **D 轻量（采用）白名单**：发布构建排除自设计画布和开发项目；把 e2e 夹具彻底搬出 `projects/`（彻底版）成本高，另开着 issue，不阻塞本项。

## 验证

`pnpm test`、`pnpm typecheck`、`pnpm knip`、`pnpm depcheck`、`pnpm bundle` + `.github/scripts/smoke-bundle.sh`、`pnpm e2e --smoke`、`pnpm e2e embed`，以及 `npm pack --dry-run` 和本地的 `scripts/examples.mjs` 产物清单。发布 workflow 只在 tag 上跑，本地用脚本级检查代替。

## 开着的

- 内置帮助文档项目（slides）与等效帮助内容随发布包提供：另开 #664 记录，不在本项实现。
- 示例是否再发一个独立的 npm 包（例如 `@tingly-dev/tingly-design-examples`）以及 `tingly-design examples add <zip|dir>` 命令；目前只有 release asset。
- e2e 夹具彻底搬出 `projects/`：产品示例和夹具现在仍是同一份文件，只在发布构建里按清单排除开发项目。
