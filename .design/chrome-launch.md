# 找 Chrome 并启动它

已实施。渲染、PDF 和页面导出共用一个 Chrome：`apps/server/src/chrome.ts`。这份说明写的是找谁、怎么找、带什么参数、失败怎么办；怎么用写在 `docs/{en,zh}/cli.md` 的 “Chrome” 一节。

## 1. 问题

第一次在一台别人的机器上导出时，最容易撞上的三件事（#763、#764、#765）：

- **有 Chrome，但没找到。** 服务器和 CI 上常常只有 Playwright 缓存里的 `chrome-headless-shell`，以前的查找只看 `/opt/pw-browsers/chromium-*/chrome-linux/chrome`，既漏了新的 `chrome-linux64`、`chrome-headless-shell-linux64`，也漏了 `~/.cache/ms-playwright` 和 PATH 上的 `chromium`。
- **找到了，但启动不了。** Ubuntu 23.10+ 的 AppArmor 和大多数容器不允许非特权 user namespace，Chrome 打一行 `No usable sandbox` 就退出。以前只能用包装脚本把 `--no-sandbox` 塞进去。
- **能启动，但 socket 路径太长。** Chromium 的单实例 socket 建在 `TMPDIR` 下，路径上限约 100 字节；调用方的 `TMPDIR` 常常在好几层 library 下面。

这三件都不该要人先读源码才能解决。

## 2. 查找顺序

可用的第一个即停：

1. 显式设置：`--chrome` / `TD_CHROME`，然后 `DC_CHROME`（旧名字，e2e 和文档一直在用），然后配置文件里的 `tools.chrome`。
2. `CHROME_PATH`，然后 `PUPPETEER_EXECUTABLE_PATH`：别的工具留下的约定。
3. Playwright 的缓存：`$PLAYWRIGHT_BROWSERS_PATH`、系统缓存目录（Linux 的 `~/.cache/ms-playwright`、macOS 的 `~/Library/Caches/ms-playwright`、Windows 的 `%LOCALAPPDATA%\ms-playwright`）和 `/opt/pw-browsers`。目录名认 `chromium-<rev>` 和 `chromium_headless_shell-<rev>`，可执行文件按各版本用过的布局找（`chrome-linux64/chrome`、`chrome-headless-shell-linux64/chrome-headless-shell`、旧的 `chrome-linux/chrome`、macOS 的 `.app`、Windows 的 `chrome-win64/chrome.exe` 等）。新版本优先；同一版本里 headless shell 优先于完整 Chromium：Playwright 自己无头跑的就是它，完整 Chromium 的 headless 模式在这台 CI 机器上还崩过。
4. 各系统的常见安装目录，最后是 PATH 上的 `google-chrome`、`chromium`、`chromium-browser`、`microsoft-edge`、`chrome`、`chrome-headless-shell` 等。

**显式设置指向一个不存在的路径时直接失败，不继续往下找。** 一个人写了 `--chrome /a/b` 就是要 `/a/b`；悄悄换成另一个浏览器画出来的图，比报错更难查。`CHROME_PATH` 和 `PUPPETEER_EXECUTABLE_PATH` 只是提示，过期了就继续找。

查找结果缓存 5 秒，并在环境变量、配置文件（mtime + size）变化时重算。浏览器是在这次运行里装上的，也能在 5 秒内被看到。

“找不到”时不只抛一句“没有 Chrome”：`check`（不带项目）打印找到的路径、来源和版本；找不到时打印搜索过的每个位置。导出的错误再给两条可复制的改法（命令行 `--chrome`，或 `DC_CONFIG` 文件里的 `tools.chrome`）。

## 3. 配置与命令行

同一个配置文件（`DC_CONFIG`，默认 `.tingly-design/config.json`，见 [config-env.md](./config-env.md)）里多一节 `tools`：

```json
{ "tools": { "chrome": "/path/to/chrome", "chromeArgs": ["--no-sandbox"] } }
```

- `tools.chrome`：路径，或 PATH 上的名字。
- `tools.chromeArgs`：字符串数组，追加在启动器自己的参数之后。`--user-data-dir` 会被丢掉：profile 必须待在启动器负责清理的短临时目录里。
- 命令行：`--chrome <path>`、可重复的 `--chrome-arg=<flag>`（值以 `--` 开头时必须用 `=` 的形式）、`--keep-temp`。CLI 把它们放进 `TD_CHROME`、`TD_CHROME_ARGS`（JSON 数组）和 `TD_KEEP_TEMP`，再延迟导入 server 模块，所以不要求写配置文件。
- 显式设置 > 环境约定 > 自动查找；`DC_CHROME` 仍然有效。

AI 设置对话框写的是同一个文件，但只改 `ai` 一节：`config.ts` 的 `saveAiSection` 把其他节原样写回，`tools` 不会被对话框带走。Chrome 的探测另外用 `readToolsConfig` 按文件修改时间重读 `tools`，所以服务器运行中改了 Chrome 路径，下一次探测就能看到（整份配置仍只在启动时读一次）。

## 4. 沙箱

- 已经是 root，或 `tools.chromeSandbox: false`，启动时就带 `--no-sandbox`（`DC_CHROME_SANDBOX=0` 仍作为命令行的兼容写法）；第一次启动如果遇到 `No usable sandbox`，按下一行处理。
- 否则第一次启动如果 Chrome 打印 `No usable sandbox` 并退出，就**只重试一次**，这次带 `--no-sandbox`，并打一行 `chrome.sandbox.retry`，写明为什么（本地、无头、降级）。重试也失败时，错误里写清楚是 `--no-sandbox` 仍不行，以及 `tools.chromeArgs` / `--chrome-arg` 怎么固定。
- 一次成功重试后，这个进程后面的启动直接带 `--no-sandbox`，不再先失败一次。
- 只处理本地、无头的渲染路径；远程 / 嵌入行为不变，也没有对别的失败原因做猜测性重试。

## 5. 短临时目录

- 每个任务一个自己的 `td-<prefix>-<pid>-<random>`，并行导出不会抢同一个 profile。
- 只要调用方给的目录本身够短，就在里面建 `profile/` 和 `tmp/`；太长时在系统短根下另建一个。不继承调用方的长 `TMPDIR`。
- 子进程的 `TMPDIR`、`TMP`、`TEMP` 都指向这个短目录；`--user-data-dir` 也在里面。
- 默认根：POSIX 上是 `/tmp`（macOS 也适用），Windows 是 `TEMP` / `TMP`，然后才是 `os.tmpdir()`。
- `TD_TMPDIR` 可以指定根，但会先验证 `<root>/td-…/tmp/.org.chromium.Chromium.XXXXXX` 不超过 100 字节；超了直接报错并建议 `/tmp`，不会先建目录再让 Chrome 在深处失败。
- 退出时删除任务目录和 Chrome 的目录（成功、失败、取消都一样）。`TD_KEEP_TEMP=1` / `--keep-temp` 保留并打日志，方便看。

## 6. 还没做

- 不下载浏览器：找不到就报错并给出改法，不悄悄 `npx playwright install`。
- Windows 只验证了“不要用 TMPDIR 这条 socket 上限”的分支，没在 Windows 上实测。
- 完整 Chromium 如果因为别的沙箱问题崩溃（不是那行 `No usable sandbox`），不会自动重试；用 `--chrome-arg=--no-sandbox` 解决。
- 版本只在 `check`（不带项目）里取：`--version` 要起一次进程，不在每次探测时付这个成本。
