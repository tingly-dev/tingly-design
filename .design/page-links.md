# 页面链接：一个地址打开项目的某一页

状态：**已实施**。

## 1. 问题

原版平台上每种类型都能用链接片段指到一页（Design 的 `#artboard-<path>`、Slides 的 `#slide-<n>`、Data 的 `#<part id>`），Claude 回答时就用它告诉人"看这一页"，链接卡片也能指过去。这里的地址原来只有 `?p=<项目>`，再加上几种类型各自的键：幻灯片 `s`、文档 `t`、设计系统 `v`、版式 `l`、动效画幅 `f`。画布的画板、动效的场景、文档里的标题都没有地址；没有"复制链接"；Claude Code 的回答里只有 http(s) 链接能点，所以它没法让人一键看到它改的那一页。

## 2. 选项

- **每种类型一套片段**（照原版：`#slide-3`、`#artboard-x`、`#scene-y`）：要给每种类型定词、写解析，Claude Code 要学六套写法；看板的 `#` 已经交给页面自己（`dash.setLink`），会冲突。
- **沿用各类型自己的查询键，补齐缺的**（画布加一个、动效加一个）：还是六套写法，而且各键的含义不同（`s` 是幻灯片 id，`t` 是标签页 id，`v` 是视图名）。
- **一个键，按文件指页**（选这个）：`?p=<项目>&at=<文件>`。每种类型的"一页"本来就是一个文件（画板 `x.dc.html`、幻灯片 `slides/<id>.html`、标签页 `tabs/<id>.md`、场景 `scenes/<id>.html`、数据来源 `datasets/<id>.json`），Claude Code 写的就是这些文件，所以它不用学新词；编辑器也已经有"按文件显示"这张表：运行结果里点改动的文件用的 `LOCATE`（`locate.ts`）。文档的标题用 `#<锚点>`，和 `[x](tab.md#slug)` 同一套 GitHub 锚点（[docs-comments.md](./docs-comments.md) §4）。

## 3. 决定

- **地址**：core `pageLink.ts` 的 `pageHref(project, file, anchor)` 写、`readPageHref(href)` 读，键名 `PAGE_AT = 'at'`。`at` 只收项目内的相对路径（`isPagePath`：不带 `..`、不以 `/` 开头、没有协议）。
- **打开时**：`Console.tsx` 在类型的编辑器挂上后调 `applyPageLink(kind)`：等这种类型准备好（`READY` 表：画布量好视口、动效挂上播放器），在画布第一次适配之后用 `LOCATE` 显示那个文件，文档带锚点时走 `followDocLink` 滚到标题；最多等两秒，找不到就提示一次、从开头打开。显示之后把 `at`（和用掉的 `#`）从地址里拿掉，之后由各类型自己的键（`s`、`t`…）记住位置，所以两套地址不会打架。幻灯片的 `LOCATE` 改走 `goToSlide`，地址里的 `s` 跟着变（运行结果里点改动的幻灯片也一样）。
- **复制链接**：`ItemMenuItems` 加 `onCopyLink`，幻灯片缩略图、动效场景、文档标签页的菜单都有；画布、幻灯片、动效舞台上画板 / 页的右键菜单也有。宿主里不给（地址是宿主的，复制出来的打不开）。看板只有一页，不给。
- **Claude Code**：每次委托都带 `pageLinkNote`（只举打开的那种项目的例子，用那种项目自己的词：设计系统不会被叫作画板；设计系统没有按文件分的页，不带这段），六个技能各有一段 "Pointing at a page"：回答里提到它做的页时写成 `[文字](?p=<项目>&at=<文件>)`。对话记录认这种链接（`Transcript.tsx` 的 `ReferenceHost.linkTarget` → `followPageLink`）：同一个项目原地显示那一页，别的项目整页打开。其余相对链接仍然只留文字。

## 4. 不做 / 还开着

- 设计系统没有"一页一个文件"（页面由 `tokens.json` 等生成），`LOCATE` 是 `null`，链接只到项目；它自己的 `?v=` 照旧。
- 画布的页（`pages`）没有文件，链接到页里的某块画板就会切到那一页。
- 宿主消息 `location` 仍然只带 `?p=` 和 search，不单独报 `at`（`at` 用完就从地址里拿掉了）。
- 画布的链接卡片（[canvas-sections.md](./canvas-sections.md)）以后可以带 `at`，指到另一个项目的某一页。
- 命令行和 MCP 的 `open` 还不收 `at`。
