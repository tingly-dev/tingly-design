# 导入环：盘点、分类与分批治理

状态：**已实施**（第 1、2 批；第 3 批是方案，仍留 1 处有意环）。2026-12-07。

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

## 5. 第 3 批（方案，未做）：store ⇄ editEngine

剩下的环是：

```
store.ts → editEngine.ts（`export { edit, deleteFile, … } from './editEngine'` 及其两个内部调用）
editEngine.ts → store.ts（`useStore`、`display`、`canvasOf`、`deckOf`、`slideIds`、`toast`、`State`/`FileEntry`/`Pending`）
editEngine.ts → undoRemove.ts → store.ts
```

`store-slices.md` §5 已记录：这是安全的，前提是 `editEngine.ts` 在模块加载时不碰 `useStore`（`get`/`set` 是函数，不是 `useStore.getState` 的别名）。要彻底去掉：

1. 把 `editDeck`（现在在 store）和 `undoDelegate`（现在在 store，内部调用 `edit`/`deleteFile`）搬进 `editEngine.ts`。
2. 去掉 `store.ts` 的 `export { … } from './editEngine'`，让约 30 个调用方直接从 `./editEngine` import（机械改动）。
3. `undoRemove.ts` 仍 import store（`toast`/`useStore`）没有关系：store 不再 import 它。

做完后 store 只 import 状态/选择器/叶子，editEngine 单向 import store，环为 0。若之后仍要拆 `State`/`display`/`toast` 到叶子，是进一步的事情，不是去这条环的必要条件。

## 6. 建议

- 把 `no-circular` 加进 `.dependency-cruiser.cjs`（先 `severity: 'warn'`），否则数字会再漂。等第 3 批做完可以升为 `error`。**本次没有改配置**，只是用临时配置盘点。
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

第 2 批之后（并 rebase 到含并行重构的 main 之后）`no-circular` 的完整数字：**2 条 warning、1 个 SCC、0 error**；`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck` 全绿；e2e `e2e`、`slides`、`present`、`motion`、`versions`、`ds`、`dash`、`docs`、`palette`、`pointer` 全过（`pptx` 的 4 条 CLI 页面导出失败只因为本环境 Chrome 无法启动，浏览器内导出通过）。
