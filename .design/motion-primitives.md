# 遮罩、描边绘制与更多转场

状态：已实施（`circle` / `draw` 两个关键帧属性、`wipe` / `iris` 转场）；循环、文字特效（scramble、高亮扫过）、`inset` 之外的形状遮罩（polygon、文字填充）未做。上位设计：`motion-enhancement-2026-12.md` §3.4、§5 E 行。

## 决定

- **遮罩与描边是关键帧属性，不是新机制**：`circle`（`clip-path: circle(R% at <origin>)`，值 0–100，100 = 从中心露出整个框；`R = 值 × 0.7072`，即框对角线 / √2，所以 100 恰好到角）和 `draw`（SVG 描边，0–100）。它们走和 `clip`、`rotateX` 一样的路：`keyValue` 写 WAAPI 关键帧，`keyframeChannels` 读回通道，采样器、`motion_sample`、编辑器曲线都不加新代码路径。
- **描边绘制**：运行时（`sceneAnim.ts` 的 `prepStroke`）给元素及其内部的 SVG 图形设 `pathLength=100` 与 `stroke-dasharray:100`，关键帧只动 `stroke-dashoffset = 100 − 值`。这样任意路径长度都一样，不需要量长度；`clear()` 还原。
- **转场**：`wipe`（`inset` 从左揭开）与 `iris`（`circle` 从中心展开）作用在下一个场景的宿主元素上，和 `push`/`fade` 同一处（沙箱 `motion.ts`），所以预览与所有位图导出一致；矢量导出把它们当 `fade` 画。转场只是遮罩推进的一个机制，不是一组清单（`zoom-through`、`slide-over` 可以由现有的 `push` + 缩放关键帧拼出，不单列）。
- **导出**：Lottie / SVG 没有 clip-path 圆与 dash 动画，矢量检查给 `mask` 警告并说明；MP4 / GIF / 播放器逐帧由 Chrome 画，不受影响。

## 一致性

`packages/sandbox/test/masksAgreement.test.ts` 在无头 Chromium 里对采样器：圆的半径与 dash 偏移在每个采样时刻一致，描边路径在绘制时长度为 100。`packages/core/test/motionPrimitives.test.ts` 覆盖写入、规划与矢量检查。

## 未决

- 循环 / pingpong 与 `duration` 的关系；`wiggle` / `noise` 带种子的程序化。
- 文字特效：scramble、高亮扫过、下划线绘制、数字翻滚（`count` 已有）。
- `circle` 与 `clip` 同元素冲突的检查。
