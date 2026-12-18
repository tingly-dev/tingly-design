# 新建项目的起始模板

状态：已实施（docs、slides、画布三种类型；设计系统、看板、动效沿用原来的空白起点）。Go 后端以 `templates` 能力接受同一 `template` 字段，文件由 core 的 `templateFiles` 经 Goja 写出，与 Node 逐字节一致；嵌入版的 `DesignCreateProjectDialog` 在后端声明 `templates` 时也显示同一个画廊，卡片用静态预览而不是沙箱运行时（见「嵌入版」）。

## 问题

新建项目现在只有空白起点：画布一块空画板、幻灯片一张封面、文档一个空标签页。面对空白最难的是第一步——不知道往哪里放什么，也很难判断这个工具能做成什么样。给几套真正能用的起点，人几秒内就能看到一个像样的成品，再改它。

## 方案

### 目录是注册表，不是模式

模板是 `packages/core/src/templates.ts` 里的一张表：每条有 `id`、所属类型，内容由 `templateFiles(id, { title, lang, t })` 生成成一份「相对路径 → 文本」，和新建项目默认写的文件是同一层。服务端 `createProject` 多收一个 `template`，校验它存在且属于这个类型，然后写这份文件，不走默认的空白起点。

这样「选空白」和「选模板」是同一条创建路径、同一个回滚点，不是两套代码。没有为模板新增项目类型、文件格式或模式选择器。

模板内容放在 core 的构造器里，**文案**仍是 i18n 的键（`templates.*`，中英各一份），构造器只拼结构和颜色。同一套结构、两种语言的文案，文件路径和数量不变。

### 首批模板

| 类型 | id | 名称 | 规模 | 视觉母题 |
|---|---|---|---|---|
| slides | `quarterly-review` | 季度汇报 | 6 页 | 深藏青 + 琥珀、衬线大标题、编号 KPI |
| slides | `product-launch` | 产品发布 | 5 页 | 近黑 + 酸性绿、几何块、无衬线特大字 |
| slides | `project-retro` | 项目复盘 | 5 页 | 暖纸色 + 珊瑚/青、圆角便签、轻描边 |
| docs | `product-spec` | 产品说明 | 1 个标签页 | 规整的规格文档：目标、非目标、方案、指标、开放问题 |
| docs | `meeting-notes` | 会议纪要 | 1 个标签页 | 参与者、议程、决议表、行动清单 |
| docs | `decision-record` | 决策记录 | 1 个标签页 | ADR：状态、背景、决定、后果、备选 |
| design | `flowchart` | 流程图 | 2 个画板 | 网格对齐的方框与箭头、编号步骤、图例 |
| design | `wireframe` | 线框图 | 2 个画板 | 灰度线框、虚线占位、桌面/手机两版 |
| design | `moodboard` | 情绪板 | 2 个画板 | 色卡、字体样张、网格拼贴 |

每套模板自带配色与排版，互不共用一套 look。

### 预览是真渲染

对话框不画假图，也不预生成 PNG。选中的类型下，每张模板卡用该模板真实的文件、经 core 的 `projectPagePreview` 得到和启动页卡片完全一样的 `ProjectPreview`：

- 幻灯片：封面页在沙箱运行时里真渲染（`LiveFrame`）；
- 画布：第一块画板真渲染，另一块缩略图按真实画板坐标画；
- 文档：第一个标签页的 Markdown 经 `chatMarkdown` 渲染成一张缩小页面。

预览用当前编辑器语言的标题和文案生成，和服务端创建时用同一语言写文件保持一致。

### 空目录降级

某个类型没有模板（例如将来把某类模板下线），`templatesOf(kind)` 为空，对话框只显示「空白」，不出现空的区域。模板不是用户可编辑的目录，所以「目录为空」就是注册表里这一类型为空。

### 失败不留半成品

服务端在 `mkdir` 前后比较文件夹内容：创建失败时，如果文件夹是这次新建的，整目录删除；如果文件夹本来就在（空目录或自由文件夹），只删除这次新写的文件。错误经现有 `HttpError` 变成对话框里的一句可读提示。模板 id 或类型不匹配在写盘前就 400，不会建目录。

### 交互

- 新对话框的顺序：类型 → 空白 / 模板 → 标题 → 位置。选模板时把标题预填成该模板的默认名，可改。
- 模板卡是一个 `radiogroup`：方向键在卡之间移动并选中，Home/End 到首尾，Enter/Space 也可选；焦点环跟着走。
- 选模板时隐藏尺寸选择（模板自带页面尺寸）和设计系统安装选项（模板自带配色），只留位置与 git。
- 模板卡和对话框滚动在 `prefers-reduced-motion: reduce` 下没有过渡与动画。

### 嵌入版

SDK 的新建弹窗（`tingly-design/react/create`）刻意不含启动页的 `Preview`：那会拉进沙箱运行时和整套启动页预览。所以画廊不是另写一套，而是把「画布/幻灯片模板卡上的图」做成 `TemplatePicker` 的一个参数 `Art`：

- 原生 `NewDialog` 传实时的 `Preview`（沙箱运行时真渲染，同上）；
- SDK 传 `sdk/preview.tsx` 的静态 `ProjectPreview`（`tingly-design/react/preview` 同一份：过滤后的静态标记放进 `sandbox=""`、CSP `default-src 'none'` 的 `srcdoc` 框，不跑脚本、不联网、不下字体），代价是没有动画与网页字体；
- 文档模板两边一样，都是 `chatMarkdown` 渲染的缩小页面。

卡片、单选组与按键、名称/简介/页数、选模板预填标题、隐藏尺寸与选项，全部是同一个组件和同一个 `CreateForm`。考虑过的另两条路：预生成 PNG（要按语言各出一份，随模板改动失效，包里多图片）和服务端出封面（多一个路由，Go 也得实现，还要浏览器渲染）；静态预览复用已有、已审过的隔离方案，两者都不需要。

包体积：`create.tsx` 照旧先问 `health()`，只有 `backendSupports(caps, 'templates')` 才动态加载 `sdk/createTemplates` 这个分块（画廊、静态预览、`templateFiles` / `projectPagePreview` 及其解析器、Markdown 渲染），加载完再显示对话框，避免画廊晚到造成跳动。没有该能力的后端（Go v0.1.0、未列 `templates` 的显式白名单）看到的就是原来的对话框，基础分块不变。用不拆分的打包器（如未开 `splitting` 的 esbuild）的宿主会把这个分块并进来，那是宿主的选择。`CreateForm` 在 `native={false}` 下只多发一个 `template` 字段，不带尺寸，git、外观、设计系统等独立版选项照旧不出现。验证：`apps/editor/test/create_dialog.py` 在 Go `td-server` 与打包后的 Node `server.mjs` 上各从三种模板新建一次（`SDK_CREATE_SERVER` 可用 `:` 分隔多个，`node` 表示包内服务端）。

## 接口

- core：`TEMPLATES`、`templatesOf(kind)`、`templateOf(id)`、`templateFiles(id, { title, lang, t })`。`t` 是 `(key, params) => string`，core 不依赖 `@dc/i18n`，和服务端已有的 starter 写法一致。
- server：`POST /api/projects` 的 body 多 `template?: string`；`createProject(name, title, kind, lang, { template })`；`scripts/new-project.mjs` 和 `POST /api/projects/:p/new-project` 也可带 `--template`。
- editor：`TemplatePicker({ kind, value, onChange, Art })`；`NewDialog` 传 `Preview` 作 `Art`，SDK 的 `sdk/createTemplates.tsx` 传静态 `ProjectPreview`；预览用 `templateFiles` + `projectPagePreview`，不请求服务端。

## 还开着的

- 只覆盖 docs、slides、画布；设计系统、看板、动效没有首批模板（各自的空白起点已经带着真实结构：tokens、数据页、场景）。
- 模板是编译进 core 的注册表，不从磁盘目录扫描；将来若要让用户放自己的模板，`templateFiles` 是接缝，但目录格式、预览与安全还没定。
- 模板不安装设计系统，也不跟随后续的主题切换（主题作用于画布和幻灯片已有内容，模板本身就是一套配色）。
- 文档模板的预览是渲染后的 Markdown 页，不是编辑器里穿着设计系统的样子。
