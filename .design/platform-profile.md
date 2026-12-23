# 平台档案：把设计系统收窄到一个发布平台

状态：**已实施**（微信公众号一个档案：核心的数据与检查、设计系统页与公众号预览的提示、给 Agent 的说明；八套公众号风格；`::: tip` 容器；校验器的结论；未做的见 §9）。起因是 issue #999：微信的支持长成了三块互不相识的东西，效果不好。现行的公众号导出见 [wechat-export.md](./wechat-export.md)，文档穿设计系统见 [doc-design-system.md](./doc-design-system.md)。

## 1. 问题（试用得到的根因）

拿一篇技术文章（标题、引用、表格、代码、列表、链接）走“内置 WeChat 风格 → 预览 → 复制”这条路：

1. **约束不是设计系统的概念。** 平台的限制散在三处：`docDecor.ts` 的属性白名单（对所有平台一刀切）、`wechatHtml.ts` 的不变量测试、WeChat 风格自带的一段说明文字。一套为公众号做的品牌系统没法声明“我是给公众号的”，所以字体被平台丢掉、栏宽不是 677、渐变底在平台深色模式下看不清，都没人告诉作者，直到贴进后台。
2. **检查是空的。** 设计系统的 Issues 页只管 tokens.json 读不读得懂；Agent 的说明也不知道某套系统是给公众号的，改完没有任何反馈。
3. **内置风格自己就违反平台的规矩。** 它的链接用平台绿 `#07c160`，在白底上对比度只有 2.3:1（平台自己的链接色是 `#576b95`，约 5.5:1）：正文里的链接在手机上几乎看不清。这是第一次有检查可跑才发现的。
4. **只有一个风格。** 所有文章长一个样；这一条留作后续（§6）。

## 2. 决定：档案是对系统的收窄，不是更大的系统

> 微信设计系统 = 一套普通的设计系统 + `tokens.json` 顶层的 `"platform": "wechat"`。

没有新的项目类型、没有新的文件、没有第二套 token。档案是核心里的一张数据表（`packages/core/src/platformProfile.ts` 的 `PLATFORMS`），按系统声明的名字去查：

| 字段 | 微信 | 用在哪 |
|---|---|---|
| `column` | 677 | 栏宽（`doc-column`）与装饰里超宽的 `width` |
| `body` / `minLine` | 14–18px / ≥1.4 | 手机上读得下去的正文 |
| `minContrast` | 4.5 | 正文、链接、次要文字对页面色 |
| `ownFonts` | 是 | 平台画自己的字体，系统的字体不带进文章（导出本来就不写 `font-family`；现在在预览里说出来） |
| `refuse` | 渐变 | 平台深色模式会把渐变底上的字变得看不清 |

声明放在 **tokens.json** 而不是 design-system.json：文档穿系统时拷走的是 tokens.json（`ds/<name>/tokens.json`），声明随副本走，文档与导出不必回头读系统的索引。未知的名字在 Issues 页里说明原因并忽略（和别的读不懂的 token 一样）。

`checkPlatform(profile, look, tokens)` 是纯函数，输入是文档读到的那份 `DocLook`，返回**数据**（`PlatformFinding`：`fonts` / `dark` / `column` / `body` / `line` / `contrast` / `refused` / `wide`，各带 `warn` 或 `note`）。核心不带文案，编辑器用 `ds.platform.*` 说成话。

## 3. 谁读这张表

- **设计系统的“文档”页与“问题”页**：声明了平台的系统在顶上多一块“面向微信公众号”：平台的栏宽、逐条的发现，没有就说没有（`PlatformNote`）。
- **公众号预览**：不管文档穿的系统有没有声明，导出的目的地就是公众号，所以预览拿微信档案去读文档**正穿着**的系统，把发现列在改动清单下面（`PlatformFindings`）。没穿系统（文档自己的样子）没有这一行。
- **Agent**：`settingsProject` 报告 `platform`，设计系统的系统提示和 `design-system` skill 写明各条限制；改完看“文档”页的发现。
- **内置的 WeChat 风格**写入 `"platform": "wechat"`（`LookData.platform`），并且自己通过检查（单测）；它的链接改为平台的链接蓝。

预览如何如实呈现平台：预览的页面本来就放平台的默认字体栈在 body 上、文章只写内联样式（wechat-export.md），这里不变；新增的是“系统里哪些东西到了平台会变”的清单。

## 4. 考虑过没选的

- **做成新的项目类型 / 新的“微信设计系统”文件格式**：违背“特化而非超越”，并且每个跨类型的矩阵都要再加一列。
- **把约束写进 design-system.json**：文档拿不到（只拷 tokens.json）。
- **让档案去改写系统的值（自动修）**：值是作者的；档案只说话，改由人或 Agent 决定（“AI 干活、人掌控”）。
- **把 `docDecor` 的白名单按平台切开**：白名单已是各出口的交集，更窄的属性限制没有证据（没有后台实测），先只加有依据的一条（渐变）。

## 5. 推广到别的平台

加一个平台是：在 `PLATFORMS` 里加一行（栏宽、字号区间、对比度、是否自带字体、拒绝的值）、`ds.platform.name.<id>` 与 `ds.platform.code` 里用得到的词、一个把该平台的风格装进来的内置风格。小红书图文（定宽图片版面，不是流式文章）与邮件 HTML（要表格布局、客户端各异）约束的形状不同，字段会不够用；先不为它们预留字段，等第二个平台真来了再扩。

## 6. 更多公众号风格

作者的 vscode-wechat-md 有 8 套主题（其实只是一组变量：强调色、文字色、代码底、引用底、标题字号与标题底）。它们成了 7 套带 `"platform": "wechat"` 的普通设计系统，加上默认的 WeChat 共 8 套（`wechat`、`wechat-elegant` / `-modern` / `-minimal` / `-tech` / `-claude` / `-pikachu` / `-blue`），都在“平台”组里，和别的风格一样装入、一样选；没有新机制，只是 `looks.wechat.ts` 里的数据，由默认的 WeChat 风格改出（`wechatVariants`）。

**每套都过 `checkPlatform`**（`platformProfile.test.ts` 逐套断言没有 `warn`），不合规的值改了，改动写在该风格自己的说明里（README，中英文）：

| 风格 | 原值的问题 | 调整 |
|---|---|---|
| elegant | 强调色 #8b7355 作文字 4.4:1 | 链接与标题用 #7a6347（5.6:1），原色留作引用竖线 |
| modern | 深色代码块（#1e293b）下文字是深色；标题底是半透明 | 代码块改浅色（文档的代码文字只有一个颜色）；标题底改实色 |
| minimal | 无 | 灰色强调色只作竖线，链接用 #4b5563 |
| tech | 强调色 #8b5cf6 对深页面 4.1:1 | 文字提亮为 #a78bfa（6.5:1）；页面是不带渐变的纯深色，另带一条“深色”提示 |
| claude | 陶土橙 #d97757 作文字 2.9:1；标题底半透明 | 文字用 #a84e2e（5.2:1），原色留作竖线；底改实色 |
| pikachu | 红 #ee1c25 作文字 4.2:1、橙色三级标题 2.2:1；标题底半透明 | 文字用 #cf0f18（5.5:1）与 #a85800（5:1）；底改实色 |
| blue | 无 | 无 |

半透明底统一改实色：平台的深色模式对半透明底的反色不可预期。检查只读文字对**页面**的对比度，标题自带底色上的文字是手工核过的（modern 的标题底因此从 #e7eefc 浅到 #eef3fe）。

## 7. 容器：`::: tip` … `:::`

公众号文章常用的提示框、卡片、居中块，沿用作者插件已有的写法：

```
::: tip
内容仍是普通 Markdown：**加粗**、[链接](https://example.com)、列表。
:::
```

名字是封闭目录：`card`、`center`、`tip`、`info`、`warning`（`splitContainers`、`WECHAT_CONTAINERS`，`wechatHtml.ts`）。选它而不是 GitHub 的 `> [!TIP]`，原因：仓库的文档 Markdown 里**没有**任何这类扩展（没有指令也没有提示框），两者都是新增，那就取作者已经在用的、已有测试夹具的一种；`> [!TIP]` 在别的 Markdown 工具里会退化成一个怪引用，`:::` 退化成两行字，同样可读。

输出满足公众号约束：一个带内联样式的 `<section>`，没有 class、没有阴影（插件的卡片带 `box-shadow`，没有平台保留它的依据，去掉）；颜色来自文档穿的系统（引用的底与竖线、代码的底、链接色、页面色），`warning` 是固定的琥珀色（深色页面用深琥珀底）。标签文字（💡 提示 / ℹ️ 说明 / ⚠️ 注意）由编辑器通过 `labels` 传入，核心不带文案。围栏代码块里的 `:::`、未知的名字、没有结尾的一组都当普通文字，不嵌套。

**所见即所得：** 容器在每个输出里都画。`docContainers.ts` 是唯一一份：`containersToHtml`（HTML / PDF / PNG 页：每个容器变成 `<div class="dc-box dc-box-<id>" data-label>` 包着里面的 Markdown）、`docContainerCss`（规则取自 `wechatStyles` 的同一张表，所以和公众号导出的内联样式是同一套值）、`containersAsText`（Word 没有盒子：标签行加正文）。文档编辑器里是一个 TipTap 块节点（`containerNode.ts`，`content: 'block+'`，`kind` 是 `:::` 后的词），在 Markdown 里仍是两行围栏加普通 Markdown，读写一次来回不变；只读的页面画同一个节点（Viewer 与 Editor 同一实现）。标签文字由画的一方给（`docs.wechat.box.*`，core 不带措辞），换语言后下一次画才更新。公众号导出保持内联样式、无 class。

## 8. 官方校验器

[wechatjs/verify-article-structure-spec](https://github.com/wechatjs/verify-article-structure-spec)：许可证 **MIT**（Tencent），与本项目 Apache-2.0 兼容。它的检测引擎依赖 puppeteer 的真实浏览器测量（宽度差异、`height:0`、行高叠字、负外边距），README 自己写明还没覆盖字体检测与 `span[leaf]` / `section[nodeleaf]` 结构检测。所以不放进仓库依赖，在仓库外按需跑：克隆它，`cd cli && PUPPETEER_SKIP_DOWNLOAD=true npm install`，`PUPPETEER_EXECUTABLE_PATH=<chrome-headless-shell> npm run check <导出的 .html>`（页面用 `tingly-design export <doc> --as wechat` 存，或 core 的 `markdownToWechat` 直接生成）。

**实测（0.2.41）：** 对 `projects/tingly-design-wechat-doc` 的 `all-elements` 标签页（标题、列表、表格、代码、引用、图片占位、链接脚注）的公众号导出，用 Playwright 的 `chrome-headless-shell` 跑，结果 `isValid: true`，无违规。注意：普通完整 Chrome 在这个沙箱里启动即崩溃，要用 headless shell；它没有覆盖 `:::` 容器（样例页里没有）。这只说明我们的内联结构没有触到它已实现的规则，不等于通过后台实测。

## 9. 还开着

- **后台实测**（`data:` 图片、`overflow-x`、嵌套列表、深色模式的真实表现）仍没有账号可测，档案里的数值是官方规范与第三方一致说法，不是测量；上面的官方校验器是校准的现成工具。
- `labels` 现在只有三个，`card` 与 `center` 没有标签；编辑器里还没有插入容器的菜单项（要手写 `::: tip`，写完闭合行即变成盒子）。
- 封面的安全区（头图在信息流里被裁成 1:1 的中间部分）还没检查；画布 / 幻灯片只查小字（§10）。
- 深色模式的反色是模型（§11），用 `mp-darkmode` 的真实算法校准是下一步。

## 10. 画布与幻灯片的公众号尺寸

`boardSizes.ts` 的 `wechat` 组（封面 900×383、次图、引导图、视频号封面…）现在与档案相识：`isWechatSize(w, h)`，或 canvas.json / deck.json 顶层写 `"platform": "wechat"`，该作品的画板 / 页面就会被检查（`checkCanvas` 的 `platform-text`，幻灯片在 `check` 的 `platformText`，同一个纯函数 `smallPlatformText`）。规则只有一条：页内写明的 `font-size` 小于页宽的 3% 就警告——手机上 900px 的封面约缩到 0.42 倍，再小的字读不出来。只扫文本，不做布局；不是错误，是警告。系统声明了 platform 并不会改动画布的尺寸，也不挡人选别的尺寸。

## 11. 深色模式模型

平台没有公开它的反色算法，公开的只有定性的说法：浅底变深、深字变浅、色相不变，作者可用属性自己指定。`platformDark.ts` 把它做成 HSL 明度映射：底（`ground`）明度 L 映为不超过 `0.1 + 0.2(1-L)`，字（`text`）映为不低于 `0.55 + 0.25(1-L)`，饱和度略收；已经够深的底、够亮的字保持原样。纯白页得 #1a1a1a，近黑字得 #cccccc，贴近平台自己的深色页（#191919）与文字。`checkPlatform` 用它给出 `darkContrast`：正文、链接、次要文字在转换后对页面的对比度低于档案的 `minContrast` 就警告。这是**我们的模型，不是平台的滤镜**，数值是调出来的；它帮人发现"浅蓝链接反色后只有 3.3:1"这类问题，不替代在后台的深色模式里看一眼。
