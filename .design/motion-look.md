# 看帧反馈：`motion look`

状态：已实施（核心选帧、服务端画拼图、CLI / MCP）。上位设计：`motion-enhancement-2026-12.md` §5 D 行。

## 问题

Agent 靠 `motion outline` / `motion sample` 读到的是数字；构图是否叠在一起、被裁掉、在拍点上是否空着，只有看到画面才知道。对标 slides 的 `renders/look/`：Agent 自己的作品要能“看见”。

## 决定

- **一张拼图，不是一堆图**：模型读一张拼图比读十几张图便宜得多。每格带编号、时间和选它的理由（场景.节拍名、`bar N`、`1.2s`）。
- **选帧是 core 的纯函数**（`motionLook.ts` 的 `lookFrames`）：`at`（成片毫秒）、`every`，否则按 `by`：`beats`（场景的命名节拍；有 `grid` 时再加音乐的小节线，最密每 1.5 s 一个）、`scenes`（每个场景的中间）、`even`；默认有节拍用节拍、否则场景。不超过 `max`（默认 12，上限 24），超出时均匀抽取。时间是成片时间（和播放器的 `seek` 一致，已除以 `speed`）。
- **画帧用精确渲染的那套**（`render.ts` 的 `lookMotion`：和导出同一个 `dcMotion.mount` + `seek`，Chrome 截图，在页面里拼图并编码 PNG），所以“看到的 = 导出的”。图写在 `renders/look/<项目>-<格式>.png`（不进 zip 与提交，和 `renders/` 一样是本地状态），返回路径与帧表。
- **入口**：`tingly-design motion look`，MCP `motion_look`（只读）。需要机器上的 Chrome 与构建好的沙箱，缺则说明（`noRenderer`）；Go 后端无 Chrome 时沿用“能力缺失就说”。

## 未决

- 编辑器里给人看同一张图（“看帧”按钮）；
- 拼图里叠加元素框 / 拍点刻度；
- Go 后端的路由。
