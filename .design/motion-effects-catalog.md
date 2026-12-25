# 效果目录

状态：已实施（核心、服务端、CLI / MCP / HTTP、编辑器的“效果”页签）；画板效果在列表里直接放进场景、缩略图未做。上位设计：`motion-enhancement-2026-12.md` §3.5、§9。

## 问题

Agent 能为一个场景写任意 `$time` 画板，但每次从零写既慢又不稳；好效果做完就丢。要的是：先找已有的、找到就改，没有再生成；人觉得好才入库，不自动堆垃圾。

## 决定

- **一个效果 = 一个文件**：`effects/<name>.dc.html`（`$time` 画板）或 `effects/<name>.recipe.json`（项目配方，见 motion-enhancement §3）。两个位置结构相同：项目的 `effects/`，和用户级 `~/.tingly-design/effects/`（`DC_EFFECTS_DIR` 可改，文件直接放在该目录下）。
- **索引是推导出来的**：core `effects.ts` 的 `effectsIndex(files)` 读文件本身——画板的 `<title>`、`<meta name=description|keywords>`、`data-props`（旋钮 = 将来的 Tweaks）和 `$time`；配方的 `summary` 与参数。可选的 `effects/index.json`（`{v:1, effects:{name:{description,tags,poster,source,version}}}`）补文件说不了的话，并记来源与版本。没有一份要手写的清单。
- **门**：画板没有 `$time`，或读时钟（`lintTimeSource`），在 `problems` 里列出；有问题的效果不能存入"我的效果"。
- **检索**：`searchEffects` 每个词都要命中名字、标签、描述或旋钮名，名字权重最高。技能与 MCP 说明把"先检索"写成一步。
- **入库只由人**：`effects save --effect n`（或 `POST …/effects/save`）把项目里的效果复制到用户目录，版本 +1，记来源项目。Agent 不自动保存；`effects_use`（复制到项目）它可以用。
- **安装 = 拷贝 + 来源**：`use` 把文件拷进项目 `effects/` 并写 `source: mine`、`version`；项目自洽、可离线、随 zip 走。用户目录里版本更高时，`list` 的 `updates` 提示；再 `use` 一次即更新。
- **逻辑一份**：索引、检索、问题判定都在 core（Go 经 Goja 继承）；服务端只做读写（`apps/server/src/effects.ts`）。

## 入口

CLI `tingly-design effects <list|save|use> [project] [--query q] [--scope project|mine|all] [--effect n]`；MCP `effects_list`（只读）、`effects_use`；HTTP `GET /api/projects/:p/effects`、`POST …/effects/save|use`。

## 编辑器里的“效果”页签

动效右侧面板的一个页签（`PanelTab: 'effects'`，只有动效有；设计稿在 UI 画布的 `MotionEffects` 板）。一份列表合并三处：编辑器自带的配方（core `RECIPES`，本地、永远有）、项目的 `effects/`、用户的“我的效果”（后两者走 `GET /api/projects/:p/effects`，能力键 `motionEffects`，没有就只剩内置）。搜索与来源筛选在客户端按 core 的 `searchEffects` 做，一份逻辑。

- **应用**：配方的参数由它自己的 `params` 表生成字段（数字带单位、枚举是菜单，即它的 Tweaks）；选中的元素按顺序填角色（最后一个多选角色吃掉其余），元素需要有 `id`；调用的是 core 的 `editMotion`（和命令行、agent 同一段代码），变化的文件作为一个撤销组写入。项目自己的配方文件从编辑器已有的文件里读，不另开路由。
- **保存**：行菜单的“保存到我的效果”“用到本项目”“用我的效果更新”调 `POST …/effects/save|use`，永远由人点，不自动；有问题的效果不能保存。
- **Viewer / Editor 同一份实现**：写入按钮看 `editability()`，查看模式下只可浏览与搜索。
- 画板效果（`$time` 画板）在列表里可找、可保存、可使用；放进场景仍由 agent 通过 embed 做。

## 未决

- 画板效果在列表里直接放进场景（embed 目前只能指向 `uploads/`）；缩略图 poster 由 Chrome 生成。
- Go 后端的目录路由（只读写文件，应与 Node 同形）。
- 效果包（整目录 zip）分发。
