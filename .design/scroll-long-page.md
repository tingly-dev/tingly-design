# 滚动叙事长页：一张没有分页的连续长画面

状态：**P1–P4 已实施**（用户选了“复用 motion”并一口气做到 P4；§10 是现行实现，§1–§9 是方案与比较，保留）。（需求 [#1027](https://github.com/tingly-dev/tingly-design/issues/1027)；基线 `origin/main`，2026-12-24）。方向待用户确认，**不改产品代码**。原型是开发专用项目 `projects/tingly-design-scroll-proto-motion/`，它**不是**产品能力，只用来验证推荐路线的可行性与踩坑。

相关：[single-page-html.md](./single-page-html.md)（Slides 的“长图视图”，#1000，与本文的区别见 §1）、[motion-stack.md](./motion-stack.md)（§11 连续镜头、`data-camera`、`data-screen`）、[motion-enhancement-2026-12.md](./motion-enhancement-2026-12.md)（`data-depth`、平面 3D、配方）。

## 1. 要什么，与 Slides 长图视图的区别

用户的话：本质上是**一张长图**，没有分页；有些动效在上面；观众不断向下滚动来展示内容，像做了一个网页，靠划网页来讲内容。最大特点是**没有分页的概念，只是足够长、有结构**。

| | Slides 长图视图（#1013、#1025） | 本需求 |
|---|---|---|
| 本体 | N 页，每页一个固定画布，导出时首尾相接 | **一张**长画板，从头就是一个整体 |
| 结构 | 页就是结构，页边界仍在（只是背景相接） | 章节是**标记**（锚点、导航、进度），不切分画面；一个元素可以跨章节 |
| 动效的时钟 | “页进入视口”触发该页动画 | **滚动位置**就是时钟：进场、位移、缩放、钉住、视差、数字滚动都由它驱动，可往回滚 |
| 视觉语言 | 幻灯片（排版者说了算，整体缩放） | 落地页 / 产品页（Apple、scrollytelling） |
| 同一份 | 与分页放映共用数据 | 独立的作品形态 |

二者互补：已合并的是“把 PPT 当长图读”；本文是“直接做长图”。以后可做 deck → 长页的一次性转换（类似 `deck-to-motion.md`），本轮不展开。

## 2. 调研：滚动叙事长页的做法（来自已有知识，未逐项联网复核；兼容性数字会过期）

| 来源 | 做法 | 对我们有用的概念 |
|---|---|---|
| Apple 产品页 | 一个很高的页面，主画面 `position: sticky` 钉在视口，滚动距离换成“时间”：图像序列逐帧换（canvas / 视频 scrub）、文字淡入淡出、元素缩放位移；章节靠锚点和顶部子导航 | **钉住 + 滚动即时间**；章节导航；长度是“排版者”决定的时间长度 |
| Scrollama | 用 `IntersectionObserver` 把页面分成 step，给 enter / exit / progress 回调；本身不做动画 | 两种触发：**到了就播**（trigger）与**随进度擦洗**（scrub）；step 是结构而不是页 |
| GSAP ScrollTrigger | `trigger` / `start` / `end` 定一个滚动区间；`scrub` 把时间线与滚动绑定；`pin` 在区间内钉住；`snap`；`anticipatePin` 防止钉住时跳一下 | **滚动区间 = 时间区间**；pin 是区间内抵消滚动；时间线可往回播 |
| CSS 滚动驱动动画 | `animation-timeline: scroll()` / `view()` 与 `animation-range`，由浏览器合成线程驱动，免 JS | 理想的输出目标；Firefox 默认未支持（以 [single-page-html.md](./single-page-html.md) §9.1 的调研为准），必须有 JS 降级；不能表达 pin 之外的状态逻辑 |
| Framer / Webflow | 可视化“滚动联动”：进入视口时触发、**滚动过程中**（scrubbed）按区间改位置/缩放/透明度；sticky 区段、视差图层、滚动进度条；断点（桌面/平板/手机）各有一份样式 | 人怎么控制：给元素选“**什么时候**（区间）**怎么变**（属性与曲线）”；**断点变体**解决移动端 |
| 平滑滚动库（Lenis 等） | 给滚轮输入加惯性，让 scrub 更顺 | 可选增强，不是模型的一部分 |

### 归纳：一张滚动长页需要的元素

1. **连续长画布**：宽度固定为设计宽，高度任意；按视口宽度等比缩放（与 Slides 长图同一选择：排版者说了算）。
2. **结构而不分页**：命名的章节/节拍（锚点、进度、导航点），元素可跨章节。
3. **进场/位移/缩放**：触发式（到了就播）与擦洗式（随位置走）两类。
4. **pin（sticky）**：一个元素或一组元素在某个滚动区间内钉在屏幕上，区间内的其他元素变化。
5. **视差**：每层的滚动速率系数（深度）。
6. **scrub**：属性由滚动位置的纯函数决定，来回滚动画面一致。
7. **数字滚动、文字揭示、图片序列**：特例，都是“某个值随位置变化”。
8. **锚点导航与进度**：`#features` 直达；顶部进度条。
9. **移动端**：同一份内容在窄屏需要另一份排版（断点变体），不是缩小。
10. **降级**：`prefers-reduced-motion` 显示终态；无脚本可读；无 CSS scroll-timeline 时走 JS。
11. **导出**：单文件 HTML（主）；按固定速度滚动的视频（让人把它放进别处）；静态长图（有边界，见 §5）。

## 3. 我们已经有的，几乎就是这套词汇

读代码得到的结论（不是猜）：Motion 已有的词汇与滚动叙事的概念几乎一一对应，缺的是**时钟的来源**和**一个宿主**。

| 滚动叙事要的 | Motion 已有 | 缺什么 |
|---|---|---|
| 擦洗 scrub | 画面是时间的纯函数（`motionSample.ts`、`sampleScene`，Chrome 一致性测试守着），可任意 seek、可倒放 | 把 `t` 换成滚动位置 |
| 进场/位移/缩放 | `data-in`、`data-keys`（x y scale rotate opacity blur clip…）、弹簧、stagger、split | — |
| 视差 | `data-depth`（0 钉在屏幕 … 1 随世界），平面 3D `data-persp` | 视差锚点（见 §7 踩坑） |
| pin | `data-screen`（不随镜头）≈ 永久 pin | **区间 pin**（只在一段区间内钉住） |
| 章节 | `data-beats` 命名节拍（可拖、可被 `@turn` 引用） | 导航、锚点、进度条 |
| “比画框大的世界” | `data-camera`：版面可比帧大，镜头在上面摇移；host 用章节背景色铺满 | 滚动窗口 = 一个只向下摇的镜头 |
| 数字滚动 | `count` 预设 | — |
| 断点变体 | motion 的每格式覆盖 `data-<format>`（竖屏与横屏各一份） | 以屏宽自动选格式 |
| 导出视频 | 逐帧精确渲染（Chrome + ffmpeg），MP4/GIF/WebM | 镜头按固定速度向下摇——**恰好就是 `data-camera`** |
| 配方 | `applyRecipe`（`motionRecipe.ts`）：多元素“一句话” | 长页专用配方 |
| Agent 工具 | `motion_outline / sample / edit`、skill | 长页词汇与配方进 skill |

原型验证了这一点：`tingly-design-scroll-proto-motion` 是一个**合法的 motion 项目**（`tingly-design check` 无错误，1440×7200 的尺寸被接受），场景里写的就是 `data-in` / `data-keys` / `data-depth`；运行时只是把 `time = scrollY / 200`。

## 4. 方案比较

评价维度：价值、Agent 可写性、人可控性、数据模型/导出/后端影响（核心逻辑一份、后端只做 I/O、Viewer 与 Editor 同一实现）、工作量。

### a. 新 kind（scroll / longpage）

- 价值：概念最干净，名字贴切，创建对话框里一眼能找到。
- Agent：要重学一套新 skill；但可以把词汇设计成 motion 的子集。
- 人：从零做时间轴/曲线/关键帧编辑器，或复制 motion 的。
- 影响：要过 `project-kinds.md` 的整张矩阵（launcher、导出、检查、版本、搜索、评审、CLI/MCP、Go 后端、skill、e2e…）；采样器、规划器、矢量导出又有第二份或被迫抽象。违背 CLAUDE.md “一个词一个意思”“不为一种用法增加模式”。
- 工作量：最大。**不推荐。**

### b. 复用 motion：时钟换成滚动位置（推荐）

画面是一张超长画板（场景尺寸 = 设计宽 × 总高，视口 = 设计宽 × 视口高），驱动源由 `time` 换成 `scroll`，其余词汇不动。

- 价值：用户要的“长图 + 动效”与 motion 的一个镜头同构；平面 3D、视差、配方、弹簧都白拿。**导出滚动视频几乎免费**：镜头以固定速度向下摇，走现成的逐帧渲染。
- Agent：skill 已有 motion 词汇；只需新增一小节（长页怎么分章节、怎么 pin、速度怎么选）和几个配方（`hero`、`pinned-steps`、`stat-row`、`parallax-stack`、`cta`）。一句话生成 = 选配方 + 填内容。
- 人：时间轴照常（轴上的单位是“滚动位置”，可显示为像素或屏数）；节拍标记就是章节，可拖；舞台上多一个“视口窗口”，拖动即 scrub。
- 数据模型：`motion.json` 某个格式带 `scroll: { viewport: [1440, 900], pps: 200 }`（`pps` = 每秒时间对应多少滚动像素；缺省即普通视频）。场景文件不变。新增词汇只有两个：`data-pin="<from> <to>"`（区间 pin，`@beat` 引用照常可用）和章节导航（用 `data-beats`，不新增语法）。
- 导出：单文件 HTML（core 里一个纯函数生成播放器，像 `deckPlayer.ts`，内嵌同一份采样器，保证与编辑器、视频一致）；MP4/GIF = 现成渲染 + 向下摇镜头；静态长图见 §5；Lottie/SVG 不适用（同 `$time` 画板，检查器说明）。
- 后端：规划/采样/播放器生成都在 core（Go 经 Goja 同一份）；服务端只多一个导出入口与文件 I/O。Viewer 与 Editor 同一实现。
- 工作量：中。风险集中在“触发式 vs 擦洗式”两种时钟的语义（§7）和编辑器里一个很高的舞台。

### c. 复用 canvas 超长画板 + 滚动触发属性

- 价值：画板与尺寸预设现成，手工排版体验最好；给元素加 `data-scroll-*` 属性。
- Agent：画板的 `{{}}` 模板与 `<sc-for>` 适合数据驱动版面，但动画词汇需要在 canvas 里**重新造**一套（canvas 没有时间轴、没有曲线编辑、没有采样器），等于另做 motion。
- 人：没有时间轴，区间怎么拖？
- 工作量：中到大，且与 motion 重复。**不推荐**；但 canvas 的画板可以作为长页的静态版面来源（导入画板进场景，已有 `import-from-project`）。

### d. 复用 doc 长文 + 滚动动效

- 价值：Doc 的版面是**随宽度重排的文字流**，适合“文章式 scrollytelling”，响应式免费。
- 问题：doc 是 Markdown，画面语义（精确定位、钉住、视差、大图层）放不进去；动效要新造。
- **不推荐作为主路线**；仅作为日后“文章式”形态的参考（看板的 visual short 更近）。

### 对比

| | a 新 kind | **b 复用 motion** | c canvas | d doc |
|---|---|---|---|---|
| 贴合“长图 + 动效” | 高 | **高** | 中 | 低 |
| Agent 一句话 | 新 skill | **现有 skill + 配方** | 新词汇 | 弱 |
| 人可控（区间/曲线） | 需新造 | **时间轴/曲线/节拍现成** | 无 | 无 |
| 视频导出 | 新写 | **近乎免费（镜头）** | 新写 | 新写 |
| 跨类型矩阵代价 | 全部 | **增量** | 增量 | 增量 |
| 核心逻辑一份 | 两份风险 | **一份** | 两份风险 | 两份风险 |
| 工作量 | 大 | **中** | 中到大 | 大 |

**推荐 b。** 与协调者倾向一致；读代码后的理由是 §3：词汇已有，缺的只是时钟来源与宿主。

## 5. 推荐方案的细节

### 5.1 数据模型

- 作品仍是 motion 项目；有 `scroll` 的格式就是“长页格式”。**一个格式一个场景**（长页不是多场景拼接；多场景会引入硬切，违背“连续”）。后续如要多段，用章节（节拍），不是场景。
- 时钟：`t = scrollY / pps`（设计像素）。因此所有已有时间（`@2s`、`@turn`、`#id.end`）在长页里就是“滚动到 2s×pps 处”，可读性靠编辑器把单位显示成像素/屏数。
- 结构：`data-beats="hero 0, features 5.5s, numbers 17s, depth 23s, start 31s"` 就是章节；导航点、锚点 `#features`、进度条都从它读。元素可以跨章节，章节只是名字。
- pin：`data-pin="@features @numbers"`——该元素在区间内抵消滚动（钉在屏幕上），区间前后随世界；与 `data-screen`（整段钉住）、`data-depth`（速率）并列，核心里一个纯函数给出 y 偏移。
- 触发式与擦洗式：默认**擦洗**（随位置走，可倒放）；要“到了就播一遍”的元素加 `data-play="once"`（进入视口时按自己的时钟播放，之后保持）。视频导出里两者没有区别（时钟均为 t）。
- 移动端：motion 的格式覆盖机制：再加一个窄格式（如 390×…），每个元素用 `data-<format>` 覆盖位置/字号。播放器按视口宽度选格式（≤ 700px 用窄格式，缺省则退回等比缩放并提示）。

### 5.2 编辑器里怎么编辑超长画面和滚动区间

不新增模式、不新增选择器（ux-principles §2）。

- **舞台**：把画面当作一个很高的世界，舞台显示“视口窗口”所在的一屏，窗口位置 = 播放头；竖向滚动舞台 = 拖动播放头；左侧小地图（mini-map）显示整条长页和章节色块。可以直接在世界上选元素、拖位置，和现在一样写回。
- **时间轴**：沿用，单位显示为“屏”或像素；元素条的起止 = 滚动区间；拖条改区间；节拍标记 = 章节，可拖、可改名；pin 区间是条上的一段斜纹。
- **预览**：同一个播放头可切换“逐帧播放（自动滚动）”与“手动滚动”，后者即真实观众体验。
- **属性面板**：元素的“什么时候”（区间 / 章节引用）、“怎么变”（预设/关键帧/曲线）、“钉住”（开关 + 区间）、“视差”（深度滑块）；一处写回。

### 5.3 Agent 一句话怎么生成

`motion_edit applyRecipe` 现成；新增配方（文本模板，展开成 `data-*`，沿用 [motion-enhancement](./motion-enhancement-2026-12.md) §3 的约束）：`hero`、`pinned-steps`（左侧标题钉住 + 右侧 N 张卡依次交替）、`stat-row`（数字滚动）、`parallax-stack`、`cta`。skill 新增“滚动长页”一节：设计宽 1440、章节写在 `data-beats`、每章留多少滚动距离（约 1–1.5 屏进场，pinned 区间每步约 0.6 屏）、每章必须有结尾“停顿”（滚动里的 hold）、移动格式要同时写。`motion_outline` 增加章节与区间的描述，`check` 增加长页检查（内容被钉住区间盖住、元素永不进入视口、章节间距过大/过小、`data-play` 与擦洗混用的提醒）。

### 5.4 导出

| 出口 | 做法 | 边界 |
|---|---|---|
| **单文件 HTML**（主） | core 纯函数生成：设计宽等比缩放，滚动 → t → 采样器 → 写样式；章节导航、进度条、锚点、`reduced-motion` 终态；字体与图片内联（同 deck 导出） | 采样器要随文件一起带（体积与“一份实现”要权衡，见 §7）；无 JS 时显示终态静态版 |
| **滚动 MP4 / GIF / WebM** | 现成逐帧渲染；镜头以 `pps` 对应的速度（或指定 `--speed`）向下摇；可选在章节处停顿 N 秒 | 视频没有“用户控制速度”，这是出口的本质差异；`data-play="once"` 在这里按时间轴走 |
| **静态长图 PNG** | 采样到“终态”（所有进场已完成），pin 元素放在**区间起点**位置，一次截全高 | 擦洗中间态、pin 的时序都被压平；视差层位置取 home 位；这是“海报式”长图，不是任一时刻的画面；需在导出菜单里直说 |
| Lottie / SVG | 不适用 | 同 `$time` 画板 |
| PDF | 长页一页（或按视口高度分页，可选）| 次要 |

### 5.5 与 Slides 长图视图、Doc、Canvas 的关系

- Slides 长图视图保留：它服务“已经是 PPT、想发链接”的人；本文服务“一开始就做长页”的人。
- Canvas 画板可导入场景作为静态层（已有机制）；Doc 不参与。
- Review（批注）、版本历史、Search、命令面板按 motion 现有支持自动获得；Go 后端经 Goja 同一份规划/采样/播放器生成，不复制逻辑。

## 6. 原型：做了什么

文件（开发专用，不进产品，不改任何产品代码）：

- `projects/tingly-design-scroll-proto-motion/motion.json`、`scenes/page.html`：一个 1440×7200 的场景，只用 motion 的词汇（`data-in`、`data-keys`、`data-depth`）加原型里的三个临时词（`data-pin`、`data-count`、`data-chapter`）；五章：Hero、Features（左标题钉住，三张卡随滚动依次交替，进度条）、Numbers（数字随到达滚动）、Depth（视差 + 旋转缩放的大卡）、Start（CTA）。
- `proto/build.mjs`：写出 `scenes/page.html` 和单文件 `out/long-page.html`（运行时约 80 行：滚动 → 时间 → 设计宽等比缩放 → 写 `transform`/`opacity`，章节导航点、进度条、`#章节` 锚点、`prefers-reduced-motion` 终态）。
- `proto/record.py`：Playwright 逐帧滚动截图，ffmpeg 合成 MP4（固定速度）。
- 产物（浅色）：`scroll-long-page.html`、`scroll-page.mp4`、`scroll-{hero,features,features2,numbers,depth,cta}.png`，在 `library/outputs/td/`。

原型证明了什么：

1. motion 的词汇可以不改地用“滚动即时间”来驱动，擦洗与倒滚一致（时钟是纯函数）。
2. pin 的实现就是“区间内抵消滚动”：`dy = -sy + clamp(sy - a, 0, b - a)`。
3. 滚动视频就是一条向下摇的镜头：同一份运行时，截图逐帧即得。
4. `tingly-design check` 对这个场景只给出 `margin` 子集错误（已改成 `margin:0px` 与 padding）与若干“文字直接放在 div 里”的警告：现有检查器已经懂这类内容。

原型**没有**证明、也没有做：编辑器里的任何编辑、采样器的复用（原型的运行时是 80 行的手写版，只含 fade/rise/pop/zoom 与 key 轨）、移动端格式、静态长图、Lottie、与 `data-play="once"` 的“触发式”（只用了 `data-auto` 表示 hero 首屏按挂载后的时钟播放）。

### 踩到的坑（写进设计，免得产品里再踩）

- **首屏需要“到达即播”**：滚动位置为 0 时 `t = 0`，所有写在 `@0.4s` 的进场还没开始，打开页面是一片空白。首屏必须按**挂载后的墙钟**播放（原型的 `data-auto`；产品里即 §5.1 的 `data-play="once"` 的一种），否则用户第一眼什么都看不到。
- **视差不能从 0 起算**：`dy = -sy × depth` 会让远处的层在第 5000 px 时早已离开屏幕。必须有**锚点**：层在它自己的“家”位置（元素 top 对应的滚动位置）时才与世界对齐：`dy = -a - (sy - a) × depth`。`data-depth` 的写法没变，但长页要有锚点这条规则。
- **视差层要淡出**：深度小于 1 的层会随滚动漂进后面的章节，要么给它所在章节一个裁剪，要么用关键帧淡出；产品里章节应能声明“裁剪”，免得每层写一遍。
- **pin 会盖住内容**：钉住的标题/卡片与区间内其他元素的层叠要由检查器提醒。
- **章节背景**：整页一个背景色不够；深色章节（Numbers）是一个章节大小的背景块。这与 `data-camera` 的“host 用章节背景色铺满”类似，长页要不要有“章节背景”概念是开放项。

## 7. 开放项与风险

1. **采样器进单文件 HTML 的体积**：`motionSample.ts` + 规划器是否整份带进去，还是编译成每元素的关键帧表（更小、更快）？推荐后者：导出时由 core 烘焙一张“属性 vs 位置”的表，播放器只做插值；但“预览 = 导出”的一致性测试要覆盖它。
2. **触发式 vs 擦洗式的默认值**：推荐擦洗为默认，`data-play="once"` 显式声明触发；但“文字逐字出现”这类是否永远用触发更自然，需要在真实长页上试。
3. **滚动速度与 `pps`**：同一份内容在不同视口高度下，每屏对应的时间不同；推荐 `pps` 以设计像素计，与视口高度无关，镜头摇移速度由导出选项给。
4. **移动端**：窄格式是“一份新排版”，不是缩小；Agent 要同时写两种排版。检查器应报告“窄屏没有对应排版”。
5. **性能**：一个很长的页上几百个元素，每帧写样式；需要视口外裁剪（原型已做可见性裁剪）与 `will-change` 策略；WebGL embed（`data-fx`）超过上下文数的问题（#1013 的 §10.2）在长页里更突出。
6. **无障碍**：`prefers-reduced-motion` 终态；键盘滚动与章节导航；读屏顺序 = 源码顺序，Agent 要按阅读顺序写。
7. **CSS 滚动驱动动画作为输出**：简单的 `rise`/`fade` 可以导出成 `animation-timeline: view()`（免 JS，主线程不卡），复杂的走 JS；是优化，不是第一期。
8. **长度的上限**：总高/元素数的警告阈值，类 `TASTE`。

## 8. 分期

| 期 | 内容 | 验收 |
|---|---|---|
| P0（本文） | 需求、调研、方案、原型 | 用户确认方向 |
| P1 核心 | `motion.json` 的 `scroll` 格式字段；`data-pin`、`data-play` 的解析/规划/采样（纯函数，单测，Chrome 一致性）；节拍 → 章节；检查；`motion_outline/edit` 的新 op | `pnpm test`；与现有视频导出一致 |
| P2 导出 | 单文件 HTML 播放器（core 纯函数）、滚动视频（镜头向下摇）、静态长图；CLI/MCP `export --as html` 对长页格式生效 | e2e：打开文件滚动，帧与视频一致 |
| P3 编辑器 | 舞台：视口窗口 + 小地图 + 手动滚动预览；时间轴单位；节拍即章节；面板：区间/钉住/视差 | e2e + 截图 |
| P4 Agent | skill 一节、配方（hero / pinned-steps / stat-row / parallax-stack / cta）、`check` 的长页规则、评测（`pnpm eval` 加一个任务） | 一句话得到可滚动的长页 |
| P5 | 移动端格式自动选择、CSS 滚动驱动输出、deck → 长页转换 | 视反馈 |

跨类型矩阵：P1 随 motion 自动继承 Review、版本历史、搜索、命令面板；多选、图层树随 motion 的现状。矩阵需要新增“滚动长页”一行并按 `e2e/coverage.json` 标注覆盖。Go：规划与采样在 core 的 Goja 里已共用，播放器生成同样；后端只增加导出入口。

## 9. 要用户决定的问题

1. 推荐 b（motion 的滚动格式）。是否同意**不新增 kind**，在创建对话框里以“Motion → 滚动长页”的起点呈现（缺省格式带 `scroll`，起步模板是一个长页）？
2. 默认出口：**单文件 HTML** 为主，视频与静态长图为次；是否同意？静态长图是“海报式终态”而不是任一时刻的画面，可接受吗？
3. 移动端：做“窄格式一份新排版”（Agent 与人都要多写一份），还是先只做等比缩放 + 提示？
4. 触发式默认：擦洗为默认还是“到了就播”为默认？
5. 优先级：现在进入 P1，还是先放着看原型？

## 10. 现行实现（P1：核心词汇）

与 §5.1 的差别：**滚动规格写在场景里，不在 `motion.json`**。`<section data-scroll="7200px 900px 200">` = 版面总高、画框高、每秒滚多少 px。理由：采样器、运行时、检查器、矢量导出、编辑器的每一个 `planScene` 调用点都只拿到场景元素，不拿格式；写在场景里它们自动看到，不必给八个调用点加参数。画框（视口）仍是格式的尺寸（如 1440×900），版面在画框之外伸出去，和 `data-camera` 一样由宿主裁切并用 section 的底色铺满。窄屏用已有的每格式覆盖（`data-narrow-scroll`、各元素的 `data-narrow-*`），不另造机制。

- `packages/core/src/motionScroll.ts`（纯函数）：`parseScroll`、`scrollAt`（时间 → 滚动位置，两端保持）、`scrollDurationMs`、`parsePin`、`anchorMs`、`viewSection`。
- `planScene`：有 `data-scroll` 时在 section 上放**一个**线性的 translate 计划（相机即滚动）；`data-camera` 与它互斥（报错）；`data-duration` 与滚动长度不符时给警告并说出该写的值。结果里带 `plan.scroll`。
- `data-pin="@features @numbers-lead"`：子元素在这段滚动内钉在屏幕上，前后随页面走；值里可写 `@节拍`，由 `resolveRefs` 先换成毫秒。它是一个 `screen` 计划加 `pin`。
- `data-depth` 在滚动场景里自带**锚点**（`anchor`）：层在滚动把它的顶部带到画框中央时与页面对齐（原型踩到的坑：从 0 起算会让远层早就离开屏幕）。锚点由元素 `style` 里的 `top` 算出。
- 复用，不另写运行时：`sampleScene` 与 `sandbox/src/sceneAnim.ts` 在算屏幕元素的反变换前，先用 `viewSection` 把 section 换成“钉住/锚定后的 section”，其余全是现成的 `screenCounter`。`packages/sandbox/test/scrollAgreement.test.ts` 在 Chrome 里把它和采样器逐值对齐（世界随滚动走、钉住的元素在区间内不动、固定元素不动、视差半速）。
- 章节就是 `data-beats`；`motion_outline` 的场景里带 `scroll`（世界高、画框高、pps、滚动长度）与每个元素的 `pin`。
- 编辑：`motion_edit` 的 `setScroll {world|null, view?, pps?}`（同时把场景时长设成滚动长度）、`setPin {target, from, to}`。
- 检查：Lottie/SVG 导出的 `camera` 警告同样对 `data-scroll` 生效（矢量导出不适用）。
- 参考项目 `projects/tingly-design-scroll-motion`：同一张五章长页（Hero / Features / Numbers / Depth / Start），`build.mjs` 写出 `scenes/page.html`，`tingly-design check` 无问题。

首屏“到达即播”（§6 的坑）目前的处理是：首屏元素不写入场，只写淡出；播放器里的 `data-play` 另议。

## 11. 现行实现（P2：导出）

- **单文件 HTML**：`export --as html` 对滚动长页走 `scrollPlayer`（`apps/server/src/render.ts`），页面由 core 的纯函数 `scrollPlayerPage`（`packages/core/src/scrollPlayer.ts`）生成。运行时就是现成的 `dcMotion.mount`：页面高度 = 画框高 + 滚动长度（按窗口宽度的缩放），每次滚动 `stage.seek(滚动比例 × 时长)`，所以采样器、字体、嵌入、视频与编辑器是同一份画面，没有第二份运行时。窗口宽度选最接近的格式（手机 = `narrow`），章节（`data-beats`）是右侧的点导航和 `#章节` 锚点，顶部进度条，减少动效时章节跳转不平滑；不依赖 CSS 滚动驱动动画，所以 Firefox 与 Safari 同一路径（降级问题不存在，代价是主线程每帧 seek 一次）。本地字体文件、Google 字体（能联网时取回样式表与字体文件）都内联进文件，取不到才保留在线链接。无脚本时显示一句说明。
- **窄屏格式**：同一个场景里每格式的覆盖（`data-narrow` 样式、`data-scroll-narrow`、`data-duration-narrow`；`FORMAT_TIMING` 新增 `scroll`、`pin`）。设计上纵向节奏与所有时间保持不变，只重排横向与字号，因此入场、关键帧、钉住都不用改；参考页 `tingly-design-scroll-motion` 的 `narrow`（390×844）就是这样写的。
- **滚动视频**：不需要新代码。画框是格式的尺寸，场景的时间就是滚动，现成的逐帧渲染（`renderMotion`）按 `pps` 的速度向下摇；`--speed` 改节奏。
- **静态长图**：`export --as long`（新的格式名，不占用 `png` 的“封面”含义）→ `renderLongPicture`：把格式尺寸换成整张版面的高度，去掉 `data-scroll` / `data-pin` / `data-depth`（`posterHtml`），每个元素用 core 的 `posterTimes` 选的时刻画出（所有入场已落地；该元素完全可见的最晚时刻，在它离开之前），由 `MotionStage.poster` 一次摆好后整张截图。规则的后果：轮流出现的钉住内容会叠在同一位置（源码里排最后的在最上面）；视差层在自己的版面位置。上限 16000 px。
- Lottie / SVG：检查器的 `camera` 警告覆盖 `data-scroll`（P1）。
- 验证：`e2e/scroll.py`（钉住不动、前后随页面走、`#章节` 落点、手机宽度无横向滚动、长图 1440×7200、视频时长）；Chrome 与采样器的逐值一致性是 `scrollAgreement.test.ts`。
- 限制：在没有 Firefox 的机器上没有实际跑过 Firefox；播放器只用 `scroll` 事件、`requestAnimationFrame` 与 Web Animations，没有 Firefox 缺的 API，但这是推断。

## 12. 现行实现（P3：编辑器）

不新增模式、不新增选择器：滚动长页在运动编辑器里仍是同一个舞台、同一条时间轴。

- **视口窗口**就是舞台本身：画框是格式尺寸，播放头决定它在长页上的位置，所以舞台画的就是“滚到这里”的样子（pin、视差、关键帧都已生效）。
- **页面地图**（`ScrollMap.tsx`）：舞台右侧的细轨，整张版面等比缩小，章节（`data-beats`）是色带，播放头所在的窗口是一个框，轨下一行字写“N px，第 x / y 屏”；按住或拖动轨会把舞台滚到那里（一次 seek，与时间轴同一个播放头），方向键上下滚动（Shift 一屏）。只在有 `data-scroll` 的场景出现。
- **时间轴上的单位**：章节标记（`BeatMarkers`）的提示与无障碍名称在时间之外写滚动像素（“turn 2.4 s · 480 px”）；这样“节拍即章节”不需要新的标记类型，章节的拖动仍是 `moveBeat`。
- **面板**：场景面板多一行“滚动”（`data-scroll`，写“7200px 900px 200”；同一步里写入对应的 `data-duration`；不合法则提示并不写入）；元素面板在滚动场景的 section 子元素上多一行“钉住”（`data-pin`，时间或 `@节拍`）。视差用现有的 `data-depth`。
- 验证：`e2e/scroll_editor.py`（地图、色带、按压滚动、窗口框、舞台画滚动后的版面、章节标记、滚动行与场景时长、普通作品无地图；中英文）。元素面板的“钉住”行没有被 e2e 覆盖。
- 开放：地图上画元素的缩略图（现在只有章节色带）、在地图上拖拽 pin 区间、触屏拖动。

## 13. 现行实现（P4：Agent）

- **五个配方**（`motionRecipe.ts`，沿用 `applyRecipe`，展开成普通属性）：`hero`（首屏随滚动分层淡出，首屏不写入场）、`pinned-steps`（`stage` 钉住，`steps` 在同一位置按每步一段滚动交替；展开成每个元素的 `data-pin` 加透明度/位移关键帧）、`stat-row`（数字依次计数，即 `staggerOps` 用 `count`）、`parallax-stack`（`data-depth` 从远到近，`until` 让它们在进入下一章前淡出）、`cta`（标题升起，按钮弹出）。时间是场景时间，即滚动像素 ÷ pps。`parallax-layers`（带镜头推进）仍是视频用的，与 `data-scroll` 互斥。
- **skill 的“A scrolled long page”一节**（`.claude/skills/motion/SKILL.md`，Go 的副本由 `go/script/agent.mjs` 生成）：格式（视口尺寸的 `wide` + `narrow`）、`data-scroll` 的三个值与 `data-duration` 的关系、章节写成节拍、时间即滚动、首屏不写 `@0s`、钉住、视差的锚点与淡出、手机版只改横向与字号、节奏（每章 1–1.5 屏，章间留白）、导出；`MOTION_SYSTEM` 里有一句指向它。MCP 的 `applyRecipe` 描述列出新配方。
- **一句话生成**：在一个空的 motion 项目里，只给 Claude Code 一句话（“做一个长网页形式的产品介绍……五个章节……手机版排版”），它读了 skill，写出 `motion.json`（`wide` 1440×900 与 `narrow` 390×844）和一个 `page` 场景（五章、钉住、视差、数字、`hero` 配方、手机版覆盖），`tingly-design check` 无问题；随后导出的 HTML、滚动 MP4、长图都是这一份文件。这次它用了 `hero` 配方，其余手写；窄屏排版它自己说没有验证，实际有钉住标题盖住卡片的问题——手机版的检查（`narrow` 里元素互相覆盖）是下一步该补的检查，不在本期。
- 开放：长页专用检查（章节间距、钉住区间盖住内容、窄格式缺排版）；手写 `data-pin` 时的预览；首屏“到达即播”（`data-play`）；采样器进 HTML 的体积（现在整份运行时随文件走，一个页面约 320 KB）；Firefox 实机测试。

## 14. 现行实现（后续：检查与 `data-play`）

- **长页检查**（`motionScrollCheck.ts`，`tingly-design check` 与场景面板的“检查”）：不开浏览器，从元素自己的 `left/top/width/height`（无高度的文字按字号与字数估高）排出版面，再用 `sampleScene` 每隔一小段取一帧，所以钉住的标题、视差层在每个滚动位置上的真实位置都算进去。按格式报告：文字盖住文字（写出时间与滚动位置，一方被钉住时说明）、元素超出画框边缘（桌面位置留在窄屏格式里，并给出要写的覆盖）、一段没有任何内容的滚动、章节过长（>3 屏）或过短（<0.5 屏）。都是警告。它在 `checkScene` 旁边而不是里面（避免 `motion.ts` 与采样器互相引用）。skill 要求生成后跑检查，再用 `export --as long --format narrow` 看手机版的长图。
- **`data-play="once"`**（子元素，需要 `data-in` 或 `data-keys`）：只在 HTML 播放器里生效：元素从“到达”那一刻起按自己的时钟播放一次，而不是被滚动擦洗。到达 = 元素的 `top` 进入画框下部 85%（首屏元素在页面打开时就到达）；它的时间是 `min(写下的开始, 到达时的场景时间) + 经过的真实时间`，所以写下的相对间隔（`@0.4s`、`@1.1s`）原样保留。视频、长图和编辑器仍按时间轴（同一份文件，没有第二种语义）。实现：`MotionStage.seek(ms, { at })` 给元素单独的时间（`SceneAnim.setTime(t, rest, at)`），`planScene` 给出 `play` 列表，播放器每帧用它；`motion_edit` 的 `setPlay`；检查器对“没有可播放内容”、非 `once` 的值、非滚动场景给出错误或警告。减少动效时不使用。
