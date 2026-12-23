# 项目文件规则的单一来源

已实施（名字和判定都在 core；两端行为已对齐）。

## 问题

"哪些文件属于项目"（跳过点文件、`node_modules`、`renders/`、嵌套子项目）在 Node 和 Go 里各写了十来处，只靠注释互相提醒。改规则要改每一处，漏一处就会让快照、zip、文件面板、复制说法不一。

## 决定：共享数据，不共享函数

- **数据**：`packages/core/src/projectFiles.ts` 是名字的唯一来源：`NODE_MODULES_DIR`、`RENDERS_DIR`、`SUB_RESERVED`（子项目不能叫的文件夹）、`INDEX_PRIORITY`、`isHiddenName`、`isSubSkipped`。索引文件名仍是 `launcher.ts` 的 `INDEX_FILE`。Node 的各处遍历 import 它们。
- Go 读 `go/project_rules.json`（由 `projectFileRules()` 经 `node --import tsx go/script/blank.mjs` 生成，`--check` 比对），`go:embed` 进 `kinds.go`，替换原来手抄的 `indexByKind`、`indexPriority`、`subReserved` 和散落的 `"node_modules"` / `"renders"` 字面量。
- 判定：同一文件里的 `isProjectFilePath(segments, 'view'|'share')`、`isNestedProjectFolder(name, entries)`、`isNodeModulesName`，Go 侧对应 `isNodeModules` / `isRootRenders` / `isNestedFolder`（kinds.go）；两端都只吃这些，一致性由 fixture 的 `paths` / `folders` 守住。
- 取舍：另一方案是在 core 里放一个"判定函数"，Go 通过 Goja 调用。Go 用 `os.Root` + `fs.WalkDir` 遍历，每个文件/目录过一次 Goja 调用开销远大于遍历本身，且 Goja 实例有锁；而各处遍历在"怎么组合这些名字"上本来就不同（见下），一个函数要么带一堆开关，要么抹平行为。所以共享名字，组合方式留在各处，并用一致性测试守住。

## 统一后的语义

"部分"差异按用途分两种：`view`（文件面板：列出文件夹里有什么）和 `share`（版本快照、zip、复制：只带项目自己的东西）。

| 规则 | 语义 | 理由 |
|---|---|---|
| 点文件 | 任何层都不算项目文件，两种用途 | 本机状态与杂物 |
| `node_modules` | 任何层、**不区分大小写**，两种用途，两端 | macOS/Windows 上 `Node_Modules` 就是同一个目录，区分大小写会漏出依赖，也是安全边界（读文件路径检查同） |
| `renders/` | 只在**项目根**、精确名；`share` 不带，`view`（文件面板）仍列出 | 渲染产物只写到根的 `renders/`（git 本地忽略项也是根的 `renders/`）；`uploads/renders/x.png` 是用户的图，不能被版本/zip/复制丢掉；面板里让人取回渲染的视频 |
| 嵌套子项目 | 含索引文件、且名字不是保留文件夹的文件夹；面板、版本、walk、复制、git、`checkDirs` 同一判定 | 子项目在自己的面板里；`data/doc.json` 是仪表盘的数据，不是子项目 |

保留文件夹（`SUB_RESERVED`）里带索引文件的文件夹不再被当作子项目：Go 文件面板、复制、读写路径检查以前会把 `data/` 整个跳过。

## 仍有意不同

- zip 的子项目处理不动（`.design/sub-projects.md`：父项目的 zip 带着子项目）。
- 文件面板列出 `renders/`，而 `share` 不带。

`go/testdata/project-files.json` 是同一棵树，两端对同一份期望（`expect`），再加路径判定 `paths` 与文件夹判定 `folders`。Node（`apps/server/test/projectFiles.test.ts`）和 Go（`go/project_files_test.go`）各自对照；生成的 `project_rules.json` 与 core 一致性也在 Node 测试里守着。

## 未做

- 遍历函数本身不合并（见上）。
