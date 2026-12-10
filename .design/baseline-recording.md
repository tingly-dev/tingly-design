# 截图基线的录制

状态：方案（2026-12-10 在本机与 CI 测量；实现待确认；需求 #712）

## 问题

`DC_RECORD=1 python3 e2e/run.py baseline` 录 60 张 1440×900 的编辑器截图：启动页和六种类型的示例，明暗 × 中英，每种类型再把对话列放到左侧，另加画布的 Theme 标签与快捷键对话框。它是 `e2e/run.py` 的 `WEIGHTS` 里最重的一项（408 秒），CI 的 baseline 作业每次约 8 分钟（2026-12-07 起四次：7m57s / 8m01s / 8m15s / 8m18s）。录制本身有 60 次整页加载、每张约 3.8 秒的等待（`networkidle` 多数约 0.85 秒、2500 ms、400 ms），录制时每张 PNG 还写两遍。代码量不大（`e2e/baseline.py` 163 行），"多"的是它周围的截图调用：47 个套件共 130 处 `.screenshot()`，没有共用的"打开一页并等稳定"helper。

## 测量

本机 80 核 Linux，无头 Chromium 1243（`DC_CHROME`），`DC_E2E_OFFSET=500/600`，示例项目为 main 上的提交。CI 数字来自 `gh run view` 的作业起止时间。

| 项 | 数值 | 来源 |
|---|---|---|
| 当前代码，第一次运行（Vite 依赖缓存冷） | 341.5 s（套件 337.3 s，88/88 检查通过） | `/usr/bin/time`、`e2e/out/report.json` |
| 对照：去掉 `networkidle`、保留 2500 ms（缓存已热） | 290.9 s | 插桩副本 |
| 快速路径：就绪信号 + 400 ms，启动页保留原路径（Vite 缓存已热） | 179.0 s（套件约 174 s，88/88 检查通过） | 插桩副本 |
| 同上，Vite 依赖缓存冷（CI 的条件） | 180.4 s（88/88 检查通过） | 删掉 `apps/editor/node_modules/.vite` 后重跑 |
| 快速路径与当前代码的逐图比较（热） | 60/60 在阈值内，0 张超过 0.2%；55 张像素完全一致（其中 16 张字节一致），最大噪声 11 个像素 | 与 341.5 s 那次比较 |
| 快速路径与当前代码的逐图比较（冷） | 60/60 在阈值内，0 张超过 0.2%；54 张像素完全一致（其中 17 张字节一致），最大噪声 28 个像素 | 与 341.5 s 那次比较 |
| CI 的 baseline 作业（2026-12-07～12-10） | 7m57s / 8m01s / 8m15s / 8m18s | `gh run view <id> --json jobs` |
| 60 张图片 | 11.4 MB，平均 194 KB | `git ls-tree -r -l e2e-baselines` |
| 每批要截的状态 | 15 个状态、7 个项目（启动页 + 6 种类型） | `SCREENS` / `CHAT` / `STATES` |

### 每张图的时间

| 步骤 | 当前路径（60 张合计） | 快速路径（60 张合计） |
|---|---|---|
| `goto` 到 load 事件 | 81 s | 82 s |
| `wait_for_load_state('networkidle')` | 约 50 s（60 张） | 6 s（只启动页 4 张） |
| 就绪信号（`__dc.loaded`） | — | 10 s（56 张项目页） |
| 固定 `wait_for_timeout(2500)` | 153 s（60 张） | 约 10 s（只启动页 4 张） |
| 每帧 `document.fonts.ready` | 在 42 s 那行里 | 40 s |
| 400 ms settle | 在 42 s 那行里 | 24 s |
| 状态点击 + 每帧 `fonts.ready` + 400 ms + PNG 编码 | 42 s（当前路径里 fonts 和 400 ms 多数发生在上面 2500 ms 内） | 13 s（fonts 与 400 ms 见上面两行） |
| 写盘（两份 / 一份） | <0.1 s | <0.1 s |
| 进程/浏览器/上下文启动 | 约 5 s | 约 5 s |
| **套件总计** | **337 s** | **174 s** |

快速路径把字体加载显式地等了 40 s（当前路径里它发生在 2500 ms 的固定睡眠中，所以那一行看起来小）；总时长仍从 337 s 降到 174 s，因为 56 张项目页不再各睡 2.5 s，也不再等 `networkidle`。各行是插桩里的独立计时，字体加载与页面加载有重叠，不能逐行相加；总计是实测。

### 代码量

| 文件 | 行数 | 内容 |
|---|---|---|
| `e2e/baseline.py` | 163 | 清单（`SCREENS` / `CHAT` / `STATES` / `LOOKS`）、录制循环、像素比较、分支获取 |
| `e2e/common.py` | 96 | 共用 `wait_for` / `restore_project` / `capture` / `checker`；baseline 不用 `capture` |
| `e2e/run.py` | 363 | 套件表、分组启动、报告；baseline 专属只有 `SUITES` / `WEIGHTS` / `--skip baseline` 几行 |
| `.github/scripts/e2e-baselines-push.sh` | 31 | 把 `baselines-new/` 推成 `e2e-baselines` 的一个提交 |
| `.github/workflows/e2e.yml` 的 `baseline` 作业 | 46 | 每个 PR 之外的单作业，`--skip baseline` 让四片不跑它 |
| `.github/workflows/e2e-patrol.yml` 的 `record-baselines` 作业 | 36 | 手动勾选时 `DC_RECORD=1` 录一遍并推分支 |

### 重复模式

- **60 次整页加载**：每个 look 的 15 张里只有 7 个不同的项目；`canvas-chat`、`canvas-theme-tab`、`canvas-shortcuts` 及另外 5 种类型的 `-chat` 都是同一项目的另一个状态。32 张可以复用同一页。
- **四个 look 串行**：明暗 × 中英四个 context 一个接一个。
- **固定等待**：每张 2500 ms，另有 8 张状态图各 500 ms；页面已经 `loaded`、字体已经 `ready` 时它仍然是纯等待。
- **录制写两份**：`e2e/out/baseline/` 和 `e2e/out/baselines-new/` 各写一次（比对模式只需要前者）。
- **`add_init_script` 累积**：每张调用一次，到第 15 张时同一页上累积 15 份初始化脚本（最后一份生效，功能对，但每次导航都多跑 14 份）。
- **跨套件**：整个 `e2e/` 75 个脚本 17,065 行；47 个文件 130 处 `.screenshot()`，51 个文件 62 个 `new_context()`（54 个是 1440×900），233 处 `goto`，368 处 `wait_for_timeout`。`fonts.ready` 只有 baseline 在等；`capture()` 只有 5 处用；没有共享的"打开页面 + 等稳定 + 截图"helper。

## 关键发现：启动页的卡片预览

启动页的幻灯片、动效、着色器卡片是活的 iframe（`LiveFrame` / `MotionFrame`），列表出现后仍要继续加载各自的运行时和字体，再画第一帧。两条路径截到的状态不同：

| 路径 | 截到的状态 | 重复一致性 |
|---|---|---|
| 当前：`goto` → `networkidle` → 注入 `STILL` → 按名称排序 → 2500 ms | 卡片预览**未渲染**（空的幻灯片、只有尺寸标签的动效卡片） | 冷缓存第一次（341.5 s 那次）与之后的运行逐像素一致；`launcher-light-en` 差 0 px |
| 只等 `.lsort`（去掉 `networkidle`）+ 2500 ms | 卡片预览**已渲染**（Meet Tingly、Shader effects……） | 与当前路径差 9.96%；同一路径两次重复之间也差 6.6% |

所以 **`networkidle` 在启动页会改变截到的状态**，不能一起删。它必须在 `goto` 之后立刻调用：试过把 `STILL`、排序放在它前面，页面此时可能已经 idle，`wait_for_load_state('networkidle')` 立即返回，预览仍然没画完。启动页只有 4 张，保留原来的顺序（`goto` → `networkidle` → `STILL` → 排序 → 2500 ms）约多花 10～15 秒，换来与现有图片一致；其余 56 张项目截图在快速路径里与当前代码在阈值内一致（51 张像素完全一致，5 张 1～11 个像素的抗锯齿噪声，0 张超过 0.2%）。

这 4 张本身是有隐患的：预览画不画出来取决于 iframe 资源在截图前有没有加载完，冷/热缓存、`networkidle` 的位置都能改变结果。CI 每次新检出、冷缓存，录和比至少在同一侧；让它真正稳定（例如等所有可见预览帧的 `.on`）留作开放问题，不在这次改动里碰。

## 方案

按优先级；P1 单独就有约一半的收益，P2/P3 再各拿一部分。

| # | 改动 | 预期收益 | 风险 | 成本 |
|---|---|---|---|---|
| P1 | 项目页用就绪信号（`__dc.loaded`，生产构建回退 `.topbar`）取代 `networkidle` 和 2500 ms；启动页保留 `networkidle` + 2500 | 实测套件 337 → 174 s（约 −163 s） | 低：逐图像素验证；启动页不动 | 约 30 行 |
| P2 | 每个项目每个 look 只加载一次；`chat` / `theme-tab` / `shortcuts` 在同一页上点开再截 | 60 次加载 → 28 次，约 −45 s | 中：状态复位要逐图验证 | 约 50 行 + 清单 |
| P3 | 四个 look 并行（`DC_BASELINE_WORKERS`，默认 4） | 墙钟约再减一半以上 | 中：需验证并行两次运行像素一致 | 约 25 行 |
| P4 | 清单化（项目 → 状态 → 文件名）+ `DC_RECORD_ONLY=canvas,slides` | 只重录变化项；新增状态改一行 | 低 | 约 60 行 |
| P5 | 录制时只写 `baselines-new/` | 少写 11.4 MB | 无 | 1 行 |
| P6 | 推分支前 `oxipng` 无损压缩（可选） | 分支体积约减 30–50%，不影响判定 | 低；不参与比较 | 脚本一行 |

P2 的复位：先截 base，点顶栏的 `[data-pane="chat"]` 截图，再点一次关闭；画布再点 Theme 标签截图、再点一次回到 Properties；最后 blur 后按 `?` 截快捷键对话框。顺序与现在的文件名一致。任何一次复位失败就退回该状态单独加载（仍比 60 次少）。

P3 的并行单位是 look（4 个 context），不是 60 张各自为战：每个 context 自己按项目顺序跑，共享一个浏览器和一个 server。截图内容与 CPU 负载无关（动画和过渡已被 `STILL` 关掉，字体已等齐），但必须用两次连续运行验证。

## 分步实施

1. **行为等价的第一步**：项目页的 `networkidle` + 2500 ms 换成 `loaded` + `fonts.ready`（主页面和每个 frame）+ 400 ms；启动页不变；录制只写一份。验证：冷缓存下与当前代码逐图像素一致（60/60），再连跑两次一致。实测套件从 337 s 降到 174 s（本机；冷、热缓存都验证过，60/60 在阈值内）。
2. **复用页面**：引入清单，每个 look 每个项目加载一次，按状态截图。验证同上。
3. **并行**：4 个 look 并行，`DC_BASELINE_WORKERS` 可配。验证同上，并更新 `WEIGHTS['baseline']`。
4. **按需录制**：`DC_RECORD_ONLY` 过滤清单；文档与 `docs/*/development.md` 的 baseline 行同步。
5. **（可选）压缩**：`record-baselines` 作业推分支前跑 `oxipng`。

## 验证门槛

- 录制前后逐图比较，判定与 `baseline.py` 相同（任一通道差 >24、且超过 0.2% 的像素才算不同），目标 0 张。
- 优化后的路径连跑两次，两次逐图一致（启动页也一致）。
- `DC_BASELINES=<旧的 baselines-new> python3 e2e/run.py baseline` 为 0 WARN。
- 记录改动前后的总墙钟与套件秒数，写进 PR。
- 冷缓存与热缓存各跑一次：CI 是冷的，验证时先删 `apps/editor/node_modules/.vite` 再录一次。

## 不做

- 降分辨率、降 PNG 质量或改 0.2% 阈值来"通过"。
- 自动录基线：仍然是人看过差异图后手动触发 `record baselines`。
- 改比较算法或把截图变成更小的缩略图判定。
- 在这次改动里重写 47 个套件的截图调用：它们各有自己的等待和断言语义，收益与风险不成比例；先把 baseline 自己的 helper 做好，跨套件收拢另开一项。
- 动 skills、PR #471、打包与 `script/check`。

## 开放问题

- 启动页：能否用"所有可见 `.lframe.on` / `.mframe.on` + 每帧 `fonts.ready`"这样的条件取代 `networkidle`，并保证冷/热缓存都稳定？需要更多冷缓存样本；目前不值得为 4 张图冒险。
- 运行时切换语言（`window.tinglyDesign.setLanguage`）或 `page.emulate_media(color_scheme)` 可以把加载次数再降到 7 次；但启动时计算的文案和框架里的语言可能不同，需要先验证，暂列第二期。
- 生产构建（`pnpm build`）比 Vite dev 的每次导航快，但基线现在跑在 dev 上，换构建会改变产物与首屏时机，需单独验证。
