# Motion 成片的解说与字幕：把后期做成独立一步

状态：**已实施（MVP：时序清单 + `assemble`；只读后期面板、SRT 导入、TTS / ASR 未做）**。这里写当前契约和仍开着的部分；`motion.json` 没有改动。实现位置：core `packages/core/src/post.ts`（`timingOf` / `parsePost` / `validatePost` / `resolvePost` / `serializeSrt` / `serializeVtt` / `serializeAss` / `starterPost`），服务端 `apps/server/src/post.ts`（`postCheck` / `postPlan` / `postAssemble` / `writePostManifest`），`export --post` 在 `apps/server/src/commands.ts`，`assemble` 在 `apps/server/src/cli.ts`，措辞在 `packages/i18n/src/locales/*/cli.ts`；测试 `packages/core/test/post.test.ts`、`apps/server/test/post.test.ts`、`e2e/post.py`。相邻说明：[motion.md](./motion.md)（格式）、[motion-video-model.md](./motion-video-model.md)（视频化调研与路线）、[motion-editing.md](./motion-editing.md)（时间轴）、[export.md](./export.md)（渲染）。需求与实现的来龙去脉：[#574](https://github.com/tingly-dev/tingly-design/issues/574)（音频 + 字幕）、[#702](https://github.com/tingly-dev/tingly-design/issues/702)（只做音频）、PR #705（一条简单音轨，待合入）。

## 0. 结论（先读这一页）

**难点不是「把音频混进去」，而是「声音和画面的时间怎么对上」。** ffmpeg 早就会混音、烧字幕；真正缺的是一份**画面时序的契约**，让 agent 知道第 3 句解说该在 12.4 s 出现，而不是靠猜。

因此推荐：

1. **解说是「成片」的事，画面是「作品」的事。** 不把解说和字幕做成 motion 的第二、第三条轨道。motion 仍只做「会动的画面 + 一条简单音轨（音乐 / 音效）」；解说、字幕、成片混流放在**导出之后的独立后期**。
2. **但不能完全不耦合。** 没有时序就只能靠 ASR 或肉眼对齐。motion 导出一份**单向、可版本化的 `timing.json`**（每个场景在成片里的起止、可见文字、总时长、fps / 尺寸、项目音轨清单），后期工具读它。
3. **推荐的执行形态是「可搬走的后期文件夹」：** `export --post <dir>` 产出 `video.mp4` + `timing.json` + 一份起始 `post.json`；`tingly-design assemble <dir>` 在文件夹里混入解说、烧 / 侧挂字幕、校验并输出成片。这个工具对**没有项目来源的普通 mp4** 同样可用，所以「不在当前项目里做」是成立的。
4. **agent 的接口是小 JSON + 一个动词，不是时间线 UI。** 人只在播放器里看真实成片；编辑器不做 NLE。以后可以加一个只读的「后期」面板（cue 表格 + 播放成片 + 重新合成），但绝不做波形和字幕块拖拽。
5. **MVP 只做这一件事**：`timing.json` + `assemble`（混音 + 烧字幕 + 侧挂 SRT / VTT + 检查）。它不需要编辑器改动，不需要 `motion.json` schema 改动，却能把「视频做好了，再加解说和字幕」这条链路完整跑通。

一句话：**契约留在项目里，执行放到后期；项目不被改造成剪辑器，后期工具也不依赖项目。**

## 1. 问题、现状与为什么以前的做法不够

### 1.1 用户真正卡住的地方

「一条人声解说 + 字幕」听起来像混音问题，实际是三个问题叠在一起：

- **时间**：画面是分段拼起来的，每段时长写在场景文件里；解说是一整条连续的声音。一句话经常跨过场景切换，一段解说也可能比画面长或短。谁对谁让步？
- **来源**：解说可能是人录的（一条长音轨）、TTS 生成的（可以按句生成）、或 agent 根据文稿写的；字幕可能来自同一份文稿、TTS 的时间戳、或语音识别。每种来源的时序精度和失败模式都不同。
- **操作者**：这件事主要是 agent 在做。agent 不擅长拖时间线，但很擅长改一个小 JSON、跑一个确定性命令、读结构化的报错。

现有讨论（#574）把「音频轨 + 字幕轨 + 波形」放进 motion 时间轴。那会解决「人能在画面里对齐」，但会把 motion 一步步推向 CapCut / Descript，而且 agent 的接口会从「改一个字段」变成「改一个嵌套的轨道结构」。这不是这次要的。

### 1.2 仓库里已经有什么（事实）

- **场景时序是算出来的，不是存的。** `packages/core/src/motion.ts` 的 `motionTimeline` 把 `order` 里的场景首尾相接，下一个场景在上一场景的转场开始时接手；每个场景的 `data-duration`、`data-transition` 写在 `scenes/<id>.html` 的 `<section>` 上。总时长 = 各场景时长之和 − 转场重叠。
- **视频时间 = 阅读时间 / `speed`。** `speed` 只缩放画面和场景时长；导出时 `outlineProject` 已经把每个场景的 `start` / `duration` 换算成成片毫秒（`packages/core/src/project.ts` 的 motion 分支）。这意味着一份时序清单几乎可以白拿。
- **音频是绝对时间的。** `motion.json.audio` 的片段有 `start`（在成片上的秒数），与场景顺序无关；PR #705 把它扩成 `{ src, start, duration, offset, volume, fadeIn, fadeOut, muted }`，并明确 `speed` 不缩放声音。也就是说，一条解说本来就能放在一条绝对轴上——缺的是字幕、混音策略和对齐依据。
- **两条导出路线都已有混音。** 服务端 `apps/server/src/render.ts` 用 ffmpeg 的 `adelay` / `atrim` / `volume` / `amix`；浏览器 `packages/export/src/audio.ts` 用 `OfflineAudioContext`。单文件 HTML 播放器目前静音（#705 的刻意取舍）。
- **ffmpeg 能力足够。** 本机验证：`subtitles` / `ass`（libass）、`mov_text` / `srt` / `webvtt` 编码器、`loudnorm`、`ebur128`、`sidechaincompress`、`silencedetect` 都在。
- **`renders/` 是本机产物。** 不进 zip、不进版本历史、不提交（`.design/project-archive.md`、`.design/version-history.md`）。成片应该沿这个规矩。
- **motion 的产品边界是刻意画小的。** `.design/motion-video-model.md` §0 和 #705 都强调：motion 是「PPT 动态化 + 一条简单音轨」，不是剪辑软件；多轨、波形、自动转写都留到真实需求出现。

### 1.3 旧提案哪里不够

#574 的 `captions: { src, burn, export }` 把字幕当成 `motion.json` 的一个字段，默认字幕文件（SRT）是真相。这有三个问题：

- **寿命不同**：画面和音乐是作品的长期资产；解说和字幕往往针对一次发布（某平台、某语言、某时长），会重做、会替换，甚至由外部工具产出。把它们塞进 `motion.json`，每次换一版解说都变成改作品。
- **真相分裂**：SRT 里同时有文字和时间；改一个字要动 SRT，改一个时间也要动 SRT，agent 很容易写坏；而文字和声音本来可以分开治理。
- **界面膨胀**：一旦 `captions` 进了项目，编辑器就必须画字幕轨、解析 SRT、预览烧录，产品边界就守不住了。

这份说明建议：**#705 的音轨继续服务音乐 / 音效；`captions` 字段不做，字幕改由后期的 cue 清单承担。** #574 可以收窄为已由 #705 覆盖的音频部分，或改写成这次的后制需求；具体怎么处理由维护者决定（见 §14）。

## 2. 三种候选架构

| | A. 全部在 motion 内 | B. 纯独立后期 | C. 混合：时序契约 + 独立后期（推荐） |
|---|---|---|---|
| **形态** | 多轨时间线：场景轨 + 音乐轨 + 解说轨 + 字幕轨；波形、字幕块、共享播放头 | 导出后不回头；一个外部工具 / agent 直接对 mp4 加音轨和字幕 | motion 导出 `timing.json`（+ 视频 + 起始 `post.json`）；独立 `assemble` 读清单做混音 / 字幕；可回到项目改画面再导出 |
| **实现复杂度** | 高：新的轨道数据模型、波形、字幕解析 / 绘制、混音、UI、撤销、跨类型一致性 | 低：一个 ffmpeg 脚本即可 | 中低：一个纯函数生成清单 + 一个后期模块；没有编辑器 UI |
| **agent 可操作性** | 差：嵌套轨道 / 片段 / 字幕块，改一处要理解整棵结构；对齐靠视觉，模型很难表达 | 中：文件 + 命令很顺，但没有时序依据，只能 ASR 或猜 | 好：小 JSON + 一个动词；清单给出场景锚点；报错指名到字段 |
| **人类可控性** | 最好：所见即所得，一处改完 | 差：看不到预览，两个地方来回 | 可接受：在真实播放器里看成片；以后加只读 cue 面板；不做 NLE |
| **WYSIWYG / 一致性** | 最好（预览即成片） | 取决于外部工具 | 好：成片由同一份清单生成；烧字幕是最终画面 |
| **未来整合成本** | 高：一旦做了轨道，很难退回；产品定位漂移 | 中：没有契约就是死路，换工具要重来 | 低：cue 清单以后可以被编辑器只读预览、被 TTS / ASR / retime 复用 |
| **对 motion 产品的侵蚀** | 大：从「动态 PPT」变成「轻量 NLE」 | 无 | 小：motion 仍只负责画面和音乐 |
| **主要风险** | 范围失控、agent 负担、与「简单优先」冲突 | 解说与画面永远对不齐 | 两次编码（画面一次、烧字幕一次）；字体；画面改动后要重导 |

**为什么 A 不选**：它解决的是「人拖时间线」的问题，而这次的瓶颈是「agent 怎么操作 + 怎么对齐」。A 把一个低频、常外包的后期任务，变成产品的核心交互模型，成本高且不可逆。

**为什么 B 单独不够**：混音本身不难，难的是「第 3 句该在 12.4 s」。没有 `timing.json`，B 只能靠 ASR、肉眼或外部字幕工具，失败模式和返工都不可控。

**为什么 C**：它把「契约」留在项目里（便宜、可版本化、可重算），把「执行」放出去（可搬走、可复用、不膨胀编辑器）。这正是 `.design/motion-video-model.md` §1.4 说的差异化：**同一份纯文件，人 / agent / 外部工具都能读**——只是这次读的是「成片时序」，不是「画面源码」。

## 3. 推荐方案：契约在项目里，执行在后期

### 3.1 两条单向边

```
motion 项目 ──导出──▶ 后期文件夹 ──assemble──▶ 成片 mp4 + 字幕
   ▲                      │
   └────── 可选：改画面 / 改场景时长，再导出一次 ──────┘
```

- **项目 → 后期**：`video.mp4`（已混入项目音轨）、`timing.json`（场景时序 + 文字 + 音轨清单）、`post.json`（起始模板）。这是单向的；后期不写回项目。
- **后期 → 项目（可选）**：如果解说装不下或画面需要跟着解说走，人 / agent 改 motion 的场景时长或元素时序，再导出一次；后期文件夹保留 `post.json` 和解说音频，`assemble` 重新校验漂移。
- 项目不需要知道后期是否存在；后期也不需要知道项目是否存在（没有 `timing.json` 也能对普通 mp4 工作）。

### 3.2 两种方向，别混为一谈

- **画面驱动（本次）**：画面先定稿，解说去适配画面。多一句就剪掉，少一句就留白或放慢；字幕跟着解说走。这是「视频做好了再加解说」。
- **解说驱动（以后）**：解说 / SRT 先定稿，画面的场景时长从解说推出来（vibe-motion 的 `auto-motion` 就是把 SRT 当分镜和时长的真源）。这需要一个新的 `retime` 步骤：把 cue 映射到场景，写回 `data-duration`。它是同一个 `timing.json` 的反向使用，**不在本次 MVP**，但契约要为它留好位置。

两条方向的共同点是：**场景是画面的分段，cue 是解说的分段；两者不强制一一对应。**

## 4. 时序契约 `timing.json`

由 motion 的导出生成，只读。它是后期工具和 agent 的「地图」。

```jsonc
{
  "v": 1,
  "title": "Launch",
  "source": "launch",                  // 项目名，便于追溯
  "video": {
    "fps": 30,
    "width": 1920,
    "height": 1080,
    "format": "wide",
    "duration": 22.0                   // 成片秒数（已除 speed）
  },
  "speed": 1,
  "scenes": [
    { "id": "intro", "start": 0.0,  "end": 4.0 },
    { "id": "demo",  "start": 3.5,  "end": 18.0 },   // 有转场时与上一场重叠
    { "id": "cta",   "start": 17.5, "end": 22.0 }
  ],
  "text": {
    "intro": "Launch faster with one canvas.",
    "demo": "Every format, one source.",
    "cta": "Start today."
  },
  "audio": [
    { "src": "audio/music-9f2a1c3d.mp3", "start": 0.0, "duration": 22.0, "volume": 0.35 }
  ]
}
```

要点：

- **所有时间都是成片秒数**（`outlineProject` 已经按 `speed` 换算过），后期不需要再理解 `speed`。
- `scenes[].start` / `end` 是**建议锚点**，不是字幕的硬边界；`end` 含转场重叠，所以相邻场景会重叠。
- `text` 是给 agent 起稿用的「这一场大致在说什么」，不是字幕真相；字幕真相在 `post.json.cues[].text`。
- `audio` 只是告诉后期「成片里已经有什么声音」，MVP 不重建它；`remix` 是以后的事（§11）。
- 字幕样式不在这份清单里：它是**这一版成片**的选择，放在 `post.json.captions`，一处定义。

**生成方式**：一个纯函数（core），复用 `parseMotion` / `motionTimeline` / `sceneTiming`，再加一个小的场景文本提取（首个标题 + 文字段，供起稿用），输出上面的结构。它不依赖 Chrome、ffmpeg 或网络，单测很好写。`export --post` 把它写在视频旁边；`open --json` 也可以顺带给出，方便 agent 自己造后期文件夹。

## 5. 后期清单 `post.json`

由 agent 或人写，`assemble` 读。它描述的是**这一版成片**，不是项目。

```jsonc
{
  "v": 1,
  "video": "video.mp4",
  "timing": "timing.json",                      // 可省略：没有也能对普通 mp4 工作
  "output": {
    "file": "out/launch-post.mp4",
    "burn": true,                               // 烧进画面
    "sidecar": ["srt", "vtt"]                   // 另存字幕文件
  },
  "mix": {
    "existingGain": -6,                         // 成片里已有声音（音乐）降多少 dB
    "narrateGain": 0,                           // 解说增益
    "loudness": -16                             // 可选：整条混音归一化到 LUFS
  },
  "captions": {
    "font": "Noto Sans SC",
    "size": 0.045,                              // 相对画面短边
    "maxChars": 42,                             // 拉丁字符；CJK 约 20
    "maxLines": 2,
    "minSeconds": 0.8,
    "maxSeconds": 7,
    "position": "bottom",
    "safeArea": 0.08,
    "color": "#ffffff",
    "outline": "#000000",
    "lead": 0.1,                                // 字幕比声音早 0.1 s 出现，便于阅读
    "hold": 0.0                                 // 声音结束后再留 0 s
  },
  "cues": [
    { "id": "c1", "start": 0.4, "audio": "audio/cue-01.mp3", "text": "Launch faster with one canvas." },
    { "id": "c2", "start": 4.1, "audio": "audio/cue-02.mp3", "text": "Every format, one source." },
    { "id": "c3", "start": 9.2, "audio": "audio/take-01.wav", "offset": 3.4, "duration": 2.8,
      "scene": "demo", "text": "One source, every screen." }
  ]
}
```

字段语义：

| 字段 | 含义 | 默认 |
|---|---|---|
| `cues[].start` | 这一句在成片上的起点（秒），**唯一的时间真相** | 必填 |
| `cues[].audio` | 音频文件，相对后期文件夹 | 可省略（纯字幕 / 静音卡） |
| `cues[].offset` | 从源文件第几秒开始取 | 0 |
| `cues[].duration` | 取多长；省略时用「文件长度 − offset」 | 由文件决定 |
| `cues[].text` | 解说词，同时是字幕文字 | 必填 |
| `cues[].scene` | 可选标签，只用于检查和报告（「属于 demo 场」），不参与定位 | 无 |
| `cues[].caption` | 可选：字幕显示文字与口播不同时用（例如口播更口语） | 同 `text` |

**关键设计：cue 是「一段带文字的时间」，不是「一个文件」。** 一条人声长音轨可以切成多个 cue，每个都指向同一个 `audio`，用不同的 `offset` / `duration`；TTS 也可以一句一个文件。两种来源共用一个模型：

```jsonc
// 一条 take，切成三句
{ "id": "c1", "start": 0.4, "audio": "audio/take-01.wav", "offset": 0.2,  "duration": 3.1, "text": "…" },
{ "id": "c2", "start": 3.5, "audio": "audio/take-01.wav", "offset": 3.3,  "duration": 2.4, "text": "…" },
{ "id": "c3", "start": 5.9, "audio": "audio/take-01.wav", "offset": 5.7,  "duration": 4.0, "text": "…" }
```

这直接回答了「要不要按场景生成一段再拼接」：**数据模型按 cue，不按文件。** 想按句生成就一句一个文件；想一条长音轨就一个文件切多段。两种都不改变消费者的写法。

## 6. 对齐模型

### 6.1 场景起止够不够当锚点？

**够用来「放」，不够用来「卡」。**

- 场景边界是**版式决定**（这一页放 4 s），解说是**语义决定**（这句话要说 2.8 s）。两者天然不会每句对齐。
- 场景窗口适合做：起稿时的建议起点（「demo 场从 3.5 s 开始，第一句放这里」）、漂移检查（「这条 cue 标了 demo，但 demo 现在已经推到 20 s，cue 还在 18.5 s」）、`retime` 的映射。
- 不适合做：强制一句一场景、把字幕块吸附到场景边界。字幕要跟**说话**走，不是跟画面切点走。
- **一句话跨场景完全没问题**：解说在一条绝对音轨上连续播放，画面切它的；字幕有自己独立的时间。如果切在句中看起来难受，那是导演选择——改句子、改场景时长，或者接受它。
- **一句跨多场景 / 一段话跨多页**：同理，cue 可以任意长（受字幕阅读速度限制，太长就拆成多条字幕，但音频仍是一段）。需要「一条音频、多条字幕」时，用多条 cue 指向同一段音频的不同 offset，或者给 cue 一个 `split` 列表。MVP 先用多条 cue；不引入嵌套。

### 6.2 需要哪些可编辑的偏移 / 裁剪

- `start`：整句在成片上的位置（拖动 / 直接改数）。
- `offset` / `duration`：从源音频里取哪一段（长音轨切片、去掉 TTS 前后的静音）。
- `captions.lead` / `hold`：字幕比声音早出 / 晚收，纯显示层，不改音频。
- `mix.existingGain` / `narrateGain`：音乐 / 解说的相对音量。
- **不做**：变速变调（会破坏自然度，且浏览器 / ffmpeg 的算法不一致）、自动闪避（MVP 用固定 `existingGain`，闪避是以后）、关键帧音量。

### 6.3 解说装不下怎么办

按优先级：

1. **改文字**：agent 把句子缩短（最常见、最好）。
2. **改裁剪**：去掉头尾静音，`offset` / `duration`。
3. **改画面**：把人 / agent 引回 motion，改场景 `data-duration` 或元素时序，重新导出。`assemble --check` 会报出新旧时长和 cue 的漂移。
4. **留白**：让画面多停一会儿（加场景时长），而不是把语音拉长。
5. **不做的默认**：静默拉伸 / 压缩语音来凑时长。要做也只作为显式的、默认关闭的选项，并且检查器要警告。

**`speed` 的坑**：`speed` 只缩画面，不缩声音（#705 的既定行为）。所以解说放好之后再改 `speed`，声音会相对画面漂移。`assemble --check` 应该把「视频时长和 tail 不一致」报出来；正确处理是重新导出并在后期重排，而不是让工具自动猜。

## 7. 素材从哪来

### 7.1 解说

| 来源 | 时序精度 | 优点 | 失败模式 | 适合 |
|---|---|---|---|---|
| **人录音（一条 take）** | 句子边界需要 SRT / ASR / 手动切；整条时间准确 | 最自然、最有品牌感 | 口误、重录、环境噪声、语速不稳；需要人参与 | 正式发布、品牌片 |
| **人录音（按句 / 按段）** | 每段文件长度即精度 | 好切、好重录 | 句间衔接生硬，需要留气口 | 教程、需要频繁改稿 |
| **TTS（按句 / 按段）** | 文件长度精确；若有时间戳更细 | 快、可批量、可多语言 | 韵律平、专名读错、不同引擎音色差异；按句生成会碎 | 草稿、内部说明、多语言版本 |
| **agent 写稿 + TTS / 人录** | 取决于上面 | 从场景文字起稿，最快 | 文稿不等于好口播；需要人审 | 默认的 agent 工作流 |

**建议**：把「写稿」和「发声」分开。agent 先根据 `timing.json.text` 和场景内容写一份 cue 稿（每条一句、带 `scene` 标签），人审文字；然后人录或 TTS；最后用音频的实际长度回填 `duration` / `start`。文字是 agent 的主战场，声音是人的选择。

### 7.2 字幕

| 来源 | 精度 | 失败模式 | 建议 |
|---|---|---|---|
| **cue 的 `text`（文稿）** | 与音频同源，最准 | 口播和文字不一致 | **默认**：文字真相在 cue；TTS 用它发声，字幕也用它 |
| **TTS 返回的时间戳** | 词 / 句级，取决于引擎 | 不是所有引擎都给；跨句边界可能不准 | 有就用，回填 cue 的 `start` / `duration` |
| **ASR（Whisper 类）** | 词级，通常够用 | 专名、数字、口音、静音段会错；需要人改文字 | 一条人声 take 的默认对齐手段；agent 跑，结果写回 cue |
| **外部 SRT** | 取决于工具 | 文字和时间绑死；改一处要改整份 | 作为**导入**格式，读成 cue 列表后就以 cue 为准 |

**核心原则：文字以文稿为真相，时间以音频为真相。** 不要让 SRT 同时承担两者。SRT / VTT 是**产物**，不是源；需要交给外部字幕工具时再导出，拿回来时读成 cue。

## 8. Agent 接口

### 8.1 命令

MVP 只加两个动作，都是确定性的，不调用模型：

```bash
# 1. 把一个 motion 项目导出成可搬走的后期文件夹
tingly-design export launch --as mp4 --post ./launch-post
#   ./launch-post/video.mp4       画面 + 项目音轨（音乐）
#   ./launch-post/timing.json     场景时序 + 文字 + 音轨清单
#   ./launch-post/post.json       起始清单（每个场景一条空 cue，已填 start / scene / 文本草稿）

# 2. 检查（不渲染）
tingly-design assemble ./launch-post --check
tingly-design assemble ./launch-post --print-plan   # 打印解析后的绝对时间 / 时长 / 增益

# 3. 合成
tingly-design assemble ./launch-post
#   ./launch-post/out/launch-post.mp4   画面 + 音乐 + 解说，字幕烧入
#   ./launch-post/out/launch-post.srt
#   ./launch-post/out/launch-post.vtt
```

- **没有 `narrate` 命令（MVP）。** 生成语音是一个用模型的功能：它要选引擎、音色、语言和密钥，按 CLAUDE.md 的约定应该进 AI 设置对话框，而不是塞进 CLI。MVP 里 agent 用自己手上的 TTS（或人录），把文件放进 `audio/`，再改 `post.json`。
- **`assemble` 对普通 mp4 也工作**：只要一个文件夹里有 `video.mp4` + `post.json` + `audio/`，没有 `timing.json` 也能跑（只是少了场景漂移检查）。这让「不在当前项目里做」成立。
- **MCP**：以后把 `assemble` 包成一个 MCP 工具（和 `export` 同一层）；现在 agent 通过 Bash 调 CLI 就够。

### 8.2 最小示例：agent 的一次完整操作

```jsonc
// ./launch-post/post.json（agent 生成 / 修改）
{
  "v": 1,
  "video": "video.mp4",
  "timing": "timing.json",
  "output": { "file": "out/launch-post.mp4", "burn": true, "sidecar": ["srt", "vtt"] },
  "mix": { "existingGain": -6, "narrateGain": 0 },
  "captions": { "font": "Noto Sans SC", "maxChars": 42, "maxLines": 2 },
  "cues": [
    { "id": "c1", "start": 0.4,  "audio": "audio/c1.mp3", "text": "Launch faster with one canvas." },
    { "id": "c2", "start": 4.1,  "audio": "audio/c2.mp3", "text": "Every format from one source: wide, tall, square and story." },
    { "id": "c3", "start": 21.2, "audio": "audio/c3.mp3", "scene": "cta", "text": "Start today." }
  ]
}
```

```bash
tingly-design assemble ./launch-post --check
# error   cues[1].start 4.10s is before cues[0] ends at 4.40s (overlap 0.30s)
# error   cues[0].audio not found: audio/c1.mp3
# warning cues[1].text is 61 characters / 3 lines (max 2 lines, 42 chars/line)
# warning cue 3 ends at 25.2s; the video is 22.0s
# → 2 errors, 2 warnings
```

修完后 `assemble` 输出：

```bash
# launch-post/out/launch-post.mp4   22.0s, h264 + aac, music + narration mixed
# launch-post/out/launch-post.srt   3 cues
# launch-post/out/launch-post.vtt   3 cues
```

### 8.3 报错约定

和 #705 的 `audio[i].field` 一致：**固定前缀 + 下标 + 字段 + 可执行的话**。

| code | 级别 | 例子 |
|---|---|---|
| `cue-overlap` | error | `cues[2].start 4.10s is before cues[1] ends at 4.40s (overlap 0.30s)` |
| `cue-missing-audio` | error | `cues[0].audio not found: audio/c1.mp3` |
| `cue-bad-time` | error | `cues[1].start must be a number of seconds ≥ 0` |
| `cue-past-end` | warning | `cue 7 ends at 25.2s; the video is 22.0s` |
| `cue-long` | warning | `cues[3].text is 58 characters / 3 lines (max 2 lines, 42 chars/line)` |
| `cue-fast` | warning | `cues[4] reads at 24 chars/s (max 17)` |
| `scene-drift` | warning | `cues[3] is labelled scene "demo", but demo now starts at 20.0s (cue at 18.5s)` |
| `video-no-stream` | error | `video.mp4 has no video stream` |
| `no-ffmpeg` | error | `ffmpeg was not found; set DC_FFMPEG or install it` |
| `font-missing` | warning | `font "Noto Sans SC" was not found; captions use the default` |
| `caption-escape` | error | `cue 2 contains "{" which ASS treats as an override block` |

`--check` 出错时退出码非 0；agent 不需要解析自然语言就能定位。

### 8.4 为什么不用 `motion.json.audio` / `motion.json.captions`

- `motion.json.audio` 继续是**作品的音轨**（音乐 / 音效），随作品复制、版本化、在编辑器里试听。#705 已经把这件事做得够好。
- 解说和字幕是**这一版成片的**数据：换语言、换平台、换配音都要重做。放进项目会让「改一版解说」变成「改作品」，也会逼编辑器长出轨道 UI。
- 如果以后要「在项目里也能看到后期」，加的是**兄弟文件 `post.json`**（或在项目根下放一个 `post/` 文件夹），不是往 `motion.json` 里塞字段。这样「一个词一个意思」：`audio` = 作品的音轨，`narration` / `cues` = 成片的旁白与字幕。

## 9. 人从哪里微调

### 9.1 边界

**编辑器编辑作品，后期编辑成片。** motion 的时间轴永远只画画面（场景、元素、一条 Sound 轨），不画解说波形、不画字幕块、不做多轨对齐。

- **MVP**：没有编辑器 UI。人在任何播放器里看成片；改 `post.json` 的文字 / 时间；或直接让 agent 改。`assemble --check` 是诊断，`--print-plan` 是「我理解的时间表」。
- **第二阶段（可选）**：motion 里一个只读的「后期」对话框：
  - cue 列表（序号、开始、时长、文字、所属场景）；
  - 「合成」「打开成片」「打开文件夹」；
  - 每条 ±0.1 s 的微调按钮（写回 `post.json`）；
  - 「重新导出画面」提醒；
  - **没有**波形、没有拖块、没有字幕样式面板。
- **更重的字幕精修**：交给专门的字幕工具（或外部 SRT 编辑器），改完导入回 cue。编辑器不抢这个活。

### 9.2 为什么这样切

对应 `.design/ux-principles.md`：

- **围绕用户的问题组织**：用户的问题是「给这条片子配上解说和字幕」，不是一个「多轨时间线」。把后制做成导出后的下一步，符合真实顺序。
- **交出手里的产物**：导出的是一个可搬走、可检查、可重跑的后期文件夹，而不是一个只能在本编辑器里用的项目状态。
- **不做模式选择器**：没有「解说模式」。它就是一条命令 / 一个文件夹。
- **诊断在真实路径上**：`assemble --check` 检查的是真实成片的流、时长、字幕，不是编辑器里的模拟。

## 10. 存储与产物

### 10.1 后期文件夹（推荐的最小单元）

```
launch-post/
  video.mp4           画面 + 项目音轨（音乐）
  timing.json         场景时序（只读契约）
  post.json           cue、混音、字幕、输出（agent / 人编辑）
  audio/              解说音频（TTS 或人录）
  captions/           生成的 .srt / .vtt / .ass（可选保留，便于外部工具）
  out/                成片（可再生成，像 renders/）
  fonts/              可选：项目用的字体（授权允许时），给 libass 用
```

- 这个文件夹**可以整体搬走、压缩、发给别人**；`assemble` 只依赖文件夹内的相对路径。
- `out/` 是产物，不是源；删了能重跑。
- 如果放在项目里，建议项目根下 `post/`，而不是 `renders/post/`（`renders/` 按约定不进 zip / 版本历史；`post/` 若想随项目走就应显式保留）。默认 `export --post` 写到用户指定的目录，不自动塞进项目。

### 10.2 项目复制、zip、git、版本历史

| 对象 | 进 zip | 进 git / 版本历史 | 说明 |
|---|---|---|---|
| `motion.json`、`scenes/` | 是 | 是 | 作品源码 |
| `audio/`（音乐 / 音效） | 是 | 是（大文件可选 LFS） | #705 的存储 |
| `post.json`（若在项目里） | 是 | 是 | 文字小、可 diff |
| 解说音频（若在项目里） | 是 | 是（内容寻址，存一次） | 大文件；版本历史只存文本，音频按哈希存一份 |
| `timing.json` | 可重建 | 不必 | 导出时生成 |
| `out/` 成片、`renders/` | 否 | 否 | 本机产物，像现有渲染 |
| 生成的 `.srt` / `.vtt` | 可选 | 可选 | 从 cue 可重建；要交付时另存 |

**是否需要独立的「成片」目录？** 需要，但它是**产物目录**（后期文件夹里的 `out/`，或项目里的 `renders/post/`），不是新的项目类型，也不是新的源。成片永远可以从 `video + timing + post + audio` 重跑出来。

### 10.3 交付

- 命令行 `assemble` 输出路径由 `post.json.output.file` 决定；默认 `out/<video-stem>.mp4`。
- 编辑器以后接这个功能时，成片通过 `local.ts` 的 `download` 交给用户，和现有的导出文件一致。
- 大文件不内联进单文件 HTML 播放器；播放器保持静音（#705 的既定取舍），要看带解说的成片就打开 `out/*.mp4`。

## 11. 混音、渲染与字幕实现要点

### 11.1 混音

MVP 的音频图很简单，且**不重建项目音轨**，避免和 #705 的混音计划分叉：

```
[0:a] volume=existingGain  [bed]          # 成片里已有的音乐（若没有音轨则跳过）
[i:a] adelay=start, atrim/offset…        # 每条 cue 的解说
[bed][narration…] amix=inputs=N:normalize=0 [mix]
[mix] loudnorm=I=-16:TP=-1.5:LRA=11      # 可选
```

- `existingGain` 默认 `-6 dB`（有解说时），让音乐退到人声后面；`narrateGain` 默认 0。
- **不做自动闪避**（sidechaincompress）在 MVP；固定增益已经够用，且可预测。以后要闪避再加。
- **不重建音乐**：后期只把解说叠到成片已有的音轨上。项目音轨的裁剪、淡入淡出、音量由 #705 负责，保持一份实现。
- 需要「音乐分轨、逐句闪避、响度精修」时，第二阶段再加 `mix.remix`：读 `timing.json.audio` 和后期文件夹里的源文件，在 `assemble` 里重建。那会复用 #705 的 `packages/export/src/audio.ts` 计划，避免两套。
- 音频编码：AAC 192k；视频无音轨时补一条静音轨（和现有导出一致）。

### 11.2 烧字幕 vs 侧挂

- **烧入（`burn: true`）**：生成 ASS（libass），用 `subtitles=filename=…:fontsdir=…` 过滤；需要重编码视频一次（`libx264 -crf 18`）。最终画面在所有播放器 / 平台都一致。
- **侧挂（`sidecar`）**：写 `.srt` / `.vtt`，不重编码（`-c:v copy`）；适合支持外挂字幕的平台，或需要多语言的场合。
- **默认**：两者都做（烧一份 + 侧挂一份）。`burn: false` 时只侧挂，视频无损复制。
- **字体**：libass 走 fontconfig，项目字体不一定在系统里。`fonts/` 目录 + `fontsdir` 是最稳的做法；找不到字体时给 `font-missing` 警告并用默认字体，绝不静默换字形。CJK 需要 CJK 字体，否则会出现方块。
- **换行**：不要手工硬换行（CJK 断行规则复杂）。ASS 用 `WrapStyle=0` 让 libass 智能换行，边距由 `safeArea` 决定；SRT 交给播放器换行。`maxChars` / `maxLines` 只做检查和建议。
- **转义**：ASS 的 `{` / `}` / `\` 必须转义；SRT 去掉 NUL 和不合法的行。检查器给 `caption-escape`。
- **两次编码**：`video.mp4` 已经编码过一次，烧字幕再编一次。CRF 18 下视觉损失很小；如果在意，第二阶段可以让 motion 在渲染时直接用 DOM 画字幕（字体完全一致、只编一次），但那就把字幕耦合回项目，MVP 不这么做。

### 11.3 时间精度

- cue 的 `start` 写到秒的小数（例如 `4.10`）；ffmpeg 用 `adelay` 的毫秒整数，误差 ≤ 1 ms。
- 字幕的显示时间 = `start - lead` 到 `start + duration + hold`；不改变音频。
- 目标：**音频**与 `cue.start` 同帧（30 fps 下误差 ≤ 33 ms）；字幕按 `lead` 略早出现，便于阅读。

## 12. 验证

### 12.1 单元（core，纯函数）

- `post.json` 解析：缺字段、类型错、负时间、cue 重叠、越界。
- 字幕序列化：SRT / VTT / ASS 的时间格式、转义、换行、CJK 字符宽度。
- 阅读速度：拉丁 / CJK 两套阈值；超长 / 过快的 warning。
- `timing.json` 生成：两个场景 + 转场 + `speed`，断言成片秒数和重叠；空项目、单场景、缺文件。
- 混音计划：`existingGain` / `narrateGain` / 静音 / 无音轨；不依赖 ffmpeg。
- SRT 导入：读成 cue，再序列化，文本和时间不变。

### 12.2 服务端（ffmpeg 参数）

- 生成的参数串：`-c:v copy`（不烧）vs `subtitles`（烧）；`adelay` 的毫秒；`amix` 的输入数；`loudnorm` 的目标。
- 缺 ffmpeg、缺字体、缺输入文件时的错误码。
- 不改动 #705 的 `renderAudio` / `render.ts` 行为。

### 12.3 端到端（`e2e/post.py`，已实施）

1. 一个没有项目来源的普通 MP4（黑色画面 + 正弦音）和一个 `post.json`：`--check` 通过，`--print-plan` 解出两条 cue 的时间。
2. `assemble` 后 `ffprobe` 断言 video + audio、编码 h264 / aac、时长与视频一致。
3. `.srt` / `.vtt` 的 cue 数与文本正确；在一条 cue 的时间和一条没有 cue 的时间各取一帧，断言字幕区域有像素差。
4. 再跑一次 `assemble`，断言抽样帧一致。
5. 故意造一个缺失文件、一个重叠、一个越界，断言 `missingAudio` / `overlap` 错误和 `pastEnd` 警告。
6. `export --post` 一个只有一场的动效 fixture：断言 `video.mp4` / `timing.json` / 起始 `post.json`，以及时序清单的秒数。

### 12.4 可复现与失败模式

- **可复现**：同一 `video + post.json + audio` 两次运行的 **cue 计划** 和 **ffprobe 时长 / 抽样帧** 一致。不要断言整个 mp4 的字节哈希（编码器跨版本可能不同）。
- **失败要可读**：缺 ffmpeg / libass、缺字体、音频解码失败、视频太短、cue 重叠、ASS 转义，各有 code 和一句可执行的话。
- **不同步的度量**：用一段从 1.0 s 开始的已知音，`silencedetect` 找到第一个非静音点，断言与 cue 的 `start` 差 ≤ 1 帧。

## 13. 分阶段与成本

| 阶段 | 内容 | 状态 / 估算 |
|---|---|---|
| 0. 契约 | core 纯函数 `timingOf`（复用 `motionTimeline`）+ `export --post` 写 `timing.json` + 起始 `post.json` + 单测 | **已实施** |
| 1. assemble（MVP） | 读 `post.json`、cue 校验、ASS 生成、SRT / VTT 输出、ffmpeg 混音 / 烧字幕 / 侧挂、`--check` / `--print-plan`、单测、`e2e/post` | **已实施**（SRT 导入未做） |
| 2. 项目便利 | 项目根 `post/`、`export --post` 默认位置、`assemble` 的 MCP 工具、motion 技能与 delegate 提示里一句话 | 未做，2–3 天 |
| 3. 只读后期面板 | cue 表格、播放成片、重新合成、±0.1 s 微调；不画波形 / 字幕块 | 未做，4–6 天 |
| 4. 以后 | TTS（进 AI 设置）、ASR / 强制对齐、`retime`（解说驱动画面）、`remix`（音乐分轨 + 闪避）、词级字幕 | 未做，各 1–3 周，等真实需求 |

**MVP = 阶段 0 + 1，已实现**：不改编辑器、不改 `motion.json`。`assemble` 对任何带 `post.json` 的 MP4 都能用。

**明确不做（不是遗漏）**：

- motion 时间轴上的第二 / 第三条轨道、波形、字幕块拖拽、素材库、多轨合成。
- 变速变调对齐、自动闪避（MVP）、音量关键帧。
- 内建 TTS / ASR / 翻译 / 配音（agent 用外部工具，或以后单独进 AI 设置）。
- 词级 karaoke 字幕、说话人分离、多语言同轨。
- 把成片存成新的项目类型，或把 `renders/` 纳入 zip / 版本历史。
- 在编辑器里做帧级字幕精修（交给字幕工具）。

## 14. 已定与仍开

**随 MVP 已定**：

1. **边界**：解说 / 字幕是后期，不是 motion 的第二条轨；`motion.json` 不加 `captions`。
2. **MVP 的「一件事」**：`timing.json + assemble`。
3. **解说来源**：只接受人录 / 外部 TTS 的文件，工具里不做 TTS。
4. **字幕默认**：烧入 + 侧挂都做（`burn` / `sidecar` 可改）。
5. **后期文件夹**：写到 `--post` 指定的目录，不自动放进项目。
6. **两条音频**：项目音轨放音乐 / 音效，解说在后期；后期只压低成片已有的声音，不重建项目混音。
7. **检查门槛**：cue 重叠、缺文件、无时长是错误；越界、阅读速度、长度、场景漂移是警告；音画与响度由 e2e / ffprobe 量。
8. **速度**：`speed` 不缩放声音；画面改了要重新导出再合成，检查报时长漂移。

**仍开**：

- #574 收窄为已由 #705 覆盖的音频部分并关闭，还是改写成后制需求；#705 合入后 `timing.audio` 的 `volume` 就是正式字段（当前读取时兼容旧的 `gain`）。
- 项目根 `post/` 的便利、`assemble` 的 MCP 工具、motion 技能 / delegate 提示里的一句话。
- SRT 导入（输出已做）、TTS / ASR、`retime`、`remix`、只读后期面板。

## 15. 风险

| 风险 | 缓解 |
|---|---|
| 两次编码的画质损失 | 烧字幕用 `-crf 18`；不烧时 `-c:v copy`；在意的话以后在项目渲染时用 DOM 画字幕 |
| 字体缺失 / CJK 方块 | 后期文件夹带 `fonts/` + `fontsdir`；`font-missing` 警告；默认字体兜底 |
| 画面改了，解说 / 字幕漂移 | `assemble --check` 用 `timing.json` 报 `scene-drift` 和时长变化；重导后重跑 |
| 一条人声 take 的句子边界不准 | 支持 SRT 导入 / ASR（agent 做）；按句录音；`--print-plan` 让人核对 |
| cue 重叠 / 越界 / 太长 | 固定 code + 下标 + 字段；`--check` 非 0 退出；agent 下一轮直接修 |
| 音乐已经混在成片里，又叠解说 | 只叠一条解说，`existingGain` 让音乐退后；不重建音乐，避免两套混音 |
| TTS / ASR 的质量与成本 | 不在工具内做；agent 选外部工具；文稿由人审 |
| 后期文件夹与项目脱节 | `timing.json` 带 `source` 和 `video.duration`；`--check` 报漂移；可选把 `post/` 放回项目 |
| 与 #705 / #574 的范围冲突 | 本说明明确不改 `motion.json`；#705 只做音轨；#574 的 `captions` 字段由维护者决定去留 |

## 16. 参考

- 调研与路线：[motion-video-model.md](./motion-video-model.md) §0（结论）、§1.4（三条结论）、§5.2（声音与字幕的第一阶段）、§9（外部来源）。其中 vibe-motion 的 `auto-motion` 以 SRT 为分镜和时长真源，是「解说驱动」方向的参照；本说明把它列为阶段 4，不混进 MVP。
- 现有音轨：[#705](https://github.com/tingly-dev/tingly-design/pull/705) 与 `.design/motion-audio.md`（未合入）；需求 [#574](https://github.com/tingly-dev/tingly-design/issues/574)、[#702](https://github.com/tingly-dev/tingly-design/issues/702)。
- 渲染：[export.md](./export.md)、`apps/server/src/render.ts`、`packages/export/src/audio.ts`。
- 存储：[project-archive.md](./project-archive.md)、[version-history.md](./version-history.md)。
- 产品判断：[ux-principles.md](./ux-principles.md)；根目录 `CLAUDE.md` 的 AI 优先与人类控制原则。
