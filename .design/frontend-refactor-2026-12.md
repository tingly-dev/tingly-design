# 前端梳理与重构候选（2026-12 第三轮）

状态：**研究 + 方案，R11–R13 已实施**（2026-12-25，基线 `origin/main@c2124a81`）。范围：`apps/editor`、`packages/editor-kit`、`packages/portal`、`packages/ui`，以及前端用到的 core。不改产品代码；各项的实施走 issue-first，一项一个 PR。

相关：上一轮的仓库整理 [refactor-2026-12.md](./refactor-2026-12.md)（已完成：Board / LayerTree / DocEditor / runtime 的拆分、六种外壳第 1–3 步、共享小工具），第二轮架构评审 [architecture-review-2026-12.md](./architecture-review-2026-12.md)（R1–R10，编号在这里接着用 R11 起），store 的切片 [store-slices.md](./store-slices.md)（已实施），可编辑性 [editability.md](./editability.md)（R3，已实施）。

## 1. 原则（沿用，不再讨论）

- 不为拆而拆：大文件不是理由；只做可维护性或**验证**收益明确、行为不变的重构。
- 接口 / 代码总量增长超过约 10% 就停；每步一个 commit，可单独回退。
- 改变行为或新增能力的项单独标出，由用户决定，不随重构顺带。
- 验收看本地检查：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`、`script/check/architecture`，以及 `pnpm verify --changed` 给出的套件（只跑受影响的，不跑全量 e2e）。

## 2. 现状（实测）

| 项 | 结果 |
|---|---|
| 规模 | `apps/editor/src` 306 个非测试源文件、43.6k 行；按 kind：motion 5.2k、docs 4.3k、slides 4.0k、canvas 3.9k、ds 1.8k、dash 1.5k；样式 14.6k 行（`styles/` 一区一文件） |
| `pnpm knip` | 0 输出、退出 0 |
| `pnpm depcheck` | 0 违规（806 模块、3203 条依赖），`no-circular` 为 error 且通过 |
| 类型 | `strict`；`any` 4 处、`as never` 6 处、`@ts-ignore` 0 处 |
| 重复块（自写脚本，8 行窗口、去掉 import 与括号行） | 前端只剩 5 组：四个 `selfCheck.ts` 的调度骨架（见 R13）、`SlideFrame` 与 `boardView` 的帧消息分支（R15）、`ProjectCards` 与 `blocks/portalList` 的 `peekSpot`（R16） |
| 编辑器单元测试 | `apps/editor/test` 8 个 `*.test.ts(x)`；`pnpm test` 只按名字列了 5 个，`actions.test.ts`、`portal.test.tsx`、`preview.test.tsx` 不在其中（见 R11） |
| 影响面映射 | `e2e/impact.json` 没有覆盖 404 个前端文件中的 128 个（12.1k / 65.6k 行），其中有 `actions.ts`、`editEngine.ts`、`Overlays.tsx`、`store/` 的 8 个切片、`editor-kit` 的 `Menu` / `Dialog`、`portal/Launcher.tsx`（见 R12） |
| 项目 kind 分支 | 编辑器里约 84 处 `kind === '<项目类型>'`，多数是"幻灯片还是画布"的二选一；成簇的只有 `actions.ts` 的页面操作三连（R14） |

结论：卫生是好的（无死代码、无越界依赖、无环、类型严格），上一轮的大件已拆完。这一轮可收的主要不是结构，而是**验证面**：有测试没被跑，有核心文件改了不知道该跑哪些套件。代码层面只剩两处真实的"同一件事写了几遍"。

## 3. 候选

优先级：P1 = 便宜且收益明确，先做；P2 = 值得做；P3 = 观察，不主动做。

### R11 编辑器单元测试全部进 `pnpm test`（P1，仅测试），#1074

- **问题与证据**：根 `package.json` 的 `test` 脚本逐个写出 `apps/editor/test/{useLoaded,panes,assetRevs,chatMarkdown,pageSurface}.test.ts`；`actions.test.ts`（7 个用例）、`portal.test.tsx`（11）、`preview.test.tsx`（7）没有任何脚本或 CI 运行（`knip.json` 只把后两个登记为入口）。后两个在仓库根用默认 tsconfig 跑会失败（`ReferenceError` / JSX 断言失败），要按文件头注释从 `apps/editor` 带 `TSX_TSCONFIG_PATH=../../tsconfig.base.json` 才过（本机实测 11/11、7/7）。也就是说门户部件和静态预览的单测现在可能悄悄坏掉而无人知道。
- **方案**：给编辑器测试一个入口（如 `apps/editor/package.json` 加 `test`，用 glob `test/*.test.ts test/*.test.tsx` 和正确的 tsconfig），根 `test` 改为 `--filter @dc/editor test` 或调用它；新加的测试不必再改根脚本。
- **收益**：25 个已有用例重新受保护；为 R13 等需要单测的项准备好地方。
- **风险**：低；只改脚本。若某个测试在 CI 环境（字体、时区）不稳，需要当场修测试。
- **验证**：`pnpm test` 输出里出现这三个文件的用例；`script/check/all` 的 test 段通过。
- **改动量**：S（几行脚本）。行为保持：是（不碰产品代码）。

### R12 给未映射的前端文件补影响规则（P1，仅测试数据），#1075

- **问题与证据**：`pnpm verify --files apps/editor/src/editEngine.ts --dry-run` 报 `FALLBACK`，只跑冒烟集；`actions.ts`、`editor-kit/src/components/Menu.tsx` 同样。未映射的 128 个文件按目录：`packages/ui/src` 34、`apps/editor/src` 根 27、`apps/editor/src/components` 根 19、`editor-kit` 18、`portal` 16、`store/` 8、`ui/` 4、`styles/` 2。撤销 / 保存队列（`editEngine.ts`）、选择命令与画布页操作（`actions.ts`）、右键菜单与提交 / 阶段对话框（`Overlays.tsx`）改了，`versions`、`delete`、`element_move`、`multi_select`、`git`、`dialogs` 这些真正相关的套件都不会被选中。这是后面任何前端重构的前置：不知道该跑什么，就谈不上"行为保持已验证"。
- **方案**：在 `e2e/impact.json` 加规则，按消费者归组，例如：`editEngine.ts` / `store/files.ts` / `undoRemove.ts` → 撤销、删除、外部编辑、版本；`actions.ts` / `selection*.ts` → 画布核心、多选、元素移动、幻灯片、动效；`Overlays.tsx` → 右键菜单、git、journal；`editor-kit` 的 `Menu` / `Dialog` → `dialogs` 与菜单相关套件；`portal/**` → `launcher`、门户宿主；`packages/ui/**`、`ui/muiTheme.ts` → `theme` 与 `baseline`。规则以"现有套件真正会走到这段代码"为准，不为凑覆盖率而映射。每条规则仍受 `budget.maxImpactSuites` 约束，超了只警告。
- **收益**：`verify --changed` 对前端核心文件给出有意义的套件集；R13、R14 的验证直接受益。
- **风险**：低；规则偏宽会让 PR 的 e2e 变慢（预算会警告），偏窄则回到现状。
- **验证**：`node scripts/check-impact.mjs`、`node --test scripts/verify.test.mjs`；对上述代表文件 `pnpm verify --files … --dry-run` 不再出现 `FALLBACK`；未映射数显著下降（目标：编辑器源码中不再有未映射的 `.ts(x)`，纯样式 / 生成文件可在规则里写明理由）。
- **改动量**：S–M（一份 JSON）。行为保持：是。

### R13 四份 Claude Code 自检观察者共用一个调度骨架（P1，行为保持），#1076

- **问题与证据**：`components/{canvas,slides,docs,motion}/selfCheck.ts`（152 / 125 / 138 / 88 行，共 503）各自持有同一套模块级状态与时序：`SETTLE = 1500`、`timer` / `busy` / `again` / `run` / `last`、`check()` 的忙则补一次、`schedule()` 的防抖、`useStore.subscribe` 里"新运行开始则重置、运行中文件变化或运行结束则排一次"的判断、卸载时的清理——逐字相同约 45 行 × 4。另外"运行是否在进行"的谓词 `d.state === 'start' || d.state === 'progress'` 在 12 个文件里写了 21 次。时序上的修正（比如运行结束后补查的条件）现在要改四处，漏一处就是某个 kind 的自检报告与其它 kind 不同步。
- **方案**：一个共享模块（如 `components/selfCheckWatch.ts`，约 50 行）：`watchSelfCheck(kind, { check, reset })` 承担订阅、防抖、忙时补查与运行切换；各 kind 只留"看什么、写什么报告"（canvas 的画板截图与探针、slides 的幻灯片截图、docs / motion 的 `checkProject`）。`store/agent.ts` 导出 `isRunning(d)`，21 处改用它（可作第二个 commit）。
- **收益**：约 −130 行净减少；时序只有一份；可以在 R11 的入口下给调度骨架写单测（假的 store 与定时器），目前这段只有 e2e 能碰到。
- **风险**：中低。模块级状态变成每个观察者的闭包，要保证每个 kind 仍只有一个实例、卸载清理顺序不变；`motion` 的签名是"文件内容"而不是"问题列表"（注释写明了原因），要保留为 kind 自己的判断。
- **验证**：typecheck / test / knip / depcheck；新加骨架单测；e2e `canvas_look`、`slides_look`、`run_feed`，以及 docs / motion 写 `.runs.json` 的套件（以 R12 补的规则为准）。
- **改动量**：S–M（+50 / −180 左右）。行为保持：是。

### R14 页面操作按项目类型查表（P2，行为保持）

- **问题与证据**：`actions.ts` 的 `duplicateSelection`（244–253）、`deleteSelection`（288–295）、`orderSelection`（305–311）在"选中的是一页"时各自写一串 `s.kind === 'motion' / 'slides' / 否则画布`；右键菜单（`Overlays.tsx`）与内容面板（`panel/panes/ContentPane.tsx`）又各自按类型分支。`CLAUDE.md` 的约定是"表能表达的地方不要再加 `kind ===` 链"。
- **方案**：`PAGE_OPS: Record<PageKind, { duplicate, remove, toEnd | null }>`（`design` / `slides` / `motion`），三个函数的页面分支改为查表；新增一种有页的 kind 会在编译期报缺。
- **收益**：分支收成一处；缺口（见下）变成表里显式的 `null`，而不是一个默默落空的 `return`。
- **风险**：低；纯分派重写。
- **验证**：`e2e`、`slides`、`motion`、`delete`、`element_move`（以 R12 的规则为准）。
- **改动量**：S，净增约 0。行为保持：是（motion 的 `toEnd` 仍为空）。
- **附带发现（行为问题，需用户决定，不在本项里改）**：动效里选中一个场景时，右键菜单的"移到最后 / 最前"（`Overlays.tsx:98–99`，快捷键 `]` / `[`）是可点的，但 `orderSelection` 对 motion 直接 `return`，什么都不做；时间轴自己的菜单却有 `moveSceneTo(id, 'last')`。是接上 `moveSceneTo` 还是把菜单项对 motion 置灰，属于行为变化。代码阅读所得，未在界面上复现。

### R15 帧消息分派再收一层（P3，观察）

- **证据**：`SlideFrame.tsx`（15 个 case）与 `canvas/boardView.tsx`（26 个 case）里 `select` / `marquee` / `styleSets` / `duplicateMoved` / `noedit` / `error` / `dragout` 大体相同，`frameMessage.ts` 的 `applyFrameMessage` 已经收走了 5 个。剩下的都带差异：画布有文字工具与 `editingNote`、幻灯片的 `dragout` 去掉 `margin`、右键菜单坐标一个用 `scale` 一个用 `view.zoom`、`text` 在画布多了模板文字回写（画布独有，`template-text-editing.md` 说明是有意的）。
- **判断**：再收只能省二三十行，却要把差异做成参数；收益小于风险，**不做**，除非下一次两边又同时改同一个 case。

### R16 `peekSpot` 两份（P3，顺手）

- **证据**：`packages/portal/src/ProjectCards.tsx:81–94` 与 `blocks/portalList.tsx:58–71` 的 `PEEK_W` / `PEEK_DELAY` / `peekSpot` 逐字相同。两套行组件分开是 `sdk-package.md`「Portal blocks」定下的（样式各一份，等 `launcher.css` 脱离 `.launcher` 再合），但这个纯几何函数与样式无关。
- **方案**：放进 `blocks/portalShared.tsx` 导出，启动页引用它（启动页已在用 `ProjectToolbar`，依赖方向不变）。约 −12 行。顺手做，不单独开题。

## 4. 考虑过、不做

| 项 | 理由 |
|---|---|
| 17 个转发到 `@dc/editor-kit` 的一行模块（`local.ts`、`i18n.ts`、`components/icons.tsx`、`Menu.tsx`、`Dialog.tsx` …） | 改约 250 处 import，没有行为或验证收益；`CLAUDE.md` 与多篇笔记引用这些路径 |
| 拆 `Overlays.tsx`（右键菜单、便签格式条、聚焦视图、提交 / 阶段对话框、journal 浮层） | 只是组织上的好看；验证面的问题由 R12 解决 |
| 187 处组件直接 `useStore.setState` | `store-slices.md` 已决定保留直接写扁平字段的入口 |
| `slides.css` 的原始颜色 | 放映界面有意固定为深色，不是编辑器外壳 |
| `actions.ts`（800）、`MotionPanel.tsx`（731）、`Timeline.tsx`、`motion/` 整体 | 大不是理由；各自内聚 |
| 启动页 `Row` 与门户部件 `Item` 合并 | `sdk-package.md` 定下样式各一份，合并前要先让 `launcher.css` 脱离 `.launcher`，这是设计任务，不是重构 |
| 六种外壳第 4 步（统一 grid） | `refactor-2026-12.md` §20 已定不做 |

## 5. 推荐顺序

1. **R11** 与 **R12**（可并行）：只动脚本和规则数据，先把验证面补齐。
2. **R13**：在 R11 的入口下加骨架单测，按 R12 的规则跑套件。
3. **R14**：随后做；R14 附带的 motion 行为问题另行由用户决定。
4. R16 顺手；R15 观察。

已登记：R11 #1074、R12 #1075、R13 #1076。每项单独 PR，PR 里写"行为不变"与所跑的检查。

## 6. 进度

| # | 状态 | 说明 |
|---|---|---|
| R11 | 已实施 | `@dc/editor` 有自己的 `test`（`test/*.test.ts(x)`，带 `tsconfig.base.json`），根 `pnpm test` 经 `--filter @dc/editor` 调它；编辑器单测从 26 个用例变为 51 个 |
| R12 | 已实施 | 新增 `editor/edit-engine`、`editor/selection-actions`、`editor/overlays`、`editor-kit`、`portal`、`ui/mui`、`editor/foundation`（无套件，冒烟即其检查）七条规则，另 14 条既有规则补路径；编辑器、editor-kit、portal、ui 的源码文件全部有规则 |
| R13 | 已实施 | `components/selfCheckWatch.ts` 的 `selfCheckWatcher(store, {kind, check, reset})` 持有计时、忙时补查、运行切换与订阅（每个 kind 在模块加载时建一个，状态寿命与原来的模块级变量相同）；四个 `selfCheck.ts` 只留看什么、报告和忘掉什么；`store/agent.ts` 的 `isRunning` 替换 7 处手写判断（`turnsCore.ts` 保留手写，因为那里要靠它收窄状态类型）；`test/selfCheckWatch.test.ts` 用 vanilla store 和假计时器驱动调度；规则 `editor/self-check` 映射到 `canvas_look`、`slides_look`、`run_feed` |
| R14 附带的 motion 问题 | 用户已决定接到 `moveSceneTo` | 另有 bug issue，不属于重构 |
