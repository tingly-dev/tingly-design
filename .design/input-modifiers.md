# 移动与缩放的按键协同

状态：**已实施**（画布元素、画板内元素、画布便签与形状、画板外框、幻灯片 / 动效舞台——它们共用同一个运行时；图层树的选择键与 Alt+↑/↓ 列表调序已接上）。未做的项在 §8。

## 1. 要解决的问题

拖动、改尺寸、缩放、微调这些手势本来散落在几处：`packages/sandbox/src/runtime.tsx`（元素拖动、整组拖动、元素手柄、Scale 工具）、`components/canvas/boardView.tsx`（画板外框的移动 / 改尺寸 / 缩放）、`components/canvas/Item.tsx`（画布上的便签与形状）、`selectionCommands.ts` / `shortcuts.ts`（方向键）、`treeState.ts`（树里的点选）。每处自己读 `event.shiftKey` / `event.altKey`，于是同一个键在不同入口含义不同：

- Alt 在画板内拖动时是复制，但只在按下时读一次；跨画板拖动是松手时读。同一手势两种时机。
- Shift 只在跨画板拖动时锁轴；画板内拖动、整组拖动、便签移动都不锁。
- 画板外框改尺寸只有角上认 Shift；Alt 从中心只在元素手柄和 Scale 工具上有。
- 便签移动没有轴锁、没有 Alt 复制；改尺寸有 Shift（仅形状），没有从中心。
- 列表只有 `[` / `]` 置底 / 置顶，没有 Alt+↑/↓ 挪一层。

结果不是“少几个快捷键”，而是同一个动作换个入口就不一样，人无法形成肌肉记忆。

## 2. 契约

一张表就是规范。行为由**手势**决定，不由入口决定；所有入口调用同一个判定。

| 手势 | 无键 | Shift | Alt | Shift+Alt | Ctrl / ⌘ |
|---|---|---|---|---|---|
| 拖动移动（元素 / 便签） | 自由移动 | 锁定主方向（水平或垂直） | 复制，原件留下 | 锁定方向并复制 | 不绑定 |
| 元素改尺寸（手柄） | 自由改，边缘吸附 | 保持宽高比 | 以中心为锚点 | 保持比例并从中心 | 不绑定 |
| Scale 工具（元素 / 整块画板） | 角等比、边单轴 | 同左（角本来就等比） | 以中心为锚点 | 同左 | 不绑定 |
| 画板外框改尺寸 | 自由改 | 保持宽高比（角与边都行） | 从中心改 | 两者一起 | 不绑定 |
| 画板移动 | 自由移动 | 锁定主方向 | 不绑定（复制整块画板不在本期） | — | 不绑定 |
| 方向键微移 | 1 px | 10 px | 未绑定（见 §8） | — | 不绑定 |
| Alt+↑ / Alt+↓ | — | — | 在兄弟间上移 / 下移一层 | — | — |
| 选择（舞台、框选、图层树） | 替换选择 | 加选 / 树里的范围选择 | — | — | 加选 / 切换 |
| 文本编辑态 | 以上都不拦截；Enter 与输入法照旧 | | | | |

补充规则：

- **修饰键以松手时为准**。拖动或改尺寸过程中按下 / 松开 Shift、Alt 会改变预览与最终结果；不缓存按下那一刻的状态。
- **Alt 复制是一步撤销**：原件不动，副本落在指针处并成为选择；画板内与跨画板一致。流里的元素 Alt 拖动仍在原位置留下一份副本。
- **从中心只对能写 `left/top` 的元素生效**（绝对定位的元素、画板外框、便签）；流里的元素没有自己的坐标，改尺寸仍从对边锚定。
- **画布视图不受影响**：平移、滚轮 / 双指缩放、空格抓手都不读这组键；框选时的 Shift 是“加选”，不是轴锁。
- **指针丢失时清理**：`pointercancel` 与窗口失焦结束手势（拖动 / 改尺寸 / 框选 / 画布平移 / 图层树拖行），不写文件；Shift 状态不单独保存，因此没有需要复位的东西。
- **窗口监听不决定提交**：画布和动效的 `components/windowDrag.ts` 只配对注册与移除，手势在自己的结束路径调用 `detach()`。不能统一成丢失指针就回滚：画布平移停在当前位置、绘制丢弃草稿，画布页与动效场景排序则把 `pointercancel` 当作松手。裁剪拖动只跟到松手；动效 `listenDrag` 另在捕获阶段用 Escape 取消。后两者不监听 `pointercancel` 或失焦。

## 3. 判定模块

唯一入口是 core 的 `packages/core/src/modifiers.ts`（纯函数，无 DOM）：

```ts
readModifiers(e, 'move' | 'resize' | 'scale') -> {
  shift, alt,            // 原始键，供调用方展示
  axisLock,              // move + Shift
  duplicate,             // move + Alt
  fromCenter,            // resize | scale + Alt
  keepRatio,             // resize | scale + Shift
}
lockAxis(dx, dy, locked)  // 主方向胜出，另一轴归零
selectionModifiers(e)     // { shift, toggle, additive }：舞台、框选、图层树共用
nudgeStep(e)              // 1 px；Shift 10 px
```

不属于该手势的旗标一律为 false，调用方就不可能把“Alt 是复制”误用到改尺寸上。

## 4. 各入口怎么接

| 入口 | 用的手势 | 读到的旗标 |
|---|---|---|
| 运行时单元素拖动 / 跨画板拖动 | `move` | `axisLock`（`out` 模式与落点）、`duplicate`（松手） |
| 运行时整组拖动 | `move` | `axisLock`（预览与 `styleSets`）、`duplicate`（松手） |
| 运行时元素手柄 | `resize` | `keepRatio`、`fromCenter`（可组合） |
| 运行时 Scale 工具 | `scale` | `fromCenter` |
| 画板外框移动 | `move` | `axisLock` |
| 画板外框改尺寸 | `resize` | `keepRatio`、`fromCenter` |
| 画板外框 Scale 工具 | `scale` | `fromCenter` |
| 画布便签 / 形状 | `move` / `resize` | 同元素；Alt 拖动复制 |
| 方向键 | `nudgeStep`；Alt+↑/↓ 走 `moveSelectionStep` | — |
| 舞台 / 框选 / 图层树点选 | `selectionModifiers` | `shift`、`toggle` |
| 画布上拖出形状 | `resize` | `keepRatio`（正方形 / 正圆） |
| 图片裁剪框的方向键 | `nudgeStep` | — |

跨画板拖动的协议消息（`elDrag`）不再传 `alt` / `shift` 原始键，改传语义化的 `duplicate` / `axisLock`，编辑器只按语义画影子和落点。

## 5. 坐标与吸附

- 轴锁只改增量，不改尺寸：`lockAxis` 把较小的那个 `dx` / `dy` 归零，元素预览与最终 `left/top` 用同一个结果，影子和落点不会差一帧。
- 元素的等比改尺寸与从中心沿用原来的几何：角手柄按指针移动更多的一轴取比例；边手柄把另一轴按比例补上。Shift 时边缘吸附关闭（比例优先），松开 Shift 立即恢复吸附。
- 画板外框的等比改尺寸对四条边同样成立；从中心时先算出宽高，再把 `x/y` 放到中心不变的位置。画板仍受 `MIN_SIDE`–`MAX_SIDE` 与 8px 拖动栅格约束。
- 小数：元素手柄取整到 px；画板从中心时 `x/y` 取整，尺寸取整；便签取整。没有引入亚像素（见 §8 的 Alt+方向键）。
- 性能：判定是每次已有的 `pointermove` / `keydown` 上的一次纯函数调用，没有新增监听、没有每帧重建对象；`readModifiers` 只读四个布尔值。

## 6. 与已有功能的关系

- **多选**（[multi-select.md](./multi-select.md)）：整组拖动现在也支持 Shift 轴锁；Alt 复制仍是一次撤销、副本成为选择。
- **跨画板移动**（[element-move.md](./element-move.md)）：落点、影子、目标高亮不变，只是阴影与落点的轴锁改由同一个 `lockAxis` 计算。修饰键仍以松手为准。
- **内容缩放**（[content-scale.md](./content-scale.md)）：Scale 工具的角等比、边单轴不变；Alt 从中心改为走 `readModifiers`。
- **画板尺寸**（[canvas-artboards.md](./canvas-artboards.md)）：Shift / Alt 的规则与本表一致；拖动仍只改外框，内容缩放走面板。
- **文本编辑**：运行时在 `current.editing` 时先处理 Enter / Esc 就返回，方向键、Shift、Alt 都不会进手势；编辑器窗体的 `keydown` 同样跳过输入框。
- **图层树**：Shift 是范围选择、⌘/Ctrl 是加减选，都从 `selectionModifiers` 读；树的拖行本身没有手势修饰键（见 §8）。

## 7. 验证

- 单元测试 `packages/core/test/modifiers.test.ts`：四种键组合 × 三种手势、轴锁、从中心 / 等比旗标互斥、选择键、微移步长、缺省事件。
- e2e `modifiers`（`pnpm e2e modifiers`）：画板内拖动 Shift 锁轴、Alt 复制、Shift 等比改尺寸、Alt 从中心改尺寸、方向键 1 / 10 px、文本编辑时按键不被拦截；`element_move`、`multi_select`、`canvas_scale`、`layers` 原有用例回归。
- 具体数字与截图在 PR 里；截图只取浅色。

## 8. 没做的（明确的非目标）

- **Alt+方向键 0.1 px**：需要让 `outSet` / `placeSets` 支持亚像素并处理连续微移的累积，本期不做；`nudgeStep` 预留了这个位置。
- **Ctrl/⌘ + 拖动**：不与系统 / 浏览器手势抢绑定。
- **旋转与吸附开关的修饰键**：旋转还没有统一的手柄语义；吸附仍按元素 / 画板的现有规则。
- **Alt 拖动复制整块画板**：画板复制要连文件、`canvas.json` 与撤销组一起安排，另有入口（复制画板）。
- **图层树 Alt 拖动复制**：树的落点是结构而不是页码坐标，复制需要第二条插入路径；树的拖行只有选择修饰键。Alt+↑/↓ 的列表调序已做（单选元素）。
- **多选整体改尺寸 / 缩放**：仍不在本期（见 multi-select.md）。
