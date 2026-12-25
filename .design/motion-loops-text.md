# 循环与文字特效

状态：已实施（core、MCP / CLI、skill）。上位设计：`motion-enhancement-2026-12.md` §3.4、§5 E 行。

## 问题

循环（logo 一直转、圆点呼吸）和几种文字特效（乱码解码、打字机、高亮扫过、波浪）是动效里最常见的"一直在动 / 逐字变"的需求。要求：预览、seek 和所有导出画出同一帧，核心逻辑只有一份（Go 经 Goja 继承）。

## 决定

**写入时展开成普通属性**，不引入新的播放机制：采样器、运行时、矢量检查和 seek 闸门一行都不用改，每一帧都是时间的纯函数。

- **循环 = 把一个周期重复写出来**（`setLoop`，core `motionLoop.ts` 的 `loopKeys`）：元素已有的 `data-keys` 轨道就是一个周期（首键到末键）；`loop` 从头再来（首尾同值则无缝接上，否则 1 ms 处 `steps(1)` 跳回），`pingpong` 来回（回程把 ease-in / ease-out 互换，是同一条运动的倒放）；只写整数个周期，到 `until`（默认场景末尾）或 `cycles`。上限 600 个关键帧、周期不短于 40 ms，超了就报错并说怎么改。没有 `duration` 语义问题：场景长度不变，循环只是铺满它。
- **乱码解码 = `data-to` 文字步**（`setScramble`、`scrambleSteps`）：从 `start` 起每 `step` ms 一步，已"定下来"的前缀逐步变长，其余是随机字符，空白保留；随机数是带种子的 mulberry32（同文字、同种子、同参数 = 同样的帧），末步是原文。`data-to` 的 0 时长文字步本来就是硬切，三种导出和采样器已一致。再次调用只替换这个时间窗内的步，窗外的状态变化保留；`remove` 取消。
- **配方**（`applyRecipe`，写入时展开）：`loop`、`breathe`、`wave`（每个元素错开 `each` 的循环）、`scramble`、`typewriter`（整段文字的 `type caret`）、`highlight-sweep`（`clip` 关键帧 + `data-origin`：宽条是荧光笔，细条是下划线）。

## 为什么不是别的

- 运行时循环（`data-loop`）要在采样器、`sceneAnim.ts`、矢量捕获三处各加语义，并要定 `duration` 的含义；展开后三处不变，代价是改周期要重写（再套一次 `setLoop`）。
- 逐字波浪需要每个字一个元素（`<span id>`），因为分字（`data-split`）的片段只播入场；`wave` 作用于元素列表，skill 写了字母要自己拆成 span。

## 未决

- `wiggle` / `noise` 带种子的程序化。
- 数字翻滚（`count` 已有，滚轮样式没有）。
