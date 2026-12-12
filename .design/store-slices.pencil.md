# 编辑器状态：组合与写入

状态：**已实施**。配合 [store-slices.md](./store-slices.md) 阅读。

```text
组件 / 命令 / editEngine
        │  原选择器、命名动作、getState / setState
        ▼
store/index.ts ─── create<State> ─── 一个扁平快照
        │                             ▲
        │                   各片初值 ──┘
        │                   files · selection · canvas · ui
        │                   agent · review · assets · slides · motion
        │
        └── 同一 get / set 绑定的写入入口（不是额外 store）
            ├─ project.openProjectIn   重置 → 加载 → 定位 → 订阅服务端
            ├─ events.handleEvent      文件 + agent.creditWrite 同一次 set
            ├─ ui.paneActions          列布局 + 对话焦点同一次 set
            └─ request.requestActions  设置变更 + 建议 + 折叠状态
```
