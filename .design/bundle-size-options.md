# 发布包体积：还能再省什么

状态：讨论中，未决定。已实施的规则和数字在 [bundle-size.md](./bundle-size.md)；这里只放还没做的候选、实测收益和待定问题。单包的前提不变（[package-split.md](./package-split.md)）。

## 1. 现状（2027-01-02 实测）

测法：`pnpm install --frozen-lockfile` → `pnpm bundle` → 在 `dist/tingly-design/` 里 `npm pack`；各目录单独 `tar czf | wc -c`；`sdk/` 的构成用 `vite build --config vite.sdk.config.ts --sourcemap` 另建一份，按 sourcemap 段把输出字节归到来源包（约 4% 映射不到）。

npm 包：**压缩 13.05 MB，解开 24.9 MB，438 个文件**。独立页面改为复用 SDK 产物那次测到的是 12.96 / 24.60 MB；之后多出的约 0.3 MB 解开体积基本都在 `sdk/`，来自从 Tingly Box 同步的对话记录和 composer（`@tingly/transcript` 约 98 KB，它的代码高亮 `prism-react-renderer` 约 83 KB，懒加载；`@tingly/composer` 约 25 KB；`@tingly/ui` 约 33 KB）。

| 部分 | 解开 | 单独压缩 | 说明 |
|---|---:|---:|---|
| `assets/` | 9.44 MB | 7.91 MB | `score-bank.sf3` 8.03 MB、`score-piano.sf3` 1.41 MB；**占 tgz 的 61%** |
| `sdk/` | 9.70 MB | 3.46 MB | JS 8.50 MB（262 个）、字体 0.48 MB、`styles.css` 0.34 MB、`.d.ts` 0.38 MB |
| `cli.mjs` | 2.67 MB | 0.85 MB | 没变 |
| `sandbox/` | 1.94 MB | 0.60 MB | 没变 |
| `editor/` | 0.43 MB | 0.11 MB | 只剩壳 |
| `.claude/skills` 等 | 0.72 MB | 0.15 MB | 含许可证文本 |

`sdk/` 的 JS 按来源（Vite 那份构建 7.42 MB，其余约 0.9 MB 是 esbuild 另打的 client、portal、preview、ProjectKinds）：

| 来源 | KB | 加载 |
|---|---:|---|
| mermaid（`@mermaid-js/*` 合计） | 2455 | 文档里出现 mermaid 块才取 |
| apps/editor | 822 | 入口 + 各类型懒块 |
| packages/core | 630 | |
| spessasynth + stb-vorbis（配乐合成器） | 627 | 懒加载，实验开关打开才用 |
| packages/i18n（中英两套） | 295 | 所有入口共用的首块 |
| pptxgenjs + jszip | 356 | 懒加载 |
| katex | 237 | 懒加载 |
| MUI | 231 | |
| parse5 | 135 | |
| tiptap / prosemirror | 约 350 | 懒加载（文档） |
| @tingly/transcript + prism-react-renderer | 181 | 对话栏 |
| marked 16 / 17 | 38 / 38 | 16 是 core、编辑器和 x-markdown 共用的一份；17 是 tiptap 的 |

宿主首屏：`sdk/react.js` 的静态依赖 2.12 MB（gzip 680 KB，12 个文件），`portal.js` 94 KB，`preview.js` 12 KB，`create.js` 894 KB。

### 依赖重复

- 没有同一个包的多个版本：MUI 9.6、emotion 11.14、React 19.3、i18next 26、DOMPurify 3.5.1、x-markdown 2.10、katex 0.16.47 各一份。三个同步来的 `@tingly/*` 包没有带进第二份依赖。
- 唯一跨大版本的重复仍是 marked 17（tiptap 的 `@tiptap/markdown`），约 38 KB，覆盖它要跨大版本，不做。
- 两个 Markdown 渲染并存：对话记录用 `@tingly/transcript` 的 x-markdown，模板预览（`TemplatePicker`）还用编辑器自己的 `chatMarkdown()`（marked + DOMPurify）。二者共用同一份 marked 和 DOMPurify，不多占字节。`chatMarkdown.ts` 里的 `CHAT_MARKDOWN` 和 `chatLink` 现在只有测试在用，属于清理，不影响体积。
- 四个 esbuild 小入口（client、ProjectKinds、portal、preview）和 Vite 那份构建各有一份 core 片段，合计约 0.9 MB 解开、0.27 MB 压缩。这是刻意的：这些入口不带 provider、不带编辑器，由 `scripts/sdk.mjs` 的依赖检查守着；并进 Vite 构建会丢掉这层隔离，不建议。

## 2. 候选（按 收益 ÷ 风险 排序）

### ① 音色库按需下载
- **机制**：作为第一个“资源包”做，见 [optional-features.md](./optional-features.md)。
- **收益（实测）**：去掉 `assets/` 后 `npm pack` 为 **5.1 MB / 15.5 MB**，即 tgz −7.9 MB（−61%），解开 −9.4 MB。
- **做法**：bundle 不带 `*.sf3`；release 把它们作为附件发布，`cli.mjs` 记下地址和 sha256；服务端第一次要用（`/api/score-bank`、渲染配乐）时下载到 `~/.tingly-design/cache/`，校验后使用；给一个预装命令（或指向本地文件的参数）供离线机器使用。从源码运行仍读 `packages/export/assets/`。
- **风险**：中。需要长期有效的下载地址；离线机器打开配乐后第一次会失败，要有明确的报错（中英文案）和预装命令。Go 后端本来就没有配乐，Tingly Box 不受影响。
- **行为变化**：有，只影响实验性、默认关闭的配乐（`experimental.score`）。

### ② 界面文案按语言懒加载（首屏，不是包体）
- **收益**：包体 0；每个宿主和独立页面首屏少约 145 KB（`@dc/i18n` 的两套文案共 295 KB，在所有入口共用的首块里）。
- **风险**：中。i18next 现在同步初始化；切换语言要先取另一套；服务端的 `trOf` 不受影响。
- **行为变化**：无（切换语言时多一次请求）。已列在 [bundle-size.md](./bundle-size.md) “还开着的”。

### ③ mermaid 只注册常用图种
- **收益（按 sourcemap 归属估算，未实际重打包）**：独立页面复用 SDK 之后 mermaid 只剩一份，这一项缩小了：去掉 c4、zenuml、usecase、block、json、wardley、treemap、venn、eventmodeling、architecture、requirement、agentflow、railroad、treeview、cynefin、radar、packet、ishikawa 约 **解开 −1.06 MB，tgz 约 −0.35 MB**；保留的 15 种图约 676 KB，公共部分 694 KB。首屏不变（本来就是懒加载）。
- **风险**：低到中。文档里写了被去掉的图种时要显示源码和一句说明，需要文案和回退。
- **行为变化**：有，支持的图种变少，要定保留哪些。

### ④ 服务端只带服务端用到的文案区
- **收益**：`cli.mjs` 解开约 −0.3 MB，tgz 不到 0.1 MB。
- **风险**：中。`trOf`、`HttpError` 用到的键散在多个区，要一张清单；漏键只会在运行时暴露，`pnpm test` 只能部分覆盖。
- **行为变化**：无。

### 作废：SDK 不带配乐合成器
上一轮的候选。现在 `sdk/` 同时是独立页面的脚本，SDK 里去掉合成器，独立页面的配乐也就没了；单独做不成立。实测去掉 `sdk/score-*.js` 只省 tgz 0.2 MB、解开 0.7 MB，它本来就是懒加载块，只有配乐整体拿掉时才值得一起去掉。

### 不做
| 项 | 为什么 |
|---|---|
| marked 17 去重 | 约 38 KB，要跨大版本覆盖 tiptap 的依赖 |
| Inter 的西里尔、希腊、越南子集 | 合计约 85 KB，只按 `unicode-range` 按需请求；用户内容可能用到 |
| esbuild 小入口并进 Vite 构建 | 见上，会丢掉入口隔离 |
| sandbox 去 parse5 | [bundle-size.md](./bundle-size.md) 已评估过 |

## 3. 合计

| 组合 | tgz | 解开 |
|---|---:|---:|
| 现状 | 13.05 MB | 24.9 MB |
| ① | 5.1 MB（实测） | 15.5 MB（实测） |
| ①+③ | 约 4.8 MB | 约 14.4 MB |
| ①+③+④ | 约 4.7 MB | 约 14.1 MB |

② 不改包体，改每个宿主的首屏。

## 4. 待定问题

1. ① 音色库按需下载：接受“开启配乐的离线机器要先预装”吗？下载源用 GitHub release 附件可以吗？
2. ③ mermaid：同意保留 flowchart、sequence、class、state、er、gantt、pie、mindmap、timeline、gitgraph、journey、quadrant、xychart、sankey、kanban 这 15 种，其余显示源码吗？
3. ② 文案按语言懒加载要不要排进来？它不省包体，省的是 Tingly Box 等宿主每次打开 Design 的首屏。

## 5. 未验证

- ③ 和 ④ 的数字是按 sourcemap 或文件 gzip 估的，没有实际重打包。
- `npx -y tingly-design` 首次启动的耗时没有测。
- Tingly Box 构建产物里各入口的实际大小没有在 TB 里逐个核对。
