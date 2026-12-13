# 编辑器运行时隔离：切项目后还留下什么
状态：研究。现行契约是[单活动编辑器](./react-sdk.md)，不是同页多实例。下文区分源码事实、浏览器实测和待验证风险。

**结论：保留单实例限制。** 旧订阅的迟到消息被挡住了，但未回答的确认框能出现在下一项目。宿主只需要轮换项目时，应先补齐会话结束的处理；若要求两块编辑器同时可操作，单换 React Context 或按项目名缓存 store 都不够。本文不改变 [SDK 契约](./design-sdk.md)。

## 所有者和寿命（源码）

- **实例**是一个编辑器表面及其宿主配置；客户端由宿主创建，可以活得更久。**会话**指一次打开至失效，重开同名项目也是新会话，不指服务端对话。`DesignEditor` 以项目为 `Mount` 的 key，切项目连挂载一起换；同一挂载也能重启会话。
- **全局**要分清范围：一份模块图、一个 document、同源的一个标签页或整个 origin。下表标出实际载体，箭头表示逻辑归属，不表示已隔离。路径默认在 `apps/editor/src/`，Kit 指 `packages/editor-kit/src/`。风险栏除注明实测外均为推断。

| 依赖、载体 → 应归属 | 写者、读者与释放时点 | 复用时的风险 |
| --- | --- | --- |
| SDK 环境，模块 → 实例 | `sdk/react.tsx` 的 layout effect 通过 `sdk/runtime.ts:attachHost` 独占 root、项目、能力；`sdk/actions.ts` 调用时再解析，回调经 ref 更新。client、assetBase、项目、topBar/agent/git、重试变化触发清理重绑；失效的 health 用 active 忽略。SPA 直接进 Console，不租 SDK host。 | 第二次租用会抛错；绕过检查会让命令取错宿主，旧 detach 也会清掉新 host。 |
| HTTP 与资源，客户端闭包 + 模块 → 实例 | `packages/api-client/src/client.ts:createDesignClient` 封装 baseUrl、凭据与 writer id；`api.ts:bindClient` 替换 `api` 代理和 `CLIENT_ID`，`base.ts:bindAssets` 替换资源根，卸载恢复。编辑引擎发请求，`store/events.ts` 用 id 判定自身写入，frame 消费资源根。 | 独立 client 不等于独立调用点；跨 await 重新读模块可能换目的地，共用 client 也共用写者身份。能力判断不是授权。 |
| Zustand，模块 → 会话 | `store/index.ts` 创建一个 [useStore](./store-slices.md)，组件选择器、命令及事件共用 get/set。`store/project.ts` 先重置再装载；`closeProject` 停项目、取消资源刷新、清指针和 toast、整体换回初值。SDK 另清 `search.ts` 缓存与 useSearchFiles、`components/docs/docs.ts` 和 `components/dash/dash.ts` 的 store。 | 清空不是分区。`linkedPages.ts` 的 useLinks（检查有序号和项目名保护）、`components/ds/ds.ts` 的 useDsView 不在该清单；需区分可留的视图偏好和旧状态。 |
| 订阅，模块 → 会话 | `store/project.ts:stopProject` 先递增 generation 再调用唯一 stopEvents；并行初读返回、`api.events` 数据和状态回调都比代次，命中才交 `store/events.ts:handleEvent` 或写 connected。浏览器 client 退订关闭 EventSource。 | 第二次 open 会停第一路；只比较项目名挡不住同名重开。代次只保护经过此入口的回调。 |
| 撤销与写队列，主 store + 模块 → 会话 | `editEngine.ts` 写文件 pending、undo/redo 与分组，`shortcuts.ts` 等调用 undo；打开清栈，常规 PUT 的 stale 检查比较队首对象而非文件名。 | 清栈不会撤回已发写入。不可从队首保护推论批量恢复、等待保存后删除等多步操作也安全；每次续执行都要确认所有者。 |
| 键盘、焦点，window/document → 实例 | `shortcuts.ts` 安装并卸载 keydown、paste、fullscreenchange；前两者经 `outsideEditor` 检查 root。Kit `components/Dialog.tsx` 挂载时管焦点、卸载归还；模块加载即监听 document focusin，保存 lastOutside，Tab 检查全页 dialog。`components/Overlays.tsx` 的提交和阶段弹窗用 body portal。 | portal 不在 root 内；宿主控件可能成为归焦目标。卸载组件不移除模块级监听，不能用画板快捷键的测试证明全页焦点隔离。 |
| 剪贴板，模块 + 标签页 + 系统 → 明确共享域 | `actions.ts`、`pageClipboard.ts` 通过 `clipboard.ts` 读写 clip；元素和条目留内存，整页另存 sessionStorage `dc.pageClip`，写非整页时移除此键，另尝试写系统文本。 | 跨项目粘页是产品行为，不应一律清空；内存也跨 SDK 重挂，来源项目名不足以区分不同后端。 |
| 提示、确认和导入结果，模块 → 会话或明确的宿主操作 | Kit `toasts.ts` 持队列，`components/Toasts.tsx` 还挂 ConfirmHost。`components/ConfirmDialog.tsx` 的 askConfirm（如 `components/ds/ComponentViews.tsx` 调用）用独立 useAsk，新问题取消旧问题，回答才清槽。编辑器 `components/ProjectImportResult.tsx` 另持 useResult 与 finish。 | 清 toast 不结算其他 Promise。**实测确认框跨重挂**；导入结果是否重现未测。旧异步任务仍可能新发 toast。 |
| 偏好和内容，origin → 用户或后端/用户/项目 | Kit `local.ts` 封装 localStorage；`store/review.ts` 读写 `dc.review.<project>`，`search.ts` 保存 `dc.search.recent.<project>`。不随关闭清除。 | 同源不同账户或后端同名项目可能读取旧批注和搜索记录；与有意共用的外观偏好分开处理。 |
| CSS，document → 宿主约定或实例 | 宿主导入 `styles.css`；`styles/base.css` 匹配 `:root`、`*`、`html`、`body`，SDK 根设置 contain 和顶栏变量。卸载根不卸载样式。 | 布局/绘制 containment 不是选择器隔离，宿主页与弹层也会受影响。 |
| sandbox，frame + 模块 → 会话 | `components/canvas/boardView.tsx`、`components/slides/SlideFrame.tsx` 在 window 消息入口比对 iframe.contentWindow，`packages/sandbox/src/runtime.tsx` 核对 parent。`components/canvas/boardFrames.ts` 按文件登记队列/就绪状态。`executor.ts` 独占隐藏 frame、串行链和等待表；SDK 清画板登记，关闭 executor 时撤监听、移 frame、失败结算 waiting。 | source 能分窗口，不能给同名文件的登记表分区；清全表会影响邻居。不要把内部 frame 消息当成 SPA `host.ts` 的宿主协议。 |

## 可复查的实测证据

在工作区安装依赖后，两个终端分别运行（24691 + 4174）：

```sh
pnpm --filter @dc/sandbox build && pnpm --filter @dc/editor dev --port 28865 --strictPort
DC_E2E_OFFSET=4174 python3 apps/editor/test/host.py http://localhost:28865
```

**原套件通过**（`React host OK`）。[宿主](../apps/editor/test/host.tsx) 在 StrictMode 下挂真实 Canvas 和 sandbox；[用例](../apps/editor/test/host.py) 拦截 HTTP，覆盖 writing → next 同路径迟到 PUT、slow → two 迟到 GET、失败重试、卸载重挂、流计数、指定监听器及工作台动作。监听器统计不含 focusin，也不覆盖埋点安装以前的监听。

**附加探针**：以下是独立重放步骤，不是原套件自带断言。用同一 Python 夹具的 service、mount，在新页面加载前以 Playwright route 拦截 `**/test/host.tsx*`，仅在返回的 JS 中把 `streams.add(path)` 前插入 `(window.historyStreams ??= []).push({data,status});`，设置 `caps={'events':True}`。页面加载后在页面上下文运行：

```js
const store = (await import('/src/store/index.ts')).useStore;
function replay(stream) {
  const before = store.getState();
  stream.data(JSON.stringify({type:'delete', path:'A.dc.html'}));
  stream.status('closed');
  const after = store.getState();
  return [before === after, !!after.files['A.dc.html'], after.connected];
}
```

每次打开等 `loaded`、项目名正确且 `streams.size===1`，保留当时的 `historyStreams.at(-1)`；卸载等 `!loaded` 且流为零。结果依次为：

| 时点 | 调用的回调 | 同一快照、文件存在、已连接 |
| --- | --- | --- |
| one → two | one | true, true, true |
| mount(null) | 首次 two | true, false, false |
| 重挂 two | 首次 two | true, true, true |
| 正对照 | 当前 two | false, false, false |

**确认框反例**：另起原夹具，`mount('one')` 等 `[data-board]`；页面内执行下行，不等待回答。等标题出现后 `mount(null)`，等画板移除，再 `mount('two')` 等新画板。

```js
(await import('/src/components/ConfirmDialog.tsx')).askConfirm('A pending').then(v => window.answer = v);
```

新项目仍显示一份 `A pending`，未收到回答。这里直接调用共享入口，不是从设计系统删除按钮开始；此探针只验证显示和结算，不点击确认。

**实际影响（独立 Node 项目验证）**：在 one 发起版本恢复但不回答，切到 two。切换本身不会写入；此时点击遗留的恢复按钮，旧操作仍以 one 为目标，恢复请求返回 HTTP 200，**被恢复的是 one，two 不变**。这是旧操作仍可被批准，不是把恢复请求发给了新项目。

**候选修复（尚未合入主线）**：编辑器在项目离开时中止该项目的确认并以 false 结算，不以 ConfirmHost 卸载为准。候选树的 `apps/editor/test/confirm.py` 在 StrictMode 下验证卸载、直接切换、仅更新宿主回调、确认、取消、替换和独立 Portal 问题；修复前失败，修复后通过。另据上述 Node 实验的修复后对照，不再出现遗留问题或恢复请求，两个项目均不变。不能由此推断导入结果也已清理。以上验证不覆盖实际网络重连、打包宿主、六类全覆盖或双开。

## 分阶段成本（提案，不是实现承诺）

1. **小：先封住已证实的残留。** 保留单租约，明确确认/导入的取消语义，关闭时结算而非只隐藏；用上述反例及真正的发起操作验证旧回调不再执行。会话退出仍需宿主等保存，不能承诺回滚。
2. **中：收拢会话资源。** 把 generation、订阅、定时器、队列和异步结果提交绑定到同一会话身份。验收同名重开、换 client、延迟失败、撤销期间切换及重复释放。狭义订阅可单测，多步命令需逐条补覆盖。
3. **大：移除隐式活动实例。** 在仍单开的条件下让命令、各 Kind store、客户端、资源根、指针和 frame 登记显式接收实例；保留单次原子更新。成本主要在 React 之外的调用点，不在创建 Zustand 本身。先用两套独立上下文验证同文件名、不同后端及一侧释放。
4. **大：同页交互验收后才考虑解除限制。** 确定存储命名与迁移、剪贴板共享策略、焦点/快捷键及 portal 归属，限制样式作用域。用两个真实根和宿主输入框验证粘贴、撤销、弹窗、主题、消息与卸载，逐类回归。若只需要串行导航，不承担此阶段成本；独立 iframe 可分开模块和文档，但同源存储仍需单独约定。
