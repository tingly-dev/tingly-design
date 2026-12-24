<p align="right"><a href="../en/cli.md">English</a> · <b>简体中文</b></p>

# 命令行

`tingly-design` 可以在终端、脚本、CI 或 agent 的 skill 里打开编辑器、新建项目、列出项目里有什么、检查有什么问题、导出动效。每个命令的名字和编辑器里做同一件事的按钮一样。

```bash
npx tingly-design                 # 打开编辑器的启动页
npm i -g tingly-design            # 或者装上，之后直接 tingly-design …（或简写 td …）
pnpm tingly-design …              # 在本仓库里
```

需要 Node 20 或更新。导出视频还需要本机有 Chrome 或 Edge，以及 ffmpeg（`tingly-design check` 会告诉你有没有）。

## 命令

| 命令 | 做什么 |
|---|---|
| `tingly-design` | 起服务，在浏览器里打开启动页。 |
| `open [项目]` | 在浏览器里打开一个项目。这个项目文件夹上已经有编辑器在运行时，就在那里打开；否则起服务。项目文件夹之外的文件夹会加到启动页上，和"打开文件夹"一样。 |
| `open <文件.md>` | 把一个 Markdown 文件就地当作完整的文档编辑（`./README.md`、`~/notes/todo.md` 或绝对路径）：文档编辑器、评论、历史、对话和导出都在，唯一的标签页就是这个文件，保存时原地写回。文件旁边不写任何东西：文档自己的状态存在项目目录的 `.files/` 里，再次打开同一个文件会恢复。相对文件写的图片只从它所在的文件夹显示。Claude Code 先问过才能碰这个文件，获准后也只限这一个文件。`--json` 打印地址。 |
| `serve` | 只起服务，给宿主应用或常驻服务用（见[嵌入](./embedding.md)）。bundle 里的 `node server.mjs` 就是它。 |
| `new <类型> <名字或文件夹>` | 新建项目。类型：`canvas`、`slides`、`design-system`、`dashboard`、`doc`、`motion`。`--title` 设标题；`--look`（只用于设计系统）从 36 个风格之一开始（`nord`、`swiss-grid`、`editorial-serif`、`bauhaus`……；不认识的会拒绝并列出全部）；只给名字时在当前目录建一个同名文件夹（和 `git init`、`cargo new` 一样），给路径（`./x`、`~/x`、绝对路径）就建在那里，两种都会登记到启动页，所以任何目录下 `open <名字>` 都能打开，命令会打印完整路径；`--global` 让只有名字的项目建在项目目录里（安装版是 `~/.tingly-design/projects/`）；项目由所在位置确定，不同位置可以有同名文件夹，项目文件夹之外的项目用文件夹名加一个由路径算出的短码当地址（`foo-3f9a1c`，`list` 显示、`new` 打印、`?p=` 里带的就是它），每次都一样，旧版本给的名字仍然有效；`--global` 的名字在项目目录里已有才拒绝；之前建的项目不动，仍按名字打开；`--size` 设第一块画板或动效格式的尺寸：`1080x1920`，画布还可以写新建对话框里的尺寸名（`tingly-design new canvas cover --size wechat`）：`artboard` 1200×760（默认）、`desktop`、`mobile`、`wide` 1920×1080、`standard`、`square`、`portrait` 1080×1350、`tall` 1080×1440、`story` 1080×1920、`wechat` 900×383、`og` 1200×630、`thumbnail`、`pin`、`xheader`、`linkedin`、`fbcover`、`channelart`，网页广告 `mpu`、`leaderboard`、`billboard`、`halfpage`、`skyscraper`，以及 `a4`、`letter`。宽和高各是 1 到 7680 之间的整数像素。写了不认识的尺寸会报错并列出全部名字和各自的宽高；文档、看板、设计系统没有固定尺寸，给 `--size` 会报错。给的是文件夹路径时，项目建在那里并加到启动页上。 |
| `new -i` | 一问一答地新建项目，顺序和新建对话框一样：类型（六种）、标题、文件夹名（按标题给出建议；也可以写路径放到别处），画布、幻灯片和动效再选尺寸分类（屏幕、演示、图文与视频、微信、国内平台、海外平台、网页广告、打印、更多比例、自定义）和分类里的尺寸。回答可以是编号、名字，或直接回车用显示的默认值。命令行上已经给了的（`new -i canvas`、`--title`、`--size`、名字）不再问。建好后问要不要在编辑器里打开；选否就打印 `tingly-design open <名字>`。在终端里只打 `new` 效果相同。Ctrl+C 或 Ctrl+D 退出，什么都不建；没有终端（管道、CI）时 `-i` 会报错，请直接给出类型和名字。 |
| `list [项目]` | 启动页上的项目；带项目时列出里面有什么：画板和尺寸、幻灯片、格式和各场景的时间、标签页和字数、数据集、颜色、字体、组件；`--json` 另带项目当前的 `settings`。 |
| `check [项目]` | 带项目时，列出编辑器会报的问题（文件缺失、画板解析不了、幻灯片或场景超出子集、数据集或令牌有误），有错误时退出码为 1。`--snapshots` 再把每个画板、幻灯片、标签页、设计系统视图或动效封面画一遍，报告画不出来的、作品里脚本抛出的错，以及要用的图片、字体、样式、脚本没加载出来的（项目里不存在的文件算作缺失）（动效还会检查同一时刻是否总是同一个画面，不是的话报 `seek` 警告，说明导出的视频会和预览对不上），并对画出来的版面给出警告（文字被框裁掉、文字超出画板或幻灯片的边缘、文字在纯色背景上对比度太低、框架里什么也没画；幻灯片还会报明显低于字号下限的文字、拆在两行的单词或数字与单位、内容在页面高度约 60% 处就结束的内容页、和同类页位置不一致的标题，以及留在页面上的占位文字，后者不带 `--snapshots` 也报），图留在项目的 `renders/check/`（或 `--out`）里可以看。不带项目时，看这台机器能做什么：Chrome、ffmpeg 和 `claude` 命令。 |
| `export <项目> --as <格式>` | “导出”菜单能存的格式，用它的名字，写进项目的 `renders/` 或 `--out`：画布 `pdf`（打开的这一页的每个画板，每个一页）或 `png`（每个画板，或 `--board <文件名或标题>`；`--scale 2` 是 PNG @2x）或 `md`（每个画板的文字，各在自己的名字下）；幻灯片 `pdf`、`png`（每一页，或 `--slide <编号或第几页>`）、`html`、`md`、`notes`、`pptx`（整份可见牌组，或 `--slide 2`、`2-4`、`1,3-4` 这样的范围——从 1 起的可见位置，或页 id）；文档 `pdf`、`docx`（整个文档）、`html`、`md`（整篇，或 `--tab <编号或标题>`；有图片时是带图片的 `.zip`）、`wechat`（给微信公众号文章编辑器的文章，图片内嵌的一个 `.html`，整篇或 `--tab`：打开它，全选、复制、粘贴）、`png`（每个标签页）；设计系统 `png`（总览，或 `--view colors`…）；看板 `pdf`（页面现在的样子，用当前的主题和筛选）或 `png`。这些由编辑器自己在 Chrome 里画，和菜单按钮存的是同一个文件（见下）。动效导出为 `mp4`、`gif`、`png`（封面）或 `html`（谁都能打开的单文件播放器，含所有格式、进度条和速度，不需要 Chrome）：`--format wide,tall` 选格式；`--speed`、`--fps`、`--quality low|medium|high`、`--width`、`--height` 和导出对话框一样（只给一边时另一边按作品比例算）；`--scale 2` 每帧按两倍大小画再缩回，文字更清晰；MP4 带着封面图（`motion.json` 里写 `"coverFirstFrame": true` 时，整段 MP4 的第一帧也是封面），封面 PNG 写在旁边。动效还能导出 `webm`（带透明通道的 VP9：场景没画的地方透明，用来叠加）、`lottie`（Lottie JSON）、`dotlottie`（同一份打包成 `.lottie`）或 `svg`（用 CSS 自己播放的一个 SVG）。滚动长页（场景上有 `data-scroll`）的 `html` 是随滚动播放的页面（章节是锚点，按窗口宽度选合适的排版，字体和图片都在文件里），`long` 是整张版面的一张长 PNG；它的 `mp4`、`gif` 按它自己的节奏滚动（`--speed` 可调）。三种矢量文件把每个会动的元素作为一层，按每一帧保留动作，拆分的文字每块一张图片，状态变化的文字每种一张图片，路径按页面上目标的位置测量，magic move 和视频里一样带过去，并打印没能按视频原样带走的东西（嵌入内容、视频层、计数数字、打字光标、文字或图片上的颜色或尺寸变化、声音……）。任何项目都可以导出 `zip`（见下）。 |
| `export <项目> --as zip` | 整个项目存成一个 `.zip`，放在当前文件夹或 `--out`，和编辑器里的“整个项目（.zip）”一样：所有文件、改动记录，以及装进来的设计系统（并排放着）。`--files-only` 不带改动记录和设计系统。 |
| `export <项目> --as mp4 --post <文件夹>` | 把一个动效作品导出成可搬走的后期文件夹：`video.mp4`、`timing.json`（每个场景在成片里的起止、文字、fps 和尺寸、作品的音轨片段），以及一份起始 `post.json`（每个场景一条草稿 cue）。交给 `assemble`；整个文件夹可以搬走、压缩。只导一种画幅：`--format` 只给一个名字。 |
| `assemble <后期文件夹>` | 把解说和字幕混成成片（[设计说明](../../.design/motion-postproduction.md)）。文件夹里有 `video.mp4`、`post.json`（cue 的 `text`、可选的 `audio` / `offset` / `duration` / `start`，以及字幕样式和混音）和 `audio/`；`timing.json` 可选，有它就能报场景漂移。`--check` 用 `cues[i].field` 指出 cue 重叠、超出片尾、字幕读不了、文件缺失，有错误时退出码 1；`--print-plan` 不渲染，只打印解析后的时间、时长和音量；两者都不给时，把成片已有的声音压低、混入解说、烧入和/或另存 SRT / VTT，写出 `out/*.mp4`。对任何 MP4 都能用，不限于动效作品。 |
| `prompt <项目> <请求>` | 把请求交给 Claude Code，和请求栏的“交给 Claude Code”一样。由编辑器来跑（项目文件夹上已经打开的那个，或者为这次起一个），所以改动实时显示，改动记录里记成 Claude。工作时列出每一步，最后输出它说的话、改动记录里多出的条目，以及会话号。项目会记住它的 Claude Code 对话（存在 `.claude-session.json`），所以下一条 `prompt`、无论来自哪个窗口或编辑器，都会接着说；`--new` 开一段新的，`--continue <会话>` 接某一段指定的。`--file <文件>` 说明请求针对哪个画板、幻灯片、标签页或场景。Ctrl+C 停止。需要 `claude` 命令。 |
| `history <项目>` | 改动记录：什么时候、谁（手改、jQuery、Claude、外部、撤销）、哪个文件、改了什么，最新的在最后。默认列最近 20 条（`--limit <n>`）；`--since` 接 `--json` 里的记录编号、一个时间或多久以前（`30m`、`2h`、`1d`），列出那之后的全部。编号不在记录里时报错（退出码 1），不当成“没有改动”。 |
| `sizes [分组]` | 画布画板、幻灯片和动效格式可用的命名页面尺寸（`new --size <编号>` 和编辑器的尺寸选择器用的是同一份）：编号、像素和用途，按分组（屏幕、设备、微信、国内平台、海外平台、广告、应用商店、打印、比例）。`sizes wechat` 只列一组；`--json` 输出数据（MCP 工具 `sizes` 返回同样内容）。 |
| `motion <outline\|sample\|edit> [项目]` | 不用浏览器读写动效的时间（项目写在这个词前后都行）。`outline` 列出每个场景（开始、时长、转场，以及 magic move 带过去的配对）和每个元素的序号、id、文字、在画面上的时段，以及按属性写法写出的时间（入场、退场、关键帧、错开、拆分、状态变化、路径、场景的镜头、元素的原点、是否在屏幕层）、场景的命名节拍，附带问题和动效品味警告；换场太多又没有元素延续时也会提醒。`sample --at 0,1.2s,2500` 给出这些时刻每个元素的透明度、位移、缩放、旋转、模糊和裁切，有设置时还给出颜色、圆角、尺寸、状态变化后的文字、拆分的文字进来了几块和光标（数字是毫秒；`--only` 只看指定元素；路径、镜头和 morph 要靠页面布局，这里略去）。`edit --ops <file.json \| - \| JSON>` 做类型化的时间改动（`setEntrance`、`setExit`（`caret` 写出 `type caret` / `erase caret`）、`setKeys`、`retime`、`stagger`、`setStagger`、`setSplit`、`setStates`、`setPath`、`setEasing`、`setTransition`、`setSceneDuration`、`setBeats`、`setCamera`、`setOrigin`、`setScreen`；所有开始时间也接受 `"@turn+200ms"`、`"#title.end"` 这样的引用），要么全成要么全不做，写回成同样的属性；`--dry-run` 只显示。编辑器已经在项目文件夹上打开时，改动经由它写（实时显示、记进改动记录），它的 Claude Code 正在这个项目上工作时拒绝。各个改动的字段见[动效 skill](../../.claude/skills/motion/SKILL.md)。 |
| `content <list\|set\|check> [项目]` | 作品的值，一张表，和编辑器的“内容”页签看到的一样（[设计说明](../../.design/content-i18n.md) §12）：画布的模板值（每块画板的 `data-props`），以及幻灯片和动效里每个画板嵌入设置的值。`list` 给出每一行的 id（`prop:<画板>#<名字>`、`embed:<文件>#<n>/<名字>`）、值、用在哪里（洞、列表、脚本、嵌入）和问题：缺失（洞画一个没有值的名字）、未使用（声明了但没人读）、嵌入设置了画板没声明的名字；`--problems` 只留这些行。`check` 只列问题，有缺失或未知名字时退出码 1（只有未使用算警告）。`set --id <id> --value <json 或文字>` 把一个值写回它所在的地方（缺失的值会被声明；`null` 让嵌入回到画板的值），`--remove` 删掉未使用的值或画板不认识的嵌入名字；`--dry-run` 只检查。编辑器已经在项目文件夹上打开时经由它写（实时显示、记进改动记录），它的 Claude Code 正在这个项目上工作时拒绝。画板脚本没有传下去的值也会画成空白，但只有运行脚本的编辑器看得到。 |
| `content <adopt\|rename> [项目]` | 只给要做多语言的作品（单语言作品两者都不需要，也不会被自动迁移）：`adopt` 把文案和值按稳定的键收进一个 `content.json`（`--source <语言>`，不给就按文字推断；`--dry-run`），页面里只留键（`data-t`、`data-t-alt`…，`data-props` 和嵌入里的 `"key"`）；再跑一次只收还是字面量的。`rename --from <键> --to <键>` 在文件和所有页面里改一个键的名字。两者和 `content set` 一样经由正在运行的编辑器写（[设计说明](../../.design/content-i18n.md) §13）。 |
| `export <项目> --as claude-design` | 画布、幻灯片、设计系统或看板，按原版 Claude 类型的文件布局存成一个 `.zip`，附一份给 Claude Code 的 README，和编辑器里的“Claude Design 包（.zip）”一样（[指南](guide/claude-design.md)）。 |
| `import <文件.zip、文件.md、文件.pptx或文件夹>` | 从这样的 `.zip`（或自己压缩的项目文件夹）、Claude Design 包（`.zip`，或 Claude Code 从原版作品存下来的文件夹）、Claude Docs 导出的 `.md` 导入项目；也能将 PowerPoint `.pptx` 转成新的可编辑幻灯片项目，和首页的 PowerPoint、Markdown、项目包三个导入入口一样。导入到项目文件夹，名字被占用时加 `-2`，并输出新名字。PPTX 的原件和转换报告保留在 `uploads/`；不支持的内容会说明位置和原因，不留下半个项目。保守支持子集见[幻灯片指南](guide/slides.md#powerpointpptx)。 |

| `skills [add [文件夹]]` | agent 改项目前要读的格式说明，每种类型一份。`add` 把它们复制到文件夹的 `.claude/skills/`（默认：当前文件夹），连同格式说明指向的参考页（`reference/*.md`），在那里工作的 Claude Code 就认得这些文件；和这个版本不一样的副本保留，除非加 `--force`。 |
| `mcp` | 以 stdio 上的 MCP 服务提供这些命令，给 agent 启动用（见下）。 |

项目由它的文件夹决定：参数默认是路径（`./pitch`、`~/work/site`），`export`、`prompt`、`history` 不给参数就是当前所在的文件夹。名字可以重复、路径不会，所以只有加 `-n` / `--name` 才按名字找（`tingly-design check pitch --name`）；名字对应多个项目时列出每个路径，不替你挑。只写一个词、又不是项目文件夹时，会告诉你那个名字的项目在哪里。编辑器启动的 Claude Code 会话不在项目文件夹里运行，参数按名字读。`list`、`check`、`export` 就地读路径，不会把它加到启动页上。

## 编辑器已经打开时

运行中的服务会在它的项目文件夹里写 `.server.json`，停下时删掉。同一个文件夹上有服务在运行时，`open` 和 `new` 交给它来做：不会再起第二个服务，登记或新建的文件夹马上出现在打开着的启动页上，它记着的链接文件夹也不会被覆盖。不带项目的 `tingly-design check` 会说有没有编辑器在运行。`open` 带了 `--port` 时总是自己起服务。`pnpm dev` 下编辑器地址是 Vite 的（`DC_EDITOR_URL`，默认 `http://localhost:5173/`）。

图片、PDF、PPTX、HTML 和 Markdown（除了 zip 和动效）由编辑器的页面来做：Chrome 或 Edge 打开编辑器里的项目（浅色、命令的语言），等数据和图片加载完，再跑“导出”菜单自己的项。用的是这个项目文件夹上已经在运行的编辑器；没有就为这次导出起一个、导完就停（它不登记自己，按路径给的文件夹也不会加到启动页上）。在本仓库里运行时，没开 `pnpm dev` 就要先构建编辑器（`pnpm build`）。配置文件里的 `log.level: debug` 会打印页面里的日志。

### 画布 PNG 自动兜底

界面仍在当前页下载。普通 CLI/MCP 画布 PNG 先用本机 Chrome，不带额外启动参数，也不会自动关闭沙箱；只有运维显式关闭（`tools.chromeSandbox: false` 或 `DC_CHROME_SANDBOX=0`）时才不带沙箱，和其他导出一样。浏览器缺失、启动受限、断连或超时，且只导出一个画板时，自动交给同项目的空闲预授权 SDK 编辑器。拒绝、取消、输入错误或版本不符均停止。不弹窗、不复制、不在浏览器下载；调用方落盘（上限 32 MiB、3200 万像素）。PDF、快照和 Go 不变。

在可信单用户环境一次性配置，两端保持相同构建、项目目录和字体。Node 服务设置 `DC_PNG_PROJECT=poster`、`DC_PNG_CALLER_KEY` 和 `DC_PNG_WORKER_KEY`（两把不同的随机密钥，各至少 32 字符，不能复用 API 令牌）。可信 SDK 宿主通过会话安全注入 `createDesignClient` 的 `pngWorker: { project: 'poster', key: workerKey }`，不要把密钥写进公开构建。在 HTTPS 或 localhost 挂载该项目的 `DesignEditor` 及同版本沙箱资源。仅打开普通页面不会授权。

CLI/stdio MCP 进程只配调用密钥、显式的本机回环 Node 地址 `DC_SERVER_URL`（含挂载前缀），必要时另配 `DC_API_TOKEN`。HTTP MCP 在原有鉴权外通过 `x-dc-png-key` 提供调用密钥。不要将执行密钥传给命令。执行 `tingly-design export poster -n --as png --board Main.dc.html --scale 2 --json`。在一次性测试项目中指定不存在的 `--chrome` 路径验证兜底：应返回一个宽高各两倍的文件，无浏览器下载或选区变化。断开执行器再试，应非零退出，原文件不变。版本覆盖受跟踪的文本，不含二进制素材和系统字体。

### Chrome

Chrome 不配置也会自动找，顺序是：`--chrome` / `TD_CHROME`、`DC_CHROME`、配置文件（`DC_CONFIG`）里的 `tools.chrome`、`CHROME_PATH`、`PUPPETEER_EXECUTABLE_PATH`、Playwright 的缓存（`chromium_headless_shell-*` 和 `chromium-*`，服务器和 CI 上通常只有这个）、常见安装目录，最后是 PATH。显式指定的路径不存在时直接报错，不会悄悄换另一个浏览器来画。

Chrome 用自己短的临时目录（`/tmp` 下的 `td-…`）作为 profile 和 `TMPDIR`，所以 `TMPDIR` 再深也不会把 Chromium 的单实例 socket 路径撑爆；`TD_TMPDIR` 可以覆盖，但太长会被拒绝。

不带项目的 `check` 只检查浏览器路径和版本，不验证启动。`check --snapshots` 或 `export` 报 `No usable sandbox` 表示 Chrome 在打开编辑器之前启动失败。即便是 root 也不会自动关闭沙箱。用 `--chrome /path/to/chrome` 指定获准使用且沙箱可用的 Chrome 或 Edge，或换到支持沙箱的机器运行。画布也可以在受支持的浏览器里打开编辑器，保存 2× PNG。已有的显式关闭设置（`tools.chromeSandbox: false`、`DC_CHROME_SANDBOX=0` 或浏览器参数）会降低隔离性，不要用它们绕过主机策略。

同样的设置可以写进配置文件；在 AI 设置对话框里保存时，这一节会原样保留：

```json
{ "tools": { "chrome": "/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell" } }
```

不带项目的 `tingly-design check` 会打印找到的浏览器、来源和版本；找不到时打印查找过的所有位置，导出失败时也会给出同样的列表和两种指定浏览器的方法。

## 作为 MCP 服务

能说 MCP 的 agent 拿到的是工作流程里每一步一个工具：`projects`（有哪些项目）、`open`（进入项目，给了 `kind` 就是新建；返回文件夹、大纲、当前设置（尺寸、已装的设计系统、格式、帧率和速度、文档外观、数据集来源、设计系统的主题和 tokens）和格式说明的 uri）、`check`（只查问题，文字，很快）、`look`（把作品画出来，图缩到长边 1000 像素放在结果里；`pick` 只画一个画板、幻灯片、标签页或视图，不给时前 6 张放进结果，其余留在 `renders/check/`）、`export`（`pick` 指定要哪一个画板、幻灯片、标签页或视图）、`history` 和 `prompt`，以及 `motion` 命令的三部分 `motion_outline`、`motion_sample`、`motion_edit`，和 `content` 命令的 `content_list`、`content_check`、`content_set`、`content_adopt`、`content_rename`。每种类型的格式说明和它点名的参考页是资源（`tingly-design://skills/<类型>`、`…/<类型>/<页>`），提示 `make`、`edit` 带着格式说明开始干活。agent 用自己的文件工具改项目文件；导出写到项目的 `renders/`。

```bash
claude mcp add tingly-design -- npx -y tingly-design mcp          # 由 agent 启动，走 stdio
claude mcp add --transport http tingly-design http://127.0.0.1:8787/mcp   # 用已经在运行的编辑器
```

用 JSON 配置的客户端（Claude Desktop、IDE）：`{"mcpServers": {"tingly-design": {"command": "npx", "args": ["-y", "tingly-design", "mcp"]}}}`。stdio 服务和命令一样，会找到同一个项目文件夹上正在运行的编辑器（`--projects` 指定文件夹）。正在运行的编辑器的 `/mcp` 只接受本机或它自己页面来的请求，只导出启动页上有的项目。

## 通用选项

| 选项 | |
|---|---|
| `--projects <文件夹>` | 项目文件夹。默认：本仓库里是 `projects/`，从 npm 装的是 `~/.tingly-design/projects`，或者 `DC_PROJECTS`。 |
| `--json` | 输出数据而不是表格，给脚本或 agent 读。进度写到 stderr，结果写到 stdout。 |
| `--port <n>`、`--host <地址>` | `open`、`serve`：监听在哪。`open` 要的端口被占用时换一个空闲端口。 |
| `--chrome <路径>` | `export`、`check`：用来绘制的 Chrome 或 Edge。默认：在本机自动找（见上）。 |
| `--chrome-arg=<参数>` | `export`、`check`：再加一个 Chrome 参数，可重复（`--chrome-arg=--lang=en-US`）。 |
| `--keep-temp` | `export`、`check`：保留 Chrome 的临时目录，方便查看。 |
| `-v`、`--version`；`-h`、`--help` | |

提示语言按配置里的 `editor.lang`，再看 `LC_ALL` / `LANG`（`en` 或 `zh`）。退出码：`0` 完成，`1` 完成但有问题或失败，`2` 命令没看懂。

## 在 skill 或脚本里用

```bash
npx tingly-design new slides pitch --title "Q3 路演"
# … 编辑 projects/pitch/*.dc.html …
npx tingly-design prompt pitch "把标题页写得更紧凑" --json   # 或者交给编辑器的 Claude Code
npx tingly-design check pitch --snapshots --json         # 有什么问题，每页幻灯片的图在 projects/pitch/renders/check/
npx tingly-design export pitch --as pdf --out dist/
npx tingly-design export promo --as mp4 --format wide --out dist/
npx tingly-design export pitch --as zip --out dist/   # 交给别人；tingly-design import dist/pitch.zip 再打开
npx tingly-design open pitch                          # 给人看；在对方已经打开的编辑器里
npx tingly-design history pitch --since 3f9a1c20      # 上次看到那条记录之后，对方改了什么
```

每种类型的文件格式见 `.claude/skills/<类型>/SKILL.md`（`tingly-design skills add` 把它们复制到别的仓库）。命令为什么这样设计、后面还要做什么，见 `.design/cli.md`。
