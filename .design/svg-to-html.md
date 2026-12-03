# SVG 导入：把图形转换成可编辑的 HTML/CSS 元素

状态：**第一阶段已实施**（`packages/import/src/sources/svg/convert.ts`）；第二阶段（逐元素滤镜/遮罩回退、栅格化）是方案。

## 0. 问题

现在导入 SVG（启动页选文件、拖入、⌘V 粘贴 Figma 的 “Copy as SVG”）会把整份 SVG 原样内联成一个画板（`sources/svg/read.ts`）。用户能选中整个画板、在属性面板里改某个 SVG 子元素的 `fill` / `stroke` / `stroke-width` / `opacity`、双击改 `<text>`，但：

- 形状不是画布元素：不能逐个点选、拖动、改圆角、换背景；
- 图层面板里它是一个 `Vector` 叶子，不展开；
- `canvas check` 把它判为 `whole-svg` error（`packages/core/src/canvasCheck.ts`），因为它就是“一整块 SVG”。

PPTX 导入（`packages/core/src/pptx.ts`）已经证明另一条路可行：把来源读成中间表示，再生成编辑器擅长编辑的元素（绝对定位的 `div`、`x-shape`、可编辑文本、独立的小 `<svg>` 路径），转换不了的对象单独降级并定位报告。

SVG 导入的模块边界也早就留好了：`sources/<来源>` 只负责把素材读成 `model.ts` 的页面模型，`generate.ts` 统一生成画板。这个功能只加一个 `sources/svg/convert.ts`，生成器和其它来源都不动。

## 1. 目标与取舍

**目标**：常见 SVG 转成画布上可单独选中、移动、改样式的 HTML/CSS 元素；复杂特性按元素保留为矢量并逐项报告；整份都无法转换时退回原来的“一整块 SVG”，并继续被 `whole-svg` 检查报出来。

**不追求**：像素级一致到亚像素；Figma 的 Frame / Auto Layout / 文字样式这类 SVG 文件里本来就没有的结构；SMIL / CSS 动画；滤镜后的交互。

**为什么是 HTML/CSS 而不是全部转成 `x-shape`**：`x-shape` 只存在于幻灯片子集，画布没有这个元素；画布接受任意 HTML。所以画布的产物就是绝对定位的 `div` 与内联 `<svg>`，和 HTML 导入、PPTX 导入的产物同一心智：冻结版式、每个元素的内联样式就是它的样子。

**为什么逐形状保留 `<svg>` 路径不算失败**：画布本来就允许内联 `<svg>`（图标、箭头），它同样能被单独选中、移动、改填充。把一条贝塞尔路径硬拆成多个 `div` 反而会丢精度。判断“转换成功”的标准是：每个可见形状都是一个独立元素，而不是一整张 SVG。

## 2. 映射表

坐标先换算到画板根坐标系（见 §3），下表说“元素本身变成什么”。

| SVG | 画布产物 | 说明 |
|---|---|---|
| `<svg>` | 画板根 `div` | `position:relative`，尺寸 = viewBox 映射后的宽高 |
| `<g>` | 拍平，或一个定位 `div` 包裹 | 只有 `opacity` 或可表达的 `clip-path` 时保留包裹层 |
| `<rect>` | 绝对定位 `div` | `background` = fill；`border-radius` = rx；stroke 用 border |
| `<circle>` `<ellipse>` | `div` + `border-radius:50%` | 非均匀缩放下仍是椭圆 |
| `<line>` | `div`（横/竖为普通盒子，斜线加 `transform: rotate`） | 线宽 = stroke-width |
| `<polyline>` `<polygon>` `<path>` | 每个形状一个内联 `<svg>` | 放在形状包围盒里，路径数据保持原样；可单独选中 |
| `<text>` | 绝对定位 `div` | 文本字面量，可双击改字；`fill`→`color`，`stroke`→`-webkit-text-stroke` |
| `<tspan>` | 同一 `div` 内的 `<span>`，或按 y 分成多行 `div` | 同 y 的 tspan 合并在一个文本块里 |
| `<image>` | `<img>` | `href`/`xlink:href` → `src`；data: 图片由现有 `embeddedAssets` 搬进 `assets/` |
| `<use>` | 被引用元素展开后转换 | 应用 `x`/`y`（与 `<symbol>` 的 viewBox 映射）；递归上限 |
| `<defs>` `<symbol>` `<clipPath>` `<linearGradient>` 等 | 不直接绘制 | 被引用时才读取 |
| `linearGradient` `radialGradient` | 基础形状上为 CSS `linear-gradient` / `radial-gradient`；路径上放进该形状自己的 `<svg><defs>` | 支持 `stop-color`、`stop-opacity`、`gradientUnits`、`gradientTransform`（近似） |
| `clipPath`（单个 `<rect>`） | 包裹层 `div` 上的 `overflow:hidden` + 尺寸/圆角 | Figma 最常见的 frame 裁剪 |
| 其它 `clipPath`、`mask`、`filter`、`pattern`、`textPath`、`marker-*` | 该元素（及其子树）回退为一个内联 `<svg>` | 精确复现，位置/尺寸取变换后的包围盒；计入报告 |
| 未知元素 | 回退为一个内联 `<svg>` | 计入报告 |

### 样式来源与优先级

1. SVG 呈现属性（`fill="…"`、`font-size="…"`）；
2. `<style>` 里的简单选择器（`tag`、`.class`、`#id`、逗号列表；按出现顺序和特异性）；
3. 元素自己的 `style="…"`（最高）。

可继承属性（`fill`、`stroke`、`stroke-width`、`font-family`、`font-size`、`font-weight`、`font-style`、`text-anchor`、`letter-spacing`、`color`、`visibility`）沿树向下继承。遇到无法解析的选择器（后代、伪类、媒体查询）时，计数进报告，转换继续；视觉可能与该选择器有关，报告会说明。

### 颜色与描边

- 颜色原样保留为 CSS 合法值（`#rgb`、`#rrggbb`、`rgb()`、`hsl()`、命名色）。
- `fill-opacity` / `stroke-opacity` 与十六进制或 `rgb()` 颜色合成 `rgba()`；其它颜色保留原值并计一次近似。
- `stroke` 居中绘制：rect/ellipse 的盒子向外扩 `stroke-width / 2`，`box-sizing:border-box`，border 宽度 = stroke-width；非均匀缩放下取平均并报告。
- `stroke-dasharray` → `border-style: dashed` / `dotted`（近似；精确 dash 在路径的 `<svg>` 里本来保留）。
- `fill-rule`、`stroke-linecap`、`stroke-linejoin` 在路径的 `<svg>` 里原样保留。

### 文字

- 位置：`x` 为左边缘；`y` 是基线，`top = y - 0.8 × font-size`（近似 ascent）。
- `text-anchor`：`middle` / `end` 用 `transform: translateX(-50% / -100%)`。
- 一个 `<text>` 里 y 不同的 tspan 拆成多个文本块；同 y 的 tspan 用一个文本块里的 `<span>` 表达局部样式。
- 字体：`font-family` 原样写进 CSS，缺字体时浏览器回退；导入报告列出用到的字体族，提示“文字用本机最接近的字体显示”。
- 不支持的字距/字形微调（`dx`/`dy` 的任意组合、`textLength`、`rotate`）近似处理并计数。

## 3. 坐标与尺寸

- 画板尺寸：`width`/`height`（绝对单位换成 px）→ 否则 viewBox → 否则默认 800×600；沿用 `svgSize`。
- `viewBox` 映射：按 `preserveAspectRatio`（默认 `xMidYMid meet`，支持 `slice`、`none` 和九种对齐）算出缩放和偏移，作为根变换。
- `transform`：支持 `matrix` / `translate` / `scale` / `rotate(a [cx cy])` / `skewX` / `skewY`，逐层矩阵相乘后展平。轴对齐矩阵直接算成 `left/top/width/height`；含旋转/斜切时写成 CSS `transform: matrix(...)`、`transform-origin: 0 0`，保持形状可移动。
- 根 `div` 带 `overflow:hidden`（等价于 SVG 视口的裁剪）。

## 4. 与 `whole-svg` 检查的关系

- 转换成功（至少有一个可转换元素）：画板根的直接子元素是 `div` / `<svg>` 形状，`whole-svg` 自然不触发。根上写 `data-dc-import="svg"`，`canvasCheck` 对带这个标记的根不再报 `whole-svg`——导入器的回退矢量（可能铺满画板）是正常的，不是人画的一整块。
- 整份无法转换：产物仍是原来的单个内联 `<svg>`（没有标记），`whole-svg` 继续报 error，和现在一致。
- 只转换出零个元素（例如整份是 `<defs>`）：同样退回整块 SVG。

## 5. 导入报告

在 `ExtractReport` 上增加一项 `svg`（`SvgConversion`）：

```ts
interface SvgConversion {
  converted: boolean;
  shapes: number;   // rect/circle/ellipse/line/polyline/polygon/path 的个数
  text: number;     // 转成可编辑文本的 <text> 个数
  images: number;
  vectors: number;  // 保留为内联 <svg> 路径的形状数
  unsupported: Record<string, number>; // clipPath/mask/filter/pattern/textPath/selector/…
  fonts: string[];
}
```

报告便签：

- 转换成功：`N 个形状、M 段文字变成了可编辑元素，K 条路径保留为矢量`；字体列表；每类回退特性一行。
- 整份回退：说清是什么特性导致（如 `mask` / `filter`），并给出现有“仍是 SVG”的提示。

英文、中文两份词条都放在 `packages/i18n/src/locales/{en,zh}/importReport.ts`。核心不产生文案。

## 6. 安全

沿用 `read.ts` 现有的清洗：只处理 SVG 命名空间；丢弃 `<script>`、`<foreignObject>`、`on*` 事件属性、`xmlns:*`、Inkscape/Sodipodi/Illustrator 私有属性、`metadata`；不执行任何脚本。`<style>` 只做只读的声明解析，不注入页面。外链图片保持 URL（画板 CSP 允许 `https:` 图片），仍计入报告的 remote urls。

## 7. 实施分层

| 层 | 文件 | 职责 |
|---|---|---|
| 读 | `sources/svg/read.ts` | 解析文档、尺寸、清洗、报告；调用转换，失败则退回整块 SVG |
| 转换 | `sources/svg/convert.ts` | SVG DOM → `XElement[]`（HTML + 内联 SVG），纯函数，可用 happy-dom 测试 |
| 生成 | `generate.ts`（不改） | 页面模型 → `canvas.json` + `.dc.html` |

## 8. 第一阶段覆盖范围与未覆盖

**覆盖**：rect、circle、ellipse、line、polyline、polygon、path；g 的变换与透明度；text/tspan（同基线合并、多行拆分）；image；use（简单）；线性/径向渐变；矩形 clipPath；viewBox 与 preserveAspectRatio；嵌套 transform；常见 CSS 类样式；安全清洗；报告与回退。

**未覆盖（走回退或报告）**：

- 非矩形 `clipPath`、`mask`、`filter`、`pattern`：逐元素保留为内联 `<svg>`。
- `<use>` 引用 `<symbol>` 的复杂 viewBox、跨文档引用：可能回退。
- CSS 复杂选择器、CSS 动画、SMIL、媒体查询。
- 文字自动换行、`textLength`、逐字定位：近似。
- 某些形状的包围盒用解析估算（二次/三次贝塞尔取控制点），可能略大；内联 `<svg>` 用 `overflow:visible` 兜底。
- 栅格化回退需要真实渲染器，留到第二阶段。
- 转换后不保证 `adaptSize` 跟着缩放（内联 SVG 坐标与 CSS px 的换算），和现阶段一致，另开。

## 9. 验证

- 单元测试（`packages/import/test/svg.test.ts`）：每种映射、变换展平、渐变、回退、报告、安全、`whole-svg` 标记。
- e2e（`import_here` 扩展或新套件）：导入多形状 SVG 后逐个点选、拖动、改颜色；带 mask/filter 的稿走回退并能选中整块；导出 PNG 与原图对比。
- `pnpm test`、`pnpm typecheck`。

## 10. 开放问题

1. 逐元素回退的 `<svg>` 包围盒是否需要更精确（第二期用浏览器 `getBBox`）。
2. 是否允许用户选择“保留整块 SVG”（一个开关），还是始终尝试转换；目前始终尝试，失败才回退。
3. 转换后的板是否应在 `canvas.json` 的 `imported` 里记录 `converted`，供以后重导入/对照；倾向记录。
4. 文字缺失字体时是否要做 Google Fonts 替换（HTML 导入有 `fontLinks`，SVG 目前没有等价信息）。
