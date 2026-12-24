# 单页 HTML 演示兼容：Slides 与“一个 .html 当 PPT”

状态：**已定方向，P1 实施中**。需求在 issue #1000。用户的决定：只做 P1（出口强化 + 单页长图），**不做**嵌入源码再导回（原 P2）和导入（原 P3）；真正要解决的是“把 HTML 当一个动态长图来播放”（§9）。§1–§8 是最初的盘点与比较，保留作背景；§9、§10 是现行设计。

## 1. 问题

很多人把一个自包含的 `.html` 当 PPT：样式、脚本、图片都在里面，按键或滚动翻页，浏览器直接打开、发链接、放进任何静态托管。形态有 reveal.js / impress.js 单文件、Marp / Slidev 的 HTML 导出、AI 一次写出的单页演示（常带自己的 `showSlide(n)` 脚本）、长滚动的 scrollytelling 页。

Slides 的编辑体验好，但这一套用法进不来、也出不去得体面。

## 2. 现状（以 origin/main 为基线盘点）

| 方面 | 现在 | 出处 |
|---|---|---|
| 数据模型 | 项目文件夹：`deck.json`（顺序、分节、字体、`format`）+ `slides/<id>.html`（每页一个 `<section>`）+ 可选 `deck.css`；固定画布（默认 1920×1080，可选 4:3 等） | `slides-html-css.md` |
| 页内能写什么 | HTML deck：普通 HTML/CSS、CSS 动画、`class="fragment"`；没有 `<script>`；`<x-embed>` 在沙箱 iframe 里 | 同上 |
| 导出 | PDF、PPTX、PNG、**HTML**、Markdown、讲者备注；命令行 `export --as html` 走编辑器同一个菜单项 | `export-menu.md`、`exportDeck.tsx` |
| HTML 导出 | 一个自包含文件：相对图片内联、embed 成 srcdoc 沙箱框、内置效果会动；播放脚本是 `exportDeck.tsx` 里的字符串：键盘（方向键、Space、PageUp/Down、Home/End、Backspace）、点击左 1/4 退后、`#n` 记页、`data-goto` 和链接、fragment 步进 | `exportDeck.tsx` 的 `player` |
| 放映 | 编辑器自己的全屏 Present（备注、双屏讲者视图、黑屏、数字跳页、触屏滑动、减少动效）；和上面的 HTML 播放器是**两份实现** | `present.md` |
| 导入 | 启动页“导入 HTML”→**画布**（在不跑脚本的 iframe 里排版后读回；长页按顶层 section 切成多个画板；脚本、隐藏元素、滚动才出现的内容丢掉并报告）；PPTX 可导入为 Slides；`导入为幻灯片`（reveal.js 之类）在 `import-external-material.md` 里是**计划**，没做 | `import-external-material.md` §目标类型 |
| 单文件当项目 | 只有 Markdown：`tingly-design open ./x.md` 把真实文件映射成唯一的 doc 标签页，原地写回 | `standalone-markdown.md` |
| 画布能否出单文件 HTML | 画布导出的是 PNG/PDF/源码（`.dc.html`）；没有“可放映的单文件”。看板有“visual short”（章节 + 一个引擎脚本的单页，能播放），但它是看板，不是 Slides | `dashboard-visual-short.md` |
| Agent 怎么写 | 读 `slides` 技能，写 `slides/<id>.html` + `deck.css`；模型天然倾向于一次写一个 `.html`，需要主动改成多文件 | `.claude/skills/slides` |

没有核实的：导出的 HTML 里字体是否内联（`faceMarkup` 的 `src` 可能仍是相对路径）；没有一个“拿别人的 reveal.js 文件去导入”的语料和指标。

## 3. “不相容”的根因

1. **本体不同。** 他们的演示是**一个文件**；我们的是**一个文件夹**。文件夹能很好地编辑，却不能被发、被托管、被 diff 成一个东西，更不能被别人当成源码再改。
2. **出口是单向的。** HTML 导出是有损的“播放器”：发出去之后，编辑器不认识它，人想再改只能回项目；改了导出文件的人没法把改动带回来。
3. **没有入口。** 别人的单页演示进不了 Slides（只会变成画布，页和脚本丢失），所以“用 Claude 写了一个 html 演示，想在这里继续打磨”走不通。
4. **播放器偏瘦，且是第二份实现。** 没有备注、触屏滑动、总览、滚动式阅读；和编辑器内的 Present 各写一份，行为会分叉。
5. **版式范式不同（只对一部分人成立）。** 固定 1920×1080 页再整体缩放，对应的是“PPT”；滚动叙事的页面随视口重排、有粘性段和滚动联动动画，是文档式的页，不是页的序列。这一类不能靠“多一个导出”解决。
6. **Agent 的习惯与我们的格式错位。** 模型被要求“做一个单页 HTML 演示”时会直接写一个文件和自己的翻页脚本；我们要它写多个文件。

## 4. 这类模式真正看重什么

综合 reveal.js、impress.js、Slidev、Marp、Spectacle、Gamma 与各种 AI 单文件演示，用户看重的是：

- **零安装分享**：一个文件、一个链接，对方不装任何东西；
- **离线、可托管**：没有外部依赖（字体和图片内联），丢到任何静态主机或邮件附件都能放；
- **单文件**：被看作“一份东西”，可复制、可 diff、可放进仓库；
- **可直接改源码**：不满意就打开文件改；Markdown/HTML 源是可信的本体（Marp、Slidev、reveal.js 的卖点）；
- **键盘与触摸都能翻**、有讲者备注、有总览；
- **动效与响应式**：转场、渐显；窗口大小变化时仍好看；
- **AI 友好**：模型写一个文件就能交付。

Gamma 这类产品的卖点是“网页即演示”（在线链接、可滚动阅读），Slidev/Marp 是“源码即演示”；我们的差异是“AI 做、人控制，且两边互相写回”（见项目的产品定位）。所以兼容的方向不应是“变成 reveal.js”，而是**让一个 .html 能完整地成为我们作品的出口与入口**。

## 5. 方案与比较

| | 价值 | Agent 可写性 | 人可控性 | 对模型/导出/后端的影响 | 工作量 | 风险 |
|---|---|---|---|---|---|---|
| **a 出口强化**：单文件播放器升级（备注可选、触摸、总览、字体内联、响应式、可选滚动阅读）；播放逻辑抽到 core 一份，Present 与导出共用；可选把**源码块**嵌进文件（`<script type="application/json" id="td-deck">`） | 直接补上“发链接、离线、再改”；带源码时同一个文件既能放又能回到编辑器（Excalidraw 的 PNG 带场景同理） | 命令行/MCP `export --as html` 已有，Agent 不用学新东西 | 谁分享、分享什么（备注、隐藏页、源码）由人勾选 | 不改项目模型；`exportDeck.tsx` 的字符串播放器迁到 core 纯函数；Go 经 Goja 同一份规则；后端只做 I/O | 中小 | 嵌源码会泄露备注和隐藏页，必须默认关闭并说清 |
| **b 入口兼容**：把单页 HTML 演示导入为 Slides（识别 reveal.js、impress.js、Marp/Slidev 导出、“每屏一个 section/`.slide`”的 AI 页），拆成页，CSS 留在 `deck.css`（HTML deck 允许普通 CSS，不必内联化），引擎脚本丢弃并报告；可选 Claude Code 整理 | 解决“别人/AI 写的演示进不来”，是最大的缺口 | Agent 写一个 `.html` 也行：`import x.html` 即得到项目（Agent 习惯不必改） | 导入有报告，丢了什么清楚；确定性路径不依赖模型 | 新增 core 纯函数 `splitHtmlDeck`（识别 + 切页 + 备注 + 尺寸 + CSS 作用域）；需要排版测量的步骤走浏览器侧（同现有导入）；`deck.json` 可记来源；Go 只管 I/O | 大 | 引擎 CSS 与我们的 `deck.css` 冲突、`.present` 之类状态类、`100vh` 单位、嵌套纵向页；必须有语料和差异指标 |
| **c 滚动模式**：同一份数据按“页纵向堆叠、按宽度缩放、scroll-snap”阅读；只是播放/导出形态，不改数据 | 便宜地覆盖“滚着看”的人（手机、链接分享） | 无新格式 | 一个开关 | 只在播放器里；core 播放器参数 | 小（含在 a 里） | 容易被误读成 scrollytelling，其实仍是固定页的堆叠 |
| **d 以 HTML 为源**：原地打开 `talk.html`（像打开 .md 那样把真实文件映射成唯一项目，改动按源码区间写回），或新 kind | 文件即作品，Agent 与人都直接改同一个文件，diff 好看 | 最顺 | 原文件是本体，最可信 | 要求页↔源码区间映射（`copy.ts` 的 parse5 区间替换可复用）、脚本与引擎 CSS 的处理、`slides/<id>.html` 的假设全要放宽；新 kind 则要过 `project-kinds.md` 整个矩阵 | 大 | 与 Slides 重复；脚本驱动的页无法可靠地区间写回 |
| **e 组合** | a→b→(d 或 c 的深化) | | | | | |

不推荐新 kind（d 的后一半）：它和 Slides 在放映、导出、备注、主题上重叠，要把每个跨类型功能再做一遍（CLAUDE.md 的跨类型规则）。更便宜的办法是让 Slides **能进、能出这种文件**。

## 6. 推荐路线

**e：a → b，d 与真滚动叙事另行评估。** 原则：核心逻辑一份（core 纯函数），后端只做 I/O，Viewer 与 Editor 同一实现，不新增 kind，不新增模式选择器（导入按文件内容自动识别，ux-principles §2）。

- **P1 出口强化（a + c）。** 把播放器移到 core 一份，Present 与导出共用；补触摸滑动、总览（O）、备注（默认**不**带，菜单里勾选“包含讲者备注”）、字体内联（先核实现状）、窗口自适应；滚动阅读作为同一份文件的一个视图（`#scroll` 或键 `V`），不另出文件。命令行 `export --as html` 同步选项。
- **P2 带源码的 HTML。** 导出可选“可再次编辑”：文件里带一个 JSON 块（`deck.json`、`deck.css`、每页源码，含版本号）；启动页导入和 `tingly-design import` 一看到这个块就无损还原成项目，不问人。文件仍是普通单页，没块也完全能放。默认关闭（隐私：备注、隐藏页）。
- **P3 导入单页 HTML 演示为 Slides（b）。** 先做确定性识别：reveal.js（含纵向嵌套页）、impress.js（按 step 顺序展平）、Marp/Slidev 导出、以及“顶层兄弟 `section`/`.slide`/整屏块”的通用规则；备注从 `aside.notes`、`data-notes` 读；尺寸取容器或视口；引擎脚本丢弃并写进报告；样式放 `deck.css` 并给规则加页作用域。语料先行：收一批真实文件，记录页数、像素差异、丢失项（同 `import-external-material.md` 的评测方式）。随后可选“用 Claude Code 整理”（`checkSlide` 驱动），不是默认路径。
- **P4（之后再说）。** 原地打开 `.html`（d 的前一半，复用 Markdown 文件的映射思路）与滚动叙事；两者都先要用户确认范围。

Agent 路径：模型写一个 `talk.html` → `tingly-design import talk.html`（或拖进启动页）→ 在编辑器里改 → `export --as html` 发出去（可带源码）。技能里加一句“用户要单文件 HTML 演示时，做成 Slides 再导出，或先写 HTML 再导入”，不用改模型的习惯。

## 7. 要用户决定的问题

1. **滚动叙事在不在范围内？** 只做“固定页的纵向阅读”（P1 的 c），还是要支持随视口重排的长页？后者意味着新的版式范式（更像一个“页面”类型，或看板的 visual short 的延伸），不是 Slides 的扩展。
2. **导入保真还是可编辑？** 默认保留源 CSS（保真，改起来是普通 CSS）还是默认压进我们的 HTML deck 惯例（更好改，丢细节）？推荐前者，加“让 AI 整理”。
3. **导出带源码的默认值**：推荐默认关闭，菜单里显式勾选，并明说会带上备注和隐藏页。
4. **备注是否默认出现在分享的 HTML 里？** 推荐不带。
5. **是否要原地打开 `.html`**（P4）？还是以“导入成项目”为唯一入口。
6. **优先级**：推荐 P1→P2→P3 依次；若想先解决“别人写的演示进不来”，P3 可前移，但需要先建语料。

## 8. 开放项

- 导出 HTML 内字体是否内联（未核实）；
- 识别范围与每种引擎的 CSS 作用域规则；
- 带源码块的体积上限与版本字段；
- 导入的评测语料与差异指标；
- 与 `dashboard-visual-short.md` 的关系：它已是“单页、章节、可播放”，若走滚动叙事，应先看能否借它。

## 9. 决定：动态长图是核心形态（现行设计）

用户的观察：很多人并不是在做“一页一页的 slides”，而是把 HTML 当**一个动态长图**来播放：一条连续的页面，内容随滚动（或自动播放、按键推进）逐段出现，有进场动效、进度条、粘性标题，有时有视差。reveal.js 5.0 的 [Scroll View](https://revealjs.com/scroll-view/) 正是这个方向：把 deck 压成一条线性长页，动画和 fragment 照常，窄屏（<435px）自动切入，`scrollLayout`（full/compact）和 `scrollSnap` 可配，页内 fragment 随滚动出现。

### 9.1 调研所得

- 滚动叙事的两件基本工具：`position: sticky` 钉住画面，`IntersectionObserver` 在段落进入视口时触发；连续的“随滚动擦洗”效果用 CSS 滚动驱动动画（`animation-timeline: view()` / `scroll()` + `animation-range`），但 Firefox 尚未支持，必须有 IntersectionObserver 的降级，并用 `@supports` 包住、让不支持的浏览器直接显示最终状态而不是停在 `opacity:0`。
- 无障碍与降级：`prefers-reduced-motion` 时去掉动画；脚本关闭时内容仍可读（最终状态是默认状态）。
- 版式上有两派：**固定画布整体缩放**（reveal.js 的 scroll view：每页仍是 deck 的尺寸，按宽度缩放）和**随视口重排的文档流**（典型 scrollytelling 文章）。后者要求内容是为流动写的。
- 来源：reveal.js Scroll View 文档；scrollytelling 的 sticky + IntersectionObserver 与 CSS scroll-driven animations 的几篇实践文章（rebeccamdeprey.com、scrollytelling.ai、handoff.design、uiuxatlas.com）。

### 9.2 我们怎么从 Slides 产出它

同一份 deck 数据，播放器里多一个**视图**（同一个单文件两种形态：分页放映 / 单页长图，按键 `V`、角落的小按钮或地址 `#long` 切换；默认仍是分页）。

| 决定 | 做法 | 为什么 / 取舍 |
|---|---|---|
| 版式 | 每页仍是 deck 的尺寸（W×H），**按视口宽度等比缩放**，页与页首尾相接成一条长页（无间隔，背景相接就是“长图”） | 幻灯片是绝对排版，没有可靠的重排办法；这与 reveal.js 的 scroll view 一致。代价：横版 deck 在手机上字小。**竖版 deck（海报、9:16，已有尺寸预设）在手机上正是理想长图**；横版窄屏时提示旋转或接受缩放 |
| 进场 | 一页**进入视口**（约 35% 可见）时才“放映”：重启该页的 CSS 动画；页内 `fragment` / `data-build-in` 依次出现（间隔约 350ms），不需要点击 | 点击步骤在连续滚动里没有意义；按进入触发与 reveal.js scroll view 同类。更细的“随滚动位置擦洗”留作以后 |
| 进度 | 顶部细进度条 + 页码（滚动位置） | 长页最需要知道还有多少 |
| 吸附 | `scroll-snap-type: y proximity`：接近一页边界时吸附，自由滚动不被强制 | `mandatory` 会让长页像翻页，违背“连续” |
| 自动播放 | 键 `A` / 按钮：像视频一样自动滚动，每页停留（基础 + 该页步骤数 × 间隔），停在最后一页；任何滚轮、触摸、按键即暂停 | “动态长图”常被当视频放；也适合展台循环（循环可选） |
| 键盘/触摸 | 长图里 Space / PageDown / ↓ 滚到下一页顶，↑ 回上一页；Home/End；滚动本身是触摸 | 与分页视图同一套键 |
| 减少动效 | `prefers-reduced-motion`：不动画，每页直接最终状态，自动播放不平滑滚动 | 与 Present 一致 |
| 粘性标题、视差 | MVP 不含，已在 §10 做成长图风格。（当时的判断：粘性标题需要每页声明“标题”（可用页内第一个 `h1/h2`）并放在 section 外层；视差需要元素级的深度声明，借 motion 的 `data-in` / `data-path` 配方是可行方向但要先让 motion 的采样器进入单文件播放器 | 先把“连续、进场、自动播放”做对；这两项等有真实 deck 验证后再加，不预先造语法）|
| 随视口重排 | **不做**（同 §7 问题 1 的结论：滚动叙事若要真正重排，是另一种版式，不是 Slides 的扩展） | 避免做出一半；长图的价值在于“排版者说了算” |
| Doc 的长页排版 | 借不上：doc 是文字流，不是画面；以后若要“文章式 scrollytelling”，看板的 visual short 是更近的起点 | 保持 Slides 的画面语义 |

### 9.3 P1 其余部分（与长图同一个播放器）

- **播放器进 core 一份**：纯函数 `deckPlayerScript` / `deckPlayerCss`（`packages/core/src/deckPlayer.ts`）生成单文件里的脚本和样式；导出用它。编辑器里的 Present（React、有 store、有双屏）仍是自己的壳，但**共用的规则**（按键 → 动作、滑动判定、fragment 分组）收进 core 一份，Present 与播放器都读它，不再各写各的。
- **触摸滑动、总览（`O`：缩略图网格，点页即跳）、自适应窗口**（缩放随窗口、`resize`）。
- **字体内联**：核实结果——导出前，本地字体是相对路径 `url(...)`，Google 字体是在线 `<link>`，单文件离线打开会丢字体。现在导出时把本地字体读入、转成 `data:` URL 写进 `@font-face`；Google 字体在导出时取回样式表和字体文件内联，取不到就保留在线链接并在提示里说明。
- **讲者备注默认不带**：导出的页里去掉 `<aside>`（备注）；选项里勾选才带，带上时按 `N` 在播放器里显示。
- 命令行 `export --as html` 走同一个菜单项，所以同样生效。

### 9.4 不做的

嵌入源码再导回、导入单页 HTML 演示（原 P2、P3）；原地打开 `.html`；随视口重排的长页。以后重新要，先看 §5–§8 的比较。

## 10. 长图风格（现行设计）

在真实 deck 上试过之后定下的语法：横版的 `tingly-design-intro-slides`（1920×1080，8 页）和一个 1080×1920 的竖版试验 deck（4 页，手机宽度 390 下每页约 693 高，是理想长图）。

### 10.1 三个风格

`deck.json` 的 `longStyle`：`"clean"`（缺省）、`"story"`、`"cinematic"`；未知值按 clean。只影响单文件 HTML 的**长图视图**，分页放映、PDF、PPTX、PNG 不变。Agent 一句话设置：“把长图做成 story / cinematic 风格”，就是改这一个键（`slides` skill 里写了）。

| | 页的进场 | 章节标签 | 深度漂移 |
|---|---|---|---|
| clean | 无（原有的“进入视口触发 fragment”） | 无 | 无 |
| story | `rise`：随滚动从下方 48px 淡入 | 有 | 无 |
| cinematic | `zoom`：随滚动从 94% 放大淡入 | 有 | 有 |

- **章节标签**：左上角一个小药丸，写当前页所属 section 的 `description`（`deck.json.sections`：从 `start` 页到下一个 start 页）。导出时每页的外层带 `data-sec`；没有 sections 的 deck 不显示。为什么不是页内 `h1/h2`：标题随页变、过长，section 本来就是人写的“这段讲什么”。
- **进场**：每页一个入口值，风格给缺省，页可用 `<section data-long="none|fade|rise|zoom">` 单独改。支持 CSS 滚动驱动动画（`animation-timeline: view()`，`animation-range: entry`）的浏览器按滚动位置擦洗；不支持的（Firefox）走降级：该页进入视口时用过渡淡入（沿用 `.pre` 触发机制）。`prefers-reduced-motion` 一律去掉。首版试过 `cover` 范围的“入场 + 退场变暗”，页高小于窗口时第一页一开始就被变暗，放弃退场，只做入场。
- **视差**：借 motion 的 `data-depth` 语义（0 = 留在原地不随页动，1 = 随页一起动，中间是一层视差），只在 cinematic 且长图里生效，元素加 `translate`（独立属性，不抢 `transform`）。页内位移 = 页中心与窗口中心之差 × (1 − depth) × 0.35。没有 `data-depth` 的元素不受影响，所以老 deck 不变。
- **踩到的坑**：长图视图里 `body` 也设了 `overflow:auto` 时，`view()` 把 body 当作滚动容器，它不滚，动画停在固定进度；长图/总览里 body 必须 `overflow:visible`，让视口当滚动容器。

### 10.2 嵌入的动态画板只在看得见的页播放

播放器给“正在屏幕上的页”打 `data-vis`：分页只有当前页；长图用 `IntersectionObserver`（threshold 0）跟踪窗口里的页；总览无。导入的画板（`BOARDS`）和它的循环时钟以 `data-vis` 为准，离开视口即停，回来从头循环。内置效果（`data-fx`，WebGL）在沙箱 iframe 里自己计时，浏览器本来就不给视口外的 iframe 跑 rAF，这里没有再加一层；WebGL 上下文数（16）对一个很长的 deck 仍是上限，未处理。

### 10.3 Present 与播放器共用一条翻页规则

状态机本身（`store`、`leaving` 转场、链接回溯栈、数字跳页、黑屏、双屏同步）是编辑器的壳，留在 `presentState.ts`；两边**共用的翻页规则**收进 core 的纯函数 `pageStep(pos, dir, pages, builds)`（`packages/core/src/deckPlayer.ts`，播放器通过 `toString()` 带走它的源码）。

统一的语义取 PowerPoint / Keynote 的惯例：

- 向前：先出下一步（build / fragment），没有了就下一页；过了最后一页是 `'end'`（Present 结束，播放器停住）。
- 向后：先收回一步；没有步骤可收就回上一页，并且**上一页是完成态**（所有步骤已显示）；第一页无事可做。

行为变化只在 Present：以前往回翻总是跳到上一页并从第 0 步开始（页内已出现的步骤也不先收回）；现在先收回步骤，回到上一页时显示完成态。导出播放器本来就是这样，没有变化。链接回溯（Backspace 的历史栈）、Home/End、数字跳页不走 `pageStep`，仍回到目标页的第 0 步，这是“跳转”而不是“翻页”。长图视图里翻页就是滚到页，不经过它。

没有强理由选另一种：回到上一页看到它“演完的样子”，是演讲者往回翻时要给观众看的内容；从头再演一遍的做法只对“重新讲这一页”有用，那用跳转即可。

### 10.4 横版 deck 在手机长图里字太小

横版页按宽度缩放到 390 宽，缩放系数约 0.2，28px 的正文变成约 6px。选项：

1. 提示：窄窗口且 deck 比例横向时，长图里给一条可关闭的提示。成本最低。
2. “竖排重排”：用已有的“尺寸变化 → Claude Code 重排”机制（`size-adapt.md`）。
3. 长图里横版页只放大主要文字（缩放下限）：会破坏“排版者说了算”，不推荐。

现行：**1 + 2，且不自动重排内容。**

- 播放器：长图视图、窗口宽度小于 600px、deck 宽高比不小于 1.2 时，底部出现一条提示（“这份演示是横版，在手机上字会很小。可以把手机横过来看，或让 Claude 做一个竖版。”）和一个关闭按钮；关闭的选择记在浏览器里（`localStorage` 的 `dp.landscape-hint`），把手机横过来（窗口变宽）提示自己消失，竖版 deck、分页和总览视图都没有。判断是 core 的 `wantsLandscapeHint`。
- 竖版怎么得到：不新增命令。在幻灯片的面板里把尺寸改成 9:16（预设里已有），长宽比变化超过 `ADAPT_RATIO_LIMIT` 时面板会提出让 Claude Code 重排；人也可以直接对 Claude 说“做一个手机竖版的长图”，`slides` skill 里写了怎么做（新建一个同内容的竖版 deck，而不是改写原 deck）。内容不会被自动缩放或改写。
- 评估过的更省事做法：窄屏时自动把横版 deck 的页换成竖排缩放。放弃，原因同第 3 项。
