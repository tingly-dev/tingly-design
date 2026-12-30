<p align="right"><a href="../en/development.md">English</a> · <b>简体中文</b></p>

# 开发与测试

```bash
pnpm test           # 单元测试：core（解析、回写、jQuery 会话、语句切分、撤销重定位、幻灯片、设计系统、看板、文档）、导入器、导出器（浏览器能写什么、字体内联）、界面文字（两种语言的键一致、占位符一致、代码里的键都存在、代码里没有写死的中文），以及跨类型矩阵（`.design/project-kinds.md` §3）的每个 ✓ 在 `e2e/coverage.json` 里写了测它的 e2e 套件，或者为什么还没有
pnpm typecheck
pnpm knip           # 死代码：没用到的文件、导出和依赖
pnpm depcheck       # 哪个包可以引用哪个包
pnpm check          # 本地 CI：typecheck、测试与覆盖率、knip、depcheck、architecture、bundle、像宿主一样启动一次（与 CI 跑的相同）
pnpm verify --changed   # 这次改动必须跑的检查：smoke ∪ impact（e2e/impact.json）、为什么跑、预算；另有 --dry-run、--json、--list-suites、--all 和显式套件。见 .design/verification-baseline.md
pnpm tingly-design --help   # 从源码运行命令行（文档：cli.md）
```

## 按改动验证

`pnpm verify --changed` 读相对 `origin/main`（或 `--base`）的 diff，把每个改动路径对照 [`e2e/impact.json`](../../e2e/impact.json)，加上 smoke 子集，打印套件、加入原因和预算（900 秒 / 8 个 impact 套件；超预算是警告，不失败）。然后依次跑 `pnpm test`、`pnpm typecheck`、`pnpm knip`、`pnpm depcheck`、`script/check/architecture` 和这些 e2e 套件；`--dry-run` / `--json` 只打印计划，`--list-suites` 是给 CI 脚本用的机器可读行。没有规则的路径退回完整 smoke 并明确打出来，缺口不会被悄悄跳过。`pnpm verify baseline-debt` 只读：列出上次截图录制以来触及基线路径的提交并区域汇总；录制本身仍然手动。PR 的 e2e 作业用同一份计划（`script/check/e2e --from-impact`），并把 `pnpm verify --changed --markdown` 写进作业摘要，所以在运行页能看到套件、原因、兜底和预算。

## 本地检查

`script/check/` 是"必须过什么"和"怎么跑"的共同入口。GitHub CI 调用这些入口，所以本地和 CI 执行的是同一组命令；检查的组合在脚本里，不在 workflow 里重复。每个入口先打印要执行的命令，逐步计时，最后列出失败项，有失败就以非零退出。`--dry-run` 只打印命令不执行；`--fail-fast` 在第一个失败处停下（默认跑完所有步骤、报告全部失败）。

| 入口 | 跑什么 | CI |
|---|---|---|
| `script/check/all`（`pnpm check`） | typecheck、单元测试与覆盖率、knip、depcheck、architecture、bundle、像宿主那样启动 bundle、`npm pack --dry-run` | `ci.yml` 的 `check` 作业 |
| `script/check/type` | `pnpm typecheck` | 包含在 `all` 里 |
| `script/check/unit` | `pnpm test`：单元测试、覆盖率/矩阵检查和影响映射校验 | 发布构建 |
| `script/check/architecture` | 门户静态路径、按需加载的类型入口、浏览器依赖、工作区声明与 SDK 导出名 | `all` 和 `pnpm verify` |
| `script/check/lint-deps` | `pnpm knip`，再 `pnpm depcheck` | 包含在 `all` 里 |
| `script/check/bundle` | `pnpm bundle`、`.github/scripts/smoke-bundle.sh`、`npm pack --dry-run`；`--expect-version X` 还会核对宿主 ready 行报告的版本 | 发布构建 |
| `script/check/e2e [套件…]` | 把套件和参数交给 `python3 e2e/run.py`（`--smoke`、`--shard I/N`、`--skip S`、`--jobs N`、`--timeout N`、`--offset N` 对应 `DC_E2E_OFFSET`）；`--from-impact [--base REF]` 让影响映射算出这次 diff 需要的套件，原样打印它的计划后跑这些套件，计划失败时退回 `--smoke` 并警告 | e2e workflow（PR 用 `--from-impact`） |
| `script/check/changed` | 把 `pnpm verify --changed` 当作一步来跑：上面的影响映射决定检查，verify 负责执行；`--dry-run` 打印 verify 的 JSON 计划；带 `--json`、`--list-suites`、`--markdown` 或 `--dry-run` 时 stdout 只保留结果，进度行改走 stderr | 本地 |

`architecture` 报告规则与依赖链。检查解析工作区导出和共享 TypeScript 别名，不展开第三方源码。显式类型导入只计入依赖声明；动态导入计入浏览器安全检查，不计入首屏静态加载。源码图不预测最终分块。新增 SDK 公开名时需审阅 `script/check/arch/rules/sdk.mjs`。

`all` 加 `--e2e-smoke` 会在静态检查后接着跑 PR 的冒烟子集。环境变量原样传递：`PLAYWRIGHT_BROWSERS_PATH`、`DC_CHROME`、`DC_CHROME_SANDBOX`、`DC_E2E_OFFSET` 按 `pnpm e2e` 的读法设置即可。入口是 POSIX `sh`，执行 `script/check/check.mjs`，所以 macOS（包括 bash 3.2）和 Linux 行为一致；Windows 请在 Git Bash 或 WSL 里跑。

`script/check/changed` 不自己解析 diff：它把 `pnpm verify --changed` 当作一步来跑（见"按改动验证"），并把 `--json`、`--list-suites`、`--base` 等参数原样传过去。它的 `--dry-run` 用 `--json` 调 verify 并原样展示那份计划，而不是命令清单。结果是机器可读时（`--json`、`--list-suites`、`--markdown`，以及 `--dry-run` 注入的 `--json`），stdout 只保留那份结果，步骤报告改走 stderr，所以管道和 `>> $GITHUB_STEP_SUMMARY` 不会被污染；终端上两路都看得到。`script/check/e2e --from-impact` 用同一份计划挑 PR 的 e2e 套件。

## PPTX 模块 smoke 语料

独立转换模块的固定语料位于 [`packages/core/test/fixtures/pptx-smoke/`](../../packages/core/test/fixtures/pptx-smoke/README.md)。目录 README 说明逐页特性、成功/拒绝预期、确定性重建方法及合法性验证边界。不启动编辑器即可运行：

```bash
pnpm --filter @dc/core exec vitest run test/pptxSmoke.test.ts
```

可选的独立 schema 校验使用 .NET 和 Open XML SDK，见 [`scripts/validate-pptx/README.md`](../../scripts/validate-pptx/README.md)。这是开发工具，不是产品运行或 CI 的必需依赖。

这不是产品 e2e：PPTX 菜单和 CLI 接入尚未启用。包/XML 检查和转换断言不能代替独立 Office 渲染。支持项与暂不支持项各自成包，因为当前一个不支持对象会使整份导入原子失败。

## 端到端套件

其他套件按中文的标签找元素，所以浏览器用 `zh-CN` 语言运行；英文由 `i18n.py` 覆盖。

`pnpm e2e` 一条命令跑完下表里除 `delegate` 以外的所有套件：按组先起好各自要的东西（带 mock 模型的 `pnpm dev`；给 `ai_settings` 用的不配模型的 `pnpm dev`；自己起服务的套件先 `pnpm build`；`embed` 先 `pnpm bundle`），逐个跑完，最后打印一张表（`--jobs 4` 把整套切成四片同时跑，每片用自己的一份仓库副本和自己的端口；`--shard 2/4` 只跑其中一片，CI 就是这样把整套分到四台机器上）；哪些检查没过写在 `e2e/out/report.md` 和 `report.json`，每个套件的输出在 `e2e/out/logs/`。`pnpm e2e slides docs` 只跑这几个，`--smoke` 跑 PR 用的小集合（每种类型的打开、编辑、写回，加上项目级搜索、命令面板和运行反馈），`--list` 列出分组，`--real` 加上 `delegate`，`--skip baseline` 去掉某个套件（CI 里截图基线单独一个作业、在干净的检出上只跑它，和录基线时一样）。套件会改示例项目，再用 `git checkout` 改回去，所以 `projects/` 里有没提交的改动时它不开跑（`--force` 强制跑）。整套串行大约三十五分钟（71 个套件，2026-12-07 实测约 2080 秒）；按 `e2e/run.py` 的 `WEIGHTS` 切成四片后，最慢的一片约十分钟。

`pnpm eval` 是另一种检查：让无头的 Claude Code 把同一个设计任务各做一遍，一遍用 skill 加命令行，一遍用 MCP 服务，再给它留下的东西打分，出一张对照表（过不过、工具调用数、`check` 和 `look` 的轮数、费用、用时）。需要登录好的 `claude` 和 Chrome，花几美元、要几分钟，所以不在 `pnpm test`、`pnpm e2e` 和 CI 里。`pnpm eval -- --list` 列出任务，`--task`、`--route`、`--runs`、`--model`、`--judge`（再请一次评审看最终的图）和 `--cli "node dist/tingly-design/cli.mjs"`（评测 bundle 或 npm 包，而不是源码）选跑什么，结果在 `evals/out/`。它的纯函数部分（读 transcript、打分）由 `pnpm test` 做单元测试；设计见 `.design/agent-evals.md`。

`pnpm e2e <套件…> --parallel 4` 让 `PARALLEL`（`e2e/run.py`：只用自己建的项目、不看全服务状态、不计时的套件）里的套件在同一个服务上四个一起跑，其余照旧逐个跑。本机网卡不停变化时（容器启停），设 `DC_E2E_SHIELD=1`，所有套件的本机请求改由 Playwright 代取，不再因 `net::ERR_NETWORK_CHANGED` 失败；它会变慢，所以默认关闭。

单个套件仍然可以单独跑。端到端测试需要先 `pnpm dev`，以及 Python 版 Playwright（`pip install -r e2e/requirements.txt`）。用别的浏览器跑套件本身时设置 `DC_CHROME=/path/to/chrome`（装了 Playwright 的无头版时 `pnpm e2e` 会自动用它，并写进服务端配置的 `tools.chrome`）；在无界面环境里请用 Playwright 的 `chromium_headless_shell`，完整版 Chromium 无头运行时点击缩放后的画板会点偏。

| 命令 | 覆盖 |
|---|---|
| `python3 e2e/e2e.py` | 画布：面板、图层、样式、改字、结构操作、剪贴板、拖动/拖出、画布工具、页面、导出、并发、撤销、播放（43 项） |
| `python3 e2e/slides.py` | 幻灯片：缩略图与分节、改字、删除与撤销、拖动钉住的元素、备注、新建/复制/排序/删除、格式检查、jQuery、放映、导出、文本框（24 项） |
| `python3 e2e/present.py` | 放映一套幻灯片：从当前页进出全屏、翻页键与 build 步骤、Home/End 与输入页码跳页、黑屏、N/S 备注、按键帮助、左右点击、进度提示淡出与回来、减少动效、空 deck 与单页 deck、退出后回到原来的页与选中元素，以及双屏讲者视图（第二个窗口显示当前页/下一页/备注/计时，两边同步翻页，关掉后回到单屏，第二个窗口被拦截时回退单屏）（47 项） |
| `python3 e2e/slide_layouts.py` | 幻灯片版式与母版：从起步版式新建页（首次使用时落成 deck 里的文件）、撤销、把当前页另存为版式、应用版式时看映射预览且保留页里的文字、改版式一次撤销更新所有使用它的页并可重做、单页覆盖在下一次改版式时保留且能重置为版式、删除有引用的版式先询问、页面仍通过幻灯片格式检查 |
| `python3 e2e/slide_player.py` | 幻灯片导出的单文件 HTML：备注默认不带、默认分页、总览、单页长图（页按宽度缩放首尾相接、页到达时才播放、进度条、自动播放被触碰即停）、滑动翻页、窄窗口默认长图、`#long-3`、长图风格（章节标签、进场、屏幕上的页） |
| `python3 e2e/ds.py` | 设计系统：封面与品牌手册、改颜色/改名带别名/增删、文字与圆角、组件预览、上传资源、外部改坏后的提示、新建、装进幻灯片后选 token 与文字样式、移除（22 项） |
| `python3 e2e/dash.py` | 看板：查询/CSV/JSON 加载、标注核对、筛选与点行筛选、数据模式、改查询（拒绝写入）、停止与恢复自动刷新、外部改数据文件与页面、失败状态、`.runs.json`、文件页签里改页面、新建（25 项） |
| `python3 e2e/docs.py` | 文档：标签页与大纲、浏览不写盘、打字/勾待办/改单元格都只改一行、`/` 菜单、格式菜单、外部改动实时进来且不被覆盖、评论（回复/解决/新建）、标签页增删改、版式、导出 HTML、新建（66 项） |
| `python3 e2e/block_bar.py` | 光标所在块的角部操作栏：表格在块角拿到 CSV / 复制为 PNG / 保存为 PNG（与共用菜单同一套词）、csv 围栏把源文本当文件交出去、mermaid 图示存为 PNG、光标离开块栏就消失（.design/block-corner-bar.md）（10 项） |
| `python3 e2e/image_gen.py` | 图像生成：要先用没有 `ANTHROPIC_*` 变量、`DC_CONFIG` 指向一份 `ai` 分区为空的配置文件的 `pnpm dev`，再起 `python3 e2e/mock_anthropic.py` 和 `python3 e2e/mock_images.py <日志>`；对话框里的 ImageGen 卡（Tingly Box 的地址加自己的令牌、OpenAI 风格地址加单独的密钥和模型、错地址被拒）、生成一张图和改一张图都存进 `uploads/`、网关的拒绝原样转给人、`uploads/` 之外的路径被拒、密钥不回传 |
| `python3 e2e/export_menu.py` | 共用的导入 / 导出菜单：每种类型的栏里都有，列出这种类型收什么、能存什么；幻灯片和文档一键存成 PDF（真的 PDF，页数对）、服务端没有 Chrome 时回到打印窗口、状态条（28 项检查） |
| `python3 e2e/pptx.py` | 通过真实启动页与幻灯片菜单测试 PowerPoint 交换：picker/drop/API 导入，保留原件/报告/媒体/备注，编辑并重开，失败原子性与重名，整份原生对象导出与不支持内容的诊断；英文/中文、浅色/深色截图；只使用本套件创建的项目 |
| `python3 e2e/pptx_edit.py` | 可编辑的 PowerPoint 导出：从幻灯片菜单导出七页测试稿（`e2e/fixtures/pptx-edit`）并读回文件——每个文字块一个会换行的文本框、真正的项目符号与编号、标题占位符、分节、牌组自己的主题、替代文字、原生表格——再导回来检查分节、标题和列表是否还在；原页与重新导入页的截图和 `metrics.json` 存在 `e2e/out/pptx_edit/`，供 `scripts/pptx-fidelity/readback.py` 使用 |
| `python3 e2e/archive.py` | 整个项目导出成 .zip：每种类型导入 / 导出菜单最后的两项；整个项目带改动记录、并排带上设计系统和清单，仅文件两样都不带，都不带本机状态；从启动页“新建”菜单导入、重名换名（没变的设计系统不重复导入）；启动页卡片的导出；没有项目的 zip 会说明原因；英文浅色和中文深色（23 项检查） |
| `python3 e2e/doc_theme.py` | 文档穿上设计系统：顶栏“主题”里文档自己的样子和每个已装入主题的卡片、在那里装入内置风格就穿上、编辑器的页面和 HTML 导出用同一份值画（浅色系统、带专用文字颜色的深色系统）、文件里只存选择、回到自己的样子、移除正在穿的系统（12 项检查） |
| `python3 e2e/wechat.py` | 文档导出到微信公众号：菜单项和它的“当前标签页”一项、上下排的预览（问题清单在上、文章按公众号正文栏的宽度在下，默认是文档自己的样子）、复制把带内联样式的富文本（图片在里面，Mermaid 块画成图片）放进剪贴板、保存为 HTML、标签页范围，以及一份含所有要素的文档在两种样式下的样子（24 项检查） |
| `python3 e2e/claude_design.py` | Claude Design 包：画布、幻灯片、设计系统、看板的菜单里“Claude Design 包”排在“整个项目”前面，文档和动效没有；各类型包的布局和 README；保存；打开按 Claude Code 存下原版画布的方式做出的包（按标题起名，`/_blob` 图片进 `uploads/`）；Claude Docs 的 `.md` 变成文档；没有项目的 zip 会说明原因；英文浅色和中文深色（23 项检查） |
| `python3 e2e/export_image.py` | 每种类型保存图片（PNG）：文档（当前标签页）、幻灯片（当前页、每一页）、看板、设计系统、动效（播放头所在的帧）；每个文件都是真的 PNG，尺寸不小于页面（9 项检查） |
| `python3 e2e/export_fonts.py` | 命令行导出的图片和 PDF 会等作品的网页字体，先 `pnpm build`：`deck.css` 用相对路径声明字体的幻灯片，导出的 PNG 和 PDF 都用这个字体（PDF 里能看到嵌入的字体名，PNG 与字体缺失的同一份幻灯片不同），加载不了的字体会输出 `warning:` 行而不是悄悄略过（5 项） |
| `python3 e2e/copy_png.py` | 复制为 PNG：画布右键菜单把一个元素或整块画板放进剪贴板，保存为 PNG 把元素图片下载成文件，图片元素的原始文件按原字节复制和保存，每种类型的导入 / 导出菜单里也有这一项并把图片放进去，浏览器没有图片剪贴板时改为下载（21 项检查） |
| `python3 e2e/copy_markdown.py` | 复制为 Markdown：文档复制当前标签页和整篇，幻灯片复制当前页和整套，画布复制选中画板和全部画板（也能存成 .md），设计系统复制 README；看板和动效不提供；命令面板里的同名命令、只读预览、已启用 content.json 的作品复制显示的文字、没有异步剪贴板时的降级和中文提示 |
| `python3 e2e/markdown_file.py` | 单独打开的 Markdown 文件：在临时文件夹上用 `tingly-design open ./README.md` 和绝对路径打开同一个完整文档（DocsApp，唯一标签页就是文件），原地编辑保存，保留 front matter、相对图片和没动的块，旁边和启动页都不多出东西；外部修改载入并与未保存的字合并；评论和历史存在服务端自己的目录、重开恢复；图片路由拒绝文件夹外的路径；Claude Code 先问（拒绝不发送，允许会记住且可取消）；导出保留、没有项目 zip 和导入；不可写的文件；启动页浏览器入口的可写文件和下载降级；中文 |
| `python3 e2e/motion.py` | 动效：示例停在封面并可在舞台上编辑；播放时换成播放器，暂停或点一下画面回到舞台；跳到场景时停在开头并按落定的样子画出整页；点选、双击改字、拖手柄改尺寸；竖版里的改动写进 `data-tall`，点覆盖标签可撤回；还没出场的元素点不到，选中的元素显示落定位置，图层标出何时入场；添加、改、删尺寸；竖版、改速度、新建（42 项） |
| `python3 e2e/motion_editor.py` | 动效编辑器第 04 层的控件（.design/motion-stack.md §6），在一个临时作品上按中英文各跑一遍：缓动展开成曲线，曲线标签和拖动的弹性手柄写入 `bouncy` / `spring(b)`；鼠标停在预设上时舞台试播而不写文件，点一下才写入；三张卡片多选后依次入场，在父元素上写 `data-stagger`，一次撤销全部撤回；选中元素的 `x` / `y` 轨道画成路径、每个关键帧一个点，拖点写入那一帧；放大到场景；magic 转场标记上的配对数，点配对选中下一个场景里的元素；改转场时长保留缓动（37 项） |
| `python3 e2e/motion_flow.py` | 在一个临时作品上走完整个动效流程（.design/motion-stack.md §10）：MCP `open` 新建作品，`motion_edit` 写入父元素上的错开、拆分、状态变化、路径和 magic 转场，并拒绝指向不存在元素的路径；命令行的 `motion outline` / `motion sample` 读回这些，`motion edit --ops` 在终端里整体平移（错开的子元素带着整组一起动）；编辑器里 magic 标记显示配对数，曲线标签和预设写入文件、命令行读回；拖进度条时状态文字切换、路径落在目标中心、拆分的词依次进来，播放让时间前进；菜单导出 Lottie 和动画 SVG（每个词一层、每种文字一张图、徽章被带过去），MCP `export` 导出 dotLottie、HTML 播放器和 MP4（26 项） |
| `python3 e2e/motion_p1.py` | 在一个临时作品上走动效 P1 的工具：项目配方（`effects/<name>.recipe.json`）按名字应用、`effects_list` 找到画板和配方、“保存到我的效果”与 `effects use` 带来源和版本进第二个作品、`setGrid` 读节拍表、`snapToBeats` 与 `@beat` / `@bar` 起点规划成它们所指的数字、写入并采样圆形遮罩、描边绘制和 iris 转场，以及 `check --snapshots`（`$time` 画板的 seek 闸门） |
| `python3 e2e/motion_grid.py` | 时间轴上的配乐节拍网格，中英文各跑一遍：标尺上四条带号的小节线、十二拍和 chorus 段落旗，拖动的关键帧落在最近的拍上，按住 Alt 自由拖动，没有网格的作品不画任何刻度 |
| `python3 e2e/motion_effects.py` | 动效的“效果”页签，中英文各跑一遍：内置配方、项目的配方和画板在同一份列表里，搜索与“本项目”筛选，配方参数生成字段，没选元素时“应用”不可用，选中后把配方写成普通属性且一次撤销全部撤回，项目配方从列表应用，行菜单的“保存到我的效果”（设置了 `DC_EFFECTS_DIR` 时） |
| `python3 e2e/motion_audio.py` | 动效的声音（.design/motion-audio.md）：空的 Sound 轨；拖入的文件存进 `audio/` 并成为一个知道文件长度的片段；拖动块、拖边裁剪写进 motion.json；检查器改音量、淡出和静音；播放 / 暂停跟着舞台；导出的视频带音轨与混音；删掉文件后 Check 报出来 |
| `python3 e2e/motion_score.py` | 动效的配乐乐谱（.design/music-score.md；服务端要带 `DC_EXPERIMENTAL=score` 启动，`pnpm e2e` 会设）：`?score=0` 时乐谱片段是无效的声音、没有标记；`?score=1` 时 Sound 轨给它打标记，片段与乐谱等长，写错的和弦在 Check 里带字段名报出来，能播放，导出的视频带着它 |
| `python3 e2e/slide_to_motion.py` | 把一份幻灯片转换成新的动效项目：导入 / 导出菜单的“转换为动效”对话框、新项目带着摘要 toast 打开、场景数与顺序、场景时长（3 秒，每个 build 加 1 秒）、build 变成 `data-in` 入场、备注、文字/颜色/图片、字体、主尺寸、被跳过的隐藏页、复制过来的图片、`CONVERSION.md`、原幻灯片逐字节未变，以及失败时不留半成品项目（.design/deck-to-motion.md） |
| `python3 e2e/post.py` | 解说与字幕作为独立的后期步骤（.design/motion-postproduction.md）：`export --post` 写出视频、时序清单和起始 post，`assemble --check` 按下标指出 cue 的问题，`--print-plan` 算出时间，`assemble` 混入正弦音解说、烧入字幕并写出 SRT/VTT；成片有两条流、时长与视频一致，cue 处烧了字幕而间隙没有，第二次运行得到同样的帧；需要 ffmpeg，导出检查还需要渲染器（18 项检查） |
| `python3 e2e/scroll.py` | 滚动长页（.design/scroll-long-page.md）：参考项目无问题；HTML 导出随滚动播放（钉住的元素在区间内不动、之前之后随页面走，`#章节` 地址落在对应章节，手机宽度的窗口用窄版排版且没有横向滚动）；`export --as long` 写出一张 1440 × 7200 的长图；视频按自己的速度滚动（Chrome 起不来时跳过）（21 项） |
| `python3 e2e/scroll_editor.py` | 动效编辑器里的滚动长页（.design/scroll-long-page.md）：舞台旁的页面地图（每章一个色带，一个跟着播放头走的窗口框），按住地图会把舞台滚到那里（舞台画的是滚动后的版面），章节标记写出它的滚动像素，场景的“滚动”行写入 `data-scroll` 和对应的场景时长并拒绝不高于画框的版面，普通作品没有地图；中英文，含元素的“钉住”行（25 项） |
| `python3 e2e/cross_kind_pages.py` | 跨类型页面（.design/cross-kind-pages.md）：六个方向的 Send to…（幻灯片 ↔ 动效 ↔ 画布）、目标页数/顺序/尺寸、文字和图片、备注（到画布成为便签）、过渡 / build / 时间的映射、资源复制、源项目不变、报告；同类型和跨类型的复制粘贴（id、备注、资源）；一步撤销；发送失败回滚 |
| `python3 e2e/layers.py` | 图层树：画布、幻灯片、动效同样的行和隐藏/锁定；隐藏写 `data-hide` 且元素离开舞台，锁定写 `data-lock` 且点击落到外一层；画板通过 `canvas.json` 隐藏和锁定（25 项） |
| `python3 e2e/multi_select.py` | 多选与批量编辑：Shift/⌘ 点选增减、框选只取碰到的元素并排除锁定块、⌘A 选中全部未锁定元素、Esc 清空；面板显示“已选 N 个”，取值不同显示“混合”，一次改填充把选中的框一起改写且一次撤销退回；对齐与分布、方向键微调 1px（Shift 10px）、整组拖动并可一次撤销、Alt 拖动复制；200 个元素的画板量出 Select all 加一次批量填充的耗时（26 项） |
| `python3 e2e/modifiers.py` | 移动与缩放的按键协同（.design/input-modifiers.md）：Shift 拖动锁住主方向；Alt 拖动留下原件并在落点放一份副本，一次撤销取回；Shift 改尺寸保持 100×80 比例，Alt 从中心改，两者一起按保持比例并围绕中心；方向键 1px、Shift 10px；Alt+↑ / Alt+↓ 在兄弟间挪一层、撤销恢复原顺序；改字时按这些键不动元素（13 项） |
| `python3 e2e/canvas_scale.py` | 内容缩放（Figma 的 Scale 工具）：`K` 加拖角手柄把卡片的尺寸、文字、内边距、边框、圆角和嵌套盒子一起放大 2 倍，一次撤销退回；属性面板的百分比可缩放，超出 25%–400% 会夹住并提示；边手柄只缩一个方向、文字大小不变；缩放后的文字仍是文字，能就地重打；整块画板缩放时外框和页面一起变、一次撤销退回两者；锁定的层百分比输入不可用；尺寸框里无效或越界的宽度提交后回到实际尺寸（或夹取后的值）（29 项） |
| `python3 e2e/element_move.py` | 元素跨画板移动：画布拖动跟着抓起的那一点、落点与影子相差 ≤1px，目标画板亮起并显示名字，Alt 复制、Shift 约束轴向，锁定画板拒绝；树行有插入线、可同层调序、跨画板、整组勾选移动、自动展开折叠画板、拒绝锁定行、一次撤销；M 键列出画板；对 500 行的树和一次搬 50 个元素计时（39 项） |
| `python3 e2e/expand.py` | 展开元素去编辑它里面的内容：双击（或 Enter）图片、链接、输入框、卡片会打开一个表单（图片的来源，带项目图片选择器和上传，替代文字；链接的地址和新标签页开关；混排段落的每一段文字；卡片的各部分），属性面板有同一个“内容”区，由 tweak 设置的图片改的是 tweak，脚本给的图片只读并说明原因，没有可编辑内容和已锁定的元素会直接说明，幻灯片里的图片用同一个表单（约 30 项） |
| `python3 e2e/tweak_text.py` | 模板管理的文字：内容只是一个文字属性（`{{heading}}`）的文字，双击会改这个属性、模板保留占位，混有文字的仍为只读，微调页列出 `data-props` 的所有属性并按默认值类型编辑；画布便签的输入框和就地改字一样收尾（回车是换行，⌘/Ctrl+Enter 结束，Esc 取消，输入法确认候选的回车留在组合里）（27 项） |
| `python3 e2e/template_values.py` | 画布的模板值：什么都没选时右侧面板按画板分组列出所有 `data-props` 值（没声明的画板不出现），修改写回那块画板的默认值并可撤销，点组名选中画板并显示它的微调页，组可折叠，超过 30 个值出现过滤框，没有声明时说明怎么声明（18 项） |
| `python3 e2e/content_values.py` | 内容页签：画布列出每块画板的模板值及其用处和问题（未使用、缺失，包括脚本没有传下去、只有运行时看得到的值），按名字和值搜索，只看有问题的，改值并可撤销，声明缺失的值，删掉未使用的值，点用处选中元素；幻灯片和动效列出画板嵌入设置的值，去掉画板不认识的名字，把值改回画板的；已收进 `content.json` 的画布、幻灯片和动效场景按键画出文字和值，在页签里改键只写 `content.json` 并可撤销，单语言画布始终没有这个文件（29 项） |
| `python3 e2e/theme_switch.py` | 画布和幻灯片顶栏的“主题”按钮：已装入系统的每个主题一张卡外加“原样”；点一下用普通颜色值重写每块画板并记下主题；撤销和“原样”换回旧颜色（来回切换几次之后也行）；从没用过系统的画布把页面、文字、强调色当作角色；没装系统时说明怎么装；幻灯片可换所有页或只换当前页（29 项） |
| `python3 e2e/design_system_theme.py` | 一套设计系统驱动文档、幻灯片和画布：三种作品都套用它的浅色主题；改来源的 ink、accent 和字体，看到“来源有改动”，同步后只更新仍是旧 token 的值（手改的颜色保留）；文档的 Markdown 不动、页面和 HTML 导出读同一份样子；幻灯片登记新的 faces；撤销把副本和画板换回；缺角色的系统保留旧值并说明缺哪些；删掉来源后报告“来源不在了”且不把作品弄空 |
| `python3 e2e/files.py` | 文件页签（取代了代码页签）：没选中时打开视野里的画板，选中元素时打开它的文件并标出源码，幻灯片和动效打开舞台上的页 / 场景，看板的页面可编辑，不再有代码页签；文件夹列出且点文件不出现，工具刚写进文件夹的文件实时出现，文本文件在页签里只读打开，上传的图片带着缩略图进列表，复制路径把相对路径放进剪贴板，下载把文件交给浏览器，“放到画布”按文件夹路径把图片放成便签，`/entry` 能给出列出的文件并拒绝内部文件（24 项） |
| `python3 e2e/image_crop.py` | 画布图片裁剪：右键菜单和双击进入裁剪，拖动图片（点框外即应用）和手柄，应用后写入归一化裁剪矩形（框跟着变）且原文件字节不变，画布和“保存为 PNG”画的是同一块像素，Esc 取消，再次进入沿用已存的取景，撤销恢复，比例预设，重置裁剪，4000×3000 的图片快速进入裁剪，锁定的图片裁剪项禁用（15 项） |
| `python3 e2e/canvas_sections.py` | 画布的分区、链接卡片和图片槽：分区画在画板后面并显示名称，链接卡片显示它打开的项目和“打开”，拖动分区名称会带着它圈住的画板和便签一起移动（圈外的不动）且一次撤销，⇧S 画出新分区，图片元素拖到画板的图片槽上会填进槽里，一次撤销还原（8 项） |
| `python3 e2e/search.py` | 项目级搜索（Cmd/Ctrl+K）：每种类型都能命中（文档某标签页的一行、一页幻灯片、画布便签和画板、动效场景、设计系统颜色、看板数据集、文件名），按类型分组并高亮命中，跳转落到标签页并选中文字 / 那一页 / 便签 / 画板 / 场景 / 对应视图 / 数据来源 / 文件预览，上下键和 Esc 后焦点回到顶栏，空查询显示最近项，无结果给出提示和建议，50 页 deck 与 20 标签页文档上的首屏 200 ms 预算（`.design/search.md`） |
| `python3 e2e/palette.py` | 搜索弹窗里的命令面板（`.design/command-palette.md`）：命令和内容混排且动作在前并带标记，空查询不出现动作，执行新建幻灯片 / 对话 / 右侧面板 / 放映 / AI 设置 / 快捷键 / 导出项目 / 切换项目，禁用命令说明当前类型并能用回车得到提示，执行后焦点、跨两类的上下键、中文命令名、失败导出有可见提示，以及 40 页 deck 上的 100 ms 首屏预算（34 项） |
| `python3 e2e/page_links.py` | 页面链接（`.design/page-links.md`）：`?p=<项目>&at=<文件>` 打开一页幻灯片、一个文档标签页并滚到 `#锚点` 的标题、把画板放到视野中间、跳到动效场景、打开看板的数据来源；之后地址换回各类型自己的键；幻灯片菜单的“复制链接”给出这个地址；不存在的页会提示 |
| `python3 e2e/gif.py` | 动图 GIF（.design/gif-images.md）：动效里某一时刻画的就是那一时刻的帧（前后拖动、文件自己的循环次数、`data-gif="once"`、不是 GIF 的文件列在检查里、场景和文件不被改动、一帧的 PNG 和由作品做出的 GIF），幻灯片里工具栏插入、图片表单里选、PNG 里是静帧，文档里导入、粘贴、拖入并随 Markdown `.zip` 和 Word 文件带走，以及整项目 `.zip`（30 项检查） |
| `python3 e2e/launcher.py` | 启动页：六种类型和全部项目都列出、封面、画板与动效实时预览、按类型筛选、搜索与 `/`、回车打开、默认列表且只在指向或聚焦一行时画它的预览、上次打开的排第一、方向键、排序、新建对话框（文件夹名跟着标题走、平时不占地方，没有字母的标题也能建，拒绝重名和非法名，画布、幻灯片、看板的起步选项）、logo 和反馈链接、每种类型编辑器里一键回首页和项目菜单、手机宽度，以及列表在 760 / 700 / 390 px 下标题和修改时间都可读、互不重叠（98 项） |
| `python3 e2e/templates.py` | 新建对话框里的起始模板：空白加幻灯片、画布、文档各三套真实模板，名称、一句说明、规模，预览由模板自己的文件真实渲染；方向键 / Home / End 选择；从模板建一份幻灯片（点击到可编辑少于 2 秒）并导出一页；画布和文档项目在磁盘和编辑器里核对；中文文案；未知模板或跨类型模板被拒绝且不留文件夹；减少动效；只创建自己的 zz-tpl-* 项目 |
| `python3 e2e/delete.py` | 删除：六种类型的项目都能移进回收站再整个恢复、启动页“⋯”菜单、提示条的撤销、“最近删除”（恢复、原名被占时恢复成下一个空名、分组一并回来、彻底删除先问且取消保留）、404；页面：画布最后一块画板、幻灯片最后一页、文档最后一个标签页、动效最后一个场景都能删（空状态、撤销）、文档标签页用 Delete 和 Backspace 删除、删一页时子页留下并升为顶层、撤销时挂回；只用本套件自己建的项目（zz-del-*） |
| `python3 e2e/dialogs.py` | 每个对话框的键盘：新建项目、打开文件夹、导入、AI 模型设置、提交、导出视频、从项目导入，都从人平时打开它的地方打开；是模态框、焦点在框内、Tab 和 Shift+Tab 留在框内、Esc 关闭、关闭后焦点回到页面；英文浅色和中文深色（58 项检查） |
| `python3 e2e/menus.py` | 窗口边缘的菜单：打开的菜单完整留在窗口内，窗口在菜单打开时缩小它跟着回来，窗口比菜单还窄时收缩而不是被裁掉，条目在测量后才变宽时重新限位；禁用的条目被焦点跳过，Esc / 点击外部 / 菜单外滚动关闭而滚动菜单自身不关闭，列表行的 ⋯ 菜单保持它的右边缘。所有界面共用的那个菜单（在沙箱画板里右键打开的画布菜单、顶栏的导入 / 导出、切换项目和“更多”菜单、文件行的 ⋯、文档标签页的 ⋯）：打开时没有任何一行高亮但第一项仍拿到焦点，方向键或 Tab 只亮一行且第一个方向键落在第一个可用项，hover 只亮一行且不和键盘同时亮，被选中（selected）的行保留自己的状态底色，禁用项不亮，菜单吃掉的方向键不会 nudge 下面的画布；英文浅色和中文深色，浅色截图（93 项检查） |
| `python3 e2e/folders.py` | 项目文件夹之外的项目：六种类型各一个外部文件夹以自己的名字登记并在编辑器里打开，同一个文件夹再登记一次，拒绝的路径，写回落在外部文件夹里、那里的外部改动被看到，“打开文件夹”（边输边说那里是什么），没有项目的文件夹转到新建并填好位置，新文档写进那个文件夹，有别的文件的文件夹被拒绝，从列表移除和撤销；中文浅色、英文深色各一遍（42 项） |
| `python3 e2e/folder_groups.py` | 作为分组打开的文件夹和引用（假的 `claude` 放在 PATH 最前）：六种类型的文件夹和项目、空文件夹区分开，打开后项目列在文件夹名下，在里面新建的项目出现、移走的消失，人选的分组优先于文件夹名，引用项目和引用文件夹（自己、空文件夹被拒绝），六种类型的请求都拿到可读的引用文件夹、并且除当前项目外的被引用项目都禁止编辑，找不到的引用不进请求，启动页的分组段和打开对话框，项目菜单的引用对话框点一下就存；中英文、浅深色各一遍（59 项） |
| `python3 e2e/nested.py` | 项目里面的项目：在另一个项目的文件夹里按路径建项目（任何类型、子项目里再建一个），像别的项目一样列出，外面项目的文件、卡片数量、改动记录、git 改动和 zip 都不含它、它自己的 zip 只有它自己，手工放进去的项目文件夹也不算外面项目的文件和监听，保留的文件夹名被拒绝，项目菜单和卡片 ⋯ 里的“新建子项目…”从外面项目的文件夹开始（25 项） |
| `python3 e2e/agent_project.py` | Claude Code 新建项目（假的 `claude` 放在 PATH 最前，它按允许的工具检查命令）：请求只允许那一个脚本、不开放别的 Bash、并说明怎么用，六种类型各从一个委托请求在当前项目文件夹里的一个文件夹中建出项目并列出，当前项目自己的文件不变，给了尺寸，已在它文件夹里的项目列为不是它的文件，这样建出的项目再建自己的，保留的名字、已有的名字、未知类型、不存在的项目、白名单之外的命令都被拒绝（40 项） |
| `python3 e2e/git.py` | 提交到 git：不在仓库里的项目先说会在哪里新建，确认后第一次提交才建（不经同意不建），没有改动时提交按钮不可点，在代码仓库里的项目得到自己的仓库，代码仓库的历史和暂存区不变，六种类型的改动记录里都有提交，新建项目时可选同时建仓库（所选文件夹本身已是仓库时不出现）；跳回早先的阶段：阶段页在六种类型里都列出本项目的提交，跳回把那个阶段的文件作为一批新改动写回并记入改动记录，提示条上的撤销能整批退回（43 项） |
| `python3 e2e/versions.py` | 项目版本历史：六种类型里编辑后自动留下一个版本，手动版本带着备注，恢复写回旧文件并自己留下一个版本，恢复前的状态还能再恢复回来，版本里有而后来删掉的文件被放回，内容寻址存储让后一次快照只存变化，保留策略只清自动版本且不丢手动版本，更新格式的清单被明确拒绝，恢复只碰自己的项目；编辑器对话框列出时间线、预览差异、在还有编辑没保存时先问再恢复，`⇧⌘H` 也能打开（自动检查用带小阈值的私有服务，界面检查用 `pnpm dev` 旁的 `zz-versions-ui`） |
| `python3 e2e/theme.py` | 主题：跟随系统、外观菜单与记住选择、深色画布和看板、`?theme=` 传预设或 JSON、派生 token、`tinglyDesign` 脚本接口、Tingly Box palette、丢弃不安全的值、宿主页面用 postMessage 设主题并收到回报（25 项） |
| `python3 e2e/i18n.py` | 界面语言：按浏览器语言选英文或中文（带地区的标签也认，其余用英文）、六种类型的示例在英文界面里不剩一个汉字、语言按钮写出当前语言、用各语言自己的名字列出并记住选择、`?lang=` 只管当前标签页、`tinglyDesign` 脚本接口、服务端报错按请求的语言措辞并带固定的 `code`、宿主用 `?lang=` 嵌入、用 postMessage 切换并收到 `language-changed`（29 项） |
| `python3 e2e/export.py` | 在浏览器里导出：动效在标签页里生成视频文件（按钮显示进度和取消，文件按作品和尺寸命名，尺寸和时长对，帧里有内容），对话框只有摘要、选项折起来，小尺寸、帧率和质量生效，GIF 和菜单里的 GIF… 入口，取消导出，含嵌入内容的作品由服务端的 Chrome 画成 MP4 或 GIF、嵌入内容在画面上（对话框说明原因，尺寸和帧率同样生效），以及没有 Chrome 时同一个作品和一个导入的画板在标签页里导出、嵌入内容在画面上（每个框架交出自己的画面） |
| `python3 e2e/embed.py` | 嵌入，先跑 `pnpm bundle`；它自己启动打包好的服务端：清单和就绪行、包里没有示例项目、新项目文件夹保持为空、一切都在 `/design` 之下、编辑写进宿主的文件夹、另一个源上的宿主页面打开项目并收到 `ready` 和 `location`（带上它展示的 `surface` 与 `kind`，`open` 请求本版展示不了的面时不动作）、宿主传主题、`ready` 里的能力声明和宿主发来的 `hello`、多段前缀（`/apps/design/<key>`）下编辑器、沙箱和项目资源都能取到、`server.frameAncestors` 加上 CSP 头、stdin 关闭和 SIGTERM 时退出（50 项） |
| `python3 e2e/preview.py` | kind 预览（`.design/suite-architecture.md` §2.3）：六种类型各自用 `?kind=<kind>&preview=1` 只挂自己的编辑器、不出现启动页，每种做一个基本操作（画布选中并改字、幻灯片翻页、设计系统切换导航、看板打开数据来源、文档切换标签页并输入、动效切换场景并播放），改动看得见但不落盘，请求栏只读，顶栏的“预览”标记和“编辑”链接，没写项目时自动挑最近改过的项目，类型与项目不符被拒绝，未知和缺失的类型有说明，`ready` 里报 `preview` surface，以及预览在宿主页面 iframe 里正常显示（19 项） |
| `python3 e2e/project_open.py` | 编辑器 chunk 第一次加载失败的项目：打开页用中英文显示浏览器自己的错误并提供重试，不再一直转圈，加载提示消失；重试会用新地址重新取同一个脚本，不刷新页面就打开项目；控制台 chunk 和某种类型自己的编辑器 chunk 都覆盖（`.design/suite-architecture.md` §1.2） |
| `python3 e2e/attach.py` | 附件，先跑 `pnpm build`；它自己启动带替身 `claude` 的服务端：粘贴、选择、拖入文件，拒收和最多 6 个的限制，存进 `uploads/`（原图、同一文件只存一份、能读回来），Claude Code 读到的路径，文档页的输入框，幻灯片显示存下的图片，服务端的校验（29 项） |
| `python3 e2e/external_edit.py` | 页面之外的改动（Claude Code、终端、git）不用重载就出现在六种类型打开着的编辑器里：改写每个示例的一个文件，等新文字出现在屏幕上；画板和幻灯片里显示的 `uploads/` 图片被替换后，等新图片出现；对画板、幻灯片和场景的标记做深层改动、插入兄弟节点、连续快速写盘后，已画出的每个 DOM 节点仍是同一个节点（渐进编辑落在已画好的页面上，而不是重建） |
| `python3 e2e/pointer.py` | 实时编辑指针：外部改写画板、幻灯片、动效场景和文档标签页时，改到的元素或块的角上出现写入者颜色的鼠标光标指针，带名字，点击能穿过，几秒后消失；通过 `POST /api/projects/:p/pointer` 声明的两个参与者同时出两个指针，各有名字和颜色，停下的那个指针消失；另一个窗口（`x-dc-client`）保存时出“其他人”的指针 |
| `python3 e2e/run_feed.py` | 请求栏上方的紧凑运行卡片，先跑 `pnpm build`；它自己启动带替身 `claude` 的服务端：请求一行回显（单行省略、hover 全文）、一行摘要（合计与计时）、单行记录（工具行、Claude 说的话、插入的消息）、上滚暂停跟随并给“回到最新”、停止按钮、忙时按 Enter 保留输入、画板徽标、点记录或摘要打开对话栏并定位到那一轮、失败 / 停止保留一行可读原因、撤销整次运行、失败后放回输入框、中途打开的编辑器看到已做的记录、停止，其余五种类型各跑一次，动效的播放位置只告诉 Claude Code 不回显、运行时动效舞台不动、请求历史、新对话按钮清上下文但保留历史且下一请求确实开新 session、把请求栏收成药丸 |
| `python3 e2e/ds_ask.py` | 设计系统的请求栏，先跑 `pnpm build`，自己起服务器和一个假的 `claude`：在颜色页（栏在底部，预览用深色主题）和组件页（打开对话面板）发的请求，带着打开的页面、它显示的文件和预览的主题到达 Claude Code，改动落在打开的设计系统里；本机的 `claude` 命令跑不起来时，栏子说明原因并打开 AI 设置（12 项） |
| `python3 e2e/import_board.py` | 从项目导入，先跑 `pnpm build`；它自己在示例项目的副本上启动服务端：把示例特效画板（tingly-box-console-canvas 的 Glow）经"来自另一个项目的页面…"放进幻灯片和动效，副本在 `uploads/`、来源记进索引，舞台和播放器都画出来、同一时刻同一帧，参数写进嵌入块、还原、从原画板更新，以及画布的时间滑块（24 项） |
| `python3 e2e/linked_page.py` | 链接的页面，先跑 `pnpm build`，`TMPDIR` 要短（Chrome 的套接字路径不能超过约 108 个字符）；它自己在示例项目的副本上启动服务端：画布的画板经文档的 `/` 菜单、看板放到幻灯片上、文档标签页放到画布上、幻灯片放到动效的场景里（导入 / 导出菜单），每个都是服务端 Chrome 画的 `uploads/linked/` 下的 PNG、记进索引；选择器的分组和搜索、面板和文档图片表单写着来源、别的写者重新读入时表单不关闭、重新打开项目时发现原作品变了、更新和提示条里的撤销、断开及其撤销、原作品删了（在回收站）而副本不动、看板不接收页面（69 项） |
| `python3 e2e/chat_panel.py` | 对话面板，先跑 `pnpm build`；它自己启动带替身 `claude` 的服务端：默认在底部、运行卡片收成一行，历史列表的一行点开是回答，对话是右栏的“对话”页签（排第一个、在检查器页签之前，从顶栏按钮或页签打开，类型自己的列表不动，切到别的页签输入栏带着草稿回到底部、运行中的一轮不丢），记录留着（步骤折成一个数、回答、文件名片、只有最新一轮能撤销、放回输入框、新对话是一条分隔线、来自命令行的请求有标注），草稿跨开合，刷新后一样、存在项目文件夹里但不在项目文件里，拖动、方向键和双击右栏的左边（和检查器同一个宽度），窄窗口照样能开，旧的左侧设置迁移一次，以及每种类型里对话页签在最右、排在这一栏自己的页签（批注；数据来源和代码；设计系统只有它）前面、类型列表仍在左边、别处发来的运行点亮按钮而不打开页签、动效没有空槽位 |
| `python3 e2e/chat_copy.py` | 从对话里复制，先跑 `pnpm build`；它自己启动带替身 `claude` 的服务端：鼠标拖选、双击、三击都能选中回答或请求，⌘C / Ctrl+C 把选中的文字放进系统剪贴板，对话面板、底部请求栏的运行卡片、历史列表以及每种类型的对话面板都一样；画布上的元素仍能用 ⌘C / ⌘V 复制粘贴，选中的对话文字只在下次点击画板之前优先于选中的元素 |
| `python3 e2e/side_resize.py` | 侧栏宽度，先跑 `pnpm build`；它自己启动服务端：每种类型里每一列（右侧面板、幻灯片缩略图列、文档的标签页和批注、设计系统的导航、看板的数据来源、设计系统的对话页签）的边都能拖动、用方向键、双击调整宽窄，刷新后宽度还在，页面不会横向滚动 |
| `python3 e2e/import_here.py` | 往打开的项目里导入，先跑 `pnpm build`；它自己在示例项目的副本上启动服务端：每种类型的导入按钮、拖到任何地方、粘贴，网页文件夹变成画布上已有内容旁边的新画板（原文件留在 `uploads/`），粘贴 SVG，图片放到画布和幻灯片上，带图片的 Markdown 变成文档标签页，CSV 变成看板数据集，字体和 SVG 进设计系统，拒收，动效不收（29 项） |
| `python3 e2e/check_snapshots.py` | `check --snapshots` 查版面，先 `pnpm build`；在自己的项目文件夹上跑命令行：示例幻灯片的副本里放一行超出页面边缘的字、一行被框裁掉的字、一行淡色说明和一页空白，每样都报警告，deck 级规则（留下的占位、拆开的单词、和单位分开的数字、过小的字、只占上半页的页、唯一偏了位置的标题）也都报，原样的示例幻灯片一条也不报，每页照样画出来；看板画错的规则也查（26 项） |
| `python3 e2e/baseline.py` | 截图基线：要先 `pnpm dev`；启动页和每种类型的示例，以及在右栏打开对话页签后的同一批示例，明暗 × 中英，外加画布的 Theme 标签和快捷键对话框打开时的两种状态（60 张，1440×900），每张和 `e2e-baselines` 分支上的那张比；每个项目只加载一次，它的几个状态在同一页上截；项目页等文件读完、每个框架的字体和图片就绪再加一小段稳定，不再固定睡 2.5 秒（启动页保留自己的 `networkidle` + 2.5 秒，它的活预览卡片需要这一段）；`DC_BASELINE_WORKERS`（默认 4）把四个 look 并行录；超过 0.2% 的像素变了算警告（`WARN`，进报告但不让运行失败），截图、基线图和差异图留在 `e2e/out/baseline-diffs/`；对话框、对话列有没有打开的检查仍然算失败；`DC_RECORD=1` 把新截图写到 `e2e/out/baselines-new/`，`DC_BASELINES=<文件夹>` 改成和一个文件夹比。CI 里它单独一个作业、在干净的检出上只跑它，和录基线时一致 |
| `python3 e2e/perf.py`（`pnpm perf`，或 `pnpm e2e perf`） | 大项目基准：生成 40 标签页的文档、80 页的幻灯片、300 个画板/便签的画布（约 13 MB，`scripts/make-perf-projects.mjs`），用自己的端口起一套服务端和编辑器（`DC_PROJECTS` 指向 `e2e/out/perf/projects`），记录打开到可交互、类型切换、翻页、画布平移/缩放的帧间隔、服务端读文件、内存和长任务，写出 `e2e/out/perf/report.{json,md}`，并按 `THRESHOLDS` 里的防回退阈值判定失败（产品目标与仍未覆盖的部分见 `.design/performance.md`） |
| `python3 e2e/editor_host.py` | 模拟宿主里的 React SDK 编辑器（`apps/editor/test/host.py`、`image_cache.py`、`resources.py`、`confirm.py`）：能力开关、设计系统与数据资源、受保护宿主的图片只在单个会话内缓存、项目关闭时取消待确认框。自己启动 Vite；约 2 分钟 |
| `python3 e2e/backend_node.py` | Portal 与 SDK 对接真实 Node 服务端，覆盖所有类型（`apps/editor/test/backend.py node`）；自己启动服务，约 4 分钟 |
| `python3 e2e/backend_go.py` | 同上，对接现场编译的 Go 服务端（需要 `go`），另含重启与仅 Bearer 访问（`backend.py go`）；约 6 分钟 |
| `python3 e2e/ai_settings.py` | AI 模型设置：要先用没有 `ANTHROPIC_*` 变量、`DC_CONFIG` 指向一份 `ai` 分区为空的配置文件的环境跑 `pnpm dev`，再跑 `python3 e2e/mock_anthropic.py`；请求栏的提示、从启动页和项目里打开对话框、两张卡的顺序（Claude Code、ImageGen）和 Claude Code 的本地 / Tingly Box / 自定义标签、Box 配置档、endpoint 一行和它的来源、拒绝不合法地址、经模拟服务做一次连通性测试、恢复默认、把令牌交给 ImageGen 那张卡、保存后不回传任何密钥、改一张卡不动另外两张 |
| `python3 e2e/conversation.py` | 项目保存的 Claude Code 对话：要先用 `e2e/fake-claude` 排在 `PATH` 最前面启动 `pnpm dev`，由一个冒充 `claude` 的脚本记录每次调用：第一条请求开一段对话、服务端把会话号存在项目文件夹里，下一条接着说，`fresh` 开新的，显式给的会话优先，Claude Code 已不认识的会话自动改开新对话（11 项）。也记录它拿到的 endpoint：保存的地址带着令牌到达命令，恢复默认把两者都去掉 |
| `python3 e2e/follow_up.py` | 手动改了设置之后的提议：要先用 `e2e/fake-claude` 排在 `PATH` 最前面启动 `pnpm dev`；幻灯片尺寸小改不出提议，改成形状差很多时请求栏上方出现“重新排版”提议且不自动运行，“改写请求”把准备好的请求放进输入框，“忽略”收起，改回原样不出提议，装入设计系统会提议换成这套风格，接受则把它连同改了什么、项目设置一起交给 Claude Code（15 项）|
| `python3 e2e/chat_interject.py` | 往正在运行的 Claude Code 一轮里插消息，以及回答按 x-markdown 读：要先用 `e2e/fake-claude` 排在 `PATH` 最前面启动 `pnpm dev`；运行中发的消息先显示“已插入”再变“已读到”，替身脚本记录它在本轮结束前收到、最终回答同时回应两条，刷新后记录还在；停止时未读的标“未送达”并放回输入框、不自动开新一轮；不接受流式输入的 claude 把它排队、由同一会话的下一轮收到；回答按 x-markdown 画（表格、代码 + 复制、安全链接和图片、脚本不执行），流式回答原地出现一次；100 轮的记录打开够快（24 项）|
| `python3 e2e/agent_requests.py` | agent 在用一个没给它的工具前先问人（`.design/agent-host-integration.md`）：要先用 `e2e/fake-claude` 排在 `PATH` 最前面启动 `pnpm dev`；编辑器来的请求带 `--permission-prompt-tool stdio`，替身脚本的 `can_use_tool` 在运行卡和对话里出卡片（工具、要做什么、它的理由），“本次请求都允许”和“拒绝”作为 control response 送到 CLI，记录留一行、transcript 留请求和回答，命令行来的请求不带这个参数；中英文各一遍（`SHOTS=<目录>` 留图）|
| `python3 e2e/review.py` | 批阅：要先用 `e2e/fake-claude` 排在 `PATH` 最前面启动 `pnpm dev`；打开批阅面板后什么都不选中，点页面留下一条带针脚的编号批注（画布、一页幻灯片、一个动效场景），再点回到它，批阅不往项目里写东西，批注刷新后还在、按钮上显示条数，删掉的批注用撤销放回，一个请求带上所有写了字的批注（原话、元素源码、怎么看这些话），没写字的留下，关掉面板属性面板和选中回来（32 项）|
| `python3 e2e/slides_look.py` | 打开的 deck 看 Claude Code 画出来的样子：要先用 `e2e/fake-claude` 排在 `PATH` 最前面启动 `pnpm dev`；没有运行时手改不写报告；一次运行写一页留着占位、拆了单词、内容只占上半页的幻灯片，在它等待时读到写好的 `.runs.json`（每一页显示的幻灯片、改过那页的版面警告、deck 下的占位）和 `renders/look/` 里那页的图，运行卡显示这次运行已检查（10 项检查） |
| `python3 e2e/canvas_look.py` | 打开的 canvas 看 Claude Code 画出来的样子：没有运行时手改不写报告；一次运行写一块中间留了一大片空白的画板，在它等待时读到写好的 `.runs.json`（canvas 报告、这块画板的 `gap` 警告）和 `renders/look/` 里的图，运行卡显示这次运行已检查；再跑一次检查失败的运行，卡上写“检查失败”和原因，失败的工具调用单独一行（11 项检查） |
| `python3 e2e/prototype.py` | 原型连线：属性面板的“链接到”把 `data-goto` 写到另一页幻灯片 / 画板或外部网址，编辑态的链条标记，放映时点热点跳转、点空白仍翻页，Backspace 和“返回”回到来源，`javascript:` 网址被拒，目标被删后显示断链并可改选，Tab + Enter 触发，单文件 HTML 保留链接，画布画板跳转，以及 50 个热点时的点击延迟（24 项）|
| `python3 e2e/delegate.py` | 真的调用本机 `claude` CLI |

## CI 里的 e2e

`.github/workflows/e2e.yml` 按三种节奏跑 e2e 套件（`script/check/e2e`，也就是 `e2e/run.py`），因为全量太慢，不适合每个 PR 都跑：每晚在 main 上跑，也可以在 Actions 页手动触发，都经过 `e2e-patrol.yml`（全量；每晚的那次红了就开一个 `e2e-patrol` 标签的 issue，已有就追加评论，转绿后自动关掉；手动跑的只出报告）；每次推发布 tag 时（全量，和发布同时跑、不拦发布，红了同样开或追加 `e2e-patrol` issue 并写明 tag）；PR 改了 `apps/`、`packages/`、`e2e/`、`projects/` 或 `script/` 时跑冒烟子集，加上 `pnpm verify --changed` 从 diff 推出的套件（经 `script/check/e2e --from-impact`）。报告和日志是这次运行的 `e2e-report-<片号>` 产物（全量切成四片，每片一个作业）。全量里有 `baseline`：编辑器截图和 `e2e-baselines` 分支上的比。截图和基线不一样不会让运行变红，也不拦发布：它是一条 `::warning::` 注解，写进作业摘要，截图、基线图和差异图是这次运行的 `e2e-baseline-diffs-<片号>` 产物；每晚的那次还会开着一个 `e2e-baseline` 标签的 issue，截图都对上了才关。界面是有意改的时候，先看这些差异图，再手动运行 E2E patrol 这个 workflow 并勾上 "record baselines"，它会在同样的机器上重新截图，推到那个分支。为什么这样分：`.design/harness.md`。

## 发版

推一个 `vX.Y.Z` tag 就发布这个版本；workflow 会先把 tag 的版本号写进根 `package.json` 再构建，所以不用先在 main 上改版本。`.github/workflows/release.yml` 先查 tag 格式和许可证，跑单元测试和 typecheck，打出 bundle，像宿主那样启动一次（`.github/scripts/smoke-bundle.sh`），再生成示例下载、把 bundle 打成 `tingly-design-<ver>.tgz`。这个文件连同它的 `.sha256`，以及 `tingly-design-examples-<ver>.tar.gz` 和它的校验和，附到 tag 上的 GitHub release；只有 bundle 以 `@tingly-dev/tingly-design` 和 `tingly-design` 两个名字发到 npm（内容相同）。带后缀的 tag（如 `v0.2.0-rc.1`）发预发布版，npm dist-tag 是 `rc`；其余发到 `latest`。e2e 不在发布流程里：同一个 tag 另外触发 `e2e-patrol.yml` 跑全量，只报告，不拦发布。

npm 发布只走 Trusted Publishing：哪里都不存 token，两个包也拒绝 token，所以 CI 之外只有维护者输入一次性密码才能发。第一次发版前，维护者在自己机器上跑一次 `scripts/npm-bootstrap.sh`（占位版本、trusted publisher、要求 2FA），并在 GitHub 上建好 `production` environment。

`.github/workflows/ci.yml` 在每个 PR 上跑同样的检查，再用 `npm pack --dry-run` 列出包里会有什么。为什么这样做、npm 发布怎么鉴权，见 `.design/release.md`。

`.github/workflows/pages.yml` 构建主页（`site/`，一个小的 Vite 站点：`pnpm --filter @dc/site dev` 本地开发，`pnpm --filter @dc/site test` 跑它的跳转测试），在 main 上部署到 GitHub Pages。主页上的 tingly-design-motion 宣传片由这个任务从 `projects/tingly-design-motion` 渲染（`scripts/build-site.sh`），不提交进仓库。维护者需要手动开启一次 Pages：Settings → Pages → Source 选 GitHub Actions。

## 服务端日志

服务端把每个事件写成一行输出到 stderr，不用打开编辑器就能看到 Claude Code 在做什么：

```
2026-10-14T09:12:30.004Z INFO  delegate.start run=3f9a project=demo kind=slides model=default promptChars=48 attachments=0
2026-10-14T09:12:58.331Z INFO  delegate.finish run=3f9a project=demo kind=slides outcome=done ms=28327 steps=6
```

| 事件 | 级别 | 字段 |
|---|---|---|
| `delegate.unavailable` | warn | project、reason（没有 `claude` 命令） |
| `delegate.start` / `delegate.finish` | info（`outcome=error` 时 warn） | run、project、kind、model、promptChars、attachments、outcome（`done`、`stopped`、`error`）、ms、steps、error |
| `delegate.step` | debug | run、tool、n |
| `request.failed`、`watcher.failed` | error | method、path、file、error |

提示词和回复从不写进日志，只记长度。用环境变量设置：

- 配置文件里的 `log.level`：`error`、`warn`、`info`（默认）、`debug` 或 `silent`。
- 配置文件里的 `log.format: "json"`：每行一个 JSON 对象（`at`、`level`、`event` 加字段），方便宿主收集。

---

返回 [README](../../README.zh-CN.md)
