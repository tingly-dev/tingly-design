# 找得到、起得来：`claude` 命令的定位、配置与启动

状态：**已实施**（跨平台定位、Windows `.cmd` / `.ps1` 启动、设置页检测与提示）。相关说明：[ai-settings.md](./ai-settings.md)、[server-log.md](./server-log.md)。

## 1. 问题

编辑器把整件事交给 Claude Code 时，服务端起的是本机的 `claude -p`。原来的定位只有一句 `spawnSync('claude', ['--version'])`：服务器进程的 PATH 里有 `claude` 就用，没有就让人在设置里手填路径。

这在 Linux / macOS 的终端里通常成立，在 Windows 上不行：

1. **GUI 进程的 PATH 与终端不同。** 桌面应用、服务、快捷方式启动的服务器常常没有用户在 shell 里看到的那份 PATH；npm 全局目录（`%APPDATA%\npm`）尤其常见地不在里面。
2. **npm 装的是 `claude.cmd` / `claude.ps1`，不是 `.exe`。** Node 的 `spawn` 在 Windows 上走 `CreateProcess`，只在没有扩展名时补 `.exe`，不会读 `PATHEXT`；不经过 shell 时既找不到 `claude.cmd`，也启动不了它。原生的 `claude.exe` 能工作，所以问题只在 npm / 部分包管理器安装时出现，看起来像"明明装了却找不到"。
3. **常见安装目录没有候选。** 原生安装器放在 `%USERPROFILE%\.local\bin`，npm 在 `%APPDATA%\npm`，pnpm、bun、scoop、Volta、Chocolatey 各有自己的目录；只看 PATH 会全部漏掉。
4. **手填的路径也要能跑。** 原来对显式配置同样直接 `spawnSync`，指向 `.cmd` 时照样失败；路径里的空格、`%`、`&` 也没有处理。
5. **参数里有换行。** 委托的 prompt 和 `--append-system-prompt` 都是多行文本，`cmd.exe` 的命令行接不住换行，硬拼还有注入风险。

结论：定位与启动是一个跨平台的独立问题，不能靠"PATH 里应该有"这一条假设。

## 2. 决定：一个纯定位器

新增 `packages/core/src/claudeLocate.ts`。它不读磁盘、不启进程：平台、环境变量、home、`exists`、`probe` 全部由调用方注入，所以 win32 的每个分支都能在 Linux 的单元测试里覆盖。服务端的 `apps/server/src/claudeBin.ts` 只提供真实的 `existsSync`、`spawnSync --version`、`process.platform`、`process.env` 和 `homedir()`。

```ts
locateClaude({
  configured,          // 显式设置（可能为空）
  configuredSource,    // 'env' | 'saved'
  platform, env, home,
  exists(path),        // 是不是一个文件
  probe(path),         // 跑 --version，返回版本行或 null
}) -> {
  path: string | null, // 要执行的绝对路径
  version?: string,
  source?: 'env' | 'saved' | 'path' | 'common',
  stale?: string,      // 显式设置试过但不回答时的原值
}
```

`path` 一律返回绝对路径（PATH 命中的也拼成绝对路径），启动时不再依赖调用方的 PATH。

### 2.1 顺序

1. **显式配置。** 环境变量优先于已保存的设置（与 `resolveAi` 一致）：`DC_CLAUDE_COMMAND`，其次 `DC_CLAUDE_BIN`（别名），最后是设置对话框保存的 `claudeCommand`。值可以是路径，也可以是名字；`~`、`%VAR%`、`$VAR` / `${VAR}` 会展开，成对的引号会去掉。
2. **PATH。** 逐目录找：
   - Windows：按 `PATHEXT`（缺省 `.COM;.EXE;.BAT;.CMD`）拼扩展名；
   - Linux / macOS：找无扩展名的 `claude`。
3. **常见安装目录。** 最后兜底，按平台列出（见 §2.2）。

每一步里，只有文件存在的候选才去跑 `--version`；第一个能回答的就是结果。这样 PATH 里有一个坏掉的同名文件时，还会继续找下一个，而不是直接报错。

### 2.2 常见安装目录

Windows（按顺序）：

- `%USERPROFILE%\.local\bin`（官方原生安装器）
- `%APPDATA%\npm`、`%LOCALAPPDATA%\npm`（npm 全局）
- `%USERPROFILE%\.claude\local`、`%USERPROFILE%\.claude\bin`
- `%LOCALAPPDATA%\pnpm`、`%APPDATA%\pnpm`
- `%LOCALAPPDATA%\Yarn\bin`、`%LOCALAPPDATA%\Volta\bin`
- `%USERPROFILE%\.bun\bin`、`%USERPROFILE%\scoop\shims`
- `%LOCALAPPDATA%\Programs\claude`、`%LOCALAPPDATA%\Programs\claude-code`
- `%ProgramFiles%\Claude`、`%ProgramData%\chocolatey\bin`

Linux / macOS：`~/.local/bin`、`~/.claude/local`、`~/.claude/bin`、`~/.bun/bin`、`/usr/local/bin`、`/opt/homebrew/bin`（macOS 常见）。

这些目录是"猜"，所以排在 PATH 之后；猜到的是不是用户真正在用的那个版本、账号，设置页会把完整路径和版本显示出来，人可以改。

### 2.3 失效回退：找，但说清楚

显式配置试过但不回答时，继续按 PATH → 常见目录找；找到就用，同时在结果里带 `stale: <原值>`，设置页显示"你保存的命令不再响应，正在使用自动找到的 X"。**不悄悄改掉保存的值**，也不每次启动弹窗：设置页的状态行持续提示，请求栏照常工作。把字段清空并保存，即固定使用自动检测。

这推翻了 [ai-settings.md](./ai-settings.md) 原先"填了就不退回 PATH"的决定：那条决定的本意是避免把用户指名的版本/账号换掉，现在仍然保留"不覆盖保存值"，但为了 Windows 上"装了却用不了"不再直接失败，允许在**提示**下降级到自动检测。

### 2.4 环境变量优先级

`DC_CLAUDE_COMMAND` > `DC_CLAUDE_BIN` > 设置里保存的 `claudeCommand` > 自动检测。环境变量在设置页显示为"由宿主设定"、只读；自动检测的路径只作为占位和状态显示，不写回设置。

## 3. 启动：`.exe` 直起，`.cmd` 走 `cmd.exe`

`apps/server/src/claudeBin.ts` 提供 `spawnClaude(path, args, options)` 和 `probeClaude(path)`（`--version` 检测用同一套启动逻辑）：

- **非 Windows，或 `.exe` / 无扩展名的命令**：直接 `spawn(path, args)`，和原来一样。
- **`.cmd` / `.bat`**：`cmd.exe /d /s /c "<命令行>"`，`windowsVerbatimArguments: true`。命令行由 core 的 `windowsCmdLine()` 生成，转义算法与 cross-spawn / qntm.org/cmd 一致（`^` 转义元字符，参数整体按反斜杠 + 引号规则处理）。路径含空格、`&`、`|`、`%` 等都能安全通过。
- **`.ps1`**：`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <path> ...`，参数走 `CreateProcess` 的数组形式，不拼 shell。
- 所有 Windows 启动都带 `windowsHide: true`，不弹控制台窗口；子进程的 PATH 前面补上当前 node 所在目录，npm 的 `.cmd` shim 调用 `node` 时不依赖桌面进程的 PATH。

### 3.1 多行参数不过 `cmd.exe`

委托的 prompt 和系统提示都含换行，`cmd.exe` 命令行无法承载，且命令行长度有上限。所以 **Windows 上**：

- prompt 改为从 stdin 传入：`claude -p` 不带 prompt 参数，stdin 管道写入整段文本后关闭（`claude -p` 在 stdin 非 TTY 时读取 prompt，已在 2.1.259 实测）；
- 系统提示写进临时文件，用 `--append-system-prompt-file <文件>` 传入；子进程结束（成功、失败、停止）时删除。

Linux / macOS 保持原来的 argv 传法，行为不变。这样用户输入的任意内容从不经过 shell；argv 里剩下的只有编辑器自己生成的选项、路径和会话 ID（仍经 `windowsCmdLine` 转义）。

## 4. 设置页

Claude Code 卡底部的"命令"一栏（[ai-settings.md](./ai-settings.md) §3）：

- 留空时显示自动检测结果：`Found <路径> (<版本>) automatically`，或可操作的未找到提示；
- 填入路径时边填边试（`POST /api/ai-config/claude-command` 跑 `--version`），旁边有显式的 **Test** 按钮；
- 成功：显示路径和版本；保存路径失效但自动找到时，显示"保存的路径不再响应，正在使用自动找到的 X"；
- 失败：说明会找 PATH 和常见安装目录，并给出安装文档链接与查找命令（Windows `where claude`，macOS / Linux `which claude`），不再只说 not found；
- 环境变量固定时只读，并标明"由宿主设定"；
- 保存后立即生效（`claudeCommand()` 的缓存按设置值失效）。

没有做"浏览文件"按钮：编辑器运行在浏览器里，网页拿不到本机可执行文件的真实路径；桌面宿主若要提供，应通过宿主协议传路径，而不是用 `<input type=file>`（见 §6）。

## 5. 缓存、日志与重试

- 找到的命令在设置值不变时缓存；找不到的每 5 秒重试一次，装好 Claude Code 后无需重启。
- 缓存键包含设置值、值和来源；`source` 变化（环境变量 vs 已保存）也会重新解析。
- 解析结果变化时写一条结构化日志 `claude.locate`：`source`、`path`、`version`、`stale`；不记录 PATH 全文，也不记录任何令牌。未找到时 `warn` 一次，不会每 5 秒刷屏。

## 6. 没做的

- **项目级覆盖**：`claudeCommand` 仍是全局的（模型和命令是这台机器的偏好，不是作品的一部分，与 [ai-settings.md](./ai-settings.md) 一致）。需要不同项目用不同命令时，用环境变量或换宿主。
- **`where.exe claude`**：PATH 逐目录 + `PATHEXT` 已覆盖同样的事情，且可单元测试；不调外部 `where.exe`。
- **注册表 / App Paths**：不查 `HKLM\...\App Paths`，安装器不放那里。
- **浏览按钮**：见 §4；宿主若提供原生文件选择，应走宿主协议。
- **Windows 实机端到端**：本仓库 e2e 是 Linux；定位与 `.cmd` 转义的单测同时在 `windows-latest` 上跑（`.github/workflows/ci.yml` 的 `windows-claude-lookup`）。真正的 Windows 桌面宿主、原生安装器和 `claude.cmd` 的启动仍靠人工清单确认（§7）。

## 7. Windows 实机验证清单

1. npm 全局安装 Claude Code（`npm i -g @anthropic-ai/claude-code`），确认 `%APPDATA%\npm\claude.cmd` 存在，且终端 `claude --version` 正常。
2. 从**不继承终端 PATH** 的方式启动 Tingly Design（桌面快捷方式 / 宿主应用），打开 AI 模型设置：
   - Claude Code 卡应显示 `Found C:\Users\<你>\AppData\Roaming\npm\claude.cmd (<版本>) automatically`；
   - 卡头不再显示"No claude command"。
3. 在请求栏发起一次 Claude Code 请求（例如让画布改一句话）：应正常开始、流式返回，`claude` 不弹控制台窗口。
4. 把"命令"栏填成不存在的路径：状态变为失败并给出可操作提示；清空后恢复自动检测。
5. 原生安装器场景：卸载 npm 版后装官方安装器（`%USERPROFILE%\.local\bin\claude.exe`），重启服务，应自动找到。
6. 含空格 / 中文的路径：把 `claude.cmd` 复制到 `C:\Program Files\Claude 测试\` 并手填该路径，Test 与请求都应成功。
7. 日志（`DC_LOG_LEVEL=info`）里能看到一条 `claude.locate`，带路径、版本和来源。
