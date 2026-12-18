# 设计系统的生成文件：manifest.json、api/ 卡片与 README 末尾的两节

状态：**已实施**。生成在 `packages/core/src/dsGenerated.ts`（`dsGenerated`、`readProps`、`tokensCard`、`componentCard`、`assetCard`、`dsManifest`、`withConsumingGuide`），写入在服务端 `regenDs`（`apps/server/src/store/dsAssets.ts`），触发在 `afterDsChange`（`apps/server/src/routes/shared.ts`）。Go 后端（`go/regen.go`）在同样的时机用同一份 core 代码（`go/core.js` 的 `dsRegenReads` / `dsRegen`）重建，逐字节对照 Node 的输出（`go/testdata/regen.json`）。上游参照：原版 Design System 类型 2026-12-15 版的 `format.md`（“manifest.json (generated, v3)”“Reading a published design system”）和页面代码里同名的生成段。

## 1. 要解决的问题

Claude（或任何 agent）拿一套设计系统去做东西时，先读 README。README 是品牌手册，写声音、视觉原则和例子，不会告诉读者：样式表链哪个、主题怎么切、一个颜色写哪个变量和备用值、一个组件怎么调用、它有哪些属性、某组素材里有什么。这些散在 `tokens.json`、`components/index.d.ts`、`components/<Comp>/README.md`、`assets/<Group>/README.md` 里，要读者自己拼，拼错就是写死一个近似值、或手搓一个系统里已有的控件。

原版的答案是一组**生成文件**：`manifest.json`（v3，入口和组件目录）、`api/` 下每样东西一张卡片、README 末尾“Consuming this system”和“Index”两节。我们早先只生成了一节“Consuming this system”，把所有 token 的表直接塞进 README，没有 manifest、没有卡片、没有组件属性；读过原版的模型照着“先读 Index 里的卡片”去找，找不到。

另一个小问题：字体集合 `.ttc` 在 `type.fonts` 里被当作无效项丢掉，人带来一个 `.ttc` 什么也没发生。

## 2. 决定

| 问题 | 决定 | 为什么 |
|---|---|---|
| 生成哪些文件 | 和原版同名同位：`manifest.json`；`api/tokens.md`、`api/components/<Comp>.md`、`api/assets/<Group>.md`、`api/icons.md`（类型里有 `IconName` 联合时）；README 末尾 `---` 之后的“## Consuming this system (generated — do not edit)”和“## Index (generated — do not edit)” | 读过原版的模型、`/design-sync`、原版的读取配方都按这些路径找；同名就不用再教一遍 |
| `manifest.json` 从哪来 | 由 `design-system.json`（标题、命名空间、`libraries`、资源分组顺序和 `tile`、`lastChange`）加文件（bundle 头、组件文件夹、预览标记、README 首句、章节标题）写成，**只写不读** | 我们编辑的索引一直是 `design-system.json`（判定项目类型也靠它）；原版的“岛”（`lastChange`、`assetGroups` 的顺序、`sections`）在我们这里本来就住在索引里。再让 manifest 反过来做源头，就是两份真相 |
| 组件属性 | 从 `components/<Comp>/<Comp>.d.ts` 再到 `components/index.d.ts` 读 `<Comp>Props`（interface 或 type 字面量，花括号配平），每个成员：名字、类型、是否必填、文档注释和 `@default`；`extends` 记成“Also accepts” | 原版同样“类型是文档，不做类型检查”；读不出就写“没有 `<Comp>Props`”，不猜 |
| 卡片里的“怎么用” | 系统的 `libraries` 里有 React 时写 JSX（`<Ns.Comp label="…" />`），否则写 bundle 导出的函数调用（`container.appendChild(Ns.Comp({ label: "…" }))`）；再说一句画布画板和幻灯片跑不了 bundle，要照预览的标记和 `api/tokens.md` 的值画 | 原版的卡片给 JSX 和 `<x-import>`；我们的画布没有 `<x-import>`，样例系统的 bundle 也不用 React。写一个跑不起来的用法比不写更糟 |
| Consuming 一节写什么 | 按原版的结构：命名空间一句；逐个“面”说要加载什么（独立页面、画布、幻灯片、文档——后三个按我们的实际能力写）；字体一行一族，说怎么取（文件 / Google Fonts / 没带、回退到哪）；“Read, per thing”；“Two rules” | 结构对齐原版，内容对齐我们的沙箱：画板只加载内联样式和 Google Fonts，所以不教它链接 `tokens.css` |
| token 的值表放哪 | 从 README 挪到 `api/tokens.md`（颜色带变量和备用值、交互状态单列、色阶合一行且主题不同时逐主题、字体族、文字样式含斜体字距光学尺寸、其他族、文档装饰） | 原版就是这样分的：README 只指路，值在卡片里；README 不再被几百行表格淹没 |
| 什么时候重写 | 任何“源”变了：`tokens.json`、`design-system.json`、`components/**`、`assets/**`、`fonts/**`、其他 `*.md` 章节——编辑器保存、Claude Code、终端、上传和删除素材都一样（`isDsSource`）；打开项目时也跑一次 | 原版“每次构建和编辑都重新生成”；只在 tokens 变时重写，组件和素材的卡片就会过期 |
| 防止回环 | 生成路径（`tokens.css`、`manifest.json`、`api/**`）和 README 本身不算源；同一项目同时只跑一次，跑的时候又有变化就再跑一次 | README 的改动只影响它自己的附录，附录不依赖 README 正文 |
| 过期卡片 | 组件或分组没了，对应的 `api/*.md` 删掉，并告诉编辑器 | 否则 Index 里没有、文件夹里还有，读者会读到死的卡片 |
| 原版包导入 | 原版 README 的生成段剪掉（`withoutOriginalAppendix`），manifest 和卡片在第一次打开时由我们重写 | 两份附录互相矛盾时，读者不知道信哪份 |
| 写在 README 哪里 | 两行注释标记之间，永远在最末；只认最后一对标记；没有 README 的系统不创建 | 人的文件只追加；品牌手册里引用了标记文字也不会误伤 |
| 人或 Claude 在标记里改了 | 下次重写时盖掉 | 标题写明了；SKILL 和委托提示都说“写在标记上面，不要写生成文件” |
| 光学尺寸（`opsz`） | `type.groups[].styles[].opticalSize` 接受一个数，编进 `font-variation-settings: 'opsz' N`；卡片列出来；不写进幻灯片内联样式 | 原版语法有这一项；幻灯片的样式子集没有 `font-variation-settings` |
| `.ttc` | `type.fonts` 接受，文件原样保留（上传、导出、zip 都认），`tokens.css` 声明 `format("collection")`；不转成资源，也不假装浏览器能加载 | 浏览器的 `@font-face` 不加载集合，所以字体那一行直接这么说 |
| 复制项目时 | `api/tokens.md` 和 `tokens.json` 一样不当作凭据文件跳过（Node 和 Go 两端） | 文件名里有 “tokens” 的过滤是为凭据设的，不是为设计 token |

## 3. 还开着的问题

- 画布的画板能不能链接项目里的样式表、或挂载 bundle（放开 CSP、或由运行时内联）。放开以后“Design canvas”一行就能改成原版那样，卡片也能给 `<x-import>` 的写法。
- 原版的 `storage`（blob 层）和 `files`（带 id 的素材）在 manifest 里没有对应；我们的素材都是文件，暂不需要。
- 原版对超长卡片、超多文件有截断和“卡片不在这个版本旁边”的提示；我们没有版本文件数上限，先不做。
- 把 `.ttc` 的成员拆成 woff2。
