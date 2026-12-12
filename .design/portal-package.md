# 门户包：`packages/portal` 的抽取方案

状态：**第一刀已实施**（`Launcher` / `ProjectCards` / `TrashDialog` / `kinds` / `recent` 已进 `@dc/portal`，编辑器以 slots 注入）；第二刀以后仍为方案。相关背景见 [suite-architecture.md](./suite-architecture.md)（产品面与 kind 的分层）和 [launcher.md](./launcher.md)（今天的启动页）。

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

### 门户的注入面

```ts
export interface PortalDeps {
  /** 本窗口的契约客户端；portal 不自己构造 Transport */
  api: ApiClient;
  /** 服务端健康里门户要用的三项，与今天 LauncherProps 相同 */
  linksOn: boolean;
  projectsPath: string;
  projectsInRepo: boolean;
  /** 打开 AI 模型设置；外壳由编辑器持有 */
  onOpenAiSettings: () => void;
  /** 打开一个项目（今天 recent.ts 里的 host.goTo） */
  openProject: (name: string) => void;
  /** 项目卡片与模板卡片的缩略图；kind 渲染留在编辑器 */
  renderPreview: (project: ProjectCard, width: number) => ReactNode;
  /** 编辑器的新建对话框与 HTML/SVG 导入对话框 */
  NewProjectDialog: ComponentType<NewProjectDialogProps>;
  ImportMaterialDialog: ComponentType<ImportMaterialDialogProps>;
  /** projectArchive 报告 PowerPoint 结果时用的对话框 */
  showPptxResult: ShowPptxResult;
}
```

- `Launcher` 在内部用 `createImporter(api)` / `createProjectArchive(api, showPptxResult)` 得到导入与项目包操作；这两个已经是 editor-kit 的 factory（见 `packages/editor-kit/src/{importer,projectArchive}.ts`）。
- `ProjectCards`、`TrashDialog` 接收 `renderPreview`，不 import 编辑器的 `Preview`。
- `NewProjectDialog` 与 `ImportMaterialDialog` 的 props 由 portal 定义最小接口（打开/关闭、初始 kind、位置、导入结果），编辑器实现它们。
- `recent.ts` 保留 `dc:recent-projects` key 与读写；`open(name)` 改为调用 deps 的 `openProject`。

### 编辑器侧接线

- `App.tsx` 的 `Portal` 从 `@dc/portal` 取 `Launcher`，传入 `api`、`health` 三项、`goTo`、`Preview`、`NewDialog`/`OpenFolderDialog` 的包装、`ImportDialog`、`showPptxResult`。
- `components/launcher/Launcher.tsx` 只保留一行 re-export（或删除并改 `App.tsx` 的唯一 import）；`NewDialog` 的 `kinds` import 改到 `@dc/portal/kinds`，其余不动。
- 不移动 `NewDialog` / `newKinds` / `Preview` / `FolderPicker` / `TemplatePicker` / `BoardSizePicker` / `LookPicker` / `Ratio` / `motionSizes` / `ImportDialog`。

第一刀已实施：`Launcher` 以 `deps` 接收注入面，`ProjectCards` / `TrashDialog` 通过 `PortalProvider` 取 api 与预览；`App.tsx` 从 `@dc/portal` 取 `Launcher` 并传入编辑器自己的 `Preview` / `NewDialog` / `OpenFolderDialog` / `ImportDialog` / `showPptxResult` / `goTo`。

## 4. 后续分期（第一刀之后）

1. **NewDialog 的 kind 字段**：把 `newKinds` 做成 `Record<ProjectKind, KindNewFields>` 注入，或把 `NewDialog` 移入 portal 并注入 `SizePicker` / `DesignSystemPicker` / `TemplatePicker`；`motionSizes`（纯数据 + `local`）可进 editor-kit。
2. **Preview 的 kind 渲染**：若 portal 还要承担模板/卡片预览，评估 `Specimen` / `previewDoc` / `MotionFrame` 是进 editor-kit 还是继续作为 slot；图片与 iframe 预览需要 `base`，保持注入更安全。
3. **入口组合**：`App.tsx` 只做 `Portal` / `Console` 的组合，门户成为可单独挂载的 surface（`?` 首页）；仍然同一份构建。
4. **可选**：门户自己的 `serverHealth`（`useServerHealth`）是否也进 portal；第一刀先由 `App.tsx` 持有健康探测并传三项，保持行为不变。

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
