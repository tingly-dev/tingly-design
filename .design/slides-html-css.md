# Slides 的 HTML deck：普通 HTML/CSS、共用 deck.css、CSS 动画与 fragment

状态：**已实施**（格式判定、`deck.css`、两种基础样式、检查、fragment 与 CSS 动画的放映、静态输出、HTML 播放器、新建默认、Claude Design 包互转、Go 后端、技能与提示词）、主题切换与设计系统同步改写 `deck.css`（§3.6）；示例 deck 改写、实时 artifact 嵌入、`@media` 按尺寸读取是**未做**（§6）。

来源：原版 Slides type 2026-12-15 的刷新（`tingly-dev/claude-design-artifact` 的 `artifact/claude-slides/CHANGES-2026-12-15.md`、`type/SKILL.md`、`type/reference/format.md`）。

## 1. 问题

原版 Slides 把幻灯片格式从“封闭子集 + 全内联样式”换成了**普通 HTML 和 CSS**：`deck.json` 带 `"v":5` 和 `"format":{"v":1,"shared":["project/deck.css"]}`，共用规则和 `--变量` 写在 `project/deck.css`，按 `<section>` 上的 class 定样式；加了 CSS 动画（`@keyframes`、`animation`、`@starting-style`，普通规则就是最终样子）、reveal.js 式的 `class="fragment"` 点击步骤、4:3（`"size":"4:3"`）。没有 `format` 的旧 deck 照旧是内联子集。

TD 原来只有内联子集：模型写的每页都是一长串重复的内联样式，改一个颜色要改每一页；动画只有钉住元素上的 `data-build-in`。和原版互转时，新格式的 deck 进来会被当成子集检查，满屏 class 警告。

## 2. 做法的取舍

- **A. 只放宽检查器**：认 class、`var()`，但不注入 `deck.css`。class 没有规则可用，画出来是错的。否。
- **B. 编辑器把 `deck.css` 展开成内联再保存**（原版编辑器对“改不动”的元素就是这么做的）。文件不再是作者写的样子，手改和 Claude 的改会互相打架；违背“文件即真相”。否。
- **C. 两种格式并存，按 `deck.json.format` 判定，HTML deck 照浏览器画**（采用）。TD 的幻灯片本来就是在真实浏览器 DOM 里画的（sandbox runtime），普通 CSS 天然能画；要做的只是把 `deck.css` 放进页面、换一套不跟作者抢优先级的基础样式、管好“什么时候动”。旧 deck 一行不改。

## 3. 现行契约

### 3.1 文件与判定

- `deck.json.format = {v: 1, shared: ["deck.css"]}` 就是 HTML deck；没有 `format` 是内联 deck。判定只在 core 的 `slideFormat.ts`：`deckFormat` / `isHtmlDeck`。`shared` 只认 `deck.css`（也接受原版写法 `project/deck.css`），别的路径忽略，所以 `format` 不能借路读别的文件。
- `deck.css` 在 `deck.json` 旁边（原版在 `project/` 下，这里 deck 文件夹就是 project）。它是项目文本文件：服务端 `safeRel`、复制项目、Go 后端 `tracked` 都认它，编辑器像幻灯片一样读、看、写回。
- 页面头部 = 字体（`faceMarkup`）+ `<style data-deck-css>`（`slideHeadMarkup`），字体在前，规则能用到字体。`sanitizeDeckCss` 去掉 `@import`（会从任意地方加载）并转义 `</style`。
- `parseDeck` 把原版的 `"size":"4:3"` 读成 `[1440, 1080]`；TD 自己只写 `[w, h]`。

### 3.2 两套基础样式

- 内联 deck 用原来的 `SLIDE_BASE_CSS`（没写 display 的 div 是纵向 flex、`* {box-sizing:border-box; margin:0}` 等），一字不改。
- HTML deck 用 `SLIDE_HTML_BASE_CSS`：浏览器默认（div 是块、content-box），只固定“页是什么”——`.dc-slide-host>section` 永远是 deck 尺寸、`border-box`、`position:relative`、`overflow:hidden`（padding 在页内，就是原版说的 128px 边距）；h1–h3 的默认字号字重、文字元素无默认外边距、表格细线、`x-*` 的显示方式。这些都包在 `:where()` 里（特异性为 0），`deck.css` 的任何规则都能盖过它。
- runtime 收到的 `slide` 消息多一个 `html` 标志选基础样式（`protocol.ts`）。`x-icon` 的 48px 默认尺寸从 `iconArt` 的内联样式挪到了两套基础样式里，否则 class 定不了图标大小。

### 3.3 什么时候动

原版规则：普通规则是最终样子，动画只在放映时于这一页出现时播放。

- 舞台、缩略图、卡片、PNG、PDF、PowerPoint（都是“静态”）：`SLIDE_STILL_CSS` 关掉所有 `animation` 和 `transition`，每个 fragment 加上 `visible`（runtime 的 `showAllFragments`；导出走源码的 `showFragments`）。所以静态输出就是最终样子，检查和自查看到的也是它。
- 放映（编辑器的 Present 和下载的 HTML 播放器）：动画正常播放；系统开了“减少动态效果”时套 `SLIDE_REDUCED_CSS`，等于静态。所以原版说的“不要写 `prefers-reduced-motion: reduce` 规则”在这里同样成立，检查会提醒。
- 每页在放映里是一个新 frame（按 id 作 key），动画在这一页出现时开始；下载的 HTML 靠 `display` 切换重新触发动画。

### 3.4 fragment

- 点击步骤 = `class="fragment"`：有 `data-fragment-index` 的按数字从小到大先走，同一个数字共用一次点击，其余按文档顺序（core 的 `fragmentGroups`，runtime、放映状态的 `buildCount` 和 HTML 播放器同一个规则）。
- 点到的组加 `visible`，最新的一组再加 `current-fragment`（reveal.js 的词），样子全由 `deck.css` 决定；`deck.css` 没写 `.fragment` 时基础样式给一个淡入（特异性为 0）。
- 内联 deck 的 `data-build-in` 照旧；两者在同一页都有时，build 在前、fragment 在后。HTML deck 里写 `data-build-in`、内联 deck 里写 `fragment` 都会被检查指出（它们在那种 deck 里不起作用于原版）。
- 面板：HTML deck 里选中任意元素（页本身除外），“出场动画”一节只有一个选择“出现：随本页出现 / 点击时出现”，切换 class 里的 `fragment`；内联 deck 仍是效果 + 时机。一个面板、一个词，不新增模式选择。

### 3.5 检查

- `checkSlide(doc, id, { html })`：HTML deck 不再报 class、`var()`、`em`、`margin`、嵌套列表（≤9 层）、页无背景（可能在 `deck.css`）；原版会丢掉的属性和值（`z-index`、`float`、`clip-path`、`url()` 背景、`position:fixed`、3D transform……）是 warning 并给出替代写法；`header`/`figure`/`h4` 等“原版当普通盒子读”的标签是 note；`<style>`、`<script>`、`<iframe>` 仍是 error；另加原版上限：20,000 字、4,000 个单元格。
- `checkDeckCss`：`@import` 是 error；`#id` 选择器（复制的页换了 id 就失效）、属性选择器 / `:is()` / `:has()` / 嵌套规则、`prefers-reduced-motion: reduce` 下的规则、原版丢掉的属性是 warning；`:hover`、小于 24px 的字号、非 fragment 的 transition 是 note。`checkProject`（命令行 `check`、MCP）报 `deck.css` 缺失和它的问题。
- TD 自己能画这些 CSS，所以 warning 的意义是“交回原版和导出 PowerPoint 时会丢”，不是“这里画不出来”。

### 3.6 新建、编辑与互转

- 新建空白 deck 是 HTML deck：`v: 5`、`format`、一份只有注释的 `deck.css`；起始封面仍是内联样式（内联在 HTML deck 里同样合法，新 deck 识别 `isStarterCover` 不变）。三套起始模板仍是内联 deck。Go 后端的空白项目由 `go/script/blank.mjs` 从同一个 `createProject` 生成。
- 编辑器里的改动仍写在那一个标签的 `style` 上（原版同样如此）；新加的页复制邻页 `<section>` 的 class（`newSlideSource` 的 `cls`），不带内联外观。
- Claude Design 包：导出时 `format.shared` 写回 `project/deck.css`、`[1440,1080]` 写成 `"4:3"`；导入时反过来（`claudeDesign.ts` 的 `deckIndexIn` / `deckIndexOut`）。
- 技能 `.claude/skills/slides/SKILL.md` 先看 `format` 再动笔，HTML deck 一节加上动效与 fragment 的写法，`reference/html.md` 是原版 `format.md` 的改写（丢什么、写什么、上限、动效细则、TD 多了什么）；`SLIDES_SYSTEM` 同样先分两种格式。
- 主题切换和设计系统同步把 `deck.css` 当作计划里的又一个文件：core 的 `themeSourceOf` 把样式表读成一个 `<style>` 块（规划器本来就读 `<style>` 里的声明），`applyThemePlanTo` 改完再剥掉外壳写回纯 CSS；`:root` 里 `--变量` 的颜色值和普通声明一样按角色换。它和各页在同一个 undo 组里。只有“所有幻灯片”会改 `deck.css`；“这一页”不碰它，因为共用规则一改，别的页也跟着变。内联 deck 没有 `deck.css`，照旧。

## 4. 只适用于原版、这里没照搬的

- 原版的“flat slide”（改不动就整页落成内联、加 `data-flat`）：TD 的写回是对源码做最小补丁，不会把页拍平，所以没有 `data-flat`。
- 原版的 `typedFirst`、`words`、`#slide-7` 链接等视图上下文：TD 的请求栏有自己的目标与选区。
- 原版的 SMIL 闪烁检查、动画帧率规则：只写进技能，代码不检查。

## 5. 验证

- core 单测 `packages/core/test/slideFormat.test.ts`（判定、头部、fragment 分组、两种检查、项目检查、新页、Claude Design 互转）。
- `e2e/slides.py` 的 HTML deck 一节：`deck.css` 生效、div 是块、舞台无动画、fragment 在舞台显示最终样子、无 class 问题、放映播放到达动画、fragment 等点击并成为 `current-fragment`、之后翻页、HTML 导出带 `deck.css` 和 fragment 步进。
- 把示例 deck 机械地改写成 HTML deck（共用 class + 变量），静态渲染与原版逐像素比对一致（只有会动的 `<x-embed>` 区域因时间不同而不同），说明两套基础样式和 class 化是等价的。

## 6. 未做 / 待定

- **示例 deck**（`projects/tingly-design-intro-slides`）还是内联 deck：三十多个 e2e 套件按它的内联样式字符串定位元素和断言写回。改写脚本已验证等价，等相应套件改成按结构定位后再换。
- **实时 artifact 嵌入**（原版 `<div data-artifact data-live>`）：TD 的对应物是链接页（`cross-kind-embedding.md`），不另加。
- `@media` 原版按页面尺寸读取，这里按 frame 视口读取（frame 就是页面尺寸，结果一致；缩略图同样是全尺寸 frame 再缩放）。
- 编辑器舞台上预览一页的动画（不进放映）、fragment 的 `data-fragment-index` 在面板里编辑：没做。
- 放映里离开的那一页（过渡用的旧 frame）是新挂载的，动画会在过渡中重播一次。
