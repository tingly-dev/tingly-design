# 动效能力增强思路（2026-12）

状态：**研究 + 讨论稿**（2026-12-23，基线 `origin/main`）。只盘点和提方向，不改产品代码；需求记录在 [#981](https://github.com/tingly-dev/tingly-design/issues/981)。图：画布 [`projects/tingly-design-motion-proposal-canvas`](../projects/tingly-design-motion-proposal-canvas)（现状与缺口、生成式路线、平面 3D 三块板，加一个活的 `Flip3D` 效果画板）。

相关：格式与分层 [motion-stack.md](./motion-stack.md)、[motion.md](./motion.md)；手艺与检查 [motion-taste.md](./motion-taste.md)；着色器 [motion-effects.md](./motion-effects.md)；配乐 [motion-music.md](./motion-music.md)（#917，另一个线程）、[motion-audio.md](./motion-audio.md)；矢量导出 [motion-vector-export.md](./motion-vector-export.md)。

## 0. 结论先看

1. **引擎不薄，词汇薄、没有"一句话"的上层。** 已有弹簧、stagger、逐字/词/行、caret 打字、`data-to` 状态变化、magic move、摄像机、12 个可关键帧属性、MP4/GIF/WebM/Lottie/SVG 导出、16 个 WebGL 效果、`$time` 画板。用户感到"少而粗浅"，原因是：(a) 只有 15 个单元素预设，没有多元素的**配方**，Agent 写不出"像样的一整段"；(b) 缺**平面模拟 3D**（perspective、rotateX/Y、视差、景深）、形状遮罩、描边绘制、循环/程序化、转场只有 4 种；(c) 设计系统没有动效 token，风格不统一；(d) Agent 看不到画面，只读数字。
2. **场景是无限的**（用户 2026-12-23），所以目标不是"内置清单覆盖场景"，而是**让 Agent 对任意新场景现场生成效果**，并且保证：预览与导出一致、人能微调、安全、好的能沉淀。核心是一条**确定性契约**（一帧是时间的纯函数），守住它，Agent 就可以自由用代码。
3. 内置只做三样：**少量基础原语**（有采样器与矢量导出支持）、**配方机制**（文本模板，不是清单）、**范例库**（skill 里的高质量参考，不是功能清单）；加上**目录与沉淀**（Agent 先检索、再生成、再保存）。
4. 与配乐的接口很小：一张节拍表 + 时间引用 `@beat:N` / `@bar:N`，在 core 的 `resolveRefs` 里变成毫秒，其余部分（采样器、检查、导出）不知道声音的存在。

## 1. 现状盘点（有代码为证）

| 方面 | 现在 | 位置 |
|---|---|---|
| 预设 | 15 个：`fade rise drop left right scale pop zoom slam spin blur wipe type erase count`，都是**单元素**入场/出场 | `core/motion.ts` `MOTION_PRESETS` |
| 缓动 | CSS 曲线、`steps`、真弹簧 `gentle/snappy/bouncy/spring(k,c)` | `motionEase.ts` |
| 编排 | `data-stagger`（from start/end/center/edges）、`data-split`（chars/words/lines）、caret 打字/擦除、`data-beats`、`@turn+200ms` 引用 | `motionVocab.ts`、`motion.ts` `resolveRefs` |
| 状态/路径 | `data-to`（文字、颜色、`morph:#id`）、`data-path`（沿目标移动） | `motionVocab.ts` |
| 镜头 | `data-camera`（2D 推拉摇移）、`data-screen`（不随镜头）、magic move 转场 | `motionMagic.ts`、`motion-stack.md` §11 |
| 关键帧 | 12 个属性：`x y scale rotate opacity blur radius width height color background clip`，`clip` 只有矩形 | `KEY_PROPS` |
| 转场 | `cut fade push magic` 四种 | `motion.ts` |
| 效果 | 16 个 `data-fx` 着色器；`<x-embed data-seek>` 与 `$time` 画板（任意 HTML/CSS/SVG/canvas 代码，时间纯函数，props 自动成 Tweaks） | `motionFx.ts`、dc-canvas skill |
| 导出 | MP4/GIF/PNG/HTML/WebM（Chrome 逐帧）、Lottie/dotLottie/SVG（由纯模型烘焙） | `motionVector.ts`、`render.ts` |
| Agent | skill + `motion_outline/sample/edit`（15 个类型化 op）；**不能看画面**；`.runs.json` 的"看"只给 slides/dashboard | `commands.ts`、`motionEdit.ts` |
| 编辑器 | 预设网格带预览、曲线编辑、时间轴、节拍标记、路径叠加 | `components/motion/` |
| 示例 | 4 个样例项目（一个 21 秒连续镜头为参考） | `projects/tingly-design-*motion*` |

明显缺的：配方与风格层；3D；形状遮罩/描边/路径变形；循环与程序化（wiggle、noise）；转场；文字特效（乱码解码、高亮扫过、下划线绘制、数字翻滚）；设计系统动效 token；Agent 看帧的反馈；节拍；效果的目录与复用。

## 2. 对标：值得拿的与不拿的

| 来源 | 拿什么 | 不拿什么 |
|---|---|---|
| After Effects | 图表编辑器、标记、表达式的"程序化"思想（wiggle、loopOut）；3D 图层与摄像机的**视差**直觉 | 预合成、效果栈 |
| Lottie / Rive | 矢量导出（已有）；Lottie **作为输入**的一个适配器；状态机不做 | 交互运行时 |
| Motion Canvas / Remotion | 动画即代码、确定性逐帧、`generator`/时间线的组织方式 | 代码为唯一来源 |
| Framer Motion / GSAP | spring、stagger（已有）、timeline 标签、SplitText（已有）、`MotionPath`、`DrawSVG`、`MorphSVG`、`ScrambleText` 这类**插件化**能力清单 | 命令式时间线作为源（仅放在 L4 适配里） |
| Keynote Magic Move / Figma Smart Animate | 已有 | — |
| Jitter / Lottie Creator Motion Copilot | 文字 → 可编辑关键帧；模板与预设库；"风格"一键换 | 不可读的黑盒 JSON |
| CSS 3D / Apple 产品页 | perspective + rotateX/Y 翻牌、视差分层、景深、折页 | 真 3D 引擎（Three.js 放 L4） |

## 3. 核心问题：场景无限，怎么办

### 3.1 表达力的阶梯

| 层 | 是什么 | 谁写 | 预览=导出 | 人怎么调 | 现状 |
|---|---|---|---|---|---|
| **L1 属性（原语）** | `data-in` / `data-keys` / `data-stagger` / `data-camera` + 新原语 | Agent / 人 | 采样器认识，视频、GIF、Lottie（能表达的部分）都对 | 时间轴、曲线、拖动 | 已有，要扩 |
| **L2 配方** | 带参数的**文本模板**，写入时展开成 L1 属性：`card-flip`、`ring-carousel`、`parallax-scene`、`lower-third`、`stat-reveal` | Agent / 人（项目或用户文件夹里的文件） | 展开后就是 L1，同上 | 参数面板（由模板的参数声明生成）；展开结果也可直接改 | 新 |
| **L3 可寻址代码** | `$time` 画板：任意 HTML/CSS/SVG/canvas/WebGL，**只由 `time` 画出** | Agent | 逐帧渲染导出一致（视频/GIF；**不进 Lottie/SVG**，检查器说明） | props 声明 → Tweaks 面板，时间滑块看任意一帧 | **已有**，缺目录与检查 |
| **L4 库适配** | L3 里装 GSAP / Three.js / lottie-web，只用 `time` 驱动（`timeline.seek`、`goToAndStop`、渲染一帧） | Agent | 同 L3 | 同 L3 | 新，可选 |

这条阶梯回答"无限场景"：常见的落在 L1/L2（可导出为矢量、可在时间轴上调），长尾的落在 L3/L4（任意代码）。**不需要为长尾加功能，只需要让 L3 好用。**

### 3.2 唯一的硬规则：确定性契约

一帧是时间的纯函数：不用 `requestAnimationFrame`、`setInterval`、`Date.now()`、无种子的 `Math.random()`、CSS animation / transition。这条已经写在 dc-canvas skill 和 `motion-effects.md` §1，是"预览 = MP4/GIF"的根基。要补的是**门**（别靠自觉）：

1. **静态 lint**：core 里一个纯函数扫描 `$time` 画板和 `<x-embed>` 的脚本，禁用上面这些调用，给出带行号的错误（Go 经 Goja 跑同一份）。
2. **seek 一致性**：`check --snapshots` 已有的 seek 检查（跳到 t 与顺序播放到 t 画面一致）扩到所有 L3 画板；这是真正的闸门，lint 只是提前说一声。
3. **预算**：单帧时间、画板大小、一个场景里嵌入数量的警告阈值（`TASTE` 同类，只警告）。
4. **安全边界**：已有——`<x-embed>` 在沙箱 iframe 里，库从项目文件（`uploads/`）加载，不走 CDN，不给网络；L4 不改变这一点。

### 3.3 人怎么微调 Agent 写的任意效果

- **声明式 props 就是参数面板**：`$time` 画板已有 `data-props`（`editor: color | number | boolean | …`）自动出 Tweaks。规则写进 skill：Agent 写的效果必须把**有意义的旋钮**（颜色、速度、强度、数量、方向）暴露成 props，而不是常量写死；检查器警告"画板里有多于 N 个裸魔法数却没有 props"这种事不可靠，只在 skill 和范例里立规矩。
- **时间线仍是主界面**：效果是时间轴上的一个条，可拖起止、淡入淡出（它已经带 `data-in/out/keys`）。
- **L2 配方**的参数面板由模板头里的 `params` 声明生成，改参数 = 重新展开（带来源标记 `data-recipe="card-flip; axis:y; lift:40"` 记在元素上，便于再次展开；手改展开结果则标记失效并提示）。

### 3.4 内置什么、不内置什么

| 内置（core，一份） | 不内置 |
|---|---|
| **原语**：perspective / rotateX / rotateY / z / skew；`data-depth`；形状遮罩（circle/inset/polygon/文字填充）；描边绘制（`stroke` 0→1）；`loop` / `pingpong`；`@beat` 引用；更多转场的**机制**（遮罩推进） | 具体的"翻牌""旋转木马""故障风"效果清单 |
| **配方机制**：模板格式、展开器、参数声明、来源标记；`motion_edit applyRecipe` | 配方内容（只带 5–8 个示例配方，随 skill，不当功能卖） |
| **范例库**：skill 的 `reference/effects/*.md`，~12 个高质量 `$time` 范例（粒子、等距舞台、折页、辉光描边……），照 dashboard skill 的 `reference/visual-short.md` 先例，e2e 跑范例本身的代码，保证不烂 | 长尾场景 |
| **质量闸**：lint + seek 检查 + 看帧 | — |

### 3.5 沉淀 Agent 生成过的好效果

不新建市场，复用我们已有的东西：

1. **项目级**：`effects/` 文件夹里放 `$time` 画板与配方模板（普通文件，可 diff、可审、随 zip 走）。一个 `effects/index.json`（name、description、tags、props 摘要、poster 缩略图、来源与版本）。
2. **检索优先**：新增只读工具 `effects_list`（CLI/MCP，数据在 core）：Agent 写新效果前先搜目录，找到就适配，没有再生成。skill 里写成一条步骤，而不是靠运气。
3. **保存动作**：人在效果条的菜单里"保存到我的效果"（或 Agent 建议、人点头）：生成缩略图、整理 props、写一句说明，进用户级目录（`~/.tingly-design/effects/`，与项目文件夹同样结构）。从项目里挑，不自动入库——"做完 ≠ 锁定"，也避免库被垃圾填满。
4. **安装 = 拷贝 + 来源**：用到时拷进项目（和设计系统的 installed 快照一样带 `source` / `version`），项目自洽、可离线；"有更新"才提示。以后要共享，目录整个打 zip 就是效果包，**市场是同一格式的分发问题，晚做**。

## 4. 平面模拟 3D（用户追加）

在平面里模拟 3D 是 CSS/Chrome 本来就会的事，我们的**逐帧渲染（MP4/GIF/PNG）天然正确**；难点只在**采样器与矢量导出**要认识它，以及让 Agent 一句话用得出来。

| 类别 | 做法 | 落在 | 值得做吗 | 导出 | 备注 |
|---|---|---|---|---|---|
| 翻牌 / 卡片翻转 | `perspective` + `rotateY 0→180`，背面 `rotateY(180)`、`backface-visibility`，加轻微 `rotateX` 与阴影抬升 | **L1 原语 + L2 配方 `card-flip`** | 高：产品演示最常见 | 视频/GIF ✓；Lottie 只能近似（2D 缩放伪装）→ 检查器说明 | `Flip3D` 画板已演示 |
| 视差分层 | `data-depth="0.2…1"`：摄像机平移乘以深度系数。**它是 `data-screen` 的推广**（`screenCounter` 已是 depth=0 的反向变换）：depth 0 = 贴镜头，1 = 随世界 | **L1 原语** | 高：2.5D 推拉摇移就靠它，一次给全部场景增加纵深 | 采样器加一个乘数；视频 ✓；Lottie 可烘焙成 x/y 关键帧 ✓ | 与 `data-camera` 共用，不加新时钟 |
| 2.5D 镜头推拉 | 摄像机的 `zoom` + depth 使近大远小的差速 | 同上 | 高 | 同上 | |
| 景深模糊、立体堆叠 | `blur`（已有）随 `depth` 与离焦距离联动；`z` 轴排序/缩放 | L1：`data-depth` 可带 `focus`，由采样器算 blur+scale | 中 | ✓ | 先做 depth，景深作为选项 |
| 折页 / 翻页 | 两半，沿边 `rotateX/Y`，`data-origin` 取边（已有） | L2 配方 `page-fold` | 中 | 视频 ✓ | |
| 等距场景 | 容器 `rotateX(60) rotateZ(45)`，子元素 `translateZ` 抬升 | L2 配方 `isometric-stage` | 中 | 视频 ✓；Lottie ✗ | 静态为主，动画靠 keys |
| 球面/圆柱环绕 | 子元素 `rotateY(i·θ) translateZ(r)`，容器转动 | L2 配方 `ring-carousel`（子数量是参数） | 中 | 视频 ✓ | 必须是配方：展开依赖子数量 |
| 伪 3D 文字挤出/投影 | N 层 `text-shadow` 叠出厚度，随角度偏移 | L2 配方 `extrude-text`；或 L3 | 中低 | 视频 ✓；Lottie ✗ | |
| 真 3D（模型、物理） | Three.js | **L4**，不内置 | 长尾 | 视频 ✓ | 体积、许可（MIT）、确定性要靠 `time` 驱动 |

**实施状态（P0）**：确定性 lint（`timeLint.ts`）、配方（`applyRecipe`：`card-flip` / `stagger-rise` / `pop-bounce` / `title-split` / `parallax-layers` / `push-in`）与风格（`setStyle`）、skill 的 `reference/effects.md` 十二个 `$time` 范例（由单测逐个运行）已实施；配方目前是 core 里的表，项目级 JSON 配方文件、`effects/` 目录与 `effects_list`、画板级 seek 检查仍是 P1。

**实施状态（平面 3D）**：`rotateX` / `rotateY` / `z` 关键帧属性、`data-persp`（元素的 CSS `perspective`，由 `sceneAnim.ts` 设置）、`data-depth`（视差，`screenCounter` 的 `depth` 参数；0 即 `data-screen`）、`setDepth` / `setPersp` 两个 op、outline 里的 `depth` / `persp`、矢量检查的 `flat3d` 警告都已实现；`packages/sandbox/test/flat3dAgreement.test.ts` 把采样器对到 Chrome，参考作品是 `projects/tingly-design-flat3d-motion`（翻牌 + 三层视差，MP4/GIF 实测导出）。翻牌用两个面（背面起始转 180°，在半程用 opacity 切换），不引入 `backface-visibility`（不在子集内）。配方（`card-flip` 等）与风格预设尚未实现。

实现要点（设计时的约束，已按此实现）：`rotateX / rotateY / z / skewX / skewY` 加入 `KEY_PROPS` 且属于 `ADDITIVE_KEY_PROPS`；`perspective` 是元素属性（`data-persp`），写在父元素；采样器要写出 3×3 之外的 4×4 或直接按 CSS 复合顺序输出，由 `agreement.test.ts` 对 Chrome 验证；矢量导出里 3D 属性默认**拒绝并列在检查里**（"Lottie-safe 清单"已有同类机制）。`preserve-3d` 嵌套与 `overflow` / `filter` 会把 3D 拍平（CSS 规范行为），写进 skill 的坑。

## 5. 候选项总表

| # | 方向 | 价值 | Agent 可写性 | 人可控性 | 对模型/导出/后端 | 工作量 | 建议 |
|---|---|---|---|---|---|---|---|
| A | **配方机制 + 5–8 个示例配方 + 风格/情绪预设**（`style: calm / punchy / playful` 展开成时长、缓动、stagger 的一组默认值，`enter: fade-up, stagger 80ms` 这类一句话语义） | 最高：把"一句话出好动效"变成可能 | 极好：模板是文本，Agent 也能写新配方 | 参数面板；展开结果是普通属性 | 纯 core（模板解析/展开/校验）；`motion_edit applyRecipe` 一个 op；Node/Go 只存文件；导出不变 | 中 | **P0** |
| B | **平面 3D 原语**（`rotateX/Y`、`z`、`data-persp`、`data-depth`）+ `card-flip` / `parallax-scene` 配方 | 高：最能改变观感 | 好：几个新词 | 时间轴/曲线/检查器一样；摄像机视差直观 | 采样器 + `agreement` 测试 + 矢量导出的拒绝规则；core 一份 | 中 | **P0** |
| C | **L3 的门与目录**：确定性 lint、seek 一致性扩到所有画板、`effects/` 目录 + `effects_list` + "保存到我的效果" + 范例库（~12） | 高：这就是"场景无限"的答案 | 极好：先检索再生成 | props → Tweaks | core 的 lint 与索引；Node/Go 只读写文件；导出不变 | 中 | **P0/P1**（lint 与范例 P0，目录 P1） |
| D | **看帧反馈**：`motion_look`（在拍点/节拍/每 N 秒抽帧，画成一张 contact sheet 交给 Agent；与 slides 的 `renders/look/` 同形） | 高：闭环，质量来自 Agent 看得见 | — | 人也能看到同一张图 | 复用 `seek` 与 pageExport；Go 无 Chrome 时回退为只读数字 | 中 | **P1** |
| E | **更多原语**：形状遮罩、描边绘制、`loop/pingpong`、程序化（`wiggle`/`noise` 带种子）、文字特效（scramble、高亮扫过、下划线绘制、数字翻滚）、更多转场（wipe/iris/slide-over/zoom-through，由遮罩推进的一个机制生成） | 中高 | 好 | 同 L1 | 采样器 + 矢量模型；循环会改变 `duration` 语义，要定 | 大（拆开做） | **P1** |
| F | **节拍同步接口**（见 §6） | 高（与 #917 配合） | 好 | 时间轴上画拍点；可 snap | core `resolveRefs` 加引用类型；节拍表是输入数据 | 小到中 | **P1**，接口 P0 先定 |
| G | **设计系统动效 token**：`tokens.json` 加 `motion` 族（duration、easing、spring、stagger），配方和风格预设读它，一套品牌一套动效手感 | 中高：多项目统一 | 好 | 设计系统页的一页 | core `dsTokens`；`dsGenerated` 生成 `api/motion.md`；两个后端不变 | 中 | **P2** |
| H | **L4 适配**（GSAP、Three.js、lottie-web 的"只用 time 驱动"样板 + 体积/许可说明，放范例库，不进 core） | 长尾 | 好 | 同 L3 | 无核心改动；GSAP 许可要单独核（非 OSI，商用条款见官方）；Three 约 MIT | 小（文档为主） | **P2** |
| I | **Lottie 导入**（把 `.json` 变成 L3 画板，lottie-web 逐帧） | 中：设计师素材 | 好 | props 有限 | 一个适配器 + 许可提示 | 中 | **P3** |
| J | 粒子/物理、真 3D 引擎内置 | 低 | — | — | 体积与确定性成本大 | 大 | **不做**（走 L3/L4） |
| K | 效果市场 | — | — | — | 分发问题，格式已由 §3.5 定 | — | 以后 |

## 6. 与配乐的接口（#917，不重复它的内容）

输入是**一首曲子的节拍表**，由配乐线程产出，存在 `audio/<name>.beats.json`：`{bpm, beats: [ms…], downbeats: [ms…], sections: [{name, at}]}`。我们只约定三件事：

1. **引用**：`resolveRefs` 认 `@beat:16`、`@bar:5`、`@section:chorus`（可加 `+200ms`），按 `motion.json` 里该片段的 `start`/`offset` 换成场景内毫秒；解析阶段之后运行时、采样器、检查、导出只见数字，和 `@turn` 同一条路。
2. **吸附 op**：`motion_edit snapToBeats {targets, grid: beat|half|bar, tolerance}`，只改起点，保留引用；`setSceneDuration` 可 "吸到小节"。
3. **时间轴**：画拍点刻度（`BeatMarkers` 的同类），拖动时吸附。

分析算法放 core 的纯函数（输入 PCM 样本，输出节拍表），解码是 I/O：浏览器用 WebAudio，Node/Go 用 ffmpeg；这样 Node 与 Go 不会各写一份。**待配乐线程确认**：表的字段名、是否含强度（onset strength，用于"在鼓点处放大"）、片段 `offset` 时的换算规则。

## 7. 对数据模型与后端的影响（原则：核心逻辑一份）

- **core**：新原语（采样器、`planScene`、`agreement` 测试）、配方展开器与校验、lint、`effects` 索引、节拍引用、`motionEdit` 新 op、`cli.motionEdit` 文案双语。全部纯函数，Go 经 Goja 自动继承。
- **Node 后端**：只做 I/O——读写 `effects/`、用户级目录、缩略图（Chrome）、`effects_list` / `motion_look` 的路由。
- **Go 后端**：同样只存文件；无 Chrome 时 `motion_look` 与缩略图不可用，沿用现有"能力缺失就说"的做法（health 能力位）。
- **格式**：不新增文件格式，只新增属性词和一个 `effects/` 约定；旧项目帧不变（原则：向后兼容，`spring` 的先例）。
- **skill / delegate 提示 / CLAUDE.md / project-kinds 矩阵**：动效 skill 增加"配方""3D""先检索效果"三节；落地时同步 `delegate.ts` 的 `MOTION_SYSTEM` 与 e2e 覆盖表。

## 8. 推荐分期

**一期（快速见效，约 2–3 周的量）**：
1. 确定性 lint + seek 检查覆盖所有 `$time` 画板（立刻让"Agent 写任意代码"变得可信）。
2. 范例库：skill 里 ~12 个 `$time` 范例（含平面 3D：翻牌、视差、等距、折页、挤出文字），e2e 跑范例自身代码。
3. 平面 3D 原语（`rotateX/Y`、`z`、`data-persp`、`data-depth`）与采样器/agreement；矢量导出明确拒绝并说明。
4. 配方机制最小版（模板格式、展开、`applyRecipe`、5 个示例配方）+ 三种风格预设。
5. 节拍接口的**字段约定**与 `@beat` 引用（与 #917 对齐，先于音频分析落地）。

**二期**：`effects/` 目录与 `effects_list`、保存到我的效果；`motion_look` 看帧；形状遮罩 + 转场机制；描边绘制；循环与程序化；文字特效。

**三期**：设计系统动效 token；L4 适配样板；Lottie 导入；效果包分发。

## 9. 最小可行的"效果扩展接口"

一个效果 = 一个文件（`effects/<name>.dc.html`，L3）或一个配方文件（`effects/<name>.recipe.json`，L2），带：

```
name, description, tags[]          # 目录与检索
kind: "recipe" | "artboard"
params / data-props                # 旋钮的声明（类型、默认、范围）→ 面板
$time: {loop, still}               # L3 必须
```

加上：`effects_list` 搜它，`applyRecipe` / 导入画板放它，lint + seek 检查守它。没有别的。

## 10. 需要用户决定的问题

1. **方向**：同意"原语 + 配方 + 范例库 + 生成式 L3，不做内置清单"吗？（本说明的核心取舍。）
2. **展开时机**：配方在**写入时展开**成普通属性（本说明推荐：可 diff、导出不依赖配方、人可直接改；代价是改参数要重展开）还是**画时展开**（像 `data-fx`：文件短，但预设改进会悄悄改变旧作品）？
3. **3D 与 Lottie**：3D 原语不进 Lottie/SVG 导出（检查器说明）可以接受吗？还是要做 2D 近似烘焙？
4. **GSAP 等第三方库**：只作为文档里的 L4 样板（推荐），还是随产品提供经过核对的 vendored 副本？GSAP 的许可条款需要你们法务确认。
5. **沉淀**：用户级效果目录放在 `~/.tingly-design/effects/`，只由人点"保存"入库（推荐）；Agent 可否自动建议入库？
6. **配乐表字段**：与 #917 线程确认节拍表字段与 `@beat` 语法（§6）。
7. **优先级**：同意 P0 = 配方/风格、平面 3D、L3 的门吗？

**实施状态（P1 · 项目级配方）**：`effects/<name>.recipe.json`（core `recipeFile.ts`：`parseRecipeFile`、`projectRecipes`）——`summary`、`roles`、`params` 与内置配方同形，`ops` 是 `motion_edit` 的模板：`"$name"` 取参数或角色，`{"$each": role, "do": op}` 逐个展开（`$item`/`$index`），`{"$first": role}`，`$add/$sub/$mul/$div/$mid`。`applyRecipe` 先查内置表再查项目文件（项目配方不能与内置同名）；写入时展开成普通属性，`data-recipe` 记来源。`editMotion` 从 `files` 里读到这些文件，服务端的 `applyMotionEdit` 把它们一并读入；Go 经 Goja 继承同一份。
