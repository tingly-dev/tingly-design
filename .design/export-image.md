# 保存为图片：每种类型存一张 PNG

状态：**已实施**。入口现在是各类型栏里共用的导入 / 导出菜单（[export-menu.md](./export-menu.md)），这里讲图片怎么画；PPTX 还没有方案。

## 1. 问题

只有画布能存 PNG；幻灯片、文档、看板、设计系统、动效要图只能截屏，截出来还带着编辑器的界面。每种类型都要有一个"保存为图片"，存当下看到的样子。

## 2. 决定

- **默认 2 倍清晰度，不弹格式和倍率的选择**（幻灯片和动效按自身尺寸，已经很大）。成功一条提示，失败一条带原因的提示。
- **文件名是作品名，再是页 / 画板名，再是变体，最后扩展名**：`作品名-页或画板名-变体.ext`。同一份文件在编辑器的下载、`tingly-design export`（写进 `renders/` 或 `--out`）和 MCP 的 `export` 里都是这个名字。名字的唯一实现是 core 的 `exportName.ts`（`safeFileStem`、`exportStem`、`pageStems`、`canvasBoardStems`），三种入口都读它，不各写一份。

  | 类型 | 文件名 | 例子 |
  |---|---|---|
  | 画布 PNG（一个画板） | `<画布标题或项目名>-<画板标题或画板文件名>.png`；`@2x` 在扩展名前 | `AgentBoot 架构-Main@2x.png` |
  | 画布 PNG（这一页每个画板） | 每个画板同上；同名画板用各自的文件名区分 | `提案-首页.png`、`提案-one-Home.png` |
  | 画布 PDF | `<画布标题或项目名>.pdf`（一份 PDF 含这一页的每个画板） | `AgentBoot 架构.pdf` |
  | 画布源文件 | 与图片同一前缀，`.dc.html` | `AgentBoot 架构-Main.dc.html` |
  | 画布里的元素 / 图片 | 画板名后接元素 id，`@2x` 在扩展名前 | `AgentBoot 架构-Main-12@2x.png` |
  | 幻灯片 | 保留现有 i18n 写法：`<deck>-slide-<n>.png` / 中文 `<deck>-第<n>页.png`；PDF / HTML / Markdown / 备注用 `<deck>` | `Quarterly review-slide-2.png` |
  | PPTX | `<deck>.pptx`（只导部分页时加页范围） | `Quarterly review.pptx` |
  | 文档整篇 | `<文档标题>`。逐 tab 的 PNG / Markdown / 微信稿在标题后加 tab 名，同名 tab 用 id 区分 | `发布说明-更新记录.png` |
  | 看板 / 设计系统 / 动效 | `<作品标题>`（设计系统加视图名；动效加格式与高度） | `用量看板.png`、`Acme-系统-colors.png`、`promo-wide-720p.mp4` |

- **跨项目写进同一个 `--out` 不静默覆盖**：命令行的 `runPage` 记住本次运行写过的名字（大小写不敏感）；目标文件已在磁盘上时，项目自己的 `renders/` 或已带本项目前缀的名字可以覆盖，项目之外的目录里内容不同的同名文件会加上项目名前缀（再撞上才加 `-2`）。编辑器的下载由浏览器自己加序号。
- **名字一定是能落盘的**：路径分隔符和 Windows / macOS 拒绝的字符换成 `-`，控制字符删掉，结尾的点和空格去掉，Windows 的设备名（`CON`、`LPT1`…）前加 `_`，过长的名字按字符截断（不切开 emoji 或中文），中文字符原样保留。

- **能在用户自己的浏览器里做，就在浏览器里做**，不依赖服务端和本机的 Chrome。画的办法是把一棵 DOM 放进 SVG foreignObject 让浏览器画（html-to-image），封装在独立的包 `@dc/export`（`rasterize`、`fontCss`、`download`、`canvasPng`），不依赖编辑器、服务端和 core。
- **入口是各类型栏里共用的导入 / 导出菜单**（[export-menu.md](./export-menu.md)）；画法、保存和提示共用 `apps/editor/src/imageExport.ts`（`nodeToPng`、`htmlToPng`、`saveImage`），不按类型复制。

## 3. 各类型怎么画

页面在哪，就在哪画：

| 类型 | 入口 | 画什么、在哪画 |
|---|---|---|
| 画布 | 导入 / 导出菜单（选中的画板 1×、2×，这一页的每个画板）和画板名称条的导出菜单 | 画板框架里 |
| 幻灯片 | 导入 / 导出菜单：这一页、每一页 | 一页一个离屏框架，用导出 HTML 同一份 `standalone` 标记（图片内联），1920×1080；"每一页"是依次触发的多次下载，不打 zip |
| 文档 | 导入 / 导出菜单：当前标签页 | 离屏框架里的 `docHtml`，宽度按文档设置，高度是页面自己的 |
| 看板 | 导入 / 导出菜单 | 看板的沙箱框架里，整页（`#dash-root` 的完整高度），主题、筛选和已加载的数据都是当时的样子 |
| 设计系统 | 导入 / 导出菜单 | 编辑器页面里当前这一页（`.dsview`），清掉 `margin: auto` 解析出的像素边距 |
| 动效 | 导入 / 导出菜单（播放头所在的帧） | 沙箱里 `seek` 到播放头再画舞台，字体由编辑器内联（沙箱没有网络）；画图的代码在单独的 `export.js`，第一次用才加载，播放器不变重 |

沙箱框架没有网络，所以网页字体要由编辑器先内联成 data URL（`fontCss`，只取用到的 unicode-range）；离屏框架和编辑器页面本身可以直接取。

画板也一样：框架自己按 `<helmet>` 加载字体来排版（`style-src` / `font-src` 放行了 Google Fonts 和服务端），但 foreignObject 里的图不会去取字体，框架的 `connect-src` 又不许它去取来内联，于是图里的字落到备用字体、排版却按真字体量过，标题压住下一行、胶囊溢出。所以画板的 PNG 也由编辑器准备字体：`fontSources` 从画板源码、它引入的画板和项目已装设计系统的字体标记里读出 `<link rel="stylesheet">`、`<style>` 里的 `@import` 和自带的 `@font-face`（整条规则连字重一起保留，相对地址按项目文件地址解析），`fontCss` 取来内联，随 `export` 消息交给框架（`fontCss` 字段，html-to-image 的 `fontEmbedCSS`）。读的是源码文本而不是框架的 DOM，因为编辑器看不进沙箱；脚本写出的字只能靠多带一份可打印 ASCII 兜底。命令行的 `export --as png` 和 `check --snapshots` 走的是同一个菜单项，所以一起修好。`htmlToPng` 的离屏页面也换成同一个 `fontSources`，`@import` 不再漏掉。

画布的画板框架例外地留了一个口子：`connect-src` 只开服务端的 `/api/`（文件带 CORS 头），因为 html-to-image 要读每张 `<img>` 的字节来内联，`uploads/` 里的 PNG、SVG 都走这条路；外网图片仍然取不到。取不到时错误里写出是哪张图（html-to-image 自己只抛一个没有 message 的 load Event，会显示成 `[object Event]`）。

## 4. 画板导出的等待与失败

画板的图片是向画板自己的 iframe 要的，而一个帧要走过三步：运行时起来（`ready`）、把画板的源画进 DOM（`rendered`）、把图片画出来（`exported`）。只等第一步是不够的：页面打开期间新建或刚改过的画板还没提交渲染，`export` 到达时帧里没有可画的内容；而跨源 iframe 不在视口内时，浏览器可能很久不给动画帧，html-to-image 解码后等的正是这一帧。

现在的做法（等待与预算的唯一来源是 core 的 `boardExport.ts`，每个帧说了什么由编辑器的 `boardFrames.ts` 记着）：

- 先等帧就绪（20 s，失败提示 `canvas.export.frameTimeout`），再等该帧画出当前源（20 s，`canvas.export.drawTimeout`）；两步都过了才开始给“画图片”计时。计时起点因此是“帧就绪且画板已画好”，不是点击的时刻。
- 画图片本身的等待：一个帧的第一次是 60 s（这一次还要加载 html-to-image），之后是 20 s（`canvas.export.timeout`）。
- 导出期间给 `requestAnimationFrame` 加一个 100 ms 的定时器兜底（`packages/sandbox/src/runtime/export.ts`）：可见帧仍然先用真正的动画帧，视口外或还没绘制的帧则由定时器接手。这样画布平移走的画板也能导出，不需要先把它滚进视野，也不需要“先点一下让它可见”。
- 三条失败提示分别写明停在哪一步：帧未就绪、画板未画完、画图片超时。静态画板的两步立即通过，画图片仍是几十毫秒。

### 4.1 单画板自动兜底

用户要的是文件路径，不是一个等着人接手的请求。菜单仍直接下载。普通 CLI / MCP 的 Canvas PNG 先用本机 Chrome（默认带沙箱，运维显式关闭沙箱时照办，不带附加启动参数，见 [chrome-launch.md](./chrome-launch.md) §4）；仅当任务只有一个画板，且浏览器找不到、沙箱启动失败、进程断开或耗时超限时，自动尝试预授权的同项目 SDK 浏览器。拒绝、输入错误、取消、版本不符、内容错误不切换。多画板批量仍用本机；PDF、快照、Go 和普通未授权窗口不参与。没有其他宿主渲染接口，不建外部服务。

- 单信任域，Node 进程只授权一个 `DC_PNG_PROJECT`。调用方和执行者使用两把独立密钥；部署令牌、项目 SSE 和项目名不算授权。`/api/projects/:p/png-worker/v1/{draw,next,reply}` 是专用 POST；用长轮询而不是广播，避免多窗口重复执行和公开任务 ID。只有调用进程知道输出路径。HTTP MCP 从当前请求取调用密钥，不借用环境中的服务端权限。
- 比较 CLI、后端和执行器的已保存文本文件版本清单；1×/2×、画板和宽高由索引校验。新的不透明沙箱帧仅取已保存源，使用同一个 runtime 的 `exportPng`，不改变选择、视图或下载。版本清单不含二进制资源或系统字体；绘制期间收到资源变化则拒绝，部署仍须保证字体一致。项目须可信：运行时仍会解释已保存画板自身的逻辑，任务不携带脚本。
- 本机 90 秒，兜底请求 65 秒（后端租约 60 秒，浏览器绘制 50 秒），渲染总预算 160 秒。一次随机任务 ID，过期、取消及重复结果不再提交。服务端校验 PNG 结构、解码及尺寸，再由调用方按原有名称规则临时写入、重命名。当前限制为 32 MiB、3200 万像素；没有合适空闲执行器则直接报错，不入持久队列。

## 5. 画不到的

foreignObject 画不到：`<x-embed>`（单独的框架）、`<video>` 层、WebGL 和 WebGPU 的 canvas、个别 CSS（backdrop-filter、少数混合模式）；设计系统的组件预览在各自的沙箱框架里，图片里是空白。没有像视频那样自动改走服务端，因为一张图的代价小、空白也一眼看得出来。

## 6. 还开着的

- 画布整页（所有画板）一张图，幻灯片"每一页"打成 zip。
- 让 embed、video 和组件预览进图（要么服务端的 Chrome 截图，要么让沙箱框架自己回一张图）。
- 动效的封面作为单独的 PNG 入口。
- 视频、GIF 和 PDF 见 [export-menu.md](./export-menu.md) 和 [export.md](./export.md)。
