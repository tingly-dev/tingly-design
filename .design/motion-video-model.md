# Motion 的视频化：从「PPT 动态化」到视频级时间线

状态：**研究**（只做调研与分析，不含实现）。外部事实取自 2026-12-06 可访问的公开页面、文档和 README，链接与日期见 §9；标「推断」的是从实现方式推出来的，不是原文直接说的。仓库内的事实都给了代码或文档位置。

## 0. 结论（先读这一页）

**我们现在的形态不是 PPT 播放器，但确实还是「场景级动效」，不是「视频剪辑」。** 它已经有逐元素的入场 / 出场 / 关键帧、确定性逐帧 seek、浏览器与服务端两条编码路线、MP4/GIF/PNG/HTML 导出，以及人能拖、快速 AI 能改、Claude Code 能写同一份文件的闭环。它缺的不是渲染器，而是视频的两根骨架：**一条绝对时间线上的媒体与音频轨**，以及**真正能逐帧对齐的视频素材层**。

最缺的三件事，按对「像不像视频」的影响排序：

1. **声音与字幕没有成为时间线上的一等公民。** `motion.json` 的 `audio` 只有 `src / start / gain`，没有波形、裁剪、淡入淡出、旁白对齐、字幕或节拍；编辑器里也没有音频轨。导出能混音，但人不能在画面里看见声音、对着声音改节奏。
2. **视频素材不能逐帧精确定位。** 图片、SVG、GIF、可 seek 的 `<x-embed>` 都是时间的函数；`<video>` 不是。浏览器路线明确不逐帧对齐，服务端路线也只是截屏，没有对视频做 seek。这挡住了 b-roll、录屏、生成视频作为素材的正常使用。
3. **时间模型是「场景顺序」，不是「轨道叠加」。** 场景首尾相接，重叠只发生在转场；元素只能在场景内部按 DOM 顺序叠放。没有多轨、没有跨场景的媒体片段、没有片段级的入点 / 出点 / 变速，也就没有真正的「剪辑点」。

推荐路线：**A. 保留场景模型，补一条绝对时间的媒体 / 音频轨（scene-first, media-second）**。不把产品改造成完整 NLE，也不把编辑外包给 Premiere / Remotion。第一阶段只做**声音与字幕**：音频轨 + 波形 + 裁剪 / 淡入淡出 + SRT 字幕 + 混音与同步校验。它最便宜、观感提升最大，并且顺手把后面媒体轨要用的绝对时间轴搭起来。

一句话判断：**渲染管线已经够用，接下来要补的是时间模型和媒体模型；不要把「视频化」理解成「重写渲染器」或「做一个 CapCut」。**

## 1. 外部：Vibe Motion 与同类

### 1.1 「Vibe Motion」至少是五种东西

公开搜索里同名或近名的产品不止一个，产品形态差别很大。先分清，再比较：

| 产品 | 形态 | 时间 / 剪辑模型 | AI 的角色 | 渲染 / 输出 | 价格 / 状态 | 来源（日期） |
|---|---|---|---|---|---|---|
| **纳米大片 Vibe Motion** | 中文 AI 视频产品：一句话 / 分镜 → 成片 | 按「片段」写分镜，一个项目画布里放剧本、素材、镜头；可**单镜头修改**，不必整条重来；「触控编辑」在预览画面上点位置改一个对象 | 「信息交给代码，画面交给视频模型」：文字、图表、流程图由代码生成，真实光影 / 人物 / 液体由 Seedance 等视频模型生成；Agent 自己找素材并说明来源 | 1080p 成片，可超分 2K/4K；16:9 / 9:16 / 21:9 等；实测 15–79 秒 | 未见公开定价；2026-11 上线 | 阿里云开发者社区 2026-11-30；新浪财经 2026-11-27 |
| **vibe-motion（GitHub 组织）** | 面向 Agent 的「提示词 → 代码 → 动效」工具集 | 没有公开的统一时间线 schema；2D 用 Remotion 的「帧是时间的函数」，3D 用 Three.js + Puppeteer 逐帧导出；`auto-motion` 以 SRT 字幕为分镜 / 时长的真源，逐段生成再拼接 | Agent 写代码；skills 以 `npx skills add` 安装；`auto-motion` 让 Codex / Claude Code 按 SRT 拆镜头并生成片段 | Remotion / HyperFrames / Three.js；逐帧确定性渲染；输出 MP4 | 开源为主；部分个人技能包付费 | GitHub `vibe-motion`（2026-12-06 抓取：19 个仓库、约 837 followers；`skills` 约 2.5k stars） |
| **VibeMotion（浏览器编辑器）** | 浏览器里的「人 + AI Agent 同一条时间线」视频编辑器 | **多轨拖放时间线**；裁剪、分割、转场；每个片段有位置、大小、不透明度、旋转；**关键帧未被该页面明确列出** | Agent 对同一个项目下指令，人与 Agent 的修改即时同步；14+ 类工具：文生图、TTS 旁白、AI 音乐 / 音效、词级字幕；MCP（streamable HTTP）让任意 MCP 客户端驱动 | React + Remotion；Web App；免费 720p + 水印，付费 1080p+，Pro 4K | 免费 30 credits；Hobby $5/月、Creator $29/月、Pro $79/月；早期访问 waitlist | aiwizard.ai 目录页（抓取于 2026-12-06；页面标注 “Added 11/12/2026”，日期格式与可信度存疑） |
| **amirmushichge/VibeMotion** | 本地运行的 AI 视频编辑器（Windows） | 导入视频 / Figma 帧 → 生成 edit plan → 在时间线或图层上放 **motion blocks** → 预览 → QA → 渲染；没有公开的轨道 / 片段 / 关键帧 schema | 本地 Ollama 文本 / 视觉模型做计划；faster-whisper 转写；LTX 2.3 可选地动画化图片层 | GSAP 做预览；FFmpeg 出 MP4；LTX 需要 NVIDIA GPU | Apache-2.0；v0.1.0 pre-alpha；无定价 | GitHub `amirmushichge/VibeMotion`（2026-12-06 抓取：约 57 stars、5 commits） |
| **Higgsfield Vibe Motion** | 无代码动效图形生成器 | 文章没有给出时间线模型；卖点是「不用搭动画时间线、不用写代码」，一句提示词出片 | AI 直接做动效设计 | 动画 logo、产品发布、投资人 deck、信息图、柱 / 折线图动画 | 约 10 分钟、约 $10/条；Pro $17.40/月起；文章发布时「即将正式推出」 | 至顶网 2026-02-06 |

> 另外还有 VibeVideo 的「Vibe Motion」，那是**角色动作迁移 / 换人**，与「用代码 / 时间线做动效」不是一回事，不列入比较。

**怎么读这张表：** 用户说的「vibe Motion 这个项目」最可能指两类之一——一类是**代码驱动 + 镜头级可改**的「Vibe Motion」理念（纳米大片、vibe-motion 组织），另一类是**多轨时间线 + AI Agent 同步编辑**的 VibeMotion。前者和我们现在的文件模型更像，后者是我们缺的时间线形态。两条都值得看。

### 1.2 四条技术路线

| 路线 | 代表 | 时间模型 | 渲染 / 输出 | 可编辑性 | 对我们的意义 |
|---|---|---|---|---|---|
| **代码驱动的确定性动效** | Remotion、Motion Canvas / Revideo、HyperFrames、vibe-motion、Claude Design | React / TS / HTML 是时间的函数；`useCurrentFrame()`、`yield` 时间步、clips 的 `data-start/data-duration` | 无头浏览器逐帧 seek → FFmpeg / WebCodecs 编码 | 时间在代码里；人改代码或让 Agent 改；时间线通常只是代码的视图 | **我们的渲染与文件模型已经在这条路上**；差距在媒体 / 音频层 |
| **时间线编辑器 + AI** | CapCut、Descript、DaVinci Resolve / Premiere、浏览器 VibeMotion | 绝对时间、多轨、片段入出点、关键帧、音频轨、字幕轨 | 各自的预览与编码管线；专业 NLE 还接 GPU / 硬件 | 人直接拖；AI 做辅助（转写、去口癖、配音、粗剪、生成素材） | **我们缺的那一半**；但不必做全套 |
| **生成式视频** | Runway、Sora、Pika、Veo、Kling | 提示词 / 参考帧 / 首尾帧；不是可拖的时间线 | 模型直接出像素 | 改一个元素通常要重生成整条；一致性靠 References，60 秒以上会漂 | **是素材来源，不是编辑器**；应该作为视频层接进来 |
| **矢量运行时 / 状态机** | Rive、Lottie / dotLottie | 关键帧图层 + 状态机 / 输入，不是线性视频 | 各平台运行时；dotLottie 用 ThorVG，最高约 120 FPS | 交互式、可绑定数据；不是「剪一条片子」 | 不是我们的目标；可作动效素材的导出方向 |

### 1.3 它们共同的时间模型与渲染管线

把上面的产品拆开看，视频级工具几乎都落在同一组概念上：

- **绝对时间线**：整条片子有一个从 0 开始的时间轴，场景 / 镜头只是时间线上的片段。
- **轨道（track）**：视频轨、音频轨、字幕轨、覆盖轨；轨道之间可以重叠、上下叠加。
- **片段（clip）**：引用一个媒体文件，带**入点 / 出点**（source in/out）、在时间线上的**起点 / 时长**、**变速**、变换、不透明度、增益 / 淡入淡出。
- **关键帧（keyframe）+ 缓动（easing）**：属性随时间变化；专业 NLE 还提供曲线编辑器。
- **音频**：波形、增益、淡入淡出、闪避（ducking）、节拍 / 转写；字幕与词级时间。
- **合成**：图层顺序、遮罩、混合模式、色彩、特效 / 节点图；转场是片段之间的合成。
- **渲染**：把「时间 t 的画面」做成确定性的函数，逐帧取，编码（H.264 / HEVC / WebM / ProRes），混音，封装；**预览和成片读同一条时间**。
- **AI 的位置**：写计划 / 写代码、生成素材、转写与对齐、按指令局部改；人负责审核与最后的选择。

和我们的模型对照：**第 1 / 3 / 4 / 6 条我们已经有「场景级」版本；第 2 条（轨道）没有；第 5 条（音频）只有无 UI 的混音数组；第 7 条（渲染）已有确定性 seek 和编码；第 8 条（AI）已有 Claude Code / 快速 AI，但缺音频对齐。** 所以差距是清楚的，不需要推倒重来。

### 1.4 外部调研的三个结论

1. **渲染管线已经收敛。** 所有 AI 原生工具最终都是「HTML / React / 代码 → 无头浏览器逐帧 → 编码器」。我们已经在这条管线上，且浏览器路线在 1080p 能到约 40–125 帧/秒（见 `.design/export.md` §3.1），不是瓶颈。
2. **「可局部改」比「生成得像」更稀缺。** 生成式视频（Runway / Sora / Pika）到 2026 年仍然「改一个元素常常要重生成整条」，60 秒以上一致性会漂。代码驱动的动效反而天然可局部改。**这是我们的优势，不应该为了像 NLE 而丢掉。**
3. **没有任何一家把「人能拖的时间线」和「模型能改的同一份源码」真正合在一起。** Claude Design / HyperFrames 把时间放在代码里；Jitter / Figma 把时间放在私有文档里；VibeMotion 有 AI 同轨编辑，但它是 React + Remotion 的私有项目结构。**我们的「同一份纯文件、人 / 快速 AI / Claude Code 都能改」仍然是空位。** 视频化应该强化它，而不是换掉它。

## 2. 我们现状（证据）

### 2.1 时间模型：场景顺序，场景内相对时间

`motion.json` 的形状（`packages/core/src/motion.ts:40-62`）：

- `formats: Record<string, { size: [w, h] }>`：一个作品多种画幅，**第一种是主尺寸**；`MotionFormat` 只有 `size`（`:28-30`）。
- `fps: number`：**整个作品一个帧率**，不是每个画幅一个（`:45`、`:170-175`，合法范围 1–120，默认 30）。
- `order: string[]`：场景按顺序播放。
- `audio: MotionAudio[]`：只有 `src / start / gain`（`:32-38`）。
- `speed?: number`：全局播放倍率，0.25–4（`:64-71`）；场景时长、入场、停顿、转场一起缩放。
- `cover`、`loop`、`background`、`faces`、`note`、`coverFirstFrame`。

场景文件 `scenes/<id>.html` 用时间属性（`packages/core/src/motion.ts:3-12`、`.claude/skills/motion/SKILL.md`）：

- `<section data-duration="6s" data-transition="fade 500ms">`：**场景自己有一个固定时长**，以及它如何离开。
- `data-in="rise 500ms @0.2s ease-out"`：元素如何、何时入场。
- `data-out="fade 300ms @5.4s"`：元素如何、何时出场。
- `data-keys="x: 0@0 120@2s ease-in-out; scale: 1@2s 1.2@3s"`：元素级关键帧。
- `data-<format>` / `data-only`：画幅覆盖与只在某些画幅出现。

场景是怎样排成一条片子的（`packages/core/src/motion.ts:803-812`）：`motionTimeline` 把场景首尾相接，**下一个场景在上一场景的转场开始时接手**，总时长是各场景时长之和减去转场重叠。**没有全局的「片段起点」概念**；场景的起点是算出来的，不是独立可拖的片段。

编辑器时间轴（`apps/editor/src/components/motion/Timeline.tsx`）已经有：封面槽、刻度尺、每个场景一个 clip、播放头；场景 clip 的右沿改 `data-duration`。`ElementLanes.tsx` 给当前场景里每个有动画的元素一行时间条，以及 `data-keys` 的关键帧菱形。**没有音频轨，没有视频轨，没有字幕轨。**

**这意味着：** 「每场固定时长」「场景顺序播放」「时间都是场景内相对时间」都是当前契约，不是实现疏漏。它可以做很好的 explainer / promo，但做不了「一段音乐下三个镜头交错」「旁白说到哪、画面跟到哪」这种剪辑。

### 2.2 媒体：图片 / GIF / embed 是时间的函数，视频不是

已经逐帧确定的部分：

- **图片、SVG**：普通元素，随场景 seek。
- **GIF**：`packages/sandbox/src/gifSync.ts` 把 GIF 当时间轴上的片段，`seek(t)` 画那一时刻的帧，预览 / 播放器 / 导出一致（`.design/gif-images.md`）。
- **可 seek 的 `<x-embed>`**：画板、看板、内置着色器效果；运行时按场景时间 `seek`，导出也逐帧。检查器会把「没有 `data-seek` 的 embed」标成不能导出（`packages/core/src/motion.ts:625`）。
- **内置效果**：`motionFx.ts` 的 16 个 WebGL2 预设，是时间的函数；没有 WebGL2 时退回 CSS 版本。

没有逐帧确定的部分：

- **`<video>`**。运行时 `packages/sandbox/src/motion.ts` 只处理 `<x-embed>` 和普通元素，没有对 `<video>` 做 seek 的代码。编辑器导出路由在 `apps/editor/src/components/motion/motionExport.ts:24-29` 把含 `<video>` 的场景交给服务端，但服务端 `apps/server/src/render.ts` 也没有对视频做 seek；它只是逐帧截屏。`.design/export.md` §4 明说「视频层在浏览器里仍不逐帧对齐」「视频层仍要走服务端」。**所以视频素材目前不是「时间的函数」，只是碰巧被截到的画面。**
- **视频的裁剪 / 变速 / 入出点 / 首尾帧**：`motion.md` §5 曾提出 `<video src="assets/clip.mp4" data-start="1s" data-trim="2s 6s">`，但这是**方案**，当前代码里没有 `data-trim` 或视频 seek 的实现。

### 2.3 音频：能混音，但没有轨道、没有字幕、没有节拍

数据模型只有三个字段（`packages/core/src/motion.ts:32-38`）：

```ts
export interface MotionAudio {
  src: string;
  start?: number;   // 秒，文件在视频里的起点
  gain?: number;    // 分贝
}
```

- 没有 `in` / `out`（裁剪）、没有 `fadeIn` / `fadeOut`、没有 `duck`、没有 `label`、没有 `captions`、没有 `beats`。
- `motion.md` §5 的 `{"beats": "auto"}` 和 `{"captions": "voice.srt"}` 是**提案**，不是当前类型。
- 解析时未知字段会被保留在对象里，但类型和渲染都不认（`packages/core/src/motion.ts:177` 只过滤 `src`）。

导出时的混音：

- 浏览器：`packages/export/src/audio.ts` 的 `mixAudio(clips, seconds)`，用 `OfflineAudioContext` 把每个 clip 按 `start` 延后、按 `gain` 设增益，混成一轨；`start` 落在 `from` 之前的片段会从中间接上。
- 服务端：`apps/server/src/render.ts:133-147`，ffmpeg 的 `adelay` / `atrim` / `volume` / `amix`；没有声音时补 `anullsrc` 静音轨。
- **没有淡入淡出**，没有旁白闪避，没有响度归一，没有波形峰值，没有字幕。

编辑器里**没有音频轨 UI**：在 `apps/editor/src/components/motion/` 搜索 `audio`，只出现在导出取文件（`motionExport.ts`）、导出步骤文案（`useMotionExport.ts`）和给导出用的 `audio` 参数（`MotionFrame.tsx`）。人要加音乐，只能手改 `motion.json` 或让 Claude Code 改。

`.design/motion.md` §11 自己记了一条：「audio mixing is wired in the renderer but untested with a real file」。也就是说，连现有的混音都**没有用真实文件验证过同步**。

### 2.4 合成：一个场景内的 DOM/CSS，不是多轨合成

- 元素在场景里按 DOM 顺序叠放；CSS 子集允许 `opacity`、`transform`、`filter`、`backdrop-filter`、`mix-blend-mode`、`box-shadow`、`object-fit` 等（`packages/core/src/slides.ts:44-57`）。
- 但没有**轨道**，没有**遮罩 / clip-path**，没有**嵌套场景**。`<x-embed>` 是唯一的嵌套 / 逃生口，但它是一个整块的沙箱，内部元素不参与外部时间线。
- 关键帧只覆盖 5 个属性：`x / y / scale / rotate / opacity`（`packages/core/src/motion.ts:344`）。颜色、背景、`filter`、`border-radius`、`clip-path`、文字属性都不能打关键帧。
- 入场 / 出场预设 14 个：`fade rise drop left right scale pop zoom slam spin blur wipe type count`（`:229`）。它们能覆盖很多「动效」，但不是任意属性动画。
- 转场只有 `cut / fade / push / magic`；运行时里 **`magic` 退化成 `fade`**（`packages/sandbox/src/motion.ts:222-232`）。
- 没有色彩管理、没有混合模式关键帧、没有调色、没有粒子 / 3D 的通用层（内置效果是预设，不是任意合成）。

### 2.5 渲染与导出：确定性够用，格式有限

服务端路线（`apps/server/src/render.ts`）：

- 用本机 Chrome / Edge 的调试管道逐帧 `seek` + `Page.captureScreenshot`，PNG 帧通过管道交给 ffmpeg。
- 视频：`libx264` + `aac`，`-movflags +faststart`；封面作为附加图片流。
- GIF：`palettegen` / `paletteuse`。
- 封面 PNG：单帧。
- 没有 HEVC、ProRes、透明 WebM、PNG 序列、MOV。

浏览器路线（`packages/export/src/video.ts` + `capabilities.ts`）：

- WebCodecs 编码，Mediabunny 封装。
- MP4 = H.264 + AAC；不能编就退 WebM = VP9（else AV1 / VP8）+ Opus。
- 没有音频的作品也写一条静音轨（有些平台拒收无音轨文件）。
- `planVideo` 通过「试编码器」而不是 User-Agent 判断能力。
- 开源 Chromium 通常没有 H.264 / AAC，所以浏览器路线在 Chrome / Edge / Safari 才稳定出 MP4。

命令行 / 编辑器的格式（`apps/server/src/commands.ts:157`）：motion 的 `--as` 是 `mp4 / gif / png / html`。没有 WebM（编辑器浏览器路线有）、没有透明、没有序列帧。

确定性与性能（`.design/export.md` §3.1）：

- `check --snapshots` 的 `checkSeek` 会把同一格式的 16 帧顺着 seek 再倒着 seek，逐像素比较；embed、GIF、字体、paint 都是为此做过的。
- 服务端约 6–15 帧/秒；36.4 秒、30 fps 的示例每个画幅约 80 秒（14 帧/秒）。
- 浏览器路线在 macOS Chrome 上 36 秒 / 1091 帧约 8.9 秒；无 GPU 容器里 1080p 约 4 帧/秒（旧路径）。
- 4K、长片、多画幅的渲染时间没有系统测过。

### 2.6 AI 与工程：强在「同一份文件」，弱在「声音 / 素材」

已经有：

- **快速 AI**：带当前场景、选中元素、播放头、当前画幅和场景时间表；用 jQuery 语句写回属性，越出子集或时间检查报错会撤回（`.design/motion-editing.md` §3.10）。
- **Claude Code**：读 `.claude/skills/motion/SKILL.md`，写整个场景 / 项目；能读批注、时间表、尺寸、封面、速度等设置。
- **deck → motion**：`packages/core/src/deckToMotion.ts` 把幻灯片转成新动效项目：页→场景、`data-build-in`→定时 `data-in`、转场 / 备注 / 隐藏页 / 图片的映射，写 `CONVERSION.md`（`.design/deck-to-motion.md`）。
- **检查**：`checkScene` 报退出早于入场、文字在屏不足 0.8 秒、embed 缺 `data-seek` 等（`packages/core/src/motion.ts:548-626`）。
- **工程**：纯文件、git、改动记录、阶段、实时指针、Review 批注；还没有实时多人协作。

没有：

- 按音频对齐（transcription / forced alignment / beat detection）。
- 素材检索 / 素材库（图片生成是另一个功能，见 `.design/image-generation.md`）。
- 局部重生成一个镜头 / 片段（我们的「局部改」是改源码，不是重生成像素）。
- 把转写文本当作剪辑界面（Descript 的模型）。

### 2.7 当前限制清单（逐条证据）

| 限制 | 证据 | 后果 |
|---|---|---|
| **每场固定时长，场景首尾相接** | `data-duration`（`packages/core/src/motion.ts:796-799`）；`motionTimeline` 顺序排（`:803-812`） | 不能做跨场景的媒体叠加；节奏是「场景」粒度 |
| **只有入场 / 出场 + 5 属性关键帧** | `data-in` / `data-out`；`KEY_PROPS = x,y,scale,rotate,opacity`（`:344`）；14 个预设（`:229`） | 复杂动效要写 `<x-embed>`；颜色 / 滤镜 / 形状不能直接打关键帧 |
| **没有音频轨** | `MotionAudio {src,start,gain}`（`:32-38`）；编辑器无音频 UI；只有导出混音（`packages/export/src/audio.ts`、`apps/server/src/render.ts:133-147`） | 人看不见声音；不能裁剪 / 淡入淡出 / 对齐旁白 / 加字幕 / 对节拍 |
| **视频素材不逐帧** | 运行时无 `<video>` seek；`motionExport.ts:24-29` 把含 `<video>` 的场景交给服务端；`render.ts` 只截屏；`export.md` §4 明说不逐帧对齐 | b-roll / 录屏 / 生成视频不能可靠使用 |
| **没有多轨 / 遮罩 / 嵌套合成** | 场景内 DOM 顺序；CSS 子集无 `clip-path` / `mask`；唯一嵌套是 `<x-embed>` | 不能做多层叠加、遮罩转场、嵌套序列 |
| **转场只有 3 种，magic 退化** | `parseTransition`；`packages/sandbox/src/motion.ts:232` | 复杂转场要自己做 embed |
| **导出格式有限** | `commands.ts:157`（mp4/gif/png/html）；`capabilities.ts`（MP4/WebM）；无 HEVC/ProRes/透明 WebM/PNG 序列 | 交付到专业后期 / 透明叠加不方便 |
| **没有音频对齐 / 素材检索** | 无 transcription / alignment / beat 代码 | 旁白驱动、音乐卡点、素材替换要人做 |
| **没有实时协作** | 文件级写回、git、指针；无 CRDT / OT | 多人同时改同一片段会冲突 |

## 3. 差距矩阵

「最小可行」是按路线 A（见 §4）给的最小版本；「成本」是熟悉这个代码库的一名工程师的粗估，标「推断」。

| 维度 | 现状 | 视频剪辑需要 | 要补什么 | 最小可行（路线 A） | 成本 | 风险 |
|---|---|---|---|---|---|---|
| **1. 时间模型** | 场景顺序；场景内相对时间；重叠只在转场 | 全局绝对时间；多轨；片段入出点；重叠 / 嵌套 | 一条绝对时间轴；场景轨 + 媒体 / 音频 / 字幕轨；片段模型（start / in / out / speed） | 场景轨保持现状；下方加 1 条音频轨 + 1 条字幕轨（阶段 1），再加 1 条视频轨（阶段 2）；不做任意 N 轨 | 2–4 周（轴 + 数据 + UI 骨架） | 数据模型变复杂后，快速 AI 的「一处属性 patch」不再简单 |
| **2. 媒体** | 图片 / SVG / GIF / embed 逐帧；视频不逐帧 | 视频片段裁剪 / 变速 / 定格；音频波形 / 裁剪 / 淡入淡出 / 闪避；字幕 | 视频 seek；`in/out/speed`；音频 `in/out/fade`；SRT / 词级字幕 | 音频：波形 + 裁剪 + 淡入淡出 + SRT；视频：先支持单条视频轨的 `trim` / `speed` | 音频 3–4 周；视频 4–6 周 | 视频解码的确定性（B 帧、关键帧、浏览器差异）；音频漂移 |
| **3. 合成** | 场景内 DOM/CSS；5 属性关键帧；3 种转场 | 图层 / 轨道叠加；遮罩；混合；色彩；曲线 | 更多关键帧属性；片段级不透明度 / 混合；遮罩；更丰富的转场 | 关键帧扩到 `filter` / `background` / `border-radius`；片段级 `opacity` / `mix-blend-mode`；不做遮罩 / 调色 | 3–5 周 | 范围膨胀；CSS 子集和 Lottie 导出会越来越难 |
| **4. 渲染与导出** | 确定性 seek；MP4/GIF/PNG/HTML；无 GPU 时服务端 6–15 fps | 帧率 / 分辨率 / 编码可选；预览 = 成片；性能与成本 | 每画幅 fps；HEVC / 透明 WebM / ProRes / PNG 序列（按需）；并行 / GPU；媒体 seek | 保持现有两路线；加音频 / 字幕混入；加逐帧同步校验；暂不加 ProRes / HEVC | 2–3 周（含测试） | 4K / 长片性能；视频 seek 让「预览 = 成片」变难 |
| **5. AI 交互** | 快速 AI 改属性；Claude Code 写文件；deck→motion；无音频对齐 | 文本生成时间线；按音频对齐；按指令局部改；素材检索；人审核 | 转写 / 强制对齐 / 节拍检测；把 SRT / 波形放进上下文；局部改片段 | Claude Code 读写音频 / 字幕；快速 AI 改片段起点 / 增益；不做自动对齐 | 2–4 周（依赖模型 / API） | 模型质量与成本；对齐误差；把「改源码」误当成「重生成」 |
| **6. 协作 / 工程** | 纯文件；git / 阶段 / 指针 / Review；无实时 | 多人同时编辑；评论；版本；素材管理 | 片段级锚点；冲突解决；素材库 | 保持文件 + git；Review 批注锚到片段 / 字幕；不做实时协同 | 2–3 周（若只做锚点和历史） | 文件级写回的并发冲突；实时协作是另一个大工程 |

**矩阵的读法：** 真正必须补的是 1 和 2；3、4 是「像不像专业成片」的加分项；5、6 是我们的差异化，但不该在第一阶段做。**先把「声音 + 字幕 + 绝对轴」做出来，产品就会从「会动的 PPT」跨到「有声音的短片」。**

## 4. 三条路线

| | A. 场景模型 + 媒体 / 音频轨（推荐） | B. 完整 clip / track 时间线 | C. 集成专业 NLE / Remotion |
|---|---|---|---|
| **做法** | 保留 `scenes/*.html` 作为画面单元；在 `motion.json` 加绝对时间的 `tracks`（音频 / 字幕 / 视频），场景仍按 `order` 播放；媒体 / 音频与场景共享一条全局轴 | 引入通用的时间线文档：N 条轨道、片段、嵌套序列、片段关键帧；场景变成一种 clip 或嵌套 composition | 导出 FCPXML / EDL / OTIO / Remotion / HyperFrames，或把专业 NLE 作为外部编辑器；我们只负责生成与 AI |
| **价值** | 覆盖 80% 的 promo / explainer / 产品视频；旁白、音乐、字幕、b-roll 都能用；保留「人 / 快速 AI / Claude Code 改同一份文件」 | 真正的「视频剪辑」；重叠、嵌套、复杂合成都能表达 | 最少的工作；借专业工具的成熟度；适合把成品交给后期 |
| **成本** | 中：约 3–5 个月到可用的视频级 v1（推断） | 高：约 9–12+ 个月，且持续追 NLE 功能 | 低：数周做导出 / 往返 |
| **对现有产品的侵入** | 中：加数据字段、加一条轨、改导出；场景格式和渲染基本不动 | 高：时间线、编辑器、写回、检查、导出都要重做；AI 的「一处 patch」优势会被削弱 | 低：不动核心；但「视频化」不在我们产品里发生 |
| **风险** | 数据模型慢慢变复杂；仍不是 NLE，不能做多机位 / 调色 | 变成「一个更差的 CapCut」；与免费 / 低价 NLE 正面竞争；文件模型和 AI 写回变得难懂 | 失去差异化；用户仍要离开产品；往返保真度是长期负担 |
| **适合** | **现在**：我们要的是「视频级动效」，不是「通用 NLE」 | 如果公司决定转做视频剪辑产品 | 作为出口 / 桥接，不作为主路线 |

### 推荐：A

理由：

1. **它解决用户真正感觉到的差距。** 「像 PPT」主要来自没声音、没字幕、没素材，而不是「没有 12 条轨道」。A 用最小的改动补上这三样。
2. **它保住我们的护城河。** 场景文件仍是人可读、AI 可改的纯 HTML；时间轴只是多了一条绝对轨，不是把整份作品变成难读的 JSON。
3. **它给 B 留了升级路径。** 阶段 1 的「绝对轴 + 音频 / 字幕轨」就是阶段 2 视频轨的地基；如果以后真需要多轨，场景可以自然变成「场景轨上的 clip」，不需要先推倒。
4. **它不和生成式视频竞争。** 生成式视频是素材来源；A 让它们以视频片段的方式进入我们的时间线，正好互补。

**不推荐 B 作为近期路线：** 它会把团队拖进 NLE 的功能军备竞赛（多机位、调色、音频总线、关键帧曲线、代理、缓存、协作），而这些领域的免费 / 低价产品已经很强。我们的优势不是「比 Resolve 功能多」，而是「AI 能改、文件能读、渲染确定」。

**不推荐 C 作为主路线：** 它把「视频化」变成「导出给别人」，用户仍然要学另一个工具；而且往返会丢时间线语义。C 可以作为第二阶段的出口（FCPXML / OTIO / Remotion），但不是产品能力的核心。

## 5. 推荐路线与第一阶段

### 5.1 路线 A 的形态

一句话：**画面仍然是「场景」，声音和素材变成「轨道」。** 场景轨沿用现在的 `order`（顺序、转场、时长）；在它下面加绝对时间的轨道：

```jsonc
{
  "v": 1,
  "fps": 30,
  "formats": { "wide": { "size": [1920, 1080] } },
  "order": ["hook", "problem", "demo", "cta"],

  // 现有字段保留，向后兼容；新增的 in/out/fade 都是可选的
  "audio": [
    { "src": "audio/vo.mp3", "start": 0.4, "in": 0.0, "out": 12.8,
      "gain": 0, "fadeIn": 0.15, "fadeOut": 0.4, "label": "VO" },
    { "src": "audio/music.mp3", "start": 0, "gain": -12,
      "fadeIn": 0.5, "fadeOut": 1.0, "duck": "vo" }
  ],
  "captions": { "src": "audio/vo.srt", "burn": true, "export": ["srt"] },

  // 阶段 2 才做；先留形状
  "media": [
    { "src": "uploads/b-roll.mp4", "start": 4.2, "in": 2.0, "out": 6.0,
      "speed": 1, "fit": "cover", "muted": true }
  ]
}
```

规则：

- **绝对时间以成片秒为单位**，和 `speed` 的关系写清楚：文件里的时间仍是「阅读时间」，`speed` 是全局倍率；音频 / 字幕 / 媒体片段也用阅读时间，渲染时统一乘 `speed`，或者明确「音频不随 speed 变调」（见 §7）。
- **音频 clip 的 `in/out` 是源文件的入出点**，`start` 是在片子上的起点；`fadeIn/fadeOut` 是秒；`duck` 指被哪条旁白闪避（阶段 1 可先不做，留字段）。
- **字幕**：`captions.src` 是 SRT / VTT；`burn` 决定是否烧进画面；`export` 决定是否另存字幕文件。
- **视频**：`media` 是全局轨；也可以允许场景内的 `<video data-trim>` 作为「只在一个场景里出现的素材」。两者共用同一个 seek 实现。
- **向后兼容**：没有 `in/out/fade/captions/media` 的旧文件照旧；`audio` 仍是数组，解析时忽略未知字段。

### 5.2 第一阶段：声音与字幕（可交付、可验证）

**目标：** 一条有旁白 / 音乐 / 字幕的片子，能在编辑器里对着波形改时间，导出的 MP4 音画同步。

**交付物：**

1. **数据**：`MotionAudio` 扩成 `src / start / in / out / gain / fadeIn / fadeOut / label / duck?`；`motion.json` 加 `captions: { src, burn, export }`。旧字段全部可选。
2. **编辑器**：时间轴场景条下面加一条 **Sound** 轨：
   - 导入 / 替换音频（拖入或文件选择），显示波形（Web Audio `decodeAudioData` 或预计算峰值）。
   - 拖动整段改 `start`；左右手柄改 `in/out`；上下手柄 / 面板改 `gain`；两端淡入淡出。
   - 字幕：导入 SRT，画成块；块可拖、可改起止；与画面预览同步。
   - 播放头、场景条、音频、字幕共用同一条绝对轴；播放时音频真的出声（`HTMLAudioElement` 或 `AudioBufferSource` + 时钟同步）。
3. **渲染**：
   - 服务端：`adelay / atrim / volume / afade` + `amix`；字幕烧入用 drawtext 或先把字幕画进每一帧（推荐后者：和 DOM 渲染一致，字体可控）；另存 `.srt` / `.vtt`。
   - 浏览器：`mixAudio` 加 `in/out/fade`；字幕作为 DOM 层画进每帧（`FrameRasterizer` 已经支持文本）；另存字幕文件。
   - 两条路线共用同一份「片段 → 采样」计划，避免预览 / 成片漂移。
4. **检查**：
   - 音频文件缺失 / 读不出。
   - 音频超出片子长度（裁掉或提示）。
   - 字幕越界、重叠、阅读速度过快（字符/秒）、空字幕。
   - 旁白与字幕不同步（如果两者都来自同一个 SRT，可校验）。
5. **AI**：
   - Claude Code 能读写 `audio` / `captions` / SRT；系统提示告诉它「先写旁白时间，再让场景对齐」。
   - 快速 AI 能改单个音频片段的 `start/gain/fade`（仍然是属性 patch）。
   - **不做**自动转写 / 强制对齐（阶段 4）。
6. **验证**：
   - 单元：`mixAudio` 的 `in/out/fade` 采样、SRT 解析、越界检查。
   - 端到端：导入一段 3 秒音频 + 一个 SRT → 拖到 1.0 s → 导出 MP4 → 用 ffprobe 读音频流起点，和画面上的标记比；目标 **≤ 1 帧（30 fps 下 33 ms）**，理想 **≤ 10 ms**。
   - 确定性：`checkSeek` 通过；音频混音在两条路线各跑一遍，比较起点 / 时长 / 响度。
   - 回归：现有无音频项目仍出静音轨；旧 `motion.json` 不改也能打开。

**成本：** 约 3–4 周（数据 2–3 天、波形 / 解码 3–5 天、轨道 UI 1 周、字幕 3–5 天、渲染 / 混音 3–5 天、检查 / 测试 3–5 天；推断）。**为什么先做它：** 它把「像 PPT」最刺眼的一条补上；它不需要新的合成引擎；它顺手建立绝对轴，阶段 2 的视频轨直接复用。

### 5.3 第二阶段：逐帧视频素材层

- **数据**：`media` 轨的 clip：`src / start / in / out / speed / fit / muted`；或场景内 `<video data-trim data-speed>`。
- **播放 / seek**：
  - 浏览器：`video.currentTime = t`，等 `requestVideoFrameCallback` / `seeked`，再画进帧；预先解码 / 缓存关键帧，减少每帧等待。
  - 服务端：Chrome / CDP 里 `video.currentTime = t`，等 `seeked` 再截屏；或在渲染前用 ffmpeg 把片段抽成 PNG 序列，按帧索引（更稳但更慢 / 更占磁盘）。
  - **必须做「同一时刻两次 seek 像素一致」的检查**，和现有 `checkSeek` 一样。
- **裁剪 / 变速**：`in/out` 决定源区间；`speed` 改变播放速率（音频是否变调要单独决定）；定格用 `speed: 0` 或 `poster`。
- **声音**：视频自带音频可以静音，或作为一条音频 clip 混入；不要偷偷混。
- **成本：** 4–6 周（推断）；**风险最高**：编解码器、B 帧、浏览器差异、性能。
- **为什么值得：** 这是「素材」的一半；生成式视频（Runway / Sora / Pika）和录屏都可以作为片段进来。

### 5.4 第三阶段：合成与关键帧

- 关键帧扩到 `filter`、`background`、`border-radius`、`clip-path`（如果加入子集）、文字颜色 / 字重等。
- 片段级 `opacity`、`mix-blend-mode`、遮罩（用 CSS `mask` 或 SVG mask；要保证 Lottie 导出能降级）。
- 更丰富的转场（wipe / slide / zoom / blur），以及「转场参数可调」。
- 色彩管理（sRGB / P3）暂不做；调色不做。
- **成本：** 3–5 周；**风险：** 子集膨胀，检查器和 Lottie 导出会变复杂。

### 5.5 第四阶段：AI 时间线

- 脚本 → 分镜 → 场景 / 片段；SRT / 转写 → 旁白对齐；节拍检测 → 卡点；素材检索 / 生成 → 片段。
- 局部改：改一个字幕、换一个片段、挪一个镜头，不重生成整条。
- 人审核：检查、Review 批注、改动 diff；AI 的每一步都可撤销。
- **成本：** 3–6 周（依赖模型 / API）；**风险：** 对齐质量、成本、把「改源码」误做成「重生成」。

### 5.6 明确不做（第一阶段及近期）

- 完整 NLE：多机位、调色 / 色彩管理、音频总线 / EQ / 压缩、键控 / 抠像 / 旋转遮罩、3D 相机 / 粒子系统。
- 实时多人协作（CRDT / OT）。
- 自研生成式视频模型；生成式视频只作为素材来源。
- 逐帧视频修饰 / 重绘。
- 把场景模型换成纯轨道 / 私有二进制格式。
- Lottie / Rive 的交互状态机（仍然是导出方向，不是编辑模型）。

## 6. 可评估指标

| 指标 | 定义 | 目标 | 怎么测 |
|---|---|---|---|
| **帧准确度** | 同一时刻 `seek(t)` 两次、正序 / 倒序得到的帧是否一致；预览帧 vs 成片帧 | 与现有 `checkSeek` 同级：逐像素一致（抗锯齿容差），视频层允许极小差异并记录 | `tingly-design check --snapshots`；新增视频层的 seek 检查 |
| **音画同步误差** | 画面里的标记（拍手 / 闪白 / 节拍点）与音频波形起点的差 | ≤ 1 帧（30 fps 下 33 ms），理想 ≤ 10 ms | 导出 MP4 → ffprobe / 波形分析；两条路线各测 |
| **导出耗时** | 成片秒数 / 实际耗时；分阶段（seek / capture / encode / mux） | 1080p 浏览器 < 1× 实时；服务端 < 2× 实时；4K 单独定预算 | `ExportReport`（已有 `Clock`） |
| **编辑响应** | 拖动片段 / 播放头到看到新画面的时间 | < 100 ms（暂停编辑）；播放时 < 1 帧抖动 | 手动 / e2e 计时 |
| **确定性** | 正序 / 倒序 / 重复 seek 的帧一致率 | 100%（容差内） | `checkSeek`；CI 快照 |
| **AI 局部改成功率** | 「只改这一处」的指令中，没有改动其他镜头 / 片段的比率 | > 90%（推断的初始目标） | 人工评分 + 改动 diff |
| **成本** | 每分钟成片的 CPU 分钟 / 渲染费用 | 按宿主定价单独定 | 服务端日志 `render.done` |

## 7. 风险与未验证项

**风险：**

1. **视频 seek 的确定性。** 浏览器解码、B 帧、关键帧间隔、不同 Chrome 版本都可能让「同一 t」出不同像素；服务端截屏也受合成 / GPU 影响。缓解：`requestVideoFrameCallback` + 预解码 / 抽帧、像素比对、必要时把视频片段预转成帧序列。
2. **音频漂移。** `speed` 全局缩放、采样率、编码器延迟、`amix` 都可能让音画差几毫秒到几十毫秒；长片会累积。缓解：统一 48 kHz、显式 `-af aresample=async=1`、以样本而不是毫秒对齐、端到端测量。
3. **性能与成本。** 无 GPU 时服务端 6–15 帧/秒；4K、长片、多画幅会线性变慢。视频层会让每帧多一次 seek / 解码。缓解：并行页、JPEG / 硬件编码、GPU、代理文件、只渲染变化区间。
4. **数据模型变复杂，AI 写回变难。** 轨道 / 片段 / 字幕让「一个属性 patch」变成「一处结构 patch」；快速 AI 的上下文和检查器要跟上。缓解：阶段 1 只加一条音频 / 字幕轨，保持字段扁平；给模型一份「时间表」而不是整份 JSON。
5. **范围膨胀。** 一旦开始做轨道，很容易滑向 NLE 功能军备竞赛。缓解：把「不做」写进产品原则（§5.6），每个阶段只交付一个可验证的能力。
6. **浏览器编码器限制。** 开源 Chromium 没有 H.264 / AAC；Safari / Chrome / Edge 才有。缓解：保留服务端 MP4 作为参考路线；WebM 作为退路。
7. **外部产品的信息不可靠。** 「Vibe Motion」同名多物，部分页面是 waitlist / 未来日期 / 二手报道；定价和状态可能变。缓解：本文只把它当能力参照，不作为采购或竞争结论。

**未验证 / 不确定：**

- **现有音频混音没有用真实文件做过同步测试**（`.design/motion.md` §11 明说）。第一阶段的第一个 spike 就应该测这个。
- **`<video>` 当前在两条路线里的实际行为没有端到端测过**；代码里没有 seek，只有路由。需要先写一个最小 spike，确认「截屏到的视频帧」是否可重复。
- **4K / 长片 / 多画幅的渲染时间和内存没有系统数据**；`.design/export.md` 的数字是 1080p、短片。
- **用户真正想要的是「带声音的动效」还是「完整剪辑」**，没有用户研究支撑；本文按「先补声音 / 素材」推荐，属于产品判断，不是数据结论。
- **Remotion / HyperFrames 集成**的许可证、渲染成本、保真度没有评估；C 路线只是备选。
- **生成式视频的可编辑性**来自 2026 年的二手评测（Runway Aleph、Sora Remix/Re-cut、Pika Pikadditions）；具体到我们的工作流是否好用，需要实测。
- **`speed` 与音频的关系**（是否变调、是否重剪）是产品决定，未定。

## 8. 开放问题

1. **产品定位：** 我们要做「视频级动效 / explainer」还是「通用视频剪辑」？本文推荐前者；后者需要 B 路线和更大的团队。
2. **音频轨数量：** 第一阶段一条混音轨够不够？旁白 + 音乐是否需要两条独立轨（推荐：两条，`duck` 留到后面）？
3. **字幕：** 烧入、旁白字幕文件、还是两者都要？词级高亮（karaoke）要不要？
4. **视频层位置：** 全局 `media` 轨，还是场景内 `<video>`？推荐先做全局轨，场景内作为补充。
5. **每画幅 fps：** 横版 30、竖版 60 这类需求真实吗？如果真实，`fps` 要从项目级移到画幅级。
6. **透明 / ProRes：** 有没有「叠加到实拍」的真实需求？有则优先透明 WebM / ProRes，没有则不做。
7. **AI 对齐：** 用外部转写 / 强制对齐 API，还是本机 Whisper / 浏览器？成本和隐私要定。
8. **导出到专业后期：** 要不要 FCPXML / OTIO / Remotion 出口？如果要，放在阶段 3 之后。
9. **旧文件兼容：** `audio` 数组扩字段是否足够，还是需要 `tracks` 新结构？本文倾向「先扩字段，再加 `media`」。
10. **检查器的边界：** 视频层 / 音频 / 字幕的检查是放在 `checkScene`，还是新的 `checkTimeline`？

## 9. 参考（链接与日期）

外部事实抓取 / 访问日期均为 **2026-12-06**；产品定价与可用性可能变化。

**Vibe Motion 家族**

- 阿里云开发者社区，《代码做视频火了：纳米大片 Vibe Motion 实测，文字不乱码、改字不重拍》，2026-11-30：<https://developer.aliyun.com/article/1791796>
- 新浪财经，《用代码做视频，一句话生成、逐镜可修改：纳米大片上线 Vibe Motion》，2026-11-27：<https://finance.sina.com.cn/roll/2026-11-27/doc-inkaefwe7815951.shtml>
- 至顶网，《Higgsfield 推出无代码动效图形"氛围"编辑器》，2026-02-06：<https://soft.zhiding.cn/software_zone/2026/0206/3178690.shtml>
- GitHub `vibe-motion` 组织：<https://github.com/vibe-motion>
- GitHub `amirmushichge/VibeMotion`：<https://github.com/amirmushichge/VibeMotion>
- aiwizard.ai 的 Vibemotion 目录页：<https://www.aiwizard.ai/vibemotion>

**代码驱动 / 时间线 / 矢量运行时**

- Remotion 文档（`useCurrentFrame`、Composition、fps / durationInFrames）：<https://www.remotion.dev/docs/the-fundamentals>
- Remotion 许可证：<https://www.remotion.dev/docs/licensing>
- Motion Canvas 文档：<https://motioncanvas.io/docs/>
- Rive 文档：<https://rive.app/docs/getting-started/introduction>
- LottieFiles，「What is Lottie」：<https://lottiefiles.com/what-is-lottie>
- Descript 首页（文本驱动剪辑）：<https://www.descript.com/>
- Blackmagic Design，DaVinci Resolve 21 发布（NAB 2026，2026-04-13/14）：<https://www.blackmagicdesign.com/api/print/to-pdf/my/media/print/release/20260414-01.pdf>

**生成式视频（只作素材来源）**

- TT Lab，《AI Video Generation in 2026 — Sora 2, Veo 3, Runway Gen-4, Pika, Kling, Luma, Hailuo, LTX》，2026-05-14：<https://ttlab.hopto.org/blog/culture/2026-05-14-ai-video-generation-2026-sora-veo-runway-pika-kling-luma-hailuo-comparison-deep-dive?lang=en>
- StyleFrame，《Runway vs Pika vs Sora》，2026-10：<https://www.styleframe.ai/blog/runway-vs-pika-vs-sora>
- AIQORA，《Runway vs Kling vs Sora vs Pika — The Honest 2026 AI Video Read》：<https://www.aiqora.io/blog/36>

**仓库内（现状证据）**

- `packages/core/src/motion.ts`：`MotionFormat` / `MotionAudio` / `MotionJson`（28–62）、`MOTION_PRESETS`（229）、`KEY_PROPS`（344）、`motionTimeline`（803–812）、`planScene`（548–626）。
- `packages/sandbox/src/motion.ts`：场景转场与 `magic` 退化（222–232）；没有 `<video>` seek。
- `apps/editor/src/components/motion/Timeline.tsx`、`ElementLanes.tsx`：场景 clip、元素时间条、关键帧菱形；没有音频 / 视频 / 字幕轨。
- `apps/editor/src/components/motion/motionExport.ts`：`exactScenes` 把含 `<video>` / `<x-embed>` 的场景交给服务端（24–29）。
- `apps/server/src/render.ts`：逐帧截屏、ffmpeg 编码、音频 `adelay/atrim/volume/amix`（124–150）。
- `packages/export/src/audio.ts`：`mixAudio` 只按 `start/gain` 混音。
- `packages/export/src/capabilities.ts`：MP4 H.264/AAC、WebM VP9/AV1/VP8 + Opus。
- `apps/server/src/commands.ts`：motion 的 `--as` 为 `mp4/gif/png/html`（157）。
- `.design/motion.md`：§5 是格式方案（含 `beats` / `captions` / `<video data-trim>`，未实现）；§8 导出；§11 phase 0 结果（含「音频未用真实文件测过」）。
- `.design/motion-editing.md`：时间轴、关键帧、快速 AI、多尺寸写回。
- `.design/export.md`：两条渲染路线、性能数字、视频层不逐帧对齐的说明。
- `.design/deck-to-motion.md`：deck→motion 的映射与报告。
- `.claude/skills/motion/SKILL.md`：当前格式契约（`data-in/out/keys/duration/transition`、GIF、embed、effect）。
