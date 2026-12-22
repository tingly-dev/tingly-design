# Go 后端的 Git：宿主提供 git 运行器

状态：已实施（`go/git.go`、`go/git_test.go`；Tingly Box 侧通过 Projects 模块的 git 调用接入）。

## 问题

变更记录里的 Commit 和 Stages（提交项目文件夹、跳回某次提交，见 [project-git.md](./project-git.md)、[project-stages.md](./project-stages.md)）在 Node 后端一直可用。Go 模块的健康检查报 `git:false`，四个接口（`P/git`、`P/commit`、`P/git/stages`、`P/git/restore`）都不存在，所以嵌在 Tingly Box 里的 Design 没有这两项。编辑器这边早已按能力门控（`git` 读，`git+write` 写；`features.git` / `builtinGit:false` 可关），缺的只是后端。

## 决定

沿用 `Options.Agent`、`Options.Pages` 的做法：执行由宿主提供，协议和项目范围由 Go 负责。

- `Options.Git` 是一个 `GitRunner`（在某个文件夹里用给定参数跑 git，返回标准输出，失败带 git 的原话）。为 nil 时一切照旧：`git:false`，路由 404。`design.CommandGit()` 是参考实现（PATH 上的 git、C locale、不提示、每条一分钟、去掉 `GIT_DIR` 一类改指向的变量）；Tingly Box 传入 Projects 模块已有的 git 调用。宿主决定用哪个 git、什么环境；Go 决定跑哪些命令、对哪个仓库跑。
- 接口形状、提交范围、跳回规则与 Node 相同：只提交项目自己的文件夹，排除子项目和本机状态（`.history/`、journal、会话、transcript、`renders/` 等，core 的 `GIT_LOCAL`）；没有仓库时，提交对话框的 `init` 在项目文件夹里建一个，并写入同一张表的 `.gitignore`；跳回作为一次新改动写回，git 历史不动，Agent 运行中拒绝（409 `delegateRunning`）。
- 提交的回答用编辑器的 errors 文案（`notGitRepo`、`nothingToCommit`），由 Goja 里的 core 按请求语言给出（`errorText`），不在 Go 里再写一份。

## 与 Node 相同的仓库规则

用哪个仓库由 core 的 `projectRepo` 决定（[project-git.md](./project-git.md) 第 3 节），Go 经 Goja 调用，与 Node 是同一份代码；本机状态的清单也取自 core 的 `GIT_LOCAL`。只用项目自己的仓库：工作树顶层就是项目的真实文件夹，git 目录也在其中。项目根目录（`ProjectsDir`）、家目录或链接项目所在的代码仓库都不用，项目显示为“还没有仓库”并在 `outer` 里写出外层仓库；项目里指向别处的 `.git` 文件同样不用，提交时也不 `git init`。

## Go 额外收紧的地方（宿主进程权限通常比项目大）

- **跳回只写后端自己会写的文件**：只取树里的普通文件（`100644`/`100755`），跳过符号链接和子模块；路径必须通过 `validEntry` 与 `checkPath`（无隐藏目录、无 `node_modules`、不进子项目、不越出项目），本机状态不碰；内容全部读完再写，读失败不会写一半。文本文件走与版本恢复相同的路径（文件事件、tab 历史、journal 一条），其余文件按资源写入并发 `assets` 事件。
- **不运行仓库里的程序**：每条命令带 `-c core.fsmonitor=false -c core.hooksPath=<null>`，Agent 能写到项目里的 hook 或 fsmonitor 不会被服务端执行。仓库配置里的 clean/smudge 过滤器仍按 git 的规则生效，视为用户自己的配置。
- **不碰远端**：没有 push/fetch，不需要也不读取凭据。
- **不对项目以外开放**：Git 只按项目名寻址；单独打开的文件等非项目入口不提供 Git。Git 与版本历史（`.history/`）分开：版本历史不进提交，跳回也不动它，跳回之后照常按写入节奏记一次自动版本。

## 未做

- `createProject` 仍不接受 `git: true`（`unsupportedGit`），由第一次提交建仓库。
- 跳回的 `binary` 计数包括非文本文件的写入与删除，但这些不在编辑器的撤销范围内（与 Node 相同）。
- 浏览器侧的双后端检查（`apps/editor/test/backend.py`）仍按 `td-server` 默认（不带 `-git`）断言不授予 git。
- 跟随外层仓库的可选项未做，理由见 [project-git.md](./project-git.md) 第 4 节。
