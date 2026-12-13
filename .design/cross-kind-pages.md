# 跨类型页面互转：一页 / 一个场景 / 一块画板，发送或粘贴成另一种类型的一页

状态：**第 1 期已实施**（页面级六向互转、Send to…、跨类型页面复制粘贴、资源复制、转换报告、`e2e/cross_kind_pages`）；整份动效 → 幻灯片是第 2 期方案。需求见 #572。先例是 [deck-to-motion.md](./deck-to-motion.md)（整份 deck → 动效），这份把它推广到页级和反方向。

## 1. 要解决的问题

幻灯片的一页、动效的一个场景、画布的一块画板，本来就是同一种东西：一个固定尺寸的页面，闭包的 HTML/CSS 子集，内联样式、内联颜色和字体、一段 HTML 当真相。人做完了其中一种，经常想拿它去另一种里用：

- 一段动效里的一页，想拿去做幻灯片的一页；
- 画布里排好的一块画板，想变成幻灯片的一页；
- 幻灯片的一页，想拿去画布里继续做大图；
- 反过来一样。

今天只有"整份 deck → 一个新的动效项目"。反方向、页级、以及"复制一页到另一个项目里"都没有。人要重建一遍。

这不是新的渲染模型，也不是新的文件格式：三种页本来就能互相读懂。**转换是页面内容 + 目标元数据的一次适配**，丢掉的要列出来。

## 2. 决定

| 问题 | 决定 |
|---|---|
| 同一个项目里换类型？ | **不存在**：一个项目就是一种类型。Send to… 总是写一个**新的同级项目**；要放进已有的项目，用复制粘贴。同类型内用已有的 Duplicate。 |
| 入口 | 页 / 场景 / 画板的菜单里三项 **Send to Slides / Motion / Canvas…**（画布另在属性面板里有同样三个按钮）；以及页级的 **⌘C / ⌘V**（复制当前页，到打开的项目里粘贴为新的一页）。 |
| 转换在哪 | 核心的纯函数 `convertPage`（`packages/core/src/crossKind.ts`），编辑器、服务端、测试共用。服务端只负责读写文件、复制资源和回滚。 |
| 目标尺寸 | Send to… **用来源页自己的尺寸建目标**（deck 可以是 1200×760，动效格式也是），所以不缩放；粘贴进已有 deck / 动效时用目标的固定尺寸，按 `adaptSize` 改写长度（§5），不裁内容。 |
| 源项目 | **只读**。Send to… 不改来源；粘贴只写打开的项目。 |
| 失败 | 新项目整目录回滚；粘贴把已写的页面文件删掉、索引不动（已复制的资源可能留下，和服务端上传一致）。 |
| 撤销 | 一次粘贴是一步撤销（见 §8）；新项目不是撤销的对象，它本来就不改当前作品。 |
| 报告 | Send to… 在新项目里写 `CONVERSION.md`；粘贴在 toast 里说明有几处变化（详细行在 `CONVERSION.md` 的同一套词里，中英文成对）。 |
| 不覆盖 | 新页 / 新场景 / 新画板都取一个新 id，不覆盖任何已有内容。 |

## 3. 单位与六向矩阵

| 类型 | 一页是 | 索引 | 尺寸来自 |
|---|---|---|---|
| Slides | `slides/<id>.html`：恰好一个 `<section id>` | `deck.json` 的 `order` / `sections` / `cover` / `faces` / `size` | `deckSize(deck)`（默认 1920×1080） |
| Motion | `scenes/<id>.html`：一个带时间的 `<section>` | `motion.json` 的 `order` / `formats` / `fps` / `faces` / `cover` / `audio` / `speed` / `loop` | `formats[primaryFormat].size` |
| Canvas | `<Name>.dc.html`：`<x-dc>` 里的模板，根元素是画面 | `canvas.json` 的 `boards[file] = {x,y,w,h,title,…}` / `order` / `notes` | `boards[file].w/h`（根元素自己写宽高） |

| 从 \ 到 | Slides | Motion | Canvas |
|---|---|---|---|
| **Slides 页** | Duplicate | 同一段标记；`data-transition` 词保留、`data-build-in` 步骤变成定时 `data-in`，补 `data-duration` / `data-transition "<kind> 500ms"` | `<section>` 变成画板根元素；deck 的 `faces` 写进画板 `<head>`；`<aside>` 备注变便签 |
| **Motion 场景** | 去掉 `data-duration` / `data-transition` 的时长 / `data-in` / `data-out` / `data-keys` / `data-only` / `data-<format>` / `data-seek`；过渡词保留在幻灯片上 | Duplicate | 场景根元素变成画板；时间属性丢掉并报告；备注变便签 |
| **Canvas 画板** | 模板根 → `<section>`；`{{洞}}` 用 `data-props` 的默认值填上；`<helmet>` 的样式丢掉并报告；本地 / Google 字体进 deck 的 `faces` | 同 Slides，再加默认时长 3 s、无 build | Duplicate |

**整份项目**：[deck-to-motion.md](./deck-to-motion.md) 的 deck → 动效已存在；第 2 期做 **Motion → Slides**（一个场景一页，时间丢掉，备注变讲者备注，整份 deck 用动效主格式的尺寸）。Slides → Canvas 的整份项目转换不在计划里：页级 Send to… 一次一块画板已经覆盖了它的用途。

## 4. 每一向做什么

### 4.1 Slides ↔ Motion

两边的页是同一个闭包子集，差别只在时间轴：

- 幻灯片 → 场景：`data-transition="fade|push|magic"` 变成 `data-transition="fade|push|magic 500ms"`（magic 在动效里按 fade 播，报告里说明）；`data-build-in="<preset> [order N] [auto]"` 按 [deck-to-motion.md](./deck-to-motion.md) 的分组变成 `data-in="<preset> @<时间>"`；场景时长 `3s + 步数 × 1s`；`<aside>` 原样；`<x-embed>` 加 `data-seek`。
- 场景 → 幻灯片：`data-transition="<词> [时长]"` 只留词，未知词丢掉并报告；`data-duration`、`data-in`、`data-out`、`data-keys`、`data-only`、`data-<format>`、`data-seek` 全部去掉并逐项报告（几处入场、几处出场、几段关键帧、几个格式覆盖）；`<aside>` 原样。
- 备注、字体（`faces`）、图片 / 链接页副本都跟着走。

### 4.2 Slides / Motion ↔ Canvas

画板是模板，页是闭包子集，差别是"模板 vs 成品"：

- 页 → 画板：`<section>` 换成画板的根 `<div>`，保留背景、颜色、字体、内边距、flex / gap 等页面样式；去掉 `id`、`data-transition`、`data-build-in`、`data-in` 等页 / 时间属性（报告）；`<aside>` 变一块便签放在画板右侧（便签文字做转义，保留换行）；`faces` 里 Google 字体的 `<link>` 和本地字体的 `@font-face` 写进画板的 `<head>`，本地字体文件复制进目标。
- 画板 → 页：模板根换成 `<section>`（或包在 `<section>` 里，见下），`{{洞}}` 用 `data-props` 的默认值填文字和属性；`<sc-for>` / `<sc-if>` 保留其子元素一次并报告"循环 / 条件的语义没有保留"；`<helmet>` / `<style>` / `<script>`、事件、`$time` 不运行，报告；`data-props` 的值已经烘进画面，目标里不再有 Tweaks。
- 画板里的 `<x-embed>` 在画布上本来就不运行（[cross-kind-embedding.md](./cross-kind-embedding.md) §5.1）。离开画布到页上时它反而能运行（幻灯片 / 动效的子集认识它），`src` 指向的副本一起复制，所以 `uploads/` 下的画板 / 看板副本照常带过去；反过来（页 → 画板）`<x-embed>` 变成不运行的元素，报告。

### 4.3 Canvas ↔ Canvas、Slides ↔ Slides、Motion ↔ Motion

同类型就是复制：新 id、同一段标记、索引里插在原页之后；画板的新位置在原画板右侧、便签跟着；不经过适配器，也不需要报告。

## 5. 尺寸与比例

- **Send to…**：目标用来源页的尺寸。1920×1080 的幻灯片 → 1920×1080 的动效格式 / 画板；1200×760 的画板 → 1200×760 的 deck（`deck.json.size` 本来就允许任意尺寸）。`adaptSize` 不介入，像素原样。
- **粘贴进已有项目**：目标尺寸是 deck 的 `size` 或动效主格式。比例相同、尺寸不同：用 `adaptSize` 把 px 长度按目标改写（宽按宽比、高按高比、字号 / 圆角 / 间距按较小者），根元素的宽高改成目标尺寸，这是产品里换页面尺寸已有的行为（[size-adapt.md](./size-adapt.md)）。比例不同：仍用 `adaptSize`，因为它在两个轴上分别缩放、字号取较小比例，文字不会溢出；报告里给出 `源尺寸 → 目标尺寸` 和比例变化，超过 `ADAPT_RATIO_LIMIT` 时提示"版式可能需要重排"（不自动裁切、不静默留白）。
- 画布没有固定尺寸：粘贴进画布时新画板用来源页的尺寸，不缩放。

> 第 1 期没有做"等比缩放 + 居中留边"的第二种模式。`adaptSize` 是产品已有的尺寸适配，选它意味着和"换页面尺寸"看到的结果一致；如果人更想要留边，后续把它做成粘贴时的一个选择，而不是默认。

## 6. 元数据：带什么、丢什么

| 元数据 | Slides → Motion | Motion → Slides | Slides/Motion → Canvas | Canvas → Slides/Motion |
|---|---|---|---|---|
| `<aside>` 备注 | 原样 | 原样 | 变便签（画板右侧） | 无（报告） |
| 过渡 | 词 → `<词> <时长>` | 词保留，时长丢 | 丢（报告） | 无 |
| build 步骤 | → 定时 `data-in` | 无 | 丢（报告） | 无 |
| 时长 | 由 build 推出 | 丢（报告） | 丢（报告） | 无 |
| 入场 / 出场 / 关键帧 | 无 | 丢并计数（报告） | 丢并计数（报告） | 无 |
| 格式覆盖 `data-<format>` / `data-only` | 无 | 丢（报告） | 丢（报告） | 无 |
| 字体 `faces` | 带上 | 带上 | 写进画板 `<head>` | 本地字体复制并进 deck `faces`；Google 字体进 `faces` |
| deck 分节、封面、隐藏页 | 分节 / 封面丢（单页离开 deck）；隐藏页跳过并报告 | — | 同左 | — |
| 动效 audio / loop / speed / cover / 多格式 | — | 丢（报告） | 丢（报告） | — |
| 画板模板逻辑、脚本、事件、Tweaks | — | — | — | 静态化：洞填默认值，循环 / 条件保留一次，其余丢掉（报告） |
| 图片 / 字体 / 链接页副本 | 复制 | 复制 | 复制 | 复制 |

"丢掉"永远有一条报告，没有静默丢内容。

## 7. 资源

转换器返回被引用的相对路径（`img[src]`、`x-embed[src]`、`data-poster`、`poster`、`faces[].src`、`imports[].path/poster`，以及画板 `<helmet>` / `head` 里的 `url(...)` 和 `src`），服务端 / 编辑器把这些文件按**同样的相对路径**复制进目标项目（`uploads/`、`assets/`、`fonts/`、`ds/`），目标已有同名文件就不覆盖。绝对 URL 原样保留并列进报告。链接页的整目录（`uploads/linked/<id>/`、`uploads/<来源>-<画板>/`）整个复制，和 [deck-to-motion.md](./deck-to-motion.md) 一样。

## 8. 入口与人的控制

- **Send to…**：幻灯片条的页菜单、动效时间轴的场景菜单、画布的右键 / 属性面板。子菜单三项：Slides / Motion / Canvas（当前类型那项不出现，同类型用 Duplicate）。点开一个小对话框：目标类型、新项目名（默认 `<项目>-<类型>`，重名加后缀）、确认；完成后打开新项目，用 toast 给摘要。源项目不变。
- **复制粘贴**：选中一页 / 场景 / 画板按 ⌘C（页级的焦点在条 / 时间轴 / 画布上的画板，不是元素），或在幻灯片条目 / 场景菜单里点“复制这一页”。打开任意类型的项目按 ⌘V：转换并在当前页之后插入新的页 / 场景 / 画板，选中它；资源复制完再落盘。页级剪贴板同时存进 `sessionStorage`，所以**打开另一个项目（整页重载）后仍然能粘贴**；系统剪贴板里只放一段可读文本作提示，不依赖它。
- **粘贴位置与重放**：幻灯片与动效沿用新建页的 `pageInsertIndex`，按目标项目当前页的首个匹配项定位，找不到就追加。写回重放遇到已存在的粘贴 id 时，幻灯片先去掉它再定位；动效先在原顺序上定位再去掉它。例如 `[copy, a, b]` 在 `a` 后重放 `copy`，前者得到 `[a, copy, b]`，后者得到 `[a, b, copy]`。这里只共用位置计算，不统一索引更新时序。画布按空间摆放。
- **失败**：Send to… 删除半成品目录并报错，源项目还在；粘贴写失败时把已写文件删掉、索引回滚，toast 报错。
- **撤销**：粘贴是一步撤销，把新页从索引里拿掉；幻灯片走 `deck.json` 的 batch 撤销，文件一起删掉，动效 / 画布的索引撤销后可能留下一个看不见的页文件（和新建一页的行为一致）。复制进来的资源不进撤销（和服务端上传一致），报告里说。

## 9. 代码在哪

| 位置 | 内容 |
|---|---|
| `packages/core/src/crossKind.ts` | 纯函数：`PageUnit`、`convertPage`、`uniquePageId` / `pagePath`、六向映射、`adaptSize`、资源收集、`PageLoss` 条目 |
| `packages/core/test/crossKind.test.ts` | 六向 + 尺寸 + 元数据 + 资源 + 幂等的单元测试 |
| `apps/server/src/routes/convertPage.ts` | `POST /api/projects/:p/convert-page`：读来源页和索引，建新项目、写页 / 索引 / 资源 / `CONVERSION.md`，失败回滚；`POST /api/projects/:p/copy-assets`：把粘贴页引用的资源从来源项目按路径复制进当前项目 |
| `apps/editor/src/components/SendTo.tsx` | Send to… 的菜单项、属性面板按钮和对话框 |
| `apps/editor/src/pageClipboard.ts`、`clipboard.ts`、`actions.ts`、`components/Overlays.tsx` | 页级复制粘贴、`sessionStorage` 持久化、⌘C / ⌘V、右键菜单 |
| i18n `slides` / `motion` / `canvas` / `errors` 区域 | 入口、对话框、报告行 |

## 10. 验收与测试

- `pnpm test` 的单元测试覆盖六向：目标单元数量 / 顺序、文字与图片、尺寸、备注、过渡 / build / 时长映射、去掉的时间属性、资源清单、源字符串不变、同尺寸幂等。
- `e2e/cross_kind_pages`（含分节起点移动、粘贴位置与撤销）：每种 Send to… 打开目标项目并断言页面；跨类型 ⌘C / ⌘V 粘贴；源项目不变；撤销；失败回滚；资源复制。50 页的核心转换实测：slide→motion 90.5 ms、slide→canvas 67.9 ms、motion→slide 26.1 ms、canvas→slide 30.5 ms（同进程，本机）。
- 反向检查：把这些转换函数换成恒等函数时，新检查失败。

## 11. 不做 / 还开着

- 不做任意 HTML 到设计元素的逆向解析；输出仍是同一个闭包子集，不改模型。
- 不做跨项目的活引用（[cross-kind-embedding.md](./cross-kind-embedding.md) 的"链接的页面"另有一套复制 + 记录；这里是"转换后自足"）。
- 不引入第二套渲染器：沙箱运行时仍是唯一的渲染。
- Motion → Slides 整份项目是第 2 期；Slides → Canvas 整份项目没有计划。
- 等比留边模式、粘贴时的目标页选择（插在哪一页之后）、以及 Send to… 时手选目标尺寸，等用起来再定。
- 自动更新来源（转换后两边独立）不做：和 deck → 动效一致。
