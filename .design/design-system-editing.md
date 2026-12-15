# 设计系统的编辑权与上游同步：从代码同步的系统、字体描述符、导入时的 README

状态：**已实施**。核心在 `packages/core/src/designSystem.ts`（`dsEditing`、`type.fonts[]` 的描述符、`compileTokensCss`）、`dsGenerated.ts`（`withoutOriginalAppendix`）和 `claudeDesign.ts`；编辑器在 `apps/editor/src/components/ds/`（`useDsLock`、`canEditDs`、`unlockDs`、`DsApp.tsx` 的 `LockNote`）；给 Claude 的话在 `.claude/skills/design-system/SKILL.md` 和 `delegate.ts` 的 `DS_SYSTEM`。上游参照：原版 Design System 类型 2026-12-15 版（`tingly-dev/claude-design-artifact` 的 `artifact/claude-design-system/CHANGES-2026-12-15.md`）。

## 1. 上游这次改了什么，哪些和我们有关

| 上游的变化 | 我们这边 | 处理 |
|---|---|---|
| 写 `tokens.json` 时 agent 要同时改 `tokens.css` 和 `api/tokens.md`，因为页面只在有人保存时才重新生成 | 服务端在 `tokens.json` 一变（编辑器、Claude Code、终端都算）就重写 `tokens.css` 和 README 的“Consuming this system”，打开项目时也补一次（`afterTokens`、`regenTokensCss`） | 不照搬：生成文件仍然只由服务端写，agent 不碰；只借它的第二条——见 §3 |
| 改了 token 的值，README 里写着旧值的句子要一起改 | 生成段会跟着变，作者写的段落不会 | 采纳：写进技能、`DS_SYSTEM`，和手改 token 后的跟进提议（`followUp.ts` 的 `tokens`） |
| 改写整份之前先对比自己上一版，人手改过的地方保留，回复里点名改了哪些 | 技能只说“读了再改” | 采纳：技能新增“Changing a system”一节 |
| 索引的 `"editing": "code"`：由 Claude Code 的 `/design-sync` 从代码同步，页面只读，要改就去改代码再同步；不再同步时去掉这个键 | 没有这个概念，什么系统都能在编辑器里改 | 采纳，按我们的界面做，见 §2 |
| `type.fonts[]` 可带 `features`、`unicodeRange` 两个 `@font-face` 描述符，别的写法丢掉 | `weight`、`style` 原样拼进样式表，没有校验 | 采纳，顺手给 `weight` / `style` 加上校验，见 §4 |
| 收拾（clean-up）时剪掉 README 末尾“— do not edit)”结尾的生成章节和“## Moved to Claude” | 从 Claude Design 包导入时 README 原样保留，再在末尾加我们自己的生成段，于是有两节“Consuming this system” | 采纳一半：导入时剪掉原版生成的章节，迁移说明（“Moved to Claude”）是作者能看的历史，保留，见 §5 |
| 文件数上限 1,008 → 4,080，单个系统 256 MiB（迁来的 1 GiB）；“Finish the migration”改叫“Finish setting up”；`artifact-view-context` | 我们是本地文件夹，没有这些上限，也没有原版的收拾按钮 | 不适用 |
| 超过上限的条目留在文件里，不显示也不编译 | 已经如此（“the rest are ignored”） | 不变 |

## 2. 从代码同步的系统：只读，但不锁死

**问题**：一个由 `/design-sync` 维护的系统，在编辑器里改了，下一次同步就被覆盖，人白改；Claude Code 被要求“改一下主色”时也会照改。

**选项**：

1. 完全只读，要改只能先手动去掉索引里的键。人看不懂为什么改不了，违反“诊断在真实路径上”。
2. 整个视图套 `<fieldset disabled>`（右栏锁定选择的做法）。但设计系统的页面里有展开、看代码、切换 README 看法这些只读操作也是按钮，会一起失效。
3. **照常可读，编辑入口收起，顶部一行说为什么，并给出“仍在这里编辑”**。

选 3。具体是：

- `dsEditing(index)` 只认 `code` 和 `off`，其他值、没有这个键都算可编辑。`off` 是原版“编辑关掉了”的意思，界面一样，只是说法不提代码。
- 页面根节点带 `data-locked`；只用来编辑的按钮（新增、删除、上传、编辑 README、保存源码）都有 `ds-edit` 类，锁定时隐藏；输入框变成 `readOnly`，看起来像文字。
- 兜底在写入口：`editTokens`、`editDsIndex`、`uploadTo` 和各处的 `edit` 前都过 `canEditDs()`，被拒时 toast 说原因。拖放导入也走 `uploadTo`，所以一起被拦。
- 横幅（复用右栏的 `.locknote` 样式）说原因，按钮“仍在这里编辑”调用 `unlockDs()`：从索引里删掉 `editing`，其他键原样保留，是一次普通编辑，⌘Z 能放回去；toast 提醒之后再同步会覆盖。这是“done ≠ locked”。
- Claude Code 从三处知道：`settingsProject` 的 `editing`（每次请求的“Project settings now”）、`DS_SYSTEM` 的一句、技能的“A system synced from code”。被要求修改时它应该说明要去改代码；人确认不再同步时，只删这一个键。
- 从 Claude Design 包导入的系统保留 `editing`；导出回原版也原样带着。

**没做**：我们自己没有 `/design-sync`；编辑器不知道是哪个代码库，横幅也就不给链接。原版“页面已经打开时收到同步，先保存最后的编辑”这种竞态在本地文件夹里不存在。

## 3. 生成文件为什么仍然只由服务端写

上游让 agent 自己改 `tokens.css`，是因为原版页面只在有人保存时才重新生成，而画布、幻灯片读的是 `tokens.css`。我们这边生成发生在服务端，不依赖谁开着页面：文件监听看到 `tokens.json` 变了就重写，打开项目时再核一次。让 agent 也写会出现两个作者写同一份生成文件，所以技能和 `DS_SYSTEM` 仍然说“别写 tokens.css 和生成段”。只有 README 里作者自己写的、提到旧值的句子，生成器管不到，交给 agent 改。

## 4. 字体描述符

`type.fonts[]` 的每一项会被拼进 `@font-face`，所以每个描述符都要是它自己的 CSS 形式，否则就是注入口：

- `weight`：`normal`、`bold`、`400`、`300 800`；
- `style`：`normal`、`italic`、`oblique`；
- `features`：`normal`，或若干个 `"四位字母数字" 数字|on|off`，逗号分隔（标签只许字母数字，引号里出不了声明）；
- `unicodeRange`：若干个 `U+…`（可带范围和 `?` 通配），逗号分隔。

写法不对的描述符单独丢掉、在“问题”里说明，字体本身保留（不像 `family` / `file` 不对时整项丢掉）。字体视图把描述符写在文件名后面。幻灯片装入时用的 `faceMarkup` 只带字族和文件，不带这两个描述符：幻灯片拿到的是字体本身，特性开关留给 `tokens.css` 的读者。

## 5. 导入时的 README

原版页面会在 README 末尾写 `---`、`## Consuming this system`（新版标题以“(generated — do not edit)”结尾）和 `## Index`，内容指向原版自己的 `api/` 卡片和路径。我们导入时（`fromClaudeDesign`）用 `withoutOriginalAppendix` 从第一个这样的标题剪到文件末尾，连同上面的分隔线；代码块里的同名标题不算。我们自己的生成段在建项目时补上，于是只剩一节。迁移说明“## Moved to Claude” / “## Migrated from …”在生成段之前，保留。

## 6. 还开着的

- 原版 `artifact-view-context`（用户在页面上选中的那一行作为“这个”）在我们这边对应请求栏的指向目标；设计系统目前用 `AskClaude`，只带当前视图，没有选中的 token。
- 一个系统“由代码同步”时，横幅可以说出是哪个仓库和提交（`tokens.json` 的 `meta.source`），目前没读。
