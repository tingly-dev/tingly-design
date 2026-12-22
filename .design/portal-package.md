# 门户包：`packages/portal` 的抽取方案

状态：**第一刀和注入边界已实施**（`Launcher` / `ProjectCards` / `TrashDialog` / `kinds` / `recent` 已进 `@dc/portal`，编辑器以 slots 注入）；第二刀以后仍为方案。相关背景见 [suite-architecture.md](./suite-architecture.md)（产品面与 kind 的分层）和 [launcher.md](./launcher.md)（今天的启动页）。

## 1. 目标与约束

- 门户（启动页）不 import `apps/editor`，也不读编辑器的 store；依赖方向只有 `portal → editor-kit / core / i18n / ui`（`ApiClient` 由调用方传入）。
- 仍是单一应用入口、单一构建产物；门户是同一个 bundle 的首页。
- 行为、DOM、类名与文案不变；现有 `launcher`、`dialogs`、`templates`、`folders`、`theme`、`i18n` 套件保持通过。
- 门户确实需要 **kind 相关**的预览与新建字段（画板尺寸、设计系统、模板、卡片缩略图）。这些仍属于编辑器，用 **slot / 注入** 传入，而不是把六种 kind 的代码搬进 portal。

## 2. 现状与耦合点

| 位置 | 依赖 | 处理 |
|---|---|---|
| `components/launcher/Launcher.tsx` | `api`、`toasts`/`local`/`Menu`/`Appearance`（已在 editor-kit）、`importer`/`projectArchive`（editor-kit 的 factory）、`host.goTo`（`recent.ts`）、`NewDialog` / `ImportDialog` / `Preview`（kind 代码） | 抽到 portal；api、导航、三个对话框/预览由 slots 传入 |
| `ProjectCards.tsx`、`TrashDialog.tsx` | `Preview`（kind 渲染）、`kinds`、`Menu`、`hooks` | 抽到 portal；`Preview` 作为 `renderPreview` slot |
| `kinds.tsx` | 只有 Tabler + `ProjectKind` | 抽到 portal（六种 kind 的列表语言属于门户） |
| `recent.ts` | `host.goTo` + localStorage | 抽到 portal；保留 localStorage key，导航改为 `openProject` |
| `NewDialog.tsx`、`newKinds.tsx` | `FolderPicker`、`TemplatePicker`、`BoardSizePicker`、`DesignSystemPicker`、`SizePicker`、`motionSizes` | **第一刀不移动**；留在编辑器，作为 `NewProjectDialog` slot 注入 |
| `Preview.tsx` | `MotionFrame`、`Specimen`、`previewDoc`、`api`/`base` | **不移动**；作为 `renderPreview` slot 注入 |
| `ImportDialog.tsx` | `importer`、`Dialog`、`toasts` | **不移动**；作为 `ImportMaterialDialog` slot 注入 |
| `FolderPicker.tsx`、`TemplatePicker.tsx`、`BoardSizePicker.tsx`、`LookPicker.tsx`、`Ratio.tsx`、`motionSizes.ts` | 相互依赖，且服务 NewDialog / kind 字段 | **不移动**；第二刀再定 |

`apps/editor/src/App.tsx` 是 `Launcher` 的唯一引用方；`components/launcher/NewDialog.tsx` 需要 `kinds`，移动后改为从 `@dc/portal/kinds` 引（editor → portal 合法）。

## 3. 第一刀：只抽门户外壳

`packages/portal` 第一版只含：

```
packages/portal/
  package.json          @dc/portal，private，exports ./ 与各子路径
  tsconfig.json
  src/Launcher.tsx      启动页外壳（项目发现、分组、搜索、视图、导入/导出、回收站入口）
  src/ProjectCards.tsx  卡片、行、⋯ 菜单、新建磁贴
  src/TrashDialog.tsx   回收站
  src/kinds.tsx         六种 kind 的图标与语气
  src/recent.ts         localStorage 里的最近项目
  src/index.ts          导出上述与 PortalDeps
```

依赖只允许 `@dc/editor-kit`、`@dc/core`、`@dc/i18n`；`api` 以参数传入。`tsconfig` 与 `package.json` 照 `@dc/editor-kit` 的先例。

### 门户的注入面（已实施）

`packages/portal/src/deps.tsx` 的 `PortalDeps` 是门户完成工作所需的最小接口，不是编辑器的服务容器：

- `api` 只声明项目发现、文件夹、分组、链接、回收站操作，以及 `createProjectArchive` 用于项目包和表格导入的客户端子集。调用方可传同一个客户端；这是编译期边界，不是权限隔离。`PortalProvider` 自己构造 `archive`，并把记住最近项目和 `openProject` 合成 `open`。
- `capabilities`、`linksOn`、`projectsPath` 是新建与打开所需的事实（`projectsInRepo` 已不再使用：每个项目都有自己的仓库，新建对话框总是提供“同时创建 git 仓库”，只在所选文件夹本身已是仓库时不提供），不传完整 health。`onOpenAiSettings` 仅打开设置，不传设置状态。
- `renderPreview`、`NewProjectDialog`、`OpenFolderDialog`、`ImportMaterialDialog` 和 `showPptxResult` 是缩略图、对话框和导入结果的插槽；门户定义最小参数，编辑器实现 kind 细节。

**增长规则**：先指出具体门户动作，能在门户内用已有依赖合成就不新增。跨界只加最窄的事实、回调或插槽，补上消费点和相应 launcher 测试；不得透传 store、选择、撤销、会话、kind loader 或通用命令分发器。品牌、身份、外层导航、宿主能力探测属于产品面的 Frame，不能借 `PortalDeps` 下沉。改接口同步本节并验证门户入口仍不加载编辑器。

### 编辑器侧接线

- `App.tsx` 的 `Portal` 从 `@dc/portal` 取 `Launcher`，传入 `api`、`health` 四项、`goTo`、`Preview`、`NewDialog`/`OpenFolderDialog` 的包装、`ImportDialog`、`showPptxResult`。
- `components/launcher/Launcher.tsx` 只保留一行 re-export（或删除并改 `App.tsx` 的唯一 import）；`NewDialog` 的 `kinds` import 改到 `@dc/portal/kinds`，其余不动。
- 不移动 `NewDialog` / `newKinds` / `Preview` / `FolderPicker` / `TemplatePicker` / `BoardSizePicker` / `LookPicker` / `Ratio` / `motionSizes` / `ImportDialog`。

第一刀已实施：`Launcher` 以 `deps` 接收注入面，`ProjectCards` / `TrashDialog` 通过 `PortalProvider` 取 api 与预览；`App.tsx` 从 `@dc/portal` 取 `Launcher` 并传入编辑器自己的 `Preview` / `NewDialog` / `OpenFolderDialog` / `ImportDialog` / `showPptxResult` / `goTo`。

### 不挂门户时的项目操作（已实施）

`tingly-design/contract` 的 `projectActions(api, health)` 绑定已有客户端和一次成功的 health；门户与外部宿主共享，不依赖 React、Provider 或 store。只给能力判断会让每个宿主再拼一次写权限和项目来源条件，而另起请求层又重复 `ApiClient`。因此以函数是否存在同时表示可用性与调用入口，能力刷新后重新绑定。宿主仍可进一步限制。

- `forProject(card)` 传原卡片，保留 `path`。`rename` 只改标题（去首尾空白，空标题本地拒绝），`duplicate` 和 `remove` 只给受管项目。`trash` 可只读，`restore(id)` 不依赖列出权限，以便撤销。每项写入要求 `write` 及自己的能力；显式表缺项拒绝，整表缺失沿用旧 Node，复制仍需顶层显式授权。
- 复制和恢复返回服务端实际 `{name}`，移入回收站返回 `{id}`。请求失败保留原错误（包括 409）；刷新失败只重试刷新，不重放写操作。确认、导航、刷新、通知、布局以及旧 Node 专属的分组、解除链接、永久删除都留在宿主。新建、预览和元信息不在此契约内。

> 部件的公开见 [sdk-package.md](./sdk-package.md) 的「Portal blocks」：`Row` / `Card` / `ProjectActions` 现在只收 props（`ProjectHost`、`MenuKit`）。

## 4. 后续分期（第一刀之后）

1. **NewDialog 的 kind 字段**：把 `newKinds` 做成 `Record<ProjectKind, KindNewFields>` 注入，或把 `NewDialog` 移入 portal 并注入 `SizePicker` / `DesignSystemPicker` / `TemplatePicker`；`motionSizes`（纯数据 + `local`）可进 editor-kit。
2. **Preview 的 kind 渲染**：若 portal 还要承担模板/卡片预览，评估 `Specimen` / `previewDoc` / `MotionFrame` 是进 editor-kit 还是继续作为 slot；图片与 iframe 预览需要 `base`，保持注入更安全。
3. **可选**：门户自己的 `serverHealth`（`useServerHealth`）是否也进 portal；第一刀先由 `App.tsx` 持有健康探测并传三项，保持行为不变。

## 5. 验证

每一刀都跑：`pnpm typecheck`、`pnpm test`、`pnpm knip`、`pnpm depcheck`、`pnpm build`，以及 `launcher`、`dialogs`、`templates`、`folders`、`theme`、`i18n`；`.dependency-cruiser.cjs` 增加 `portal → editor-kit, core, i18n`，禁止 portal import `apps/editor` 或它的 store。界面无变化，不需要截图；PR 里说明 DOM/类名未变。

## 6. 未决问题

- `kinds.tsx` 的归属：建议 portal（门户的列表语言）；如果以后 Console 也要用同一组图标，再提升到 editor-kit。
- `recent.ts` 的导航：保留 localStorage，`openProject` 由调用方给；这样门户单独挂载时仍能记住最近项目。
- 第一刀是否顺手移动 `FolderPicker`：暂不，减少 diff；第二刀随 NewDialog 一起定。
- 门户路由：仍是 `?p=` 整页加载；客户端路由不在本方案内（见 suite-architecture.md 的非目标）。

## 7. UX 原则自检

| 原则 | 本方案 |
|---|---|
| 2 消解模式选择 | 门户仍是首页，不新增入口或选择器 |
| 3 命名统一 | “门户”仍是启动页；kind 仍是六种编辑对象 |
| 9 降噪 | 第一刀只搬代码，DOM 与视觉不变 |
| 12 副作用限于当前表面 | portal 不加载编辑器 store；kind 预览由编辑器按需提供 |
