# 看板的“短片”与对原版 Data 的跟进

状态：已实施（短片、页面语言、来源链接、显示中的数字）；其余见“没有跟进的”。

## 问题

原版的 Dashboard 类型在 2026-12 的版本里改名为 **Data**（技能仍叫 `dashboard`），SKILL 重写，并加了一种会播放的看板：**Visual short**，几章一个舞台，每章一张图随字幕长出来，一两分钟讲完一个发现。资料在 `tingly-dev/claude-design-artifact` 的 `artifact/claude-dashboard/`（`CHANGES-2026-12-15.md`、`type/reference/visual-short*.md`）和 `artifact/MOTION.md`。

Tingly Design 的看板是原版存储文档的文件版（`dash.json`、`datasets/`、`files/`），运行时是自己的沙箱框架。要回答的是：改不改名；短片放在哪一层；原版新增的存储字段和检查回路哪些在这里有对应，哪些没有。

## 决定

### 不改名

类型名留 “Dashboard / 看板”，kind id 留 `dashboard`。理由：

- 一词一义（`.design/ux-principles.md`）：项目里 `data/` 已经是“带进来的数据文件”的文件夹，数据模式（`dash.bar.dataMode`）也已经用了“数据”这个词；类型也叫 Data 会让“数据”同时指类型、文件夹和模式。
- 原版自己的技能名、文件夹名都没改，改名只在它的类型目录里。我们这里 kind id 遍布 `Record<ProjectKind, …>` 表、命令行、旧项目和 zip 包，改它只有成本没有收益。
- Claude Design 包（`claudeDesign.ts`）认的是存储文档的形状，不是类型名，所以不受影响。

### 短片是一种页面写法，不是新的项目类型，也不是编辑器里的播放器

原版把短片完全写在页面代码里（骨架 HTML/CSS 加一段引擎脚本），看板本身只负责三件事：在有人看来源、评论或手改时让它停住；每个标注的数字照常核对；打印时每章一页。我们照这个分层：

- **页面写法在技能里**：`.claude/skills/dashboard/reference/visual-short.md`，一份能跑的三个文件（`index.html`、`vs.css`、`vs.js`），分成“这一部作品”（calc、`fmt`、`draws`、`scenes`）和“引擎”（照抄）。放在 `reference/` 下，MCP 的资源和 `skills` 拷贝会一起带上。e2e 直接从这份 Markdown 里取出代码跑，文档里的代码就是测过的代码。
- **运行时只加一个属性**：`#dash-root[data-dash-hold]`，值是停住的原因（`look`：来源或代码面板开着；`data`：数据模式；`export`、`print`：正在存 PNG / PDF），可以同时有几个。引擎看到它就暂停，把每一章画完整；属性去掉后，原来在播的继续播。存 PNG 和 PDF 时，运行时先挂上 `hold`，等两帧再画，所以导出的永远是完整的一章而不是半截动画；打印用的副本里去掉这个属性。
- **舞台让开请求栏**：编辑器的请求栏浮在框架底部。编辑器量出它盖住了多少（`dash-foot` 消息，栏变高、挪进对话栏时再发一次），运行时写成 `#dash-root` 上的 `--dash-foot`，引擎算舞台高度时减去它。这对任何想占满一屏的页面都有用，所以是通用变量，不是短片专用。
- **数据来源指向一章**：来源面板悬停或打开一个来源时运行时会给它的标注加 `data-dash-spot`（原有行为）；引擎看到亮起的标注不在当前章，就翻到画它的那一章。这是原版没有的，因为在这里数据来源就在舞台旁边。
- **编辑器不加按钮**：播放、上一章、下一章、章节条和字幕开关都在作品里。看板的顶栏不知道页面是不是短片，也不需要知道。

和原版的差别，都出于运行环境不同：

| 原版 | 这里 | 为什么 |
|---|---|---|
| `dash.draw` + `data-draw`（一个写入者） | 一个 `dash.onData` 回调里按 `draws` 表画完整，再填数字、算时长、放回当前时刻 | 我们的运行时没有 `dash.draw`；`onData` 在数据、筛选、主题、宽度变化时都会跑，效果相同 |
| 朗读（`data-read*`、`tts`、按语音调速） | 没有 | 沙箱框架没有语音能力；引擎去掉了相关状态，时长只按每秒 15 个字符算 |
| 打印时 `beforeprint` 重新排版 | `@media print` 里把章节和字幕排成一列（`order` 由脚本写的 `--i` 决定），每章一页 | 我们的 PDF 是把页面复制成静态文档交给服务端的 Chrome 打印，副本里没有脚本 |
| 舞台高度按 claude.ai 的滚动容器算 | 按框架视口算（`innerHeight`） | 看板在自己的 iframe 里，文档本身就是滚动容器 |

### 原版新增的字段：跟进三个

- **`dash.json` 的 `lang`**（原版 `dash/meta.lang`）：页面用什么语言写。设在 `#dash-root` 上，不设在 `<html>` 上，因为框架的 `<html lang>` 是编辑器界面语言，框架自己的错误提示照它说话。`settingsProject` 报给 Claude Code，Claude Design 包两个方向都带上。
- **数据集的 `link`**：数据所在表格或文件的地址。只接受 http(s)、不带账号密码（`datasetLink`），在数据来源里显示为“打开数据的出处”。
- **`.runs.json` 的 `figures`**（原版的 `page` 文档，只取其中的数字）：每个标注的数字现在显示成什么，带 `source`、`field`、`where`/`row` 和最近的 `id`，最多 300 条，只在页面数据到齐时写。原版的交接要求“说出哪些数字变了、从多少变成多少”，我们给 Claude Code 的就是这份前后对照的材料；技能和 `DASH_SYSTEM` 都要求它这么说。

## 没有跟进的

| 原版 | 为什么不做 | 以后 |
|---|---|---|
| 认证查询（certified queries）、共享连接器（`dash/settings.shared`）、`dash/certification` | 都依赖组织和服务端代跑；这里的查询在本机服务端用本机文件跑，没有“别人的权限” | 嵌进有组织概念的宿主（Tingly Box）时再看 |
| `store` 来源（读者在页面上保存的行） | 要一套按人的写入权限和存储，超出“文件即项目” | 开放 |
| `data-embeddable` 和 `#<id>` 只显示一部分 | 我们的“链接页面”（`.design/cross-kind-embedding.md`）以整个看板为单位 | 若要嵌入单张图，在 `linkedPage.ts` 的 `pagesOf` 加看板的部件 |
| 数据集的 `fixed` | 这里一个不带 `request` 的文件数据集就是固定数据，带 `request` 的是暂停的查询，已经能分清 | 无 |
| `langs`（查询参数是什么代码） | 唯一的连接器是 SQLite，参数永远是 SQL | 加第二种查询语言的连接器时 |
| `one-writer`（`<meta name="dash-one-writer">`、手改时写入冲突） | 页面文件由编辑器的写回引擎和版本管，没有多人同时写同一页的场景 | 无 |

## 仍然开放

- 短片目前只能由 Claude Code 按技能写出来；“新建看板”的模板里没有短片，是有意的：一个空的短片没有可讲的发现。
- 字幕的朗读：若宿主将来给框架语音能力，引擎要加回原版的 `data-dash-read-phase` 那套状态。
- 嵌在幻灯片里的冻结看板（`XDash`）跑的是同一页代码，会停在标题章；要在幻灯片里播放短片，需要讲清楚幻灯片的构建步骤和短片章节谁管时间。
