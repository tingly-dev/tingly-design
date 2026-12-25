# 节拍引用与吸附

状态：已实施（核心、编辑 op、播放器/舞台/时间线读法、skill、MCP）；音频分析（PCM → 节拍表）未做。上位设计：`motion-enhancement-2026-12.md` §6。

## 约定（与配乐 `score beats` / `score fit` 对齐）

- **节拍表**：`audio/<name>.beats.json`，形状就是 `score beats` 输出的 `{bpm, beats, downbeats, sections}`（ms，从音乐自己的起点算；`sections` 的 `{name, at}`，可带 `end`、`energy`）。`score beats --json` 的 `{beats: {…}}` 外壳也认。配乐文件 `scores/<id>.score.json` 可直接当 `src`（core 的 `scoreBeatTable`）。
- **网格**：`motion_edit setGrid {src}` 把表**复制**进 `motion.json` 的 `grid`，带上所属音频片段的 `start`、`offset`（秒）。这样播放器、采样器、检查、导出读到的是同一组数字，不需要再去取文件；`src` 记来源，重做一次 `setGrid` 即刷新。`src: null` 删除。
- **引用**：任何起点都可以写 `@beat:N`、`@bar:N`、`@section:name`，可加 `±…ms`。N 从 1 数（音乐的第 N 拍 / 第 N 小节）。`resolveRefs` 把它换成场景内毫秒，之后运行时、采样器、检查和导出只见数字（和 `@turn` 同一条路）。换算：表的时刻 T → 成片 `start + T/1000 − offset` 秒 → 创作时间 ×`speed` → 减去场景起点。表里没有这拍（超出）、没有该段名、没有网格、或落在场景开始之前，都是错误并说明。
- **吸附**：`snapToBeats {scene, targets?, grid: beat|half|bar, tolerance}` 把入场起点移到容差内最近的网格线，**写成引用**（半拍写成 `@beat:N+250ms`），所以音乐移动后仍在拍上；离得太远、由父级 stagger 排的、已经是网格引用的都不动。`setSceneDuration {snap: bar|beat}` 把场景结尾吸到网格线。
- **分析算法**放 core 的纯函数、解码做 I/O 的原则不变：本篇只读一张表，不做分析（配乐线程提供表）。

## 一致性

`planScene(elements, duration, grid)` 是唯一解引用处。传入网格的地方：`buildMotionModel` / `motionModelOf`（agent 工具、矢量导出）、`editMotion`（每个 op 看到的场景）、沙箱播放器（`animateScene`，也就是预览与所有导出）、编辑器舞台（`MotionStageInfo.grid`）、时间线的元素条（`useLanes`）。
`packages/core/test/beatGrid.test.ts` 覆盖换算、引用、吸附；预览 = 导出由同一份 `planScene` 与既有的 agreement 测试保证。

## 时间轴

标尺画网格（`Timeline.tsx`）：每拍一条短线，每小节一条更高的线并标小节号，段落是带名字的旗；太密时抽稀（拍距小于约 5 px 不画，小节距不足 28 px 不标号）。点的来源是 core 的 `gridTicks` / `gridSnapPoints`（`beatGrid.ts`，按整个作品的时间摆放，含片段 `start` / `offset` 与速度）。元素条与关键帧菱形拖动时吸附到最近的拍、小节线或段落起点（约 7 px 内，按住 Alt 自由拖动），吸附线显示落点；写入的是毫秒数，`@beat:N` 写法的起点仍随拍走。没有网格的作品什么也不画。`e2e/motion_grid.py`。

## 未决

- 编辑器里设置网格（现在由 agent 或命令行 `setGrid`）；项目里有 beats 文件但未应用时标尺上的提示。
- `@beat` 用在 `data-beats` 里。
- 音频分析（浏览器 WebAudio / ffmpeg 解码 + core 的纯算法）。
