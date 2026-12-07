# 原型连线：元素在放映时跳到另一页或一个网址

状态：**已实施**（画布、幻灯片）。元素热点、右栏“链接到”、编辑态链接标记、放映 / 播放时点击跳转、返回栈、URL 安全、HTML 导出、`prototype` e2e。跨项目链接、条件 / 变量 / 动画连线是没做的（§8）。需求来源 #551（Figma parity 盘点）。

## 1. 要解决的问题

做好的 deck 和画布只能按顺序翻。作者想让一个按钮、卡片或图片连到另一页，放映时点着走；画布上原来只能手写 `<a href="X.dc.html">`，没有作者 UI。

要的是：选中元素 → 右栏出现“链接到” → 选一张页 / 一块画板 / 填一个网址；编辑时看得见热点；放映点击命中就跳，点空白仍是翻页，跳完能返回；目标没了要看得见、能改；链接作为普通属性写进文件，导出保留。

## 2. 考虑过的做法

| 做法 | 好处 | 问题 |
|---|---|---|
| A. 只用 `<a href>` 包住元素 | 幻灯片子集本来就允许 `<a>`；浏览器原生可聚焦、可键盘 | 块级卡片、图片要整块包进一个 `<a>`，改变 DOM 结构，写回和双击编辑都要绕着走；内联 `<a>` 包块元素容易出问题；不写 href 的元素（如 `<img>`）得凭空加一层 |
| **B. 普通 `data-goto` 属性（采用）**：任何元素加一个 `data-goto`，值就是目标；`<a href>` 继续被读成同一套链接 | 不改 DOM、不包壳，卡片 / 图片 / 文字都能连；写一个属性就是一次改动、一次撤销；子集允许任意 `data-*`；HTML 导出原样带着 | 非 `<a>` 元素放映时要运行时补 `tabindex` / `role` 才键盘可达（见 §5） |
| C. 新建一种热点元素（如 `<x-link>`） | 语义清楚 | 子集、模板、导出、图层、检查器都要多认一种元素；只是给已有元素加一个行为，不值得 |

选 B。既有画布的 `<a href>` 不废弃，`readLinkTarget` 先看 `data-goto`、再看 `<a>` 的 `href`，所以“统一成同一套链接数据”而不用迁移任何文件。写入时：`<a>` 写 `href`（保持它就是一条真链接，导出和可访问性最好），其他元素写 `data-goto`。

## 3. 数据模型

`data-goto` 的值就是目标，三选一：

| 项目类型 | 目标 | 例子 |
|---|---|---|
| 幻灯片 | 本 deck 的幻灯片 id（`deck.json` 的 `order` 与文件名） | `data-goto="plan"` |
| 画布 | 本画布的某块画板（`canvas.json` 的 `boards` 键，即 `.dc.html` 路径） | `data-goto="screens/Home.dc.html"` |
| 两者 | 外部网址，只允许 `http:` / `https:` / `mailto:` | `data-goto="https://example.com"` |

解析在 core 的 `prototype.ts`：

- `readLinkTarget(el)`：`data-goto` 优先，否则 `<a>` 的 `href`。
- `normalizePageRef(raw, kind)`：去掉首尾空白、`#片段`、前导 `./` 和 `/`；幻灯片再把 `slides/<id>.html` / `<id>.html` 收成 id。
- `classifyLink(raw, pages, kind, baseFile?)`：返回 `page` / `url` / `invalid`（`scheme` 或 `missing`），空值和 `#锚点` 返回 `null`（页内锚点是滚动，不是跳页）。画布再用所在文件的目录兜底解析相对 `<a href>`（`Hero.dc.html` 在 `screens/Page.dc.html` 里）。
- `isSafeLinkUrl(raw)`：`new URL` 后协议在 `http:` / `https:` / `mailto:` 之内。`javascript:`、`data:`、`vbscript:`、`file:`、协议相对 `//host` 一律不算安全。

页面列表由编辑器给：幻灯片是 `slideIds(s)`（放映时只取未隐藏的），画布是 `Object.keys(canvas.boards)`。核心不知道项目，只做“给一组页 + 一个原始目标，判断是哪一种”。

## 4. 作者 UI（右栏“链接到”）

`panel/props/PrototypeLinkRow.tsx`，画布和幻灯片选中元素时出现在属性面板里（动效、看板、文档、设计系统不接，见矩阵）：

- 一行选择框：**无** / **外部链接…** / 本项目的每一页（幻灯片带序号和标题，画布带画板标题，值用稳定 id）。当前目标就显示为选中项。
- 选了“外部链接…”出现一个地址输入框；回车或失焦时校验，安全协议才写入，否则 toast 拒绝、不留半截坏链接。
- 右侧一个移除按钮清掉链接。
- 目标解析成 `invalid` 时，选择框里多一项“断开的链接：<原值>”，下面一条平静的说明，可以改选别的页或移除——不是红错，元素本身没坏。
- 一次设置 / 清除 / 改选都是一个属性改动，也就是一次撤销。

面板只写 `data-goto`（`<a>` 写 `href`），不碰别的属性。`checkSlide` 顺带校验幻灯片里的 `data-goto`：空值、不安全的协议、不是合法幻灯片 id 的都报错，所以“文件里没有 `on*`、`checkSlide` 仍通过”。

## 5. 编辑态与放映

**编辑态标记**：runtime 在编辑模式画选中 / 悬停框时，如果这个元素带链接（`data-goto` 或 `<a href>`），在右上角画一个小链条徽标（`data-dc-link-badge`，只在 overlay 里，不进文件、不进导出）。画布和幻灯片共用，所以两种类型都能“编辑时看到热点”。

**播放 / 放映的点击**（runtime 的 `click`）：

1. 命中 `[data-goto], a[href]` → 取目标，`preventDefault`，发 `{ dc: 'goto', target }` 给宿主；`#锚点` 就地滚动。
2. 否则，幻灯片（`current.slide`）仍发 `ArrowRight`——点空白照旧翻页 / 出下一步构建。
3. 画布点击空白没有导航（原来也没有）。

“命中区域”就是元素自己的盒子（放在它里面的子元素也算，`closest` 向上找）；空白处的判定保持“没有命中链接元素”，所以不会误触。

**宿主的解析**：

- 幻灯片：`SlideFrame` 在 `use === 'present'` 时收到 `goto`，调 `Present.tsx` 的 `presentGoto`：内部页 → 跳到那一页并压返回栈；URL → `window.open(..., '_blank', 'noopener')`，放映不离开；无效 → toast。
- 画布：`Board`（play 模式）和 `FocusView`（全屏单板）都调 `gotoBoard`：内部画板 → 聚焦 / 切换；URL → 新标签；无效 → toast。

**返回栈**：`Present.history` 记跳转来源的页序号。`presentGoto` 压栈（最多 50 条），页面淡入 / 过渡照旧给反馈。`presentBack`（Backspace、或有栈时多出来的“返回”按钮）弹出栈顶回到来源；栈空时退回上一页。手动“下一页”会清空栈，让顺序翻页恢复直觉。不依赖浏览器历史。

**键盘可达**：放映 / 播放时 runtime 给带链接的元素补 `tabindex="0"`、`role="link"` 和指针光标，`focusin` 画焦点环；Enter / Space 触发；Tab 浏览器原生在帧内移动焦点。编辑态撤掉这些（不改文件）。`Backspace` 在幻灯片播放时被转发给编辑器。

**减少动效**：跳转只走已有的 `data-transition`（`fade` / `push` / `magic`），淡入本身随系统“减少动效”的既有处理，不新加额外的动画。

## 6. 导出

单文件 HTML 播放器（`exportDeck.tsx` 的 `player`）：每页的 `.dc-slide-host` 带 `data-slide="<id>"`；点击 `[data-goto]` / `<a href>` 时，内部 id 找到那一页就 `show` 并压栈，URL 新标签打开，`Backspace` 回栈，Tab / Enter 可用。打印和 PDF 忽略脚本，但属性原样保留，所以链接在文件里、在 HTML 里都还在。PPTX 超链接是 phase 2（见 #551）。

## 7. 对模型

`data-goto` 是普通属性，Claude Code 通过文件就能读写；`CLAUDE.md` 记下了这个约定，Claude Code 据此可以自己写链接。

## 8. 非目标 / 开着的

- 条件逻辑、变量、表达式、触发器（hover / 延时）、overlay / 模态：不做。
- 动画连线、Smart Animate / morph：不做。
- 跨项目链接：不做（`classifyLink` 只认本项目给出的页；`rel` / 子项目来源留给以后）。
- PPTX 超链接导出：phase 2。
- 动效、看板、文档、设计系统不接：各自没有“放映里可点的一页”这一形态（矩阵里写了原因）。
- 隐藏的幻灯片不是放映目标：放映只用未隐藏的页，连到隐藏页会按“目标不存在”提示。
- 命中区域就是元素盒子，没有“裁剪到可点击的子区域”或嵌套热点的优先级规则；嵌套时 `closest` 取最内层。

## 9. 验证

`e2e/prototype.py`（`pnpm e2e prototype`）：设置链接到另一页 / 画板 / URL、编辑态链接徽标、放映点击跳转、空白点击仍翻页、Backspace 与“返回”回来源、断链提示、危险 URL 被拒、键盘 Tab + Enter 触发、单文件 HTML 里仍可点、50 个热点时的点击响应实测。不 `pnpm test` 覆盖运行时，运行时逻辑由这个 e2e 和 core 的纯函数单测支撑。
