# 项目级搜索

状态：已实施（issue #526）。
## 问题

一个项目的内容散在多种页面里：一句话可能在某份文档的某个标签页、某页幻灯片的某段文字、画布某块画板的便签或某个静态页、动效某个场景、设计系统的某个令牌或组件，以及 `uploads/` 里的文件。编辑器今天只有启动页按项目名搜索和各页面里的浏览器查找，想找一个片段只能逐个打开。用户的问题是"这个东西在项目的哪里"，需要的是一条从任意位置到正确页面的路。

仓库里没有现成的项目级搜索、命令面板或文档内查找：`Common.search` 只是启动页的项目名过滤；`FilesPane` 列文件但不能搜内容；斜杠菜单和引用弹窗是插入入口，不是查找。所以这里新建，而不是扩展现有能力。

## 决定

**一个按需构建、只在编辑器内存里扫的索引。**

- 编辑器打开项目时已经通过 `api.files` 把全部受管文本文件读进 store（文档标签页、幻灯片、画板、场景、索引、令牌、README）。搜索直接读这份 `files`，不新开服务端扫盘路由，也不引入搜索库。文件名的补充来自既有的 `GET /api/projects/:p/entries`（跳点文件、`node_modules`），在项目打开后预取，不挡首屏。
- 核心是纯函数 `packages/core/src/search.ts`：`buildSearchIndex(kind, files, entries)` 把文件变成可搜条目，`searchIndex(index, query)` 返回分组命中、片段和高亮区间。没有 DOM，核心测试直接测。编辑器只负责取数据、画弹窗和跳转。
- 索引在弹窗第一次打开时构建，项目文件变化（store 的 `files`/`entries` 版本）后下次打开重建；一次构建覆盖整个项目，输入时只在内存里过滤，不做 I/O。

**为什么不做服务端全文索引**：项目通常只有几百 KB 文本，`parseDc` 一次几毫秒；服务端建索引要处理版本失效、跨窗口一致性和磁盘监听，收益不抵复杂度。桌面规模的实测见下。

**为什么结果按类型分组而不是混排**：同一个词在文档正文、幻灯片和文件名里都可能出现，分组让"我要的是哪一类"一眼可见；组内按标题命中优先、再按出现顺序。每行永远带上下文（标签页 / 第几页 / 画板 / 场景 / 文件夹），因为片段本身不说明位置。

**交互取舍**：

- Cmd/Ctrl+K 是用户熟悉的手势；但 Chrome 在 Windows 上把 Ctrl+K 留给地址栏，网页拦不住。因此同一个动作也放在顶栏的搜索按钮里（`TopBar` 的通用部件），并在快捷键帮助里列出两种入口。弹窗用 `Dialog`（body 上的 portal、焦点陷阱、Esc、焦点归还），与引用弹窗、斜杠菜单同一套键盘契约。
- 输入即搜，不防抖：过滤只在内存里做，一次按键的结果不会比按键晚。↑/↓ 在扁平的结果序列里移动（先命令、后内容，跳过组标题），Enter 打开或执行，Esc 关闭。
- 同一个弹窗也是命令面板：[command-palette.md](./command-palette.md) 在内容命中之外加了一类可执行命令，输入后命令排在内容前面并标为动作；空查询仍然只显示最近项，所以直接回车不会误触命令。
- 空查询显示"最近打开 / 最近编辑"：本机 `dc.search.recent.<project>` 记录最近跳转（最多 8 条），不足时用 journal 里最近改过的文件补位。它们都属于当前项目，不跨项目。
- 无结果时说清楚"查了哪些地方"并给可执行建议（换关键词、检查拼写、用文件名）；索引或文件列表失败时显示错误行和重试，不静默。
- 命中片段高亮：标题里的词和片段里的词都标 `<mark>`，片段按命中位置截上下文。

**跳转**：

| 类型 | 落点 |
|---|---|
| 文档 | 打开标签页；在 ProseMirror 文本里找命中词，选中并滚到可见处（找不到原文时只打开标签页） |
| 幻灯片 | 切到那一页；有 `tid` 时选中该元素 |
| 画布 | 切到画板所在页并把它推进视野；便签则选中并缩放到它；画板内文字选中元素 |
| 动效 | 播放头 seek 到场景开头（复用 `motionLocator`）；有 `tid` 时选中元素 |
| 设计系统 | 打开对应视图（颜色 / 字体 / 组件） |
| 看板 | 打开数据来源页或代码页；文件打开预览 |
| 文件 | 在搜索弹窗里直接预览（图片 / 文本 / 其他给新窗口链接），与文件面板同一 `/entry` 路由 |

跳转后关闭弹窗，焦点回到编辑器（文档给编辑器，其余给舞台 iframe 或页面主体），不把焦点留在已消失的输入框。

**无障碍与动效**：`Dialog` 已给 `role="dialog"`、`aria-modal`、标签和焦点陷阱；输入框是 `role="combobox"` + `aria-expanded` + `aria-controls`，列表是 `role="listbox"`，每行 `role="option"` 带 `aria-selected`。高亮用 `<mark>`。CSS 的滚动行为在 `prefers-reduced-motion: reduce` 下改为 `auto`。

## 现行契约

- `packages/core/src/search.ts`：`SearchGroup`（docs / slides / canvas / motion / design-system / dashboard / files）、`SearchEntry`（索引条目）、`SearchHit`（命中，含 `file`、`page`、`tid`、`note`、`line`、`snippet`、`ranges`）、`buildSearchIndex`、`searchIndex`、`highlightRanges`。
- 文本抽取：文档读 Markdown 原文按行；幻灯片、画板、场景用 `parseDc` 取元素文本（跳过 `style`/`script`/`helmet`/`title`），每条文本带元素 `tid`；画布便签读 `canvas.json` 的 `notes`，画板读 `title` 和其 `.dc.html`；设计系统读 `tokens.json` 的颜色 / 字体族和 `components/*.html`；看板读标题、数据集标题和页面文件；文件名来自 `entries`，与受管文件按路径去重。
- 编辑器 `apps/editor/src/search.ts` 持有索引缓存、最近记录和 `jumpTo`；`components/Search.tsx` 是弹窗（`SearchHost` 常驻，`searchOpen` 打开）；快捷键在 `shortcuts.ts`（输入框里也响应，`[role=dialog]` 已开时不抢）。同一弹窗里的命令见 [command-palette.md](./command-palette.md)（core `palette.ts`、编辑器 `palette.ts`）。
- 词条在 i18n 的 `search` 区（en / zh 成对）；样式 `styles/search.css`，在 `dialogs.css` 之后。
- e2e 套件 `search`：各类型命中、分组与高亮、跳转、键盘、无结果、Esc、最近项、性能指标（`data-index-ms`）；命令面板在 `palette`。

## 实测

- 50 页、400 个文本元素的 deck：索引构建 + 首屏结果 9–19 ms（e2e 记录 `data-index-ms` 并断言 < 200 ms）。
- 20 个标签页的文档：0.2 ms。
- 索引只在打开弹窗时做一次；后续输入只过滤内存数组。

## 还开着的问题

- 看板只索引标题、数据集名和文件名，不索引页面脚本画出的文字（页面是脚本运行时，`files/index.html` 里没有稳定的元素文本）。
- 最近项存在本机，不跨设备；没有"跨项目搜索"（那属于启动页）。
- 高亮只做子串匹配，不做模糊 / 拼音 / 分词；中文按连续子串命中，短查询可能命中较多。
- 文档里命中落在被 Markdown 拆开的格式里（粗体中间）时找不到原文，退化为只打开标签页。
