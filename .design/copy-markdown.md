# 复制为 Markdown

状态：已实施。

## 1. 问题

人想把作品里的文字贴到别处（Notion、GitHub、聊天、另一个 AI），而不是存一个文件再打开。文档早就能"复制为 Markdown（当前标签页）"，但整篇不能复制，其他有文字的类型也没有；剪贴板在宿主框架或纯 HTTP 地址下会失败，失败时只有文档一处会退回下载。

## 2. 决定

一项"复制"，挂在每个类型自己的导入 / 导出菜单（`FileMenu` 收到的 `ExportItem` 列表）里，命令面板里有同名命令；同一条剪贴板路径、同一组提示。

| 类型 | 菜单项（id） | 读法 |
|---|---|---|
| 文档 | 复制为 Markdown（当前标签页）`copy-md`、全部复制为 Markdown `copy-md-all` | 文档本来就是 Markdown：走 `docToMarkdown`，和"Markdown"下载的是同一份文字（标题层级理顺、标签页成章节） |
| 幻灯片 | 当前幻灯片 `copy-md`、全部 `copy-md-all` | 整套走已有的 `deckToMarkdown`（和 Markdown 下载相同）；单页是 `slideToMarkdown`：页标题作 `#`、正文、讲稿作引用；隐藏的页被点名时照样读 |
| 画布 | 当前画板 `copy-md`、全部 `copy-md-all`，另加"Markdown"文件 `md` | core `canvasMarkdown.ts`：每块画板以它的名字作标题，下面是画板显示的文字（`bakedBoardHtml` 用 props 的默认值填洞、`<sc-for>` 每行都写出来，脚本、helmet、图形、图标不出现）；多页时每页再加一级标题；隐藏画板不进"全部"。画布级条目（便签、形状）是设计者的批注，不算作品，不复制 |
| 设计系统 | 复制 README（Markdown）`copy-md` | README 本来就是 Markdown，原样复制（含生成的附录：它是文件的一部分，复制不替人删内容） |
| 看板 | 不给 | 页面文字由脚本在运行时拼出，静态源文件里读不出一篇像样的文档 |
| 动效 | 不给 | 作品是视频，文字按时间出现、常被拆字，不是一篇文档 |

"当前"和"全部"并列给出，不做选择器：当前那一项最常用，"全部"是一次点击；两项名字里写明范围（一词一义：tab / slide / artboard）。

命令面板：`copy.markdown` 跑当前类型的 `copy-md`，`copy.markdownAll` 跑 `copy-md-all`（core `palette.ts` 注册，编辑器 `palette.ts` 的 `EXPORT_ITEM` 映射），标题直接用菜单项的名字而不是"导出为 …"，所以两处叫法相同；菜单没有这一项时命令灰掉。

命令行：画布加了 `export --as md`（菜单的 `md` 项，整块画布），幻灯片和文档原来就有。复制本身不进命令行——终端里要的是文件。

## 3. 剪贴板与降级

编辑器 `copyMarkdown.ts` 的 `copyMarkdown(text, name)` 是唯一入口：

1. 安全上下文里有 `navigator.clipboard`：`writeText`。
2. 否则（纯 HTTP 的局域网地址、宿主框架没给 `clipboard-write`）：`@tingly/ui` 从 Tingly Box 搬来的 `writeToClipboard`，隐藏文本框加 `execCommand('copy')`，并在 copy 事件里直接写 `clipboardData`（对话框抢焦点时也能写进去）。
3. 两者都失败：把同一份文字下载成 `<名字>.md`，提示说明改为下载。

成功提示"已复制为 Markdown"；没有文字时报"这里没有可复制的文字"而不是放一个空剪贴板。

## 4. 只读与 content.json

复制不写项目，所以只读预览（`?preview=1`）和可编辑的编辑器走同一套实现，照样可用；它跟别的导出一样受 `features.export` 控制。

启用了 `content.json` 的作品（画布、幻灯片），页面里只写着键（`data-t`）。复制前用 `withContentWords()` 把源语言的文字写进页面（core `fillContent`，和 PPTX 导出相同），所以复制出来的是人看到的字而不是键。文档没有 content.json。幻灯片的 Markdown 下载也走这一步。

## 5. 图片与路径

图片写成 Markdown 图片，路径保留项目内的相对路径（`uploads/x.png`），和 Markdown 下载一致；剪贴板里装不下文件，下载 `.zip` 才带图片。

## 6. 未做

- 动效场景的文字、看板运行后的文字。
- 设计系统其他视图（组件说明卡片）的复制。
- 复制成富文本（HTML）；公众号那条路径已有自己的富文本复制。
