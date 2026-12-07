# 导入环：盘点、分类与分批治理

状态：**已实施**（第 1、2 批与最后一步；`no-circular` 现为 error，0 环）。2026-12-07。

## 1. 问题与度量

仓库的 `.dependency-cruiser.cjs`（`pnpm depcheck`）只查“包只能按一个方向 import”，**没有 `no-circular` 规则**；因此“有多少环”此前没有仓库内的数字。盘点时用一个**临时**配置在仓库配置上追加：

```js
{ name: 'no-circular', severity: 'warn', from: {}, to: { circular: true } }
```

`no-circular` 按“边”报：一个强连通分量（SCC）有 n 条内部边，就报 n 条 warning。所以先把 warning 还原成 SCC 才有意义。

起点（main, 2026-12-07）：**66 条 warning，9 个 SCC，0 error**。全部集中在 `apps/editor`（2 个 SCC，63 条）和 4 处小的包内/服务端环。

> 并行说明：盘点之后、本分支 rebase 之前，main 上的重构（#600–#609）先落地了几处**同方向**的叶子抽取：`looks.types.ts`、`pptxShared.ts`、`sandbox/motionTypes.ts`、服务端 `store/*` 拆分（`store/paths.ts`、`store/state.ts`、`store/write.ts`……）。本分支 rebase 时直接采用 main 的实现，只保留 main 还没有的部分（`motionTime`、`Ctx.startEditor`、`BarButton`），因此下表中这几项标为“main 已做”，diff 里不再是本分支的改动；最终环数仍是 **2 条 warning / 1 个 SCC**。

分类口径：

- **a 纯类型环**：环上的边只有 `type-only`，用 `import type` / 把类型移到独立模块即可，运行时本来就没有环。
- **b 工具/常量环**：环上传递的是纯函数、常量、注册表或小状态，抽到更底层模块即可。
- **c 结构性环**：穿过 store / 编辑引擎 / 类型模块的枢纽，要改依赖方向或搬函数。
- **d 有意环**：双向类型/生命周期本身需要，保留并写明理由。

## 2. 起点清单与修法

| # | SCC（模块数） | 环上的关键边 | 类 | 修法 |
|---|---|---|---|---|
| 1 | editor store 枢纽（25） | `store.ts` 与 `local/headless/panes/turns/pointers/store/agent/store/review/dash/ds/editEngine/undoRemove/actions/slides/motion` 互指 | b + c | 拆叶子：`headlessSink`、`parseDoc`、`turnsCore`、`fileEvents`、`insert`；最后剩 store ⇄ editEngine（见 §5） |
| 2 | editor 画布/幻灯片 UI（12） | `Board ↔ Canvas/canvasMove/expand/shortcuts`，`Present ↔ SlideFrame`，`FileMenu ↔ views ↔ exportDeck/Board` | a + b | `frameBridge`（frames/post/measureRoot）、`handleWheel` 移到 `view`、`ExportItem` 移到 `exportTypes`、`presentState` 拆出放映命令 |
| 3 | core 画板嵌入（5） | `boardEmbed → motion → slides → boardEmbed`，`motion → deck(type) → layers → boardEmbed` | b | `parseTime` 移到 `motionTime.ts`（`boardEmbed` 只用一个时间解析器，不该 import 整个 motion） |
| 4 | server app/mcp/commands（4） | `app → mcp → commands →(dynamic) serve → app` | b + c | `Ctx.startEditor`：`commands` 不再 import `serve`，由 `cli.ts` 注入启动器 |
| 5 | export pptx（3） | `pptx ↔ pptxNormalize`，`pptx ↔ pptxTheme(type)` | a + b | main 已做：类型和 `bytesEqual` 在 `pptxShared.ts` |
| 6 | core looks（2） | `looks.data →(type) looks → looks.data` | a | main 已做：`LookData`/`LookGroup` 在 `looks.types.ts`（生成脚本同步改） |
| 7 | editor TopBar/panes（2） | `TopBar ↔ panes` | b | `BarButton` 移到 `components/BarButton.tsx`（`TopBar` 继续再导出） |
| 8 | server history/store（2） | `history → store`、`store → history` | b | main 已做：服务端 `store` 拆成 `store/*`，`history` 只 import `store/paths` 与 `store/state` |
| 9 | sandbox motion（2） | `motion ↔ motionExport`（两向 type-only） | a | main 已做：`MotionStage` 等类型在 `sandbox/motionTypes.ts` |

## 3. 第 1 批：小的包内/服务端环（#3–#9）

rebase 后本分支实际保留的：

- `packages/core/src/motionTime.ts`：`parseTime`；`motion.ts` 继续再导出，`boardEmbed.ts` 直接 import 叶子。
- `apps/server/src/commands.ts`：`Ctx` 增加可选的 `startEditor`；`cli.ts` 注入 `startServer({ port: 0, host: '127.0.0.1', announce: false })`。MCP 路径永远在 server 内（`inServer`），不需要它。
- `apps/editor/src/components/BarButton.tsx`：从 `TopBar.tsx` 搬出；`TopBar` 再导出，其他调用方不变。

main 的并行重构已经完成、本分支直接采用的部分（不计入本分支 diff）：

- `packages/core/src/looks.types.ts`：`LOOK_GROUPS`、`LookGroup`、`LookData`；`looks.ts` 再导出，`looks.data.ts` 与生成脚本改指叶子。
- `packages/export/src/pptxShared.ts`：全部绘图类型、patch 类型与 `bytesEqual`；`pptx.ts` 用 `export *` 保持公开 API，`pptxNormalize.ts` / `pptxTheme.ts` 只 import 叶子。
- `packages/sandbox/src/motionTypes.ts`：`MotionStage` 与导出请求类型；`motion.ts` / `motionExport.ts` 共用。
- 服务端 `store` 拆成 `store/create.ts`、`store/paths.ts`、`store/state.ts`、`store/write.ts` 等；`history.ts` 只 import `store/paths` 与 `store/state`，不再与 store 互相引用。

结果：起点 66 → 57（本分支第 1 批，rebase 前）→ 采用 main 的并行重构并 rebase 后仍是 **9 → 2 个 SCC**。

## 4. 第 2 批：编辑器两个大 SCC

### 4.1 画布/幻灯片 UI（原 SCC #2）

- `components/canvas/frameBridge.ts`：`frames`、`post`、`measureRoot`、`resolveRoot`。`Board.tsx` 的消息处理改为调用 `resolveRoot`；`expand`、`SlideFrame`、`selectionCommands`、`canvasMove`、`OtherProps` 改从叶子 import。
- `handleWheel` 从 `Canvas.tsx` 移到 `components/canvas/view.ts`（它只用 `zoomAt`/`panBy`）。
- `components/exportTypes.ts`：`ExportItem`；`FileMenu.tsx` 再导出，`Board`/`exportDeck` 改从叶子 import。
- `components/slides/presentState.ts`：放映的状态与命令（`startPresent`、`presentStep`、`presentGoto`、`stopPresent`……）从 `Present.tsx` 拆出；`Present.tsx` 只留组件。`shortcuts`、`palette`、`SlidesBars`、`SlideFrame`、`SlidesApp` 改 import 叶子。命令不 import `SlideFrame`，组件才 import，于是 `SlideFrame → shortcuts → Present → SlideFrame` 断开。

### 4.2 store 枢纽（原 SCC #1）

把“store 需要、但只用到一小块”的东西下沉，store 只依赖叶子：

- `headlessSink.ts`：`catching` 状态、`catchFile`、`headlessRun`、`headlessActive`、`HeadlessFile`。`local.ts` 和 `store.ts` 不再 import `headless.ts`（`headless.ts` 用它执行导出菜单，仍再导出这些名字）。
- `parseDoc.ts`：`parsed` 的缓存与解析；`pointers.ts` 不再 import store。
- `turnsCore.ts`：`turnOfDelegate`、`turnOfFast`、`mergeTurns`（纯函数）；`turns.ts` 只留 `useTurns` 并再导出；store import `turnsCore`。
- `fileEvents.ts`：`emitAssetsChanged` / `emitDataChanged` 与注册函数。store 不再在文件事件里 `import('./components/ds/ds')` / `import('./components/dash/dash')`；两个 kind 的 store 在模块加载时注册自己。没加载的 kind 没人可通知，观察不到差别。
- `insert.ts`：`insertHtml`（原在 `actions.ts`）。`slides.ts`、`motion.ts`、`Board.tsx` 改 import 它，`actions → slides/motion` 变成单向。

结果：57 → **2 条 warning，1 个 SCC**（`store ↔ editEngine`，`undoRemove` 在中间）。

## 5. 最后一步：去掉 store ⇄ editEngine（已实施）

这条环曾是：

```
store/index.ts → editEngine.ts（`export { edit, deleteFile, … } from './editEngine'` 及其内部调用）
editEngine.ts → store/index.ts（`useStore`、`display`、`canvasOf`、`deckOf`、`slideIds`、`toast`、`State`/`FileEntry`/`Pending`）
editEngine.ts → undoRemove.ts → store/index.ts
```

`store-slices.md` §5 已记录：这是安全的，前提是 `editEngine.ts` 在模块加载时不碰 `useStore`（`get`/`set` 是函数，不是 `useStore.getState` 的别名）。做法：

1. 把 `editDeck` 和 `undoDelegate` 搬进 `editEngine.ts`；编辑器 store 切片后 `undoDelegate` 的实现已在 `store/request.ts`（`undoDelegateIn`），这次连同 `RequestCtx.deleteFile`/`edit` 一起收掉，只有 `undoDelegate` 回引擎。
2. 去掉 `store/index.ts` 的 `export { … } from '../editEngine'`，约 49 个调用方直接从 `../editEngine` import（机械改动）。
3. `undoRemove.ts` 仍 import store（`toast`/`useStore`）没有关系：store 不再 import 它。

结果：`pnpm depcheck` **0 dependency violations（0 环）**；`no-circular` 已从 warn 收紧为 error。可执行的逐步清单保留在 §8，作为以后重建同一结论的参考。

## 6. 建议

- `no-circular` 已在 `.dependency-cruiser.cjs` 中，且已从 `warn` 收紧为 `severity: 'error'`；当前 0 环，`pnpm depcheck` 会在任何新环上失败。
- 新增跨模块功能时，先想“这个 import 是往下还是往旁边”；枢纽（store、actions、Board）只应该拥有入口，纯函数/类型/桥接放到叶子。

## 7. 验证

每批都跑：

```bash
pnpm typecheck
pnpm test
pnpm knip
pnpm depcheck
pnpm e2e <受影响的套件>   # 唯一 DC_E2E_OFFSET
```

第 2 批之后（并 rebase 到含并行重构的 main 之后）`no-circular` 的完整数字：**2 条 warning、1 个 SCC、0 error**；第 3 批（去 store ⇄ editEngine）之后：**0 violations（0 环）**，规则已是 `error`。各步 `pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 全绿；e2e `e2e`、`slides`、`present`、`slide_layouts`、`motion`、`versions`、`ds`、`dash`、`docs`、`palette`、`pointer`、`run_feed` 全过（`pptx` 的 4 条 CLI 页面导出失败只因为本环境 Chrome 无法启动，浏览器内导出通过）。

## 8. 最后一步的可执行清单（已执行，保留作参考）

状态：**已执行（2026-12-07）**。编辑器 store 切片（#620）先落地后才开工；切片把 `store.ts` 变成 `store/index.ts` 门面，并把 `undoDelegate` 的实现放进 `store/request.ts`，所以执行时多做了一步：删除 `undoDelegateIn` 和 `RequestCtx.deleteFile`/`edit`，把 `undoDelegate` 直接放回 `editEngine.ts`。下面是当时的清单，函数集合与步骤仍然适用。

```bash
# 当前 2 条环
pnpm depcheck
# 重新生成“谁从 store 拿引擎函数”的清单（引擎函数集合见下）
grep -rn "from '.*store'" apps/editor/src --include=*.ts --include=*.tsx \
  | grep -E "deleteBoard|dropGroup|editCanvas|editElement|editParsed|enqueueResult|inertDocument|isLastGroup|isSaving|newUndoGroup|retypeText|redo|\bundo\b|deleteFile|\bedit\b|editDeck|undoDelegate"
```

引擎函数集合（`editEngine.ts` 导出，`store.ts` 目前再导出）：

```
deleteBoard deleteFile dropGroup edit editCanvas editElement editParsed
enqueueResult inertDocument isLastGroup isSaving newUndoGroup redo
retypeText undo
+ 搬过去的 editDeck、undoDelegate
```

### 8.1 改动 A：把两个函数搬进 `editEngine.ts`（先合这个，保持再导出）

- `apps/editor/src/store/index.ts` 的 `editDeck` 整段搬到 `editEngine.ts`；签名、`DECK_FILE`、`parseDeck`/`stringifyDeck`、`edit(...)` 的调用不变。
- `undoDelegate` 的实现（切片后在 `store/request.ts` 的 `undoDelegateIn`）整段搬到 `editEngine.ts`，改为直接用引擎自己的 `get()`/`set()`/`edit`/`deleteFile`；删除 `undoDelegateIn`，并把它带给 `RequestCtx` 的 `deleteFile`/`edit` 一起删掉（只有它用）。store 门面的 `undoDelegate` 包装也删除。
- `editEngine.ts`：core import 增加 `parseDeck`、`stringifyDeck`、`type DeckJson`（`rebaseSwap`、`DECK_FILE` 已有）；从 `./store` import 里删掉 `editDeck`（搬完就是本地函数）。
- `store/index.ts`：从 core import 删掉 `stringifyDeck`（搬完后不再用；`parseDeck`/`DECK_FILE` 仍被 `deckOf` 用，保留）；删掉 `import { deleteFile, edit, editParsed } from '../editEngine'` 与 `requestCtx` 的 `deleteFile`/`edit`（搬完后 store 不再调用引擎）。
- 暂时**保留** `store/index.ts` 的 `export { … } from '../editEngine'`（并把 `editDeck`、`undoDelegate` 加进去），让 A 单独可编译、可回滚。

验证 A：`pnpm typecheck && pnpm test && pnpm knip && pnpm depcheck`（此时仍 2 条 warning），`pnpm e2e --smoke`。

### 8.2 改动 B：删掉再导出，调用方直接 import `editEngine`

- 删除 `store.ts` 的 `export { deleteBoard, deleteFile, dropGroup, edit, editCanvas, editElement, editParsed, enqueueResult, inertDocument, isLastGroup, isSaving, newUndoGroup, redo, retypeText, undo } from './editEngine';`。
- 下表每个文件：把列出的引擎函数从 `.../store` 的 import 里拆出来，改成从对应深度的 `.../editEngine` import；文件里的状态/选择器（`useStore`、`display`、`canvasOf`、`deckOf`、`parsed`、`useDeck`、`isSaving` 以外的 store 字段等）仍从 store import。清单（main `da93812e`；切片后按上面的 grep 重新生成）：

```
actions.ts                         deleteBoard, deleteFile, edit, editCanvas, editElement, newUndoGroup
canvasMove.ts                      enqueueResult, inertDocument, newUndoGroup
components/RunFeed.tsx             undo, undoDelegate
components/SyncStatus.tsx          isSaving
components/Transcript.tsx          undo, undoDelegate
components/canvas/Bars.tsx         editCanvas
components/canvas/Board.tsx        edit, editElement, retypeText
components/canvas/FilesPane.tsx    editCanvas
components/canvas/Item.tsx         editCanvas
components/canvas/canvasImport.ts  edit, editCanvas
components/dash/CodePanel.tsx      edit
components/dash/DashApp.tsx        isSaving
components/dash/dash.ts            edit, editParsed
components/docs/DocsApp.tsx        isSaving
components/docs/docs.ts            deleteFile, edit, editParsed, enqueueResult
components/ds/ComponentViews.tsx   edit
components/ds/DsApp.tsx            edit
components/ds/ds.ts                edit, editParsed
components/frameMessage.ts         editElement
components/motion/MotionApp.tsx    isSaving
components/motion/MotionPanel.tsx  editElement
components/motion/motion.ts        deleteFile, edit, editElement, editParsed, undo
components/panel/RightPanel.tsx    editCanvas
components/panel/layers/LayerTree.tsx       editElement, newUndoGroup
components/panel/panes/CodeTab.tsx          editElement
components/panel/props/BoardEmbedProps.tsx  editElement
components/panel/props/ElementProps.tsx     edit, editElement
components/panel/props/MultiProps.tsx       editElement, newUndoGroup
components/panel/props/OtherProps.tsx       deleteBoard, edit
components/panel/props/PrototypeLinkRow.tsx editElement
components/panel/theme/dsSync.ts            dropGroup, edit, isLastGroup, newUndoGroup, undo
components/panel/theme/themeApply.ts        dropGroup, edit, isLastGroup, newUndoGroup, undo
components/slides/SlideFrame.tsx            editElement
components/slides/SlidePanel.tsx            editDeck, editElement
components/slides/SlidesBars.tsx            editDeck
components/slides/exportDeck.tsx            inertDocument
components/slides/layouts.ts                deleteFile, dropGroup, edit, editDeck, editElement, newUndoGroup
components/slides/pptxAppend.ts             editDeck
components/slides/slides.ts                 deleteFile, edit, editDeck, editElement, newUndoGroup
expand.ts                          edit, editElement
fastedit.ts                        enqueueResult, newUndoGroup
insert.ts                          editElement
layerFlags.ts                      editCanvas, editElement
linkedPages.ts                     editElement
pageClipboard.ts                   edit, editCanvas, editDeck
selection.ts                       editElement
selectionCommands.ts               newUndoGroup
shortcuts.ts                       redo, undo
```

（`editEngine.ts` 自己不再从 store 拿 `editDeck`；它不在上表。）

### 8.3 预计 diff

- `store.ts`：约 −35 行（两个函数 + 再导出 + 不再用的 import）。
- `editEngine.ts`：约 +35 行（两个函数 + 三个 core 符号）。
- 49 个文件：多数只把一行 import 拆成两行，无逻辑改动。
- 无运行时逻辑变化、无文件格式变化、无 UI 变化；不需要截图。

### 8.4 验证

```bash
pnpm typecheck
pnpm test
pnpm knip
pnpm depcheck          # 期望：0 warnings, 0 errors
pnpm e2e --smoke       # e2e, slides, present, slide_layouts, ds, dash, docs, motion, run_feed
pnpm e2e slides docs dash ds motion pointer palette versions   # 受编辑/撤销/放映影响的套件
```

然后按要求把 `.dependency-cruiser.cjs` 的 `no-circular` 从 `warn` 改成 `error`，再跑一次 `pnpm depcheck` 确认 0；若还有环，用 `-T json` 把 `cycle` 打出来定位（不要排除路径）。

### 8.5 回滚

- A、B（以及“warn→error”）各自一个 commit；任一步出问题 `git revert <commit>` 即可。改动是纯 import/搬家，没有数据迁移、没有缓存或格式需要清理。
- 回滚 A 时把两个函数搬回 `store.ts` 并恢复 `rebaseSwap`/`stringifyDeck` 的 import；回滚 B 时恢复 `store.ts` 的再导出，把调用方 import 改回 store（机械反向，上表可当清单）。

