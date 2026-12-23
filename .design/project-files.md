# 项目文件规则的单一来源

已实施（名字）；各处遍历的差异为现状记录，未统一。

## 问题

"哪些文件属于项目"（跳过点文件、`node_modules`、`renders/`、嵌套子项目）在 Node 和 Go 里各写了十来处，只靠注释互相提醒。改规则要改每一处，漏一处就会让快照、zip、文件面板、复制说法不一。

## 决定：共享数据，不共享函数

- **数据**：`packages/core/src/projectFiles.ts` 是名字的唯一来源：`NODE_MODULES_DIR`、`RENDERS_DIR`、`SUB_RESERVED`（子项目不能叫的文件夹）、`INDEX_PRIORITY`、`isHiddenName`、`isSubSkipped`。索引文件名仍是 `launcher.ts` 的 `INDEX_FILE`。Node 的各处遍历 import 它们。
- Go 读 `go/project_rules.json`（由 `projectFileRules()` 经 `node --import tsx go/script/blank.mjs` 生成，`--check` 比对），`go:embed` 进 `kinds.go`，替换原来手抄的 `indexByKind`、`indexPriority`、`subReserved` 和散落的 `"node_modules"` / `"renders"` 字面量。
- 取舍：另一方案是在 core 里放一个"判定函数"，Go 通过 Goja 调用。Go 用 `os.Root` + `fs.WalkDir` 遍历，每个文件/目录过一次 Goja 调用开销远大于遍历本身，且 Goja 实例有锁；而各处遍历在"怎么组合这些名字"上本来就不同（见下），一个函数要么带一堆开关，要么抹平行为。所以共享名字，组合方式留在各处，并用一致性测试守住。

## 各处核实结果（现状，行为保持）

| 位置 | 点文件 | node_modules | renders | 嵌套子项目 | 备注 |
|---|---|---|---|---|---|
| Node `versions.ts` scanPaths | 任何层 | 任何层，区分大小写 | 任何层 | 跳过（保留名不算） | |
| Go `versions.go` scanPaths | 同上 | 同上 | 同上 | 同上 | 与 Node 一致 |
| Node `store/paths.ts` walk（跟踪的文件） | 跳过 | 跳过 | **不跳** | 跳过 | 另受 `safeRel` 约束 |
| Node `store/files.ts` 文件面板 | 跳过 | 跳过 | **不跳** | **不跳** | 注释写 renders 不列，实际会列 |
| Go `resourceList`（文件面板） | `validEntry` | `validEntry`，**不区分大小写** | **不跳** | 跳过，**含保留文件夹里带索引文件的**（`checkDirs`） | 还拒绝 `\ : ..` |
| Node `archive.ts` + 核心 `archiveKeeps` | 除 `.git` 外交给 `archiveKeeps`（日志可选） | 跳过 | 仅顶层 | 不在 walk 里处理（打包是整个文件夹） | |
| Go `archive.go`（zip） | `validEntry` | 不区分大小写 | 任何层，不区分大小写 | `checkDirs` | |
| Go `duplicate.go` / Node `duplicate.ts` | 同上 | | Go 任何层；Node 仅顶层 | 都排除子项目 | Node 用 `archiveKeeps` + `kindOfFiles` |
| Go `claude_design.go`、`linked.go` | 跳过 | 跳过 | 仅顶层 | `checkDirs` | |
| Node `dsAssets.ts`、`serve.ts` | 跳过 | 跳过 | – | – | `serve.ts` 判定的是路径段 |
| Node `git.ts` `subFolders` / Go `git.go` `subProjects` | 跳过 | – | – | 任一索引文件 | 都**不**看保留名 |

要点（两端或各处不一致，本次一律保持原样）：

1. 文件面板：Go 比 Node 少列嵌套子项目与"保留文件夹里带索引文件"的目录，且 `node_modules` 不区分大小写。
2. `renders/`：版本快照任何层都跳过；文件面板两边都不跳；zip 和复制两边的层级与大小写不同。
3. 嵌套子项目的判定：`checkDirs` 和 `subProjects` 不排除保留文件夹，versions、`walk` 排除；同一文件夹在不同位置会被不同对待（例如 `data/doc.json` 在版本里有，在 Go 文件面板里没有）。
4. Go 的 `"node_modules"` 用 `EqualFold`（大小写不敏感，因 Windows/macOS 文件系统），Node 用 `===`。

这些是否该统一是行为变化，留给后续决定。`go/testdata/project-files.json` 把同一棵目录树和每处的预期列出（含两端不同处的 `differences` 说明），Node（`apps/server/test/projectFiles.test.ts`）和 Go（`go/project_files_test.go`）各自对照；改规则而漏一处就会变红。生成的 `project_rules.json` 与 core 的一致性也在同一个 Node 测试里守着。

## 未做

- 遍历函数本身不合并（见上）。
- 嵌套子项目的判定和 `renders` 的层级尚未统一，见"要点"。
