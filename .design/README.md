# 设计说明索引

这里放"为什么这样做"：一个子系统的设计、考虑过的方案和取舍、已定的和还开着的问题。写设计本身，不写流水账：不记哪个 PR、哪个提交、什么时候做的，这些在 git 历史和 PR 描述里。怎么用、怎么跑写在 `docs/`（中英两份）；这里每份只写一种语言。

维护约定（和 Tingly Box 的 `.design/README.md` 一致；根目录 `CLAUDE.md` 也写了）：

- 动一个功能或子系统之前，先读这里相关的说明。
- 一个 PR 的核心是新功能、新项目类型、新文件格式、协议或不明显的取舍时，同一个 PR 里新写或更新说明，并更新本索引。修 bug、改名、改文案一般不需要，PR 里说一句即可。
- 文件内的"当前契约 / 实施状态 / 历史基线 / 提案"要明确区分；标题下第一行写状态。提案里的格式、接口和未来能力不能写得像已经存在。
- 现行契约在正文里维护；迁移前的分析标成历史，不回头改历史段里的旧路径。
- 流程、状态或布局图另存为 `主题.pencil.md`，和正文互相链接，职责重叠时指明以哪份为准。
- 重命名或拆分时同步更新正文、本索引、README 和源码注释里的引用。
- 各类型都能碰到的功能（提示栏、附件、主题、导出……）以 [project-kinds.md](./project-kinds.md) 的矩阵为准，改了功能就改矩阵。

## 产品原则

| 文档 | 内容 | 状态 / 阅读边界 |
|---|---|---|
| [ux-principles.md](./ux-principles.md) | 12 条 UX-First 判断标准与评审清单；做功能前必读，本仓库本地维护 | 现行契约 |
| [figma-parity.md](./figma-parity.md) | 对照 Figma 常见交互的盘点：现状、差距表、价值/成本、最值得学的五项与明确不学的部分（本地优先 / 文件即真相的取舍） | 调研（2026-12-04）；不承诺实施 |

## 项目类型与跨类型功能

| 文档 | 内容 | 状态 / 阅读边界 |
|---|---|---|
| [page-size.md](./page-size.md) | 页面尺寸模型：画板、幻灯片、动效格式共用的范围（`SIZE_RANGE` 1–7680 整数像素）、按类型的默认尺寸（`KIND_SIZE`，文档 / 看板 / 设计系统没有）、编辑器手势下限、Node 与 Go（生成的 `go/sizes.json`）一致的校验、`check` 报越界 | 已实施 |
| [size-adapt.md](./size-adapt.md) | 加尺寸、换尺寸后内容怎么跟着变：问题、五种做法、共用的 `adaptSize` 和必要时交给 Claude 重排 | 画板已实施；幻灯片、动效是方案 |
| [config-awareness.md](./config-awareness.md) | 配置变化与 AI：改尺寸、设计系统、格式等之后给人一条“让 Claude 跟进”的提议（共用部件 + 一张表，不自动跑），并让 AI 在 `open` 和每次委托里查到当前关键配置 | 第 1 期（配置事实）已实施；跟进提议是方案 |
| [feature-map.md](./feature-map.md) | 每个跨文件功能在哪、承诺什么、该读哪几篇说明；根目录 `CLAUDE.md` 只留规则和指向这里的链接 | 现行索引 |
| [project-kinds.md](./project-kinds.md) | 一种项目类型要在哪些地方登记；跨类型功能矩阵和已知缺口 | 现行契约 |
| [kind-registry.md](./kind-registry.md) | 内部按层穷尽表：共享类型名、命令行词、目录判定和门户顺序；保留编辑器按需加载 | 已实施 |
| [cross-kind-consistency.md](./cross-kind-consistency.md) | 六类交互原语、条目菜单、面板与定位；幻灯片和场景共用插入规则，保留各自的写入和舞台语义 | 分期实施 |
| [store-slices.md](./store-slices.md) | 单个编辑器 store 按消费者分片：字段归属、写入入口和跨片更新时序；[组合与写入图](./store-slices.pencil.md) | 已实施 |
| [five-kinds.md](./five-kinds.md) | 从 Design 扩展到幻灯片、设计系统、看板、文档（文件名沿用“五种”；第六种动效见 [motion.md](./motion.md)） | 前半是当初的方案，"进度"一节是实施结论 |
| [motion.md](./motion.md) | 第六种类型：宣传视频和动效素材 | 研究 + phase 0 验证；已登记为类型，编辑舞台和播放器已实施 |
| [motion-editing.md](./motion-editing.md) | 动效的细粒度编辑：为什么场景原来点不动，舞台点选、尺寸覆盖、时间轴、关键帧的交互和实现（图：[motion-editing.pencil.md](./motion-editing.pencil.md)） | 第一期（点选、改字、缩放、尺寸）与第二期（时间轴、关键帧）已实施；预设预览、舞台运动路径等仍是方案 |
| [motion-effects.md](./motion-effects.md) | 动效里的着色器特效层：可 seek 的 embed 装一个 GLSL 片元着色器（或用 `data-fx` 指名一个内置预设），WebGL2 在页面里画；输入、单位、确定性、降级，以及什么样的特效好看 | 契约、WebGL2 运行时和 `data-fx` 内置预设（16 个，scale、direction、at、region 等通用参数可改形态，无 WebGL2 时退回 CSS 版本，幻灯片也可用）已实施（示例 `projects/tingly-design-shader-effects-motion/`；agent 从 motion skill 的预设表学会，单元测试让表和代码保持一致）；手写 GLSL 的检查器报错、编辑器里的预设选择是方案；WebGPU / vgpu 的调研在 `.research/motion-effects.md` |
| [motion-stack.md](./motion-stack.md) | 动效做成一等能力：向 Claude Design 动效、SwiftUI / Framer Motion 弹簧、GSAP 错开、Smart Animate / Magic Move、Lottie、AE 借什么；数据模型分层（属性 → 计划 → WAAPI / 纯采样器）、AI 工具、编辑器、矢量导出与分层分支栈 | 已实施（第 01–06 层：弹簧与缓动求值、纯采样器与 `MotionModel`；`data-stagger`、`data-split` / `type caret` / `erase`、`data-to`、`data-path`、更多关键帧属性与 Chrome 一致性测试；magic move；`motion outline/sample/edit` 与品味警告；编辑器曲线 / 预设 / 错开 / 缩放 / 路径 / magic 标记；矢量导出；整合层让 agent 工具与矢量导出读写全部词汇，e2e `motion_flow` 走通全流程；第 08 层连贯性：节拍 `data-beats`、相对时间 `@turn` / `@#id.end`、镜头 `data-camera`、`morph:#id`、`data-origin`、`clip` 关键帧、关键帧前保持首值、`caret@` 结束、硬切与场内换页警告；屏幕层 `data-screen`；seek 时整帧重画） |
| [motion-magic.md](./motion-magic.md) | 动效场景之间的 magic move：按 `data-match` / `id` 配对，两边副本同步 FLIP 移动、外观同值补间、底层仍是淡入淡出；圆角缩放校正、文字按对齐边移动 | 已实施（核心匹配与计划、采样器规则、浏览器运行时、示例 `projects/tingly-design-magic-motion/`、编辑器转场标记上的配对显示） |
| [motion-vector-export.md](./motion-vector-export.md) | 动效作为矢量素材导出：Lottie / dotLottie / 动画 SVG（运行时测量各层，core 按帧烘焙）、Lottie-safe 检查、透明 WebM | 已实施（第 05 层；拆分、状态文字、路径、magic move 在第 06 层接入）；文字轮廓、贝塞尔拟合、编辑时的 Lottie-safe 设置是方案 |
| [motion-taste.md](./motion-taste.md) | 动效的手艺：时长区间、缓动、主角与停顿写进 skill，检查器加三条警告；哪些网页动效规则不适用于视频 | 已实施；调研在 `.research/opendesign.md` |
| [deck-to-motion.md](./deck-to-motion.md) | 把一份幻灯片整份转换成新的动效项目：新开项目、页面→场景、build→定时入场、过渡/备注/隐藏页/图片的映射、转换报告、回滚与规模 | 已实施（顶栏入口 + 核心转换 + 服务端建项目 + `CONVERSION.md`；e2e `slide_to_motion`）|
| [motion-video-model.md](./motion-video-model.md) | 从「PPT 动态化」到视频级 Motion：Vibe Motion 与同类的时间模型 / 渲染管线、我们现在的场景模型与证据、六个维度的差距矩阵、三条路线与第一阶段（声音与字幕） | 研究；外部链接与日期见 §9；不含实现 |
| [motion-audio.md](./motion-audio.md) | 动效的简单音轨：agent 一次编辑就能加的 `audio` 片段 schema、人只做拖动 / 裁剪 / 音量 / 静音 / 试听、两条导出路线的混音与降级、检查规则；单轨 MVP，多轨 / 波形 / 字幕明确留到以后 | 已实施（MVP，单轨；`e2e/motion_audio`）；需求 #574；实现 #702 |
| [motion-postproduction.md](./motion-postproduction.md) | 动效成片的解说与字幕：为什么放在导出后的独立后期；`timing.json` 时序契约 + `post.json` cue 清单 + `assemble`；三种架构对比、对齐模型、素材来源、agent 接口、人类边界、存储与验证 | 已实施（MVP：`export --post` + `assemble`，含 cue 校验、混音、烧字幕、SRT/VTT、`e2e/post`；只读后期面板、SRT 导入、TTS/ASR 未做） |
| [motion-music.md](./motion-music.md) | 动效配乐：导入之上的来源与许可记录、服务端节拍分析让 agent 卡点、照 ImageGen 形状接入音乐生成（商用 API / 自定义本地地址，多候选）；商用 API、开源模型、曲库、节拍库的许可对比；旁白 / 音效与 slides / canvas 的边界；分期路线 | 研究 / 方案；导入 MVP 已实施（见 motion-audio.md）；来源与节拍未实施，生成暂缓 |
| [music-score.md](./music-score.md) | 配乐（Agent 自己作曲）：定位（motion 的附属资源 + 片段来源，不新增 kind；配乐 / score / music 三词分工）、乐谱 JSON 格式（段落 `name` 与节拍表同名）、五条生成路线对比、渲染（SpessaSynth + 裁剪的 MuseScore General，开源选型与许可核对）、与 motion 时间轴同步、最小编辑器、默认关闭的内测开关、原声钢琴包与踏板（§14） | 第 1 期实施中（#980）；默认关闭 |
| [cross-kind-pages.md](./cross-kind-pages.md) | 跨类型页面互转：一页 / 一个场景 / 一块画板发送到 Slides / Motion / Canvas 或跨类型复制粘贴；六向矩阵、尺寸适配、元数据带什么丢什么、资源复制、报告、粘贴定位、重放与回滚 | 第 1 期已实施（页级六向 + Send to… + 跨类型复制粘贴 + `e2e/cross_kind_pages`）；整份 Motion → Slides 是第 2 期；需求 #572 |

## 编辑器功能

| 文档 | 内容 | 状态 / 阅读边界 |
|---|---|---|
| [self-design.md](./self-design.md) | 自身设计稿：用一个画布项目（`projects/tingly-design-ui-canvas`）画 Tingly Design 自己的界面——整体结构、外壳、启动页、六种类型、顶栏和菜单、请求栏、主题 token；画到什么程度，先画再改代码，代码变了同一个 PR 里重画 | 已实施；§5 是没定的 |
| [workspace-boundary.md](./workspace-boundary.md) | 宿主导航、Console、工作台服务与各编辑器布局的职责和生命周期 | 已实施 |
| [top-bar.md](./top-bar.md) | 顶栏：宿主动作与能力过滤、六种类型共用的一条栏——项目名、同步状态、导入 / 导出放哪，反馈、点星、语言、外观为什么在最右；浮栏只留工具 | 已实施 |
| [theme-button.md](./theme-button.md) | 主题入口的决定：作品的主题不放侧栏页签，每种类型都在共用顶栏同一位置放一个"主题"按钮，弹层内容按类型不同（画布 / 幻灯片的主题卡片、文档的 `DocTheme`、设计系统和看板的预览）；现状清单、迁移位置、对 `TopBar` 的要求、受影响的 e2e | 已实现（#1088） |
| [right-panel.md](./right-panel.md) | 右侧栏：只把画布的文件列表收进右栏作为一个 Files 页签（MUI scrollable Tabs）；顶栏少一个 14px 的 Files 图标，右栏这一组保持 16px / 1.6、选中态不变；Comments、Review、Git 提交与时钟 / Changes / Stages、导入导出、看板 Sources/Code、文档 Earlier versions 都不动；状态迁移、宽度合并与 e2e ；对话页签共用同一条页签条（见 chat-panel.md） | 已实施（2026-12-10） |
| [side-tabs.md](./side-tabs.md) | 各类型侧栏页签的梳理（类型 × 页签矩阵、同名不同事、可合并的）与用户的逐项决定；现行契约：画布 / 幻灯片 / 动效 / 看板一个「文件」页签取代「代码」——先文件树、点进看源码，跟着选择定位（没选中给当前画板 / 页 / 场景），看板可编辑（同一组件、`editable` 参数），样式声明搬进属性 | 梳理完成；文件页签已实施（#1092） |
| [editor-themes.md](./editor-themes.md) | 编辑器外壳的主题：一份注册表（`THEMES`）推出预设、外观菜单和脚本 API，名字只在 i18n；调色板一份预设一份文件、同步脚本按文件夹拷贝；首屏由 `base.css` 兜底 | 已实施 |
| [dialog.md](./dialog.md) | 对话框：所有模态框共用一个 MUI `Dialog`——遮罩、标题和关闭、焦点进出、Tab 留在框内、Esc 和菜单的先后 | 已实施 |
| [menu.md](./menu.md) | 弹出菜单的焦点与高亮：打开时焦点进第一项但不画高亮，方向键 / Tab 才亮，hover 与键盘互斥，禁用项不参与；为什么 `:focus-visible` 在沙箱右键后会误判 | 已实施 |
| [search.md](./search.md) | 项目级搜索：Cmd/Ctrl+K 的一个弹窗按类型分组找文档正文和标签页、幻灯片文字、画布便签 / 文字 / 画板名、动效场景、设计系统条目和文件名；在内存里按需建索引，命中片段高亮，跳转到标签页 / 页 / 元素 / 文件预览，最近打开 / 编辑和性能度量 | 已实施 |
| [page-links.md](./page-links.md) | 页面链接：`?p=<项目>&at=<文件>` 在每种类型里打开某一页（文档用 `#锚点` 到标题），按文件指页、复用 `LOCATE`；复制链接；Claude Code 回答里的页面链接可点 | 已实施 |
| [command-palette.md](./command-palette.md) | 同一个搜索弹窗里的可执行命令：core 的注册表和匹配，编辑器按当前类型 / 状态启用并给禁用原因；首批新建页面、开关对话栏和侧栏、放映、导出、设置、快捷键和切换项目；导出复用 `FileMenu` 的条目，空查询不出现命令 | 已实施 |
| [export-menu.md](./export-menu.md) | 导入 / 导出共用一个菜单：各类型放什么；PDF 一键（服务端 Chrome，没有就回到打印窗口）；视频默认一键、选项折起来；状态条 | 已实施；§7 是没做的 |
| [chrome-launch.md](./chrome-launch.md) | 找 Chrome 并启动它：查找顺序（显式设置、环境约定、Playwright 缓存、系统目录 / PATH）、`tools.chrome` / `tools.chromeArgs` 与 `--chrome` / `--chrome-arg`、沙箱启动诊断与禁止自动降级、自己的短临时目录和 `TD_TMPDIR` 校验、找不到时的报告 | 已实施；不下载浏览器，Windows 只过了逻辑分支 |
| [slides-pptx.md](./slides-pptx.md) | 幻灯片 PPTX 双向交换：新项目导入（包级严格、对象级尽力而为，74 种内置表格样式、经典与 Office 2016 图表重绘）、向已开 deck 整批追加（浏览器或服务端解析，含纯 SVG 图片）、整份/范围可见 deck 导出（原生优先、原生表格、逐元素图片化、旋转/SVG/表格双线对角线竖排原生化）、opaque runtime 捕获、来源/报告与诊断、安全和验证门槛 | 独立模块与 launcher/API/CLI/FileMenu/MCP 接入已实施；聚焦产品 e2e 106/106 通过，导入方向曾以 LibreOffice 图像差分作保真度量，成品另经 python-pptx 独立读回，真实 PowerPoint 渲染未验收；未来提案单列 |
| [research-pptx-skill.md](./research-pptx-skill.md) | 从 Anthropic 的 pptx 技能（Apache-2.0）学什么来提升 slides 的生成效果：它为什么好看（先定调与母题、每页有可看的东西、禁用清单、看图自查）、我们的差距与已吸收的准则、不让 deck 同质化、同题前后对比；附 PPTX 导出可编辑性的实测证据、编辑器内自检与 deck 级检查的缺口、不适用项与许可 | 研究；生成准则已进 slides 技能（#500），deck 级检查（#501）与编辑器内自检（#502）另行实施 |
| [slides-pptx-editable.md](./slides-pptx-editable.md) | 导出的 PPTX 在 PowerPoint / Keynote 里好改：块级换行文本框与原生项目符号、换行余量上限、标题占位符、分节、推导主题、替代文字与命名、半透明表格分隔线、回退顺序；导入读回分节与标题；“幻灯片内部有限调整”清单 | 已实施；python-pptx 读回、浏览器回归与 `pnpm e2e pptx_edit` 通过，真实 PowerPoint / Keynote 未验收 |
| [slides-variety.md](./slides-variety.md) | 幻灯片的样式多样性：薄 brief 下的方向选择与版式节奏（skill 与 `SLIDES_SYSTEM` 的分工）、新 deck 的识别（起始封面是空白起点）、装入设计系统时起始封面上色、示例 deck 的重排；设计系统承载版式与方向（模板与 prompt 作为素材）单列为方案 | 指导、识别、上色、示例 deck 已实施；版式库与 @ 引用是方案；调研在 `.research/slides-variety.md` |
| [slide-layouts.md](./slide-layouts.md) | 幻灯片版式与母版：版式是 `layouts/<id>.html`（还是幻灯片子集），索引在 `deck.json.layouts`；页用 `data-layout` 记录来处，`data-slot` 标占位、`data-ov` 记单页覆盖；新建页选版式/空白、另存为版式、应用时映射与预览、改版式一次 undo 同步所有页、重置为版式、管理、页码；三种存储方案的取舍、起步版式首次使用才落盘、边界与非目标 | 已实施（deck 内的版式）；设计系统携带版式是方案；`e2e slide_layouts` |
| [slides-html-css.md](./slides-html-css.md) | 幻灯片写普通 HTML + CSS：`deck.json.format` 声明共享的 `deck.css`，零特异性底样式让 deck.css 胜出；CSS 动画与过渡在放映时播放、静态画面（舞台、缩略图、PNG/PDF/PPTX、卡片）冻结；reveal.js 式 `fragment` 点击出现；4:3；与 Claude Design 包的 `project/deck.css` 映射；内联子集 deck 不变；三种方案的取舍与未做项 | 已实施（新建空白 deck 即 HTML deck；示例 deck 仍为内联，转换另行）；`e2e slides` |
| [single-page-html.md](./single-page-html.md) | 单页 HTML 演示兼容：Slides 与“一个 .html 当 PPT”不相容的根因（本体是文件夹、出口单向、没有入口、播放器偏瘦且两份实现、版式范式、Agent 习惯）；a 出口强化 / b 入口导入 / c 滚动阅读 / d 以 HTML 为源 / e 组合的比较；推荐 a→b、带源码的 HTML、不新增 kind；§9 现行设计：只做 P1，以“动态长图”（连续长页、进入视口触发进场、自动播放、进度条）为核心形态，播放器进 core 一份；§10 长图风格（clean/story/cinematic、章节标签、滚动驱动进场、`data-depth` 视差、画板只在可见页播放、Present 共用评估、横版手机字小的方案） | 已定方向，P1 实施中 |
| [scroll-long-page.md](./scroll-long-page.md) | 滚动叙事长页：一张没有分页的连续长画面，随滚动驱动动效（与 Slides 长图视图的区别、对标 Apple / Scrollama / ScrollTrigger / CSS 滚动驱动动画、四个方案的比较、推荐把 motion 的时钟换成滚动位置、编辑/Agent/导出与分期） | P1–P4 已实施（`data-scroll` / `data-pin` / 锚点视差；HTML、长图、滚动视频导出；编辑器页面地图；五个配方与 skill 一节；参考项目 `projects/tingly-design-scroll-motion/`）；#1027 |
| [standalone-markdown.md](./standalone-markdown.md) | 单独的 Markdown 文件：`open <文件.md>` 得到完整的 doc（DocsApp），唯一标签页映射到原文件、原地保存，评论 / 历史 / 对话存在 `<projects>/.files/<id>/`；浏览器从不提交路径、图片只从文件所在文件夹读；Claude Code 首次使用先问，获准后只限这一个文件（实测）；启动页的浏览器入口是轻页面；一个编辑器（`markdownSurface` + `MarkdownHost`）三处复用；`tingly-design/react/document` | 已实施；Go 后端、上级目录图片没做 |
| [docs-markdown.md](./docs-markdown.md) | 文档导出为 Markdown：文档标题和标签页成章节、标题层级理顺、图片路径跟着走（有图片时出带图片的 .zip）、`==高亮==` 转 `<mark>`、评论不导出；文字颜色存成 `<span data-color>` 的名字而不是色值 | 已实施 |
| [copy-markdown.md](./copy-markdown.md) | 复制为 Markdown：文档、幻灯片、画布、设计系统 README 各自怎么读成一篇 Markdown，当前页与全部，剪贴板降级（异步剪贴板 → 隐藏文本框 → 下载），content.json 的文字，看板和动效为什么不给 | 已实施 |
| [docs-docx.md](./docs-docx.md) | 文档导出为 Word（.docx）：由导出 Markdown 的同一份文本在浏览器里生成，不依赖服务；Google 文档靠传 Drive、Notion 靠贴 Markdown；哪些保留、哪些留作文字 | 已实施 |
| [wechat-export.md](./wechat-export.md) | 文档导出到微信公众号：所见即所得：菜单项打开上下排的预览（问题清单、公众号栏宽的文章、复制、保存为 HTML），默认样式就是文档自己的样子、绿色等是选出来的样式；核心的纯函数把各标签页原样接成的文章写成只带内联样式的 HTML，外链改成文末编号引用、图片缩到编辑器收得下的大小、Mermaid 和公式画成图片；预览只是模拟，真实后台的行为还没实测 | 已实施（文档）；后台实测、代码高亮、API 发草稿没做 |
| [doc-design-system.md](./doc-design-system.md) | 文档穿上设计系统：文件只存选择（`designSystems`、`theme`），画的时候从 tokens 解出一份 `DocLook`，编辑器的页面、HTML / PDF / PNG 和微信公众号读同一份；文档自己的页宽（窄 / 标准 / 宽 / 通栏，标准跟着系统的 `doc-column`）也走这份取值；顶栏“主题”、装入即穿上；公众号的样子是内置的 WeChat 风格（自带说明、`doc-*` 文字样式和栏宽）；设计系统的 README 可以“有设计 / 无设计”地看，设计系统有“文档”页（内置样例文档 + 每个文档角色是给定还是推出来的） | 已实施；Word、对比度没做 |
| [platform-profile.md](./platform-profile.md) | 平台档案：设计系统在 tokens.json 声明 `platform: "wechat"`，核心里一张数据表（栏宽、字号、对比度、自带字体、拒绝的值）把它收窄到一个发布平台；`checkPlatform` 返回数据，设计系统的文档页 / 问题页、公众号预览、Agent 的说明读同一份；不是新类型也不是更大的体系 | 已实施（微信：八套风格、容器在编辑器与各导出里所见即所得、公众号尺寸小字检查、深色模式模型、官方校验器实测一次）；后台实测未做 |
| [doc-image-caption.md](./doc-image-caption.md) | 文档图片的替代文字和图片说明：alt 是 Markdown 的图片文字，说明用图片 title（`![alt](x.png "说明")`，没有新语法）；点图片浮出两格表单，编辑器画成 figure + figcaption，HTML / PDF / PNG 和微信公众号导出都跟随；mermaid、公式围栏不做 | 已实施；Word、混排文字的图注、说明里的格式没做 |
| [doc-page-settings.md](./doc-page-settings.md) | 文档的页面设置放哪：主题留在顶栏，页宽（带当前值和标准的真实 px）进格式栏右端，字体归主题（自己的样子可改，穿主题时只读）；四个方案的权衡、和六种类型 / 窄屏 / 双语的对照 | 已实施；画布 / 幻灯片的页宽入口是开放的 |
| [docs-comments.md](./docs-comments.md) | 文档评论的表情回应（固定六个、存在评论里、不算请求）、整页说明（空引用）、交给 Claude 后等回复（`asked`）、文字已不在的讨论、Claude 改文字时挪动讨论、文档内的标题 / 标签页链接（导出时按合成文件重算锚点），以及刻意不做的草稿 / 建议 / @提及 / 多人光标 | 已实施 |
| [docs-history.md](./docs-history.md) | 文档的历史版本：写盘前存下被覆盖的标签页文本（本机、不进 zip 和提交），列表、预览、恢复走普通编辑 | 已实施 |
| [project-archive.md](./project-archive.md) | 整个项目导出成一个 .zip（项目和它用到的设计系统并排、可选带改动记录），再从首页或命令行导入：带什么不带什么、怎么读手工打包的 zip、重名和安全 | 已实施（编辑器、启动页、命令行）；拖入导入是没做的 |
| [claude-design-format.md](./claude-design-format.md) | 和原版 Claude Design 互相搬作品：包就是原版的文件布局（`project/…`，看板是存储文档），导入并进“导入项目”不选类型，导出挨着“整个项目”；图片和数据怎么对应、哪些类型没有 | 已实施（编辑器、启动页、命令行）；Docs 往返、查询数据集的数据是没做的 |
| [block-corner-bar.md](./block-corner-bar.md) | 块角部操作栏：光标所在的自足块（表格、csv 围栏、mermaid、公式）旁贴一条小栏，出口动作就地可取；防杂乱的规则（只在选中时出现、最多三个动作、只放出口动作、词汇不新造）和各类型怎么接 | 文档第一期已实施；其余类型未做 |
| [export-image.md](./export-image.md) | 每种类型保存为 PNG 图片、单画板自动兜底：在浏览器里画，各类型的入口和画法，作品名 / 页 / 变体的统一文件名，画不到的东西 | 已实施；视频、PDF 和共用菜单未定 |
| [selection-image.md](./selection-image.md) | 选中的元素存为图片：共用右键菜单里加 Save as PNG（`dc:'export'` 的 `tid` 一条路），`<img>` 再给复制 / 保存原文件（`src` 加 rawBase 拿原字节，剪贴板只保证 PNG） | 已实施（画布、幻灯片、动效）；多选未定 |
| [drawn-check.md](./drawn-check.md) | 看板画出来的样子自查：`NaN`、空图表、标签重叠或被裁；同一段探针既在打开的页面里写进 `.runs.json` 的 `drawn`，也在 `check --snapshots` 里报成版面警告 | 已实施 |
| [dashboard-visual-short.md](./dashboard-visual-short.md) | 看板跟进原版 Data：不改名的理由；会播放的“短片”是技能里的一种页面写法（`reference/visual-short.md`），运行时只加 `data-dash-hold`（看来源、数据模式、导出时停住）并按 `data-dash-spot` 翻章；跟进 `dash.json` 的 `lang`、数据集的 `link`、`.runs.json` 的 `figures`；认证查询、共享连接器、`store` 来源等为何不做 | 已实施 |
| [deck-check.md](./deck-check.md) | 幻灯片的 deck 级检查：留下的占位、明显过小的字、拆行的单词和数字单位、只占上半页的内容页（版面探针），同类页标题位置漂移（跨页比较）；规则 id 加数值，措辞在命令行 | 已实施（命令行、MCP、编辑器内的自查回路） |
| [slides-self-check.md](./slides-self-check.md) | 幻灯片的自查回路：Claude Code 在编辑器里改 deck 时，打开着的 deck 按导出画法画出改过的页、跑 `check --snapshots` 的版面探针，图片放 `renders/look/`、结果写 `.runs.json`，提示词让 Claude 读完再改；为什么不给它开命令行 | 已实施（幻灯片）；画布、动效未做 |
| [present.md](./present.md) | 幻灯片的放映：观众视角（干净全屏、按真实尺寸留边）与讲者辅助（可开关的备注、按键帮助、短暂出现的进度条）；双屏讲者视图（第二窗口或 Window Management 摆到副屏、BroadcastChannel 同步、讲者视图里的页/备注/下一页/计时、被拦截时回退单屏）；翻页、首尾、数字跳页、黑屏、点击区域、触屏滑动、减少动效、退出恢复编辑状态 | 已实施（`pnpm e2e present`）；缩略图导航网格、元素级动画是方案 |
| [canvas-check.md](./canvas-check.md) | 画布检查器：`checkCanvas` 把 `dc-canvas` 技能里写错了不报错的规则做成纯文本检查，返回规则 id 和参数，措辞留给命令行 / 编辑器 | 核心函数和 `check` 命令已实施；编辑器提示是方案 |
| [layers-tree.md](./layers-tree.md) | 图层树：画布、幻灯片、动效共用一棵树和同一种行；隐藏、锁定写进文件（`data-hide`、`data-lock`、`canvas.json` 的 `hidden`、`locked`）以及它们的含义；顶层画布项和画板、页面、幻灯片、场景在各自列表里的拖动 / 键盘调序 | 已实施；没有树的类型见 §5 |
| [text-editing.md](./text-editing.md) | 画布文字就地编辑：回车 / Shift+Enter 插入真实换行（写回 `<br>`）、⌘/Ctrl+Enter 提交、Esc 取消、IME 守卫；带模板洞的文字为什么不能加换行 | 已实施（画布、幻灯片、动效共用 runtime） |
| [template-text-editing.md](./template-text-editing.md) | 画板里模板文字和颜色的编辑：带洞的文字怎么拆段、改动落在哪一段，循环里的列表项、数据洞为什么不能改并怎么说，属性面板里由洞设置的颜色显示真实颜色并改 tweak | 已实施；整段重打、嵌套循环未定 |
| [expand-to-edit.md](./expand-to-edit.md) | 展开非文字元素去编辑：图片、链接、输入框、卡片原来改不了自己的内容；core 把元素读成一串字段（来源、写回方式、只读的原因），双击 / Enter 开一个表单，属性面板“内容”区是同一个表单；图片选择器用项目自己的图片，混排文字的每段可改，tweak 绑定的值改 tweak，脚本给的值只读并说明 | 第一期已实施（画布、幻灯片、动效）；列表和表格结构、图标、列表行的值、进入组模式未做 |
| [project-theme.md](./project-theme.md) | 画布和幻灯片的主题：顶栏“主题”按钮的弹层，点一张卡把整个作品换成设计系统的某个主题；按角色换颜色（幻灯片连字体），“原样”和 Undo 回去，范围（所有页 / 这一页），对比度，为什么不是 `var()` | 已实施（画布、幻灯片；入口在顶栏，[theme-button.md](./theme-button.md)）；§7 画布字体、命令行未定 |
| [canvas-template-values.md](./canvas-template-values.md) | 画布的模板值：整个画布的 `data-props` 值集中看、集中改（按画板 / 按名字、全部设为）；当初为什么不加页签、不放进图层树，后来为什么把 Tweaks 和「模板值」一节并进内容页签、范围跟着选中走 | 已实施；同名值联动和脚本里未声明的值未定；全项目总览（引用、缺失、未使用、定位）在内容页签，见 content-i18n.md §12 |
| [content-i18n.md](./content-i18n.md) | 作品内容的多语言：源语言为真 + 按语言的翻译层（`locales/<lang>.json`），与字符串表、关联副本的比较；文字变长、字体、素材、AI 翻译与过期、导出、Node / Go / SDK；以及与模板值总览共用的「内容表」模型与页签（画布的 Tweaks 已并入，§12.4） | 模板值总览（内容页签、`content` 命令）已实施；语言版本是方案；§13 规范化存储（一个 `content.json` + 显式键）已确认 |
| [canvas-artboards.md](./canvas-artboards.md) | 画布里新建和调整画板：工具条的画板按钮开菜单（画一块 / 按具体尺寸添加 / 与选中同尺寸 / 我的尺寸），新画板放在右边并选中移入视野；画板四角四边都能拖，Shift 保持比例，拖动时显示尺寸；拖是调框、面板才换格式 | 已实施；仅画布 |
| [canvas-sections.md](./canvas-sections.md) | 画布的分区和链接卡片：`notes` 里照原版字段的 `section`（画板后面的命名区域，拖名字连同圈住的内容一起移动）和 `link`（640×112 的卡片，打开 `?p=<项目>` 或网址）；“发送到…”在画布上留一张卡片；给 Claude Code 的页面和画布项上下文；删除只删分区本身的取舍 | 已实施；仅画布 |
| [picture-slots.md](./picture-slots.md) | 图片位：`data-picture-slot` 盒子，从电脑拖一张图片或把画布上的图片项拖到上面就填进去（盒子不动、`<img>` 铺满或整张显示）；运行时判断指针下的图片位，核心做写回和拒绝的理由 | 已实施（画布）；幻灯片、动效未接 |
| [content-scale.md](./content-scale.md) | 内容缩放（Figma 的 Scale 工具）：K 工具 + 百分比，把选中元素或整块画板的偏移、尺寸、字号、圆角、描边、阴影、内边距按同一比例改写；和视图缩放、换页面尺寸的分工；锚点、范围、撤销、锁定、嵌入和 SVG 的处理 | 已实施（画布）；多选、便签 / 形状、幻灯片 / 动效未做 |
| [multi-select.md](./multi-select.md) | 多选与批量编辑：选择集合 + 主选中项、Shift/⌘ 点选、框选（相交规则）、⌘A 的范围、整组拖动 / 方向键 / Alt 复制、对齐与分布、右栏“混合”批量属性，一次操作一个撤销组；和跨画板移动、内容缩放、图片裁剪的边界 | 已实施（画布、幻灯片、动效舞台共用；`e2e/multi_select` 在画布上跑）；多选缩放、跨画板整组落地等未做 |
| [input-modifiers.md](./input-modifiers.md) | 移动与缩放的按键协同：一张“手势 × 按键 → 行为”的规范表（拖动 Shift 轴锁 / Alt 复制，改尺寸 Shift 等比 / Alt 中心，方向键 1/10px，Alt+↑↓ 调序），core 的 `readModifiers` 纯函数如何被运行时、画板外框、便签、图层树和快捷键共用；以松手为准、一步撤销、指针取消清理与窗口监听的手势差异；未绑定项 | 已实施（画布、幻灯片、动效舞台；`e2e/modifiers`）；Alt+方向键 0.1px、树 Alt 复制、画板 Alt 复制未做 |
| [image-crop.md](./image-crop.md) | 画布图片裁剪：元素上记归一化裁剪矩形、原文件不动；进入裁剪后框即窗口、框外压暗、拖图取景、八个手柄、比例与缩放，应用是一步撤销；选中图片另存 PNG 与画布所见一致 | 已实施（画布图片元素）；画板内 `<img>`、裁剪内旋转、多选未做 |
| [element-move.md](./element-move.md) | 画布内元素跨画板移动：画布上把元素拖进另一张画板（页面坐标换算、目标高亮、Alt 复制、Shift 轴向）、画布级便签 / 标题 / 形状 / 连线 / 画笔 / 图片转成画板元素（`noteElementHtml`）、图层树拖行调序与跨画板、多选整组、锁定与重复渲染的边界、一次撤销、右键 / M 键的“Move to artboard…”；画板内拖动跟随指针、未选中按下即拖、几何缓存与按帧更新；跨页和舞台多选是明确的非目标 | 已实施（画布）；跨页、舞台多选、流式重排未做 |
| [files-pane.md](./files-pane.md) | 画布的文件面板：项目文件夹里有什么（`entries` 路由、点文件不算内部、`uploads/` 要列）、列表、预览、下载、把图片放到画布、靠 `assetRev` 实时刷新；为什么不加页签、不扩展 `/files` 和 `/assets` | 第一期已实施（列表 + 预览 + 下载 + 插入，仅画布）；其余类型、文本编辑、拖放、在文件管理器里显示是没做的 |
| [gif-images.md](./gif-images.md) | 动图（GIF）作为图片：动效里当时间轴上的片段（元素入场时开始、`seek(t)` 画那一时刻的帧、`data-gif` 盖过文件的循环次数；运行时解码，不改文件）；幻灯片和文档里是普通图片，文档收拖入、粘贴和导入的图片；导出是静帧 | 已实施；PPTX 原生嵌入 GIF 还开着 |
| [export.md](./export.md) | 导出：独立的 `@dc/export` 包、动效视频与取帧路线、速度度量；其他格式的现行入口链接到专门契约 | 动效视频已实施；PNG/PDF/共用菜单见对应笔记，受限 PPTX 接入已实施，验证范围见 slides-pptx；未做项单列；调研在 `.research/export.md` |
| [launcher.md](./launcher.md) | 启动页：默认列表、按需画的预览、克制的样子、项目卡片、受管项目复制、实时预览、新建、画布/幻灯片/动效共用分类尺寸选择、PowerPoint / Markdown / 项目包直接导入、分组与列表视图 | 已实施 |
| [templates.md](./templates.md) | 新建项目的起始模板：空白 / 模板同一创建路径，docs、slides、画布各三套真实内容与真渲染预览，空注册表降级，失败回滚 | 已实施（三种类型） |
| [project-git.md](./project-git.md) | 项目和 git：每个项目只用自己的仓库（core `projectRepo`，外层仓库从不使用），只提交项目自己的文件夹、提交前写出仓库和分支、没有仓库时第一次提交顺带新建（或新建项目时勾选） | 已实施 |
| [project-stages.md](./project-stages.md) | 跳回早先的阶段：阶段是一次提交，改动记录弹层里列出并跳回；只进不退的前向恢复（旧内容作为一批新改动写回，toast 带 Undo），恢复不跑 git 写命令、Claude Code 运行时拒绝 | 已实施 |
| [project-trash.md](./project-trash.md) | 删除：项目移进 `projects/.trash/`（启动页“最近删除”里恢复或彻底删除，toast 可撤销）、页面的 Delete 键与“最后一页留下” | 已实施 |
| [version-history.md](./version-history.md) | 项目级版本历史：写后节流自动快照，`.history/` 下按哈希清单 + 内容寻址对象库只存变化；项目菜单与 `⇧⌘H` 的共用对话框，时间线、差异摘要、先存现在再只进不退地恢复；保留最近 N 个自动版本与天数，手动优先；六种类型同一入口，文档标签页的“早先版本”保留为更细的一层 | 已实施；逐文件文本对照、删除版本、命令行未做 |
| [project-folders.md](./project-folders.md) | 项目放在哪：打开或新建项目文件夹之外任意位置的项目（`.links.json` 登记，或项目文件夹里的符号链接）、npm 安装时的默认数据目录 `~/.tingly-design/` | 已实施 |
| [folder-groups.md](./folder-groups.md) | 按目录管理：打开一个装着项目的文件夹作为分组（`.folders.json`，成员看磁盘得到）、项目引用其他项目或文件夹，Claude Code 只读授权（`--add-dir` 加拒绝编辑的权限规则） | 已实施 |
| [sub-projects.md](./sub-projects.md) | 子项目：项目里面的项目，外面的项目不把它当自己的文件（文件列表、文件监听、git、给 Claude 的请求）、新建子项目的入口、Claude Code 新建项目的脚本；启动页嵌套显示和看磁盘发现是方案（#488） | 隔离已实施 |
| [project-files.md](./project-files.md) | 项目文件规则的单一来源：忽略名、保留文件夹、索引文件名放在 core `projectFiles.ts`，Go 读生成的 `project_rules.json`；共享数据而非函数的理由；统一后的判定（view/share、node_modules 不分大小写、renders 仅根、保留文件夹不是子项目）与一致性测试 | 已实施 |
| [project-identity.md](./project-identity.md) | 项目身份：文件夹决定是哪个项目，名字不要求唯一，句柄只是地址 | 方案 |
| [cli.md](./cli.md) | 命令行 `tingly-design`：命令用编辑器里同一个词（`open`、`new`、`list`、`check`、`export`）；服务端拆成路由和启动；核心给数据、命令行给措辞；`server.mjs` 就是 `serve`；找到正在运行的编辑器（`.server.json`）、`history`；其他类型的导出由本机 Chrome 打开编辑器、跑导出菜单自己的项（`headless.ts`、`pageExport.ts`），`check --snapshots`；命令抽成数据（`commands.ts`），同一份作为 MCP 工具（`/mcp`、`tingly-design mcp`），`skills add`；`prompt` 交给编辑器跑 Claude Code；`new -i` 交互式新建（流程在核心、提问在终端） | 第 1–5 步已实施；§6 是还开着的和暂不做的 |
| [design-system-looks.md](./design-system-looks.md) | 设计系统的起点：从 36 个风格（html-ppt 的主题，MIT）里选一个，按感觉分五组；新建对话框、`new design-system --look`；原始英文名，画布和幻灯片可直接从收起的“内置”组装入；颜色字体圆角阴影之外，还带原主题规则画的组件和封面；DESIGN.md 导入是下一步 | 已实施；§5 是还原度，§6 是没做的 |
| [design-system-guide.md](./design-system-guide.md) | 设计系统的生成文件，对齐原版布局：`manifest.json`（v3，从 design-system.json 和文件写出、只写不读）、`api/` 卡片（tokens、每个组件含从 `.d.ts` 读出的属性、每组素材、图标）、README 末尾的“Consuming this system”和“Index”；任何源文件变化都重写、过期卡片删除；画布和幻灯片为什么只能用值；`opsz`；`.ttc` 字体集合 | 已实施；开放问题是画板链接样式表 / 挂载 bundle |
| [design-system-editing.md](./design-system-editing.md) | 设计系统跟上游 2026-12-15 版：索引的 `editing`（`code` 由 `/design-sync` 从代码同步，打开只读、说明原因，可“仍在这里编辑”）、`type.fonts[]` 的 `features` / `unicodeRange` 描述符和校验、导入原版包时剪掉它生成的 README 章节、改值时更正 README 里写旧值的句子；为什么生成文件仍只由服务端写 | 已实施 |
| [design-system-glance.md](./design-system-glance.md) | 设计系统一眼看懂：样张、概览页和启动页卡片怎么说清"这套系统是什么、和另一套差在哪" | 已实施 |
| [design-system-unified.md](./design-system-unified.md) | 一套设计系统在文档、幻灯片、画布里的统一落地：来源与快照、按角色的映射、套用、来源有更新时的一键同步（只改仍是旧 token 的值，单页覆盖保留）、缺 token / 来源不可达的回退、导出、画布字体；动效和看板是后续 | 第 1 期已实施（文档、幻灯片、画布；颜色与字体） |
| [review-remarks.md](./review-remarks.md) | 批阅：在页面上给元素写批注（针脚 + 面板），写完一次交给 Claude Code；面板就是模式、批注怎么跟着元素走、为什么不是便签也不是评论 | 已实施（画布、幻灯片、动效）；§6 是没做的 |
| [prototype-links.md](./prototype-links.md) | 原型连线：元素在放映 / 播放时跳到另一页或网址——一个 `data-goto` 属性（兼容 `<a href>`）、右栏“链接到”、编辑态链接标记、放映点击跳转与返回栈、URL 安全、HTML 导出 | 已实施（画布、幻灯片）；跨项目、条件 / 动画连线、PPTX 超链接是没做的 |
| [live-pointers.md](./live-pointers.md) | 实时编辑指针：谁在改、改到哪里，也标出谁在读（§8 读取指针 + 顶栏活动条；每个参与者一个带颜色和名字的鼠标光标，从改动推出位置或先声明，不动就淡出）；为什么不做跟随和 CRDT、为什么放在 core | 已实施（画布、幻灯片、动效、文档）；§7 是没做的 |
| [agent-feedback.md](./agent-feedback.md) | 请求栏和 agent 执行反馈：底部紧凑摘要 + 单行记录、计时、停止、失败一行原因、撤销整次运行；详情在对话栏 | 已实施；§8 是没做的 |
| [progressive-edit.md](./progressive-edit.md) | AI 编辑的渐进上屏：输入侧本来逐笔，渲染侧沙箱增量调和（类按脚本缓存、兄弟按开标签记名）、看板页面帧和设计系统预览双帧交接、委托提示的分笔落盘，以及仍整块刷新的地方和原因 | 已实施；§6 是没做的 |
| [chat-panel.md](./chat-panel.md) | 对话面板：对话是右侧栏页签条里的一个页签（排在每条页签条的第一个：画布 / 幻灯片 / 动效在检查器页签之前，文档在批注前，看板在数据来源、代码前，设计系统独占右栏），内建 Agent 可用时才有、不可用时不留空位；左列不动；页签里是一份能回头读的对话记录（每轮的请求、步骤、回答、改动），存在服务端，命令行和 MCP 的请求也在里面；草稿和运行跨页签 | 已实施；§7 是没做的 |
| [chat-transcript.md](./chat-transcript.md) | 对话记录的呈现：一轮怎么读（右对齐气泡、全宽 Markdown、折叠的运行摘要、工具行、时间分隔与悬停的时间 / 复制）、运行中与失败 / 停止 / 撤销状态、空态与回到最新；尺寸颜色取自 MUI 主题的明暗两套；对话栏完整铺开，底部运行卡片只复用工具行与运行合计，做成紧凑 feed；从 Tingly Box 的 transcript 移植 | 已实施（对话栏完整；底部卡片紧凑；没做的见 §8） |
| [chat-pane.md](./chat-pane.md) | 对话放在右侧一栏（独立面板、顶掉右栏）：位置菜单、外壳和 `ListColumn` 的删除，各类型的数值与取舍 | 部分采纳：对话回到右侧，但作为右栏页签，见 chat-panel.md |
| [conversation-markdown.md](./conversation-markdown.md) | 对话里的回答按 Markdown 读：由 `@tingly/transcript` 的 `Markdown`（x-markdown，与 Tingly Box 同一份）画，原始 HTML 当文字、带语言和复制的代码框、只认 http/https/mailto 的链接，页面链接原地打开 | 已实施；§5 是没做的 |
| [chat-interject.md](./chat-interject.md) | 运行中插入消息：stream-json stdin 把人的话在工具调用之间送进正在跑的一轮，`已插入 / 已读到 / 未送达 / 已排队` 四种状态来自 CLI 的回显；停止时未读的留在记录里可放回输入框；不支持流式输入的 claude 排队成为下一轮；`--include-partial-messages` 的增量回答流式渲染 | 已实施；§7 是没做的 |
| [side-columns.md](./side-columns.md) | 边栏的宽度：检查器（对话页签同宽）、缩略图列、标签页、批注、导航、数据来源，每一列都能拖动边来调整宽度、方向键微调、双击恢复，各列分别记在本机 | 已实施；§5 是没做的；§6 底部条的固定高度与拖动（动效元素行） |
| [agent-panel.md](./agent-panel.md) | 请求栏的位置：底部（默认，卡片平时一行）或右栏的对话页签、请求历史、明确的"新对话"按钮（清上下文、留历史）、项目的 Claude Code 对话由服务端保存 | 已实施；§5 是没做的 |
| [design-ui.md](./design-ui.md) | 编辑器的 UI 层：CSS token 为运行时真相，MUI 主题由同一份 token 映射；共存规则、token → MUI 映射表、体积、侧栏外壳原语、迁移顺序与明确不做 | 主题、请求栏、右侧栏页签与已迁移的侧栏（Review / 看板 Sources·Code / 文档评论 / 文档标签与大纲 / 幻灯片缩略图列 / 动效检查器标题 / 画布图层树与文件列表 / 检查器分区标题 / 设计系统左导航）已实施；其余侧栏与对话框按需迁移 |
| [composer.md](./composer.md) | 请求栏的外形与交互：MUI 卡，头（目标 / 停靠 / 新对话 / 历史 / 折叠）、一条书写线（回形针 · 输入 · chips · 停止 / 发送）、窄列换行；底部运行卡片是请求一行回显 + 紧凑摘要 + 单行记录，点开在对话栏定位；移植 Tingly Box 的 composer 与 transcript 行，保留编辑器业务与文案；§6 是联网调研的对照 | 已实施（#668 停靠一并完成） |
| [ai-settings.md](./ai-settings.md) | AI 模型设置：Claude Code（本地登录 / Tingly Box / 自定义地址）和 ImageGen 两张卡，各带自己的连接；令牌可在保存时取用另一张卡的；环境变量 > 已保存 > 默认；Tingly Box 为推荐；旧的共用连接文件读成这些卡 | 已实施；§6 是没做的 |
| [claude-locate.md](./claude-locate.md) | `claude` 命令的定位与启动：显式配置 → PATH + `PATHEXT` → 常见安装目录；Windows 的 `.cmd` / `.ps1` 启动、`cmd.exe` 转义、prompt 走 stdin、系统提示走临时文件；失效回退但不覆盖保存值；设置页检测 / 测试 / 可操作提示；Windows 实机验证清单 | 已实施；Windows 实机 e2e 是没做的 |
| [claude-endpoint.md](./claude-endpoint.md) | Claude Code 的 endpoint：显式保存（配置的 `ai` 分区）> 宿主是 Tingly Box 时默认走 `<box>/tingly/claude_code` > 其他宿主网关 > 直连 Anthropic / 本地登录；对话框显示来源、可测试、可恢复默认；只收 http(s)，令牌不外泄 | 已实施；§6 是没做的 |
| [image-generation.md](./image-generation.md) | 图像生成：OpenAI 风格的 `/images/generations` 和 `/images/edits`；配好且开着才给 Claude Code 一个生图工具（全局开关 + 每个项目一个开关，默认开），图放进 `uploads/`，没有按钮；地址跟着连接走，Anthropic 没有 | 已实施；§7 是没做的 |
| [attachments.md](./attachments.md) | 给 AI 的附件，存进 `uploads/` | 已实施；§5 是没做的 |
| [server-log.md](./server-log.md) | 服务端结构化日志（Claude Code 委托）和改动记录弹层里对撤销 / 记录 / 提交的说明 | 已实施；末尾是没做的 |
| [import-external-material.md](./import-external-material.md) | 导入 HTML、SVG、Markdown、PPTX；历史评估与现行路径分开 | HTML、SVG → 画布已实施；新项目 PPTX 导入已实施、聚焦产品 e2e 已通过（当前契约与验证范围见 slides-pptx）；旧 PPT 评估不作支持声明 |
| [svg-to-html.md](./svg-to-html.md) | SVG 导入转成可编辑的 HTML/CSS 画布元素：逐元素映射表、坐标与变换展平、渐变/文字/图片、非矩形裁剪与蒙版/滤镜/图案的 CSS 映射、过大回退的栅格化、导入报告与指标 | 第一、二阶段已实施；逐字定位、渐变描边、更完整的文字度量是方案 |
| [import-into-project.md](./import-into-project.md) | 往打开的项目里导入：一个入口，各类型收什么、放哪 | 已实施 |
| [import-from-project.md](./import-from-project.md) | 从项目导入：把画布的画板复制进幻灯片和动效、嵌入、记来源、可更新；会动的画板（`$time`）就是特效 | 第一期已实施（画布 → 幻灯片、动效）；§5 是没做的 |
| [cross-kind-embedding.md](./cross-kind-embedding.md) | 跨类型嵌入：把另一个项目的一页当作一个元素放进当前作品（文档用画布的页当图、幻灯片放看板……）：副本 + 可更新的链接记录（不是活引用）、图片和活的元素两种形态、来源 × 去处的支持表、选择器与面板、与子项目的关系、分期 | 第 1 期已实施（#53、#480）；第 2 期是方案 |
| [i18n.md](./i18n.md) | 界面语言：词条放哪、用什么库、语言从哪来，服务端报错、新建文案、模型回复和沙箱各用哪种语言 | 已实施（英文、中文）；§6 是没做的 |
| [i18n-css-dedupe.md](./i18n-css-dedupe.md) | i18n 词条与编辑器 CSS 的去重：重复值 / 选择器的盘点与分类、合并到共享 key 的清单、中文不同与动态 key 为什么保留、死 key、CSS 只能合并字面一致规则的理由、分批与验证 | 已实施；附录 A 是英文重复值的完整基线 |

## 工程协作

| 文档 | 内容 | 状态 / 阅读边界 |
|---|---|---|
| [harness.md](./harness.md) | 怎么确认一切都还好用：`pnpm e2e` 按组起环境跑全部套件、出一张表；`script/check/*` 是本地与 CI 共用的检查入口，`architecture` 检查源码依赖图与 SDK 导出；全量 e2e 走每晚巡检和发布 tag 上的报告（不拦发布），PR 只跑冒烟；`check --snapshots` 的版面检查（裁切、出界、对比度、空白）；编辑器截图基线（旁路分支，人看过再重录）；矩阵每个 ✓ 对上套件或写明没测的原因（`e2e/coverage.json`） | 已实施；调研在 `.research/harness.md` |
| [verification-baseline.md](./verification-baseline.md) | 改动到验证的链接：架构门禁、现状盘点、漏验证案例、候选机制对比；`e2e/impact.json` + `pnpm verify --changed`（路径/区域 → 套件 + 基线标记）、CI 跑“smoke ∪ impact”、只读基线债务清单、哪些固化哪些留给人、风险与明确不做 | 阶段 1–3 已实施（含 PR 的 e2e 接线与 `## Verification` 模板） |
| [baseline-recording.md](./baseline-recording.md) | 截图基线的录制：60 张图的链路、每步耗时与代码盘点，慢点（固定 2500 ms、重复整页加载、串行、双写、启动页的活预览），以及就绪信号 / 页面复用 / 并行 / 清单化按需录制的分步方案与验证门槛 | 已实施 P1–P3（目标项目与编辑器就绪检查、每项目一页、四个 look 并行）；P4 按需录制与跨套件 helper 未做 |
| [agent-evals.md](./agent-evals.md) | 怎么量 agent 用 skill、MCP 或编辑器自己的请求路径能不能把设计做完：`pnpm eval` 用无头的 Claude Code 在三条路线上做同一批题目（`skill`、`mcp`、`delegate`），黑盒打分（确定性检查、过程指标、可选的图像评审），出一张对照表；十个题目，六个是改已有、修 check、附件、批注、只回答、无 Chrome 的闭环题；不进 PR 和 CI，约每周手动跑一次 | 已实施 |
| [agent-tools.md](./agent-tools.md) | agent 工具的实际效果为什么不理想：三条路线（编辑器委托 / 外部 skill+CLI / MCP）的接入盘点、已记录与待复现的失败样例、六类根因；改进原则与 P0/P1/P2（闭环、所有类型 `.runs.json`、环境注入、工具错误可见、干净工作目录、写时校验、skill 分层、MCP 安装与超时），以及真实主路的 mini-eval | 诊断 + P0 已实施（验证通道、干净工作目录、运行卡状态、所有类型 `.runs.json`、`delegate` 评测）；其余是建议 |
| [issue-resolve.md](./issue-resolve.md) | Issue 自动跟进：每 5 小时拉取，团队的直接推进到 draft PR，外部的先评估回复、等维护者放行；阶段记在 issue 评论里 | 已实施；skill 在 `.claude/skills/issue-resolve/` |
| [refactor-2026-12.md](./refactor-2026-12.md) | 2026-12 重构月的盘点与分批计划：重复类型 / 工具 / 同构组件 / e2e helper、大文件与目录、66 条循环依赖；按低风险高收益排的前 10 项、四批 commit 计划、明确不做和保持现状的理由 | 方案；第 1 批实施中，分批合入 |
| [editability.md](./editability.md) | 可编辑性一个类型：`edit` / `preview`（改了不落盘）/ `read`，原因，最严者胜的解析函数，旧五种写法的映射；为何保留预览为一等语义 | 已实施（#990） |
| [architecture-review-2026-12.md](./architecture-review-2026-12.md) | 第二轮架构梳理：分层与依赖方向、一次写入的数据流、扩展点、上一轮之后的变化；还剩的问题（路由表手工三份、项目文件规则十处手写、Node/Go 的决策重复、可编辑性五种拼写、core 家族无围栏）带代码证据；10 个候选（P1–P3，收益/风险/工作量/是否行为保持）、建议顺序与开放问题。图在 `projects/tingly-design-architecture-canvas` | 研究 + 讨论稿，R1/R2/R7/R8/R9 已落地或进行中（§4.2） |
| [frontend-refactor-2026-12.md](./frontend-refactor-2026-12.md) | 第三轮（前端）梳理：`apps/editor`、`editor-kit`、`portal`、`ui` 的规模与卫生实测；验证面缺口（3 个编辑器单测没人跑、128 个前端文件没有影响规则）与剩余重复（四份自检调度骨架、页面操作的 kind 链）；R11–R16 候选、不做清单与推荐顺序 | 研究 + 方案，R11–R13 已实施（§6） |
| [motion-enhancement-2026-12.md](./motion-enhancement-2026-12.md) | 动效能力增强思路：现状盘点（引擎不薄、词汇与上层薄）、对标、场景无限下的生成式路线（原语 → 配方 → `$time` 代码 → 库适配，一条确定性契约）、平面模拟 3D、效果目录与沉淀、与配乐的节拍接口、候选 P0–P3 与分期。图在 `projects/tingly-design-motion-proposal-canvas`（#981） | 研究 + 讨论稿；不实现 |
| [motion-effects-catalog.md](./motion-effects-catalog.md) | 效果目录：项目 `effects/`（`$time` 画板 + 项目配方）、用户级 `~/.tingly-design/effects/`、`effects_list`/`effects_use`/保存到我的效果、版本与来源、props 即 Tweaks | 已实施（核心索引与检索、服务端 I/O、CLI/MCP/HTTP）；编辑器的“效果”页签（浏览、搜索、应用配方、保存到我的效果）已做 |
| [motion-beats.md](./motion-beats.md) | 节拍引用 `@beat:N` / `@bar:N` / `@section:name`、`setGrid`、`snapToBeats`、与 `score beats` 对齐的节拍表 | 已实施（引用、网格、吸附 op）；时间轴刻度与音频分析未做 |
| [motion-primitives.md](./motion-primitives.md) | 遮罩 `circle`、描边绘制 `draw`、转场 `wipe` / `iris`；与 Chrome 的一致性 | 已实施；程序化（wiggle / noise）未做 |
| [motion-loops-text.md](./motion-loops-text.md) | 循环 `setLoop`、文字特效（scramble、打字机、高亮扫过）：写入时展开成普通属性 | 已实施 |
| [motion-look.md](./motion-look.md) | `motion look` / `motion_look`：选帧（核心纯函数）+ 精确渲染画一张拼图给 Agent 看 | 已实施 |
| [core-refactor.md](./core-refactor.md) | `packages/core` 的盘点与分批计划：76 文件 / 22,523 行 / 599 个运行时导出；0 环、0 死导出、无 Node 泄漏；目标 API（单入口、不拆大文件、不预抽象）与公共 API 冻结约定；契约测试、`kinds` 词汇归位、`dash` 的 tables/SQL 拆分；明确不做清单与验证套件 | 方案；待确认后实施 |
| [performance.md](./performance.md) | 大项目的打开与编辑流畅度：可重复生成的大项目（40 标签页 / 80 页 / 300 画板便签）、`e2e/perf.py` 量什么、基线数字与改动（画板 iframe 分批+按视口挂载、幻灯片缩略图虚拟化、平移走命令式 transform、服务端并行读文件）、防回退阈值，以及缩放、生产构建测量等仍未做的部分 | 已实施；缩放 LOD 是开放问题 |
| [import-cycles.md](./import-cycles.md) | 导入环的盘点、分类与分批治理：用 `no-circular` 从 66 条 warning / 9 个 SCC 降到 0；并行重构已做的叶子（`looks.types.ts`、`pptxShared.ts`、`sandbox/motionTypes.ts`、服务端 `store/*`）与本线程补的叶子（`motionTime`、`Ctx.startEditor`、`headlessSink`、`parseDoc`、`turnsCore`、`fileEvents`、`insert`、`frameBridge`、`presentState`），最后把 `editDeck`/`undoDelegate` 收进 `editEngine` 并去掉 store 再导出；`no-circular` 已定为 error | 已实施（0 环） |

## 套件架构

| 文档 | 内容 | 状态 / 阅读边界 |
|---|---|---|
| [react-sdk.md](./react-sdk.md) | React 只读文件与主选区快照、项目 ZIP 能力、受保护幻灯片图片与浏览器导入导出的能力边界、独立新建弹窗与项目入口、窄容器属性栏、同页样式与浮层隔离、宿主全局重置下与独立版一致（字体、浏览器默认间距、按键焦点、对话框计数、宿主语言）、单活动实例、导航、资源与查询权限及清理 | 已实施 |
| [design-sdk.md](./design-sdk.md) | 当前套件架构与 SDK 总体契约：项目复制授权、React 宿主、SSE 外部同步与本地变更日志、可嵌入的 Go + Goja 后端与独立 CLI、主包与联合验收 | Go 六类受管工程、资源与同步能力已实施；下行分期为 SDK 前的历史基线 |
| [agent-scope.md](./agent-scope.md) | Agent 运行的权限：照 Tingly Box 线程启动 Claude Code，不加 TD 自己的规则，用户的 settings / CLAUDE.md / plugins / hooks / MCP 照常加载；限制由请求栏的权限模式体现（缺省 `auto`，全部询问 / 自动 / 从不询问，auto 不可用时退到 acceptEdits），审批卡、`--add-dir`、项目锁保留；与 TB 的对照表、宿主契约、TB 需要配合的事项，以及被取代的“只保留路径边界” | 已实施（#1132） |
| [go-agent.md](./go-agent.md) | Go 后端的宿主 Agent：`Options.Agent` 只执行，提示词、会话文件、transcript、SSE delegate 事件在 Go 内与 Node 同格式；提示词由 Node 生成并逐字比对；与 Node 的有意差异 | 已实施 |
| [agent-host-integration.md](./agent-host-integration.md) | 可自定义的 Agent 交互层：会话与 Agent 接入分离，每层只实现一次（core 纯函数 `agentBrief` / `decodeClaude` / `sessionStep`，Node 直调、Go 经 Goja，后端只做 I/O）；Node 与 Go 现有的重复清单；宿主按场景只换一层（驱动、会话协议适配、UI hook / 插槽、渠道）；两条思路在分层里的位置、安全与锁、分期迁移；浏览器宿主接管会话（`agent.session`、`useAgentSession`、插槽） | 方案，TD 部分已实施（TB 驱动未做） |
| [go-linked-pages.md](./go-linked-pages.md) | Go 后端的关联页面：`Options.Pages` 由宿主把一页画成 PNG，七个 link 接口、记录与指纹在 Go 内与 Node 同格式；`linkedPages` 能力键；无标准库外依赖的参考 Chrome 渲染器；为何不用已授权编辑器绘制 | 已实施 |
| [go-git.md](./go-git.md) | Go 后端的 Git：`Options.Git` 由宿主提供 git 运行器，提交、Stages、跳回与 Node 同形状；与 Node 同一条仓库规则（core `projectRepo`，只用项目自己的仓库），跳回只写普通文件，不跑 hook，不碰远端 | 已实施 |
| [suite-architecture.md](./suite-architecture.md) | 套件架构：产品面定义、匹配和薄包装已实施；把门户、各控制台（产品面）、单 kind 预览与后端 API 契约分层；术语定义、现状硬假设与文件证据、目标边界、契约资源与不变量、分期可独立合入的实施计划、非目标、待用户拍板的问题，以及与 embedding-platform / tingly-box-integration 的延续关系 | 第 1、2、4 期、第 3 期第一版（kind 预览：对磁盘只读、内存内可编辑）、HTTP 契约测试与 `Transport`（P2）、P6（store-free 门户，#754，入口构建图不含 store）已实施；可替换后端整体（第二个实现）仍为方案 |
| [sdk-package.md](./sdk-package.md) | SDK 的 HTTP 能力缺省、轻量 `/kinds`、新建弹窗、独立静态卡片预览与主包边界 | 能力契约、client、React、样式、sandbox 与离线安装验收已实施 |
| [runtime-isolation.md](./runtime-isolation.md) | 运行时依赖归属与隔离成本：切项目、重挂、旧事件和确认框残留实测 | 研究 |
| [api-token.md](./api-token.md) | 可选的 API token：`Authorization: Bearer` 的契约形状、`DC_API_TOKEN` 与服务端 401、`/raw` 与 `/entry` 为什么免检、事件流为什么用查询串、客户端怎么注入，以及不做登录体系的边界 | 已实施；打包后的 token 来源仍是集成方的事 |
| [portal-package.md](./portal-package.md) | `projectActions` 无界面项目操作契约、门户包 `packages/portal` 的注入边界、[与 SDK 共用的能力门控](./react-sdk.md)及增长规则：第一刀只抽启动页外壳（Launcher / ProjectCards / TrashDialog / kinds / recent），kind 预览、NewDialog、ImportDialog 由编辑器以 slot 注入；依赖方向、注入面、分期与验证 | 第一刀已实施；第二刀以后为方案 |

## 宿主与 Tingly Box

| 文档 | 内容 | 状态 / 阅读边界 |
|---|---|---|
| [embedding-platform.md](./embedding-platform.md) | 编辑器作为可复用应用的宿主契约：现状与硬假设、HostAdapter 与能力探测、protocol 2 的 `hello`/`ready`、产品面字段与预览地址（`surface` / `kind`）、standalone 与 embedded、能力矩阵、分阶段实施与回退 | 第 1、2、6 步及 G7/G8/G12 与产品面字段已实施；第 3–5 步按需待做 |
| [config-env.md](./config-env.md) | 环境变量收敛：`DC_CONFIG` 放所有设置，环境只留启动契约和注入的密钥；盘点、移走/删除清单、文件格式、首启与旧 `ai.json` 迁移、e2e 与脚本改动 | 已实施（2026-12-10）；不兼容旧 `DC_*` 设置变量 |
| [tingly-box-integration.md](./tingly-box-integration.md) | 将来在 Tingly Box 里接入编辑器 | 方案，未实施；TB 仓库未改 |
| [release.md](./release.md) | 发版：tag 触发测试、打包，发 GitHub release 和 npm 包 `@tingly-dev/tingly-design` 和 `tingly-design`；同一份 bundle、许可证、npm 鉴权、GitHub Pages 主页（视频由 CI 渲染） | 已实施；还没发过第一个版本 |
| [packaging-examples.md](./packaging-examples.md) | 示例项目不随发布包走：bundle 白名单、独立示例下载、启动不播种、包体前后、开发项目排除与检查；内置帮助文档另见 #664 | 已实施（2026-12-10）；需求 #662 |
| [bundle-size.md](./bundle-size.md) | 发布包体积：四块产物各自的来源，独立页面复用 SDK 的那一份编辑器构建，纯模块包声明 `sideEffects: false`、字体只留 woff2、CLI 与 SDK 压缩、同大版本依赖去重；依赖版本取舍（marked / DOMPurify 跟随 x-markdown，mermaid 停在 11.4），前后数字和还开着的（文案按语言懒加载、SDK 的 KaTeX 样式） | 已实施；后两项是方案 |
| [package-split.md](./package-split.md) | 拆包发布要不要拆、怎么拆：发布物与消费方现状、拆包动因逐条评估、A 不拆（子路径分级 + 插件单元 + 补 Go 接口）/ B 拆成 2 包 / C 3 包以上，推荐 A，值得再拆的条件、workspace 包结构盘点和待定问题（插件改由宿主装配、Go 先补 check 与 MCP、`react/portal` 转稳定、Go 版本校验） | 讨论中，未决定；现行仍只发主包 |
| [bundle-size-options.md](./bundle-size-options.md) | 发布包还能再省什么：最新实测构成（tgz 13.05 MB，音色库占 61%）、依赖重复核查（`@tingly/*` 没带进重复依赖），按收益 ÷ 风险排的候选（音色库默认不打进包、文案懒加载、mermaid 图种、服务端文案）和作废的一项 | 讨论中；① 已实施 |
| [optional-features.md](./optional-features.md) | 重而可选的功能要不要做成插件：各功能的实测体积与边界判断（前端已全是懒加载块，只有音色库值得隔离）；仍只发布一个主包，音色库放进私有包 `packages/score-bank`、构建参数 `--with-score-bank` 才打进产物；Node 的查找顺序（`tools.scoreBank`、产物 `assets/`、源码树）、Go 由宿主经 `Options.ScoreBank` 提供；缺失时怎么降级；分发方式比较、要不要再提供下载的评估、对 TB 的影响 | 已决定；试点已实施 |

Tingly Box 那边相关的说明：[theme.md](https://github.com/tingly-dev/tingly-box/blob/main/.design/theme.md)（TB 主题调色板的取舍；本仓库的主题与 UI 原语由 `scripts/sync-tingly-box.mjs` 从 TB 的 `@tingly/ui` 同步）、[gui-host-bridge.md](https://github.com/tingly-dev/tingly-box/blob/main/.design/gui-host-bridge.md)（宿主桥接）。

`docs/` 里也有设计性质的内容，不在这里重复：[architecture](../docs/zh/architecture.md)（格式、回写引擎、Claude Code、协作、沙箱）、[theming](../docs/zh/theming.md)（主题 token 和预设）、[embedding](../docs/zh/embedding.md)（嵌入约定 protocol 2）。
