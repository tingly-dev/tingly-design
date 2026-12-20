# 项目类型的内部登记

状态：**已实施**。登记清单见 [project-kinds.md](./project-kinds.md) §2。

## 共享事实，不合并执行层

新增一种项目，容易漏的不是某个编辑器内部的功能，而是普通数组、重复的联合类型和反向查找：即使漏了一行也能编译。按源码文字查分支无法验证实际值；跨层总表则会让 core 引用界面、让门户带上编辑器。采用内部的按层穷尽表，不提供运行时注册或外部插件接口。

- `core/kinds.ts` 的 `PROJECT_KINDS` 定义 wire 名、类型和门户与向导的顺序。`newWizard.ts` 的 `KIND_WORD` 给出每种类型的命令行用词（`design` → `canvas`、`docs` → `doc`）。server `commands.ts` 反向生成 `KINDS`，只在输入侧接受兼容别名 `docs`。向导、技能引用和 MCP 共用标准词；技能目录名是另一件事。
- `launcher.ts` 的 `INDEX_FILE` 取格式模块的文件名。`projectArchive.ts` 的 `INDEX_PRIORITY` 供归档与 server 的同步、异步目录识别共用：幻灯片、看板、文档、动效、画布、设计系统。不能用门户顺序替换。`deck.ts` 的 `projectKind` 处理可迭代文件流，前四种取先遇到的，画布和设计系统是回退；混合输入语义不同，不改成目录判定。
- 一种类型“有没有某项能力”也是数据：`core/kinds.ts` 的 `KIND_TRAITS` 给每种类型回答 `pages`（画板、幻灯片、场景这类可复制、粘贴、发往别的页面类型的固定尺寸页面）和 `designSystems`（索引里装设计系统，可从来源同步）；`PageKind`、`DsKind` 由表推出，`isPageKind`、`isDsKind` 是判断。不要再写 `kind === 'design' || kind === 'slides' || …` 的链：新增类型漏答一项时编译就会失败。页面文件与页面 id 的互换在 `crossKind.ts` 的 `pagePath` / `pageIdOf`（一张 `PAGE_FILES` 表）。编辑器里一种类型舞台上的那个文件是 `selection.ts` 的 `stageFile`（`STAGE_FILE` 表）。只属于某一层的问题，表放在那一层，例如 core `agentBrief.ts` 的 `AGENT_KINDS[kind].runs`、`linkedPage.ts` 的 `PAGE_JOB`。
- `@dc/portal` 的 `META` 只登记色调和图标，按共享顺序生成列表。编辑器注入 `PREVIEW` 和 `KIND_NEW`，不把预览渲染和新建表单拉进门户包。`Console.tsx` 的 `KIND_LOADERS` 保留逐项静态可分析的动态导入；开发调试用的 store 也不在门户加载。

## 独立保留的差异与验证

`OUTLINE`、`CHECK`、`CARD` 处理不同数据，`STARTER`、`DELEGATE`、`KIND_CLI` 分别负责新建、模型请求和命令能力。各表在消费层用 `Record<ProjectKind, …>` 等类型保证穷尽；只有部分类型支持的格式互转不从全量列表推断。新增类型仍须逐项确定能力，见跨类型矩阵。

`apps/server/test/kinds.test.ts` 对照六种名称、别名、索引和混合目录优先级。`pnpm e2e launcher preview` 检查门户实际加载、列表顺序和预览；`pnpm build` 检查六种 App 独立出块，`pnpm depcheck` 检查包边界。
