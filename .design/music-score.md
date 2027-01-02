# 配乐：Agent 自己写的乐谱，由内置合成器出声

状态：**第 1 期实施中**（2026-12-23）。定位与格式已定，实现按 [#980](https://github.com/tingly-dev/tingly-design/issues/980) 分阶段合入，**默认关闭**（§12）；§1–§3 的比较保留为决策记录；§4 起写现行设计。已实施的与未实施的在 §10 分开列。

相关：这份说明**接着** [motion-music.md](./motion-music.md)（#917）往下写，不重复它。那份回答了「一首现成的曲子怎么进来、许可怎么记、怎么卡点、外部生成 API 和开源模型怎么接」，它的前提是**音乐是一段不透明的音频**。本说明回答它没回答的另一半：**音乐是 Agent 能读能改的源文件**（乐谱），由我们自己的合成器出声。现行音轨契约是 [motion-audio.md](./motion-audio.md)（已实施）；视频化与后期是 [motion-video-model.md](./motion-video-model.md)、[motion-postproduction.md](./motion-postproduction.md)；连续镜头与 `data-beats` 是 [motion-stack.md](./motion-stack.md) §11；新增 kind 的清单是 [project-kinds.md](./project-kinds.md)、[kind-registry.md](./kind-registry.md)。

## 0. 结论先看

| 问题 | 建议 |
|---|---|
| 是新 kind 吗？ | **现在不是。** 做成 motion 的**资源 + 一种新的音轨片段**：乐谱文件 `scores/<id>.score.json`，由 `motion.json.audio[]` 的片段引用。理由 §1。留一个缝：乐谱格式与合成器是纯函数，将来要独立的 `music` kind，只是再加一圈壳 |
| 叫什么？ | 用户看到的叫**配乐 / Soundtrack**（它是给片子配的，附属）；文件格式叫 **score（乐谱）**；`music` 这个名字留给将来的独立 kind，展示名「音乐」。三个词各管一件事，不混用 |
| 怎么生成？ | **主路线：符号化乐谱 + 开源 SoundFont 合成器（SpessaSynth + 裁剪的 MuseScore General，均开源兼容，§4.1.1）**（§3 路线 A）。Agent 写的是一份几十行的 JSON：速度、调、段落、声部、鼓型、和弦，不是逐音符。外部生成模型（motion-music.md 的 MusicGen 卡片）作为**另一个来源**并存，不互相取代 |
| 为什么赢 | 文本源可 diff、可撤销；节拍网格是**精确的**（不用检测）；合成确定性，三条导出路径出同一份声音；只依赖许可兼容的开源件、无费用、离线可用、无 Content ID 风险；人能直接静音某个声部、换音色、改速度 |
| 代价 | 音色是 General MIDI 采样（够做背景，**不是真人演奏或人声**）；Agent 凭空写旋律的水平有限，必须给它高层词汇。这决定它适合做「产品片 / 演示 / 数据片的背景」，不适合做主打歌 |
| 先做什么 | 用户已选直接做 MVP，默认关闭内测（§12）；分期见 §7 |

## 1. 定位：附属轨道，还是新 kind？

### 1.1 仓库里一个 kind 意味着什么

读 `packages/core/src/kinds.ts` 和 [project-kinds.md](./project-kinds.md)：kind 是 `PROJECT_KINDS` 里的一项，它会让 32 张 `Record<ProjectKind, …>` 表（`OUTLINE`、`CHECK`、`CARD`、`STARTER`、`DELEGATE`、`KIND_CLI`、`KIND_NEW`、`LOCATE`、`SHOW_VIEW`、`KIND_SHORTCUTS`、`PREVIEW` …）编译报错，逐一补齐；还有启动页的卡片与预览、New 对话框的问题、模板、skill、命令行 / MCP、zip / Claude Design 包、版本历史、e2e 覆盖矩阵（`e2e/coverage.json`）。`KIND_TRAITS` 里还要回答「有没有页」「能不能装设计系统」。一个 kind 的前提是：**它是一件人会单独打开、单独命名、单独导出的作品**。

### 1.2 配乐的性质

- 它的价值**在于和画面对上**：时长由片子定，转场落在小节线上，强调动作落在拍点上。脱离 motion 的时间轴，它就只是个播放器。
- 它没有自己的视觉面：没有页、没有画板；右栏、图层树、框选、对齐、设计系统、主题、评论，一半以上的跨 kind 功能对它没有意义（要在矩阵里逐行写「有意不做」）。
- 现有音轨（motion-audio.md）已经是 motion 里一条「片段」的模型，导入、试听、两路导出、检查都在；乐谱只需要成为**片段的另一种来源**，音轨以后的一切（淡入淡出、音量、裁剪、`--post`、zip）原样继承。
- 要音乐而没有画面的人（播客片头、游戏 BGM、纯配乐）是**将来**的用户，目前没有需求证据（motion-music.md §8 同样没有 slides / canvas 的需求）。

### 1.3 三个选项

| | A. 新 kind `music` | **B. motion 的附属：乐谱资源 + 片段来源（推荐）** | C. 全部做进 `audio/`，不要乐谱 |
|---|---|---|---|
| 形态 | 一个单独项目：一份乐谱 + 时间轴 + 试听，导出 WAV / MP3 | `scores/*.score.json` 与 `audio/` 并列；片段 `src` 可以指向乐谱；Sound 轨里编辑 | 乐谱只是 Agent 的草稿，渲染成 WAV 就丢 |
| 与画面同步 | 要靠「导入到 motion」那一步，又回到音频文件 | **同一个文件夹，同一条时间轴**，拍点网格直接给 `motion_outline` | 拍点要再检测一遍，已知的信息被丢掉 |
| 实现量 | 32 张表 + 矩阵 + 启动页 + 模板 + skill + e2e：约为 B 的 2–3 倍 | 一个格式、一个合成器、Sound 轨多一类片段 | 最小，但 Agent 没有可改的源 |
| Agent 可改写 | ✓ | ✓ | ✗（只能重新生成整首） |
| 风险 | 做出一个没人单独用的 kind；跨 kind 矩阵多出一整列 | 乐谱只能在 motion 里用（slides / canvas 本来就不配音） | 没有「可编辑」这个差异化 |

**推荐 B。** 不是否定将来的 `music` kind：只要乐谱格式（core，纯）、合成器（export，纯）和「片段怎么引用乐谱」这三层不依赖 motion 的内部，将来升格成 kind 只是加一圈壳（New 对话框、卡片、模板、一个单页编辑器），不用重写。**升格的触发条件**写在 §9 开放问题里。

### 1.4 命名

- **配乐 / Soundtrack**：用户词。它说的是「给一段作品配上的音乐」，天然是附属的，正好是 B。界面里 Sound 轨的「+」菜单项叫「让 Claude Code 配乐…」（预填请求栏，同 motion-music.md §6.1）；轨上的乐谱片段叫「配乐」。
- **乐谱 / score**：文件格式的名字（`*.score.json`，`scores/`，core 里 `score.ts`）。它说明这是**源**而非录音。不叫 `music.json`：太泛，也撞 motion-music.md 里的 `music` 一词（它指「一段音频」）。
- **音乐 / music**：留给将来的独立 kind；展示名「音乐」。
- 一词一义（[ux-principles.md](./ux-principles.md) 第 3 条）：**配乐**是片子的一部分，**乐谱**是它的源文件，**音频**是 `audio/` 里的录音，三者不互相冒充。

## 2. 乐谱格式：Agent 写得出来的最小词汇

Agent 的短板要先承认：大模型能写出调性清楚的和弦进行和鼓型，但逐音符写旋律常常平庸或不合拍。所以格式的设计目标不是「能表达一切」，而是**用最少的字写出一段像样的、结构完整的背景乐**，并留一个逐音符的逃生口。

```jsonc
{
  "v": 1,
  "title": "Launch theme",
  "bpm": 112, "meter": [4, 4], "key": "A minor", "swing": 0,
  "sections": [                       // 段落 = 结构 + 能量，是 Agent 与画面对话的主词汇
    { "name": "intro", "bars": 4, "energy": 0.3 },
    { "name": "build", "bars": 4, "energy": 0.7 },
    { "name": "drop",  "bars": 8, "energy": 1.0 }
  ],
  "parts": [                          // 声部
    { "id": "drums", "inst": "drums.808", "in": ["build", "drop"],
      "pattern": { "kick": "x...x...x...x...", "snare": "....x.......x...", "hat": "x.x.x.x.x.x.x.x." } },
    { "id": "pad",   "inst": "pad.warm", "in": "*",
      "chords": "i VI III VII", "per": "1bar", "voicing": "open" },        // 罗马数字和弦，随 key 转调
    { "id": "bass",  "inst": "bass.sub", "in": ["build", "drop"], "follow": "pad", "rhythm": "x..x..x." },
    { "id": "lead",  "inst": "lead.square", "in": ["drop"],
      "notes": "A4/8 C5/8 E5/4 D5/8 C5/8 A4/4" }                           // 逃生口：note/时值
  ],
  "master": { "volume": 0.8, "fadeOut": 2 }
}
```

要点：

- **段落叫 `name`**，与动效增强提案的节拍表（[motion-enhancement-2026-12.md](./motion-enhancement-2026-12.md) P1：`{bpm, beats, downbeats, sections:[{name, at}]}`，毫秒）同名；乐谱的 `scoreBeatTable` 直接给出这个形状（`sections` 多 `end`、`energy`），所以乐谱不需要 `audio/*.beats.json` 的检测结果，`@beat:N` / `@bar:N` / `@section:name` 对乐谱片段按同一张表解析。
- **段落带 `energy`**：「build 处要起势、drop 在第二场景的揭示」直接是 `sections` 的一行，对应 motion 的场景边界；声部用 `in` 声明在哪些段落出现，简单的「铺陈 → 加鼓 → 爆发」不需要写一个音符。
- **鼓型是字符串网格**（`x` 响、`.` 休止，每格 16 分音符；`X` 重音），大模型写得稳、人也读得懂。
- **和弦用罗马数字**，不用具体音高：换调只改 `key`。`follow` 让低音跟和弦根音。
- **音色是名字**（`pad.warm`、`pluck`、`bass.sub`、`drums.808`…），从 `SCORE_INSTRUMENTS` 这张小表里选，每个对应音色库里的一个 General MIDI 音色或一套鼓（§4.1）；Agent 不写合成参数，人也只换名字。
- **逐音符逃生口**：`notes` 用紧凑的文本（音名 + 时值，借 ABC 的写法，不是 ABC 全集）。
- **可校验**：`checkScore`（core，纯）报告到 `parts[i].字段`：未知音色、网格长度不是 16 的约数、`in` 引用了不存在的段落、总小节数与时长不符等，错误码走 `cli.*` 的 i18n，和 `motionEdit` 同一套风格。
- **导出节拍表**：`scoreGrid(score)` 返回 `{beats, downbeats, sections:[{id,at,end,energy}]}`（秒）；这是**精确的**，所以 motion-music.md §5 里的「节拍检测」对乐谱来说是白送的，而且不会有「低置信度」。

> 字段以 `packages/core/src/score.ts` 为准（`scoreIssues` 报的错码和路径是它的契约）；`seed` 与 `swing` 之外没有随机性，音色库是采样，不再有噪声种子。

## 3. 生成路线比较

固定的评估维度：**Agent 可写性**（文本源、可 diff、能不能用现有写回路径）、**人可控性**（产品定位：AI 干活、人掌控）、**与 motion 同步**、**导出**、**Node / Go 后端**（核心逻辑一份，后端只做 I/O）、**版权 / 许可**、**工作量**。

| | **A. 自有乐谱格式 + 纯 JS 合成器（推荐）** | **B. 现成记谱 / 代码：MIDI、ABC、Strudel、Tone.js** | **C. 参数 + 规则库（配方）** | **D. 外部模型 / API** | **E. 素材库拼接** |
|---|---|---|---|---|---|
| 做法 | §2 的 JSON；core 解析 / 校验 / 展开；export 里一个离线合成器写 PCM | B1 标准 MIDI 文件；B2 ABC 文本；B3 Strudel / Tone.js 这类「用代码写音乐」，浏览器 Web Audio 实时合成 | Agent 只选 情绪 / 速度 / 结构 / 配器，规则库（和弦进行表、律动库、旋律生成器）带种子展开为具体音符 | motion-music.md §6：ElevenLabs / Stable Audio / Lyria / 本地开源模型，产出音频文件 | 一批免版权 loop / stem，Agent 写一份「安排表」（哪段用哪个 loop），按 BPM 拉伸拼接 |
| Agent 可写性 | ✓ 文本、可 diff、改一行就是一次编辑；高层词汇让大模型写得稳 | B1 ✗ 二进制（可经 JSON 中转但没人这么写）；B2 ✓ 文本，大模型熟悉，但多声部 / 鼓 / 段落能量表达差；B3 ✓ 但是**可执行代码** | 最强：一句话 = 几个参数；但生成的细节 Agent 够不着，除非配方展开后落成 A 的乐谱 | ✗ 只能写提示词，结果是黑箱，无法局部改 | △ 安排表可写，素材内容改不了 |
| 人可控性 | ✓ 静音声部、换音色、拖速度、改段落长度、逐音符编辑；每个修改可撤销 | B1 要 DAW；B2 能读但不友好；B3 要会写代码 | △ 滑杆式（情绪、密度），细节不可控 | ✗ 只能「再来一首」和挑候选 | △ 换 loop、改顺序 |
| 与 motion 同步 | ✓✓ 拍点 / 小节 / 段落精确已知；改场景时长就能 `fit` 重算 BPM 或段落长度 | B1 ✓ 有 tempo map；B2 ✓；B3 ✗ 实时不确定，导出要重录 | ✓ 同 A（展开成谱后） | △ 必须检测，会有误差，曲长固定（motion-music.md §5） | △ loop 有固定 BPM，拼接天然对拍，但无法任意时长 |
| 导出 | ✓ 确定性渲染成 WAV；同一份 PCM 进三条路径；另可导出 MIDI 给 DAW | B1 需要 SoundFont 合成；B2 需转 MIDI；B3 要离线渲染（headless 浏览器录音） | 同 A | ✓ 已是音频文件 | ✓ 已是音频文件 |
| Node / Go | **渲染是纯函数**，Node、浏览器、Goja 三处同一份；Go 只存文件（不渲染，`export:false` 不变），无新依赖 | 需要 MIDI 库 + SoundFont；B3 需要运行任意 JS（沙箱问题大） | 同 A | 密钥、轮询、下载在服务端；Go 不宣称 `music` 能力时无此功能 | 素材库随包分发的体积与许可（bundle 会发到 npm） |
| 版权 / 许可 | ✓ 作品是 Agent 与用户的原创，无采样，无 Content ID 风险；依赖库自己选 MIT / Apache。AI 生成内容的版权归属依法域而不同，**不属于我们的判断**，在 `.sources.json` 里记 `origin: score` 即可 | 库许可需逐个看：**Strudel 是 AGPL-3.0，不能进随 npm 分发的包**（未逐字核对许可文本，实施前必须核）；Tone.js MIT；abcjs MIT；SoundFont 要选 CC0 / MIT 的 | 同 A；规则库本身是我们写的，无外部权利 | 逐家条款不同，见 motion-music.md §6.2–6.3；有水印、档位、组织规模限制 | 每个素材都要核许可，CC-BY 要署名，NC 不能商用；「免版权」常常名不副实 |
| 音质 | 合成器水平：芯片 / 电子 / 氛围垫音够用；写实钢琴、弦乐、人声不行 | B1 用好的 SoundFont 可比 A 写实，代价是体积（数 MB 到数十 MB） | 同 A | **最好**，有人声与真实乐器感 | 好（真实录音），但风格被素材限定 |
| 工作量（熟悉仓库的一人，估算） | 格式 + 校验 + 展开 ≈ 1.5 周；合成器 + 8–10 个音色 ≈ 2 周；Sound 轨接入 + 导出 ≈ 1 周；面板 ≈ 1 周 | B2 单独做约 1 周（解析用 abcjs，音色仍要合成器）；B3 不建议 | 在 A 之上再 1–2 周（规则库的质量是无底洞） | 1.5–2 周（motion-music.md 阶段 3，已有评估） | 2 周 + 持续的素材运营 |

### 3.1 读法

- **A 是主路线。** 它是唯一同时满足「Agent 能改源」「人能直接动」「节拍精确」「三条导出一致」「无外部依赖和费用」的。它的软肋是音色，可以由 D 补（见 §3.2）。
- **B 不单独做，只借两样**：MIDI 作为**导入 / 导出格式**（乐谱 ↔ MIDI，给想去 DAW 精修的人；是「人掌控」的出口），ABC 的音名 / 时值写法作为 `notes` 的紧凑语法。把 B3（代码即音乐）排除：可执行代码违背「Agent 写的是数据」，实时输出不确定，Strudel 又是 AGPL。
- **C 是 A 的前端，不是平行方案。** 配方展开出的结果必须**落成乐谱**，成为唯一的源（否则「源」有两份）。适合作为第二阶段：一个 `compose` 工具把「情绪 + 结构 + 时长」展开成乐谱草稿，Agent 与人再改。
- **D 与 A 互补、不冲突**：D 产出的是 `audio/` 里的一段录音，走 motion-music.md 的来源记录和节拍检测；A 产出的是 `scores/` 里的源。同一个 Sound 轨可以同时放两种片段。D 解决「要人声 / 真实乐器」，A 解决「要可改、要卡点、要免费离线」。
- **E 暂不做**：许可核查与素材运营是持续成本，且 bundle 会发到 npm（`scripts/bundle.mjs` 只拷它点名的东西，体积与许可都进包）。但**采样音色**（A 的 `inst` 可以是一小包 CC0 采样）是它温和的入口，放在 §7 后期。

### 3.2 混合：质量的出路

合成器音色的天花板是 A 最大的风险。缓解办法按代价递增：① 把预设音色做好（FM 电钢、颗粒垫音、拨弦），风格上选「电子 / 极简 / 氛围」这类合成器本来擅长的；② 加一小包 CC0 采样（钢琴单音、弦乐长音）作为 `sampler` 音色，体积严控；③ 乐谱作为**参考轨**，在有 D 的情况下让模型按它的速度与结构生成一版「演奏稿」（有的服务支持音频 / MIDI 条件输入，需核实）。只有 ①② 在本说明范围内。

## 4. 合成与渲染：放哪里，怎么保证三处一致

### 4.1 合成器：用开源引擎，不自研 DSP

最初的设想是自己写一个纯 JS 合成器（振荡器 + 包络 + 滤波器）。**改为复用 [SpessaSynth](https://github.com/spessasus/spessasynth_core)（`spessasynth_core`，Apache-2.0）**：纯 JavaScript 的 SoundFont 合成器，**不依赖 Web Audio**，Node 与浏览器同一份代码，支持离线渲染到 `Float32Array`。理由：真实乐器采样的音色比手写合成器好得多（直接缓解 §0 说的"音色天花板"），省掉一个要长期维护的 DSP 模块，同时仍然满足"一份实现、三处一致"。

- 乐谱 → 事件仍是我们自己的纯逻辑（core 的 `expandScore`，没有开源等价物：段落、能量、罗马数字和弦、鼓网格是本产品的格式）；事件已经是 MIDI 音符（音高、力度、起止），渲染器把它们喂给 SpessaSynth（`programChange` / `controllerChange` / `noteOn` / `noteOff`，每 128 采样一块），**不经过 MIDI 文件**。
- **每次渲染用一个新的合成器实例**：用旧实例连渲两次，混响与声音的残余状态会让第二次不同；新实例两次渲染逐字节一致（`packages/export/test/score.test.ts` 检查）。同一引擎（V8）下跨进程相同；跨引擎的最后一位浮点可能不同，量化到 16 位后极少显现，**不承诺跨引擎逐字节**。
- **音色库**：[MuseScore General](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/)（MIT）裁成只含 `SCORE_INSTRUMENTS` 用到的 14 个预设（11 个 GM 音色 + 3 套鼓），`score-bank.sf3`（现在是独立包 `packages/score-bank`，见 §4 的“包体积”），4.25 MB（原件 38 MB）；由 `scripts/build-score-bank.mjs` 从原件按固定 SHA-256 重新生成（输出逐字节可复现）。许可原文在 `packages/score-bank/LICENSE.md`。
- 乐谱的 `synth` 字段锁引擎与音色库版本（现在只有 1）；升级是新版本号，老乐谱继续用老版本渲染（§9 第 6 条的"默认锁版本"），旧版本的库留在包里直到决定淘汰。
- 位置：`packages/export/src/score.ts`（只经子路径 `@dc/export/score` 引入，**不进 `@dc/export` 的主入口**，免得所有导出路径都背上这个依赖），音色库作为静态文件交给宿主取（编辑器随自己的静态资源提供，服务端从磁盘读），渲染函数收字节，不碰网络和文件系统。

### 4.1.1 开源选型与许可核对（2026-12-23）

| 候选 | 许可（证据） | 结论 |
|---|---|---|
| **SpessaSynth `spessasynth_core` 4.4.16** | Apache-2.0（[LICENSE](https://github.com/spessasus/spessasynth_core/blob/master/LICENSE)，npm `license` 字段）；依赖 `fflate`（MIT）、`stb-vorbis`（Apache-2.0，解 SF3 的 Vorbis） | **采用**：合成与（以后的）MIDI 读写；包 1.7 MB（压缩前），只在渲染时懒加载 |
| **MuseScore General SoundFont**（裁剪） | MIT，原文见 [MuseScore_General_License.md](https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General_License.md)：FluidR3（Frank Wen，MIT）+ 单声道转换（M. Cowgill）+ S. C. Collins 的改编，另有少数声明版权的乐器；**须保留版权声明**（已随文件放在 assets 里） | **采用**。它的样本来源表（`MuseScore_General_Sample_Sources.csv`）里有少量非 FluidR3 的乐器；我们的 14 个预设里的来源没有逐个核对，是**待核事项**（§11） |
| GeneralUser GS（S. C. Collins） | 自有许可（[LICENSE](https://github.com/mrbumpy409/GeneralUser-GS/blob/main/documentation/LICENSE.txt)）：可自由用于音乐制作与软件，可改包装，但**样本来源作者自己说无法 100% 确认**，商用软件会有顾虑 | **不用**（许可更模糊，且 32 MB） |
| Tone.js | MIT（npm） | **不用**：依赖 Web Audio；Node 没有 `OfflineAudioContext`，服务端渲染就得再起一次 Chrome，且各引擎的合成结果不同，违背"三处一致" |
| abcjs | MIT | **不用于合成**：它是 ABC 记谱的解析与排版；我们的格式高于 ABC（段落、能量、和弦）。以后若要**导入 ABC**，可作为导入器 |
| @tonejs/midi、midi-writer-js | MIT | **不引入**：SpessaSynth 自带 MIDI 读写（`BasicMIDI`、`MIDIBuilder`），以后的 MIDI 导出 / 导入用它，不多一个依赖 |
| webaudio-tinysynth | Apache-2.0 | 不用：依赖 Web Audio |
| node-web-audio-api | BSD-3-Clause | 不用：原生二进制，包体积 47 MB |
| Strudel | AGPL-3.0 | **排除**：不能随 npm 包分发 |
| FluidSynth / js-synthesizer | LGPL-2.1 | **排除**（动态库与 wasm 的链接义务不适合我们的分发方式） |
| TimGM6mb、Arachno 等 | GPL / 非商用 | **排除** |

**包体积**：音色库（现 8.03 MB 主库 + 1.41 MB 钢琴包）放在私有 workspace 包 `packages/score-bank`，发布的主包默认不带，`pnpm bundle --with-score-bank` 才打进 `assets/`。服务端按 `tools.scoreBank`、打包自带的 `assets/`、源码树的顺序找；都找不到时，编辑器、导出和命令行都说明音色库从哪里来（[optional-features.md](./optional-features.md)）。`spessasynth_core` 约 1.7 MB 源码（服务端打包进 `server.mjs` / `cli.mjs`；浏览器端是懒加载的独立块，打开配乐才下载）。**默认关闭时对编辑器首屏没有影响**（懒加载，且入口不引用）。

### 4.2 片段怎么引用乐谱，渲染结果放哪

`audio[]` 的片段 `src` 可以是 `audio/x.mp3`，也可以是 `scores/x.score.json`（`isAudioPath` 旁加 `isScorePath`）。其余字段（`start`、`volume`、`fadeIn`、`fadeOut`、`muted`、`duration`、`offset`）含义不变。

乐谱是**源**，渲染出的 WAV 是**派生物**（和 `renders/` 同类：可重算、不进 zip、不进 git）：

- 缓存键 = 乐谱内容哈希 + 合成器版本 + 采样率；放 `scores/.cache/<hash>.wav`（点目录，文件面板不列）。
- 预览：编辑器渲染（Worker）→ 放进现有的 `audioPreview.ts` 播放。
- 浏览器导出：`mixAudio` 的 `AudioClip.data` 填该 WAV 字节，现有混音不改。
- 服务端导出：`render.ts` 在开 ffmpeg 之前，先把每个乐谱片段渲染成缓存 WAV（Node 里调同一个合成器），之后和导入的 `audio/` 文件无差别。这是 Node 后端唯一的新增 I/O。
- **合成器版本进缓存键**，所以升级音色会让旧片子的声音变化——这是个已知取舍：要么每个项目锁一个 `synth` 版本字段（可重复，但旧音色永远留在包里），要么接受「升级即变」。§9 问用户。

### 4.3 人要「冻结」成音频

菜单项「把配乐存为音频」（WAV / MP3）写进 `audio/`，来源记 `origin: score` 并带乐谱的内容哈希（motion-music.md §4 的 `.sources.json`）；片段改指向该文件。适合要把声音交给别人、或锁死不再变的场景。另有「导出 MIDI」给 DAW。

## 5. 与 motion 时间轴同步

乐谱对 motion 的价值全在这一节。

1. **拍点网格直接可用**：`scoreGrid` 给秒级的拍、小节、段落边界，扣掉片段 `start` / `offset` 就是成片时间；`motion_outline` 的「声音」段（motion-music.md §5.2）直接读它，不需要节拍检测库，也没有「低置信度」。
2. **两个方向的对齐**：
   - **画面服从音乐**：Agent 用现有 `setSceneDuration` / `retime` / `setBeats`，把转场落在小节线上（motion-music.md §5.2 的做法，数据来源换成乐谱）。
   - **音乐服从画面**（乐谱独有）：片子已定，乐谱 `fit` 到它。`score_edit` 的 `fitTo { seconds }` 在两种策略里选：**调 BPM**（整体拉伸，限制在 ±12% 内以免走样），或**调段落小节数**（保持 BPM，让 `drop` 从第 8 小节挪到第二场景的揭示处）。后者保留音乐感，是默认策略；前者是兜底。画面场景边界与 `sections` 的对应由 Agent 写进乐谱的 `sections[].at`（可选，缺省顺序累加）。
   - **今天的做法（`score fit`）**：段落是整数小节，所以转场只能落在小节线上；凭感觉选 BPM（120 → 每小节 2 s）时，15 s 的转折只能落在 14 s 或 16 s，这就是第一版 one-sentence 配乐「title 段晚了 1 s」的原因，不是合成器的问题。`tingly-design score fit <p> --at 6s,12.5s,15s [--bpm 80-110]` 在 BPM、拍号（4/4、3/4、6/4）与片段 `start` 上搜索，让这几个转折离小节线最近，打印候选（bpm、meter、`start`、每段小节数与残差毫秒）；Agent 抄用其中一个，并把 `start` 写到音轨片段上。纯函数是 core 的 `fitScoreGrid`（`scoreFit.ts`）。它不改乐谱，所以与上面 `fitTo` 的「调段落小节数」不冲突：`fitTo` 以后可以直接调用它。
3. **`speed ≠ 1`**：motion-audio.md 约定声音不随 `speed` 变速；对乐谱同样适用，卡点在 `speed` 定好之后做，检查器已有提示。
4. **段落驱动画面**：反过来 `sections[].energy` 给 Agent 一个客观信号——「高潮在这儿，最强的动作放这儿」。这是外部音频要靠信号分析才能得到的信息。
5. **不新增 motion 的编辑原语**（先让 Agent 用现有的）；`snapToBeats` 仍按 motion-music.md 的结论等 eval 再定。

## 6. 编辑器形态：最小的查看 / 编辑界面

**一个实现，参数控制可编辑**（项目既定原则：Viewer 与 Editor 同一份组件，`readOnly` 控制）：

| 位置 | 内容 | 谁用 |
|---|---|---|
| **Sound 轨上的乐谱片段** | 与导入片段同一个 `SoundLane` 条目：拖动 / 裁剪 / 音量 / 静音 / 淡入淡出 / 试听；条上显示段落分块（按 `energy` 的深浅），小节线与拍点刻度；多一个小标记「配乐」 | 人，微调位置 |
| **检查器的「配乐」面板**（选中乐谱片段时，Sound 轨与右栏共用同一组件） | ① 摘要行：BPM、调、总小节、时长；② **BPM 与调**：两个输入框 + 「适配到画面」按钮（`fitTo`）；③ **段落**：一条小时间轴，能量柱可拖，段落边缘可拖改小节数；④ **声部**：每行 = 名字、音色下拉、静音 / 独奏小按钮、电平；⑤ 播放按钮（试听整段 / 当前段）；⑥ 菜单：存为音频、导出 MIDI、在代码里看 | 人，掌控 |
| **「在代码里看」** | 只读（或可改）的 JSON 视图，复用现有 Code 面板 | Agent / 熟手 |
| **没有的**：逐音符钢琴卷帘 | MVP 不做；`notes` 逃生口让 Agent 或人改文本 | — |

- 全部编辑落成对 `.score.json` 的最小补丁，走同一条写回引擎，一次一个撤销（[architecture.md](../docs/en/architecture.md) 的统一写入路径），Agent、终端、其他窗口的改动照常被指针 / journal 看见。
- 请求栏一句话即可：「给这个片子配一段 112 BPM 的极简电子乐，第二场景揭示时起势」，Agent 写乐谱、放进 Sound 轨、回复里说明速度与结构，人听、改、撤销。符合 [composer.md](./composer.md) 和产品定位：AI 干活，人掌控。
- 文案进 `packages/i18n`（中英同时），图标用 `@tabler/icons-react`（音符 / 波形），新 UI 在 `projects/tingly-design-ui-canvas` 的 motion 板上先画（[self-design.md](./self-design.md)）。
- Agent 工具：**先让 Agent 直接写 `.score.json`**，不新增命令（和 motion-audio 的「改一处 = 一次编辑」一致）；再加 `tingly-design score outline|check|render <p> <score>` 和 MCP `score_outline`（节拍网格 + 段落）、`score_check`，写入走 `commands.ts` 一条数据、不为 Node 与 Go 各写一遍。`score_edit`（`fitTo`、`setBpm`、`setPartInst`、`setSection`）等 eval 显示需要时再做。

## 7. 推荐路线与分期

| 阶段 | 内容 | 估算 | 验收 |
|---|---|---|---|
| **0. Spike（一周，丢弃式）** | 在 scratch 目录里写 core 的 `score.ts` 展开 + 一个最简合成器（3 个音色 + 鼓），让真的 Claude Code 为 `tingly-design-one-sentence`（21 s 的连续镜头）写一份乐谱，听。**验证三件事**：Agent 写得出能听的谱吗？合成器的音色可接受吗？渲染速度够不够做试听？不过关就收缩范围（只保留鼓 + 垫音）或回到 D | 1 周 | 用户亲耳听，决定要不要继续 |
| **1. MVP：Agent 写、人听、能导出** | core：`score.ts`（格式、校验、展开、`scoreGrid`）；export：合成器（8–10 个预设音色 + 电子鼓）；片段 `src` 接受 `scores/*.score.json`；缓存渲染；预览、浏览器导出、服务端 ffmpeg 三路接入；`check` 规则（`score-*` 码）；motion skill 里教 Agent 写乐谱和放片段；`.sources.json` 的 `origin: score`；Sound 轨条上画段落与拍点；e2e：`e2e/motion_score.py`（乐谱 → 两路导出的 WAV 逐字节一致、`fitTo`）；Go：接受 `scores/` 路径，不渲染 | 3–4 周 | 请求一句话得到有声成片；三条路径声音一致 |
| **2. 对齐与面板** | `motion_outline` 的声音段读 `scoreGrid`；`fitTo`；检查器「配乐」面板（BPM / 调 / 段落 / 声部）；`score outline|check|render` 命令与 MCP；吸附到拍点；eval 一个「卡点配乐」任务 | 2 周 | Agent 能一次完成「配乐并卡点」；人只调声部与段落 |
| **3. 词汇与互操作** | 配方 `compose`（情绪 + 结构 → 乐谱草稿，种子可重复）；MIDI 导出 / 导入；一小包 CC0 采样音色；变奏（换种子）与「再来一版」的候选 | 2–3 周 | 同一请求给 3 个风格不同的候选 |
| **4. 以后（要有真实需求）** | 与 D 并存（motion-music.md 阶段 3）；独立 `music` kind；slides / canvas 的声音；闪避（旁白下压低，依赖 `role`，见 motion-music.md §7）；钢琴卷帘 | — | — |

### Node / Go 的影响（汇总）

- **core**：新增 `score.ts`（纯）；`motionAudio.ts` 的片段校验接受乐谱路径；`project.ts` 的 `checkProject` 报 `score-*`。Go 经 Goja 跑同一份校验，**不新增 Go 代码**，只在路径白名单 / MIME 表里接受 `scores/`（`go/asset_paths.go`）。
- **export**：新增合成器；`audio.ts` 的计划不变。
- **Node 服务端**：`render.ts` 渲染前先物化乐谱缓存（调同一个合成器）；`routes/` 不需要新的路由（乐谱是项目文件，走既有读写）。**没有新的后端分叉**，所以也不需要 `backendCapabilities` 新开关；渲染发生在客户端或 Node 导出里。
- **Go**：`export: false` 不变，不渲染。编辑器在浏览器里渲染，但音色库要由后端的 `GET /api/score-bank` 提供：Go 模块不带音色库，宿主给了 `Options.ScoreBank` 才有这条路由。所以 Go 宿主（Tingly Box）要给出音色库，配乐才放得出声；不给时 health 不提 `addons`，乐谱片段显示为缺失的声音。

## 8. 版权与许可

- 乐谱 + 合成器是我们自己的、无采样的原创渲染，**没有曲库授权、Content ID、水印问题**，也没有每次生成的费用和限速。
- 我们不为 AI 生成内容的版权归属下判断（各法域不同）；`.sources.json` 记 `origin: score`、乐谱哈希和生成时的请求，供人自己留证。`check` 不为 `origin: score` 报许可警告。
- 依赖：不用 AGPL / GPL / NC 的库；采样音色（阶段 3）只收 CC0 / MIT 等能随 Apache-2.0 产品再分发的，逐个记来源；SoundFont 同理。
- 风格上避免「模仿某首歌」的提示：skill 里写一条（让 Agent 不照着某首名曲的旋律写）。这是一条行为准则，不是技术保证。

## 9. 已定与仍开放

用户已定：**定位**（附属 motion，乐谱格式独立）、**直接做 MVP（不做 spike）**、**用开源兼容方案**、**默认关闭，先内测**（§12）。其余按本说明的推荐默认推进，**都可以调**：

| 问题 | 现在的取法 |
|---|---|
| 合成器放哪 | `packages/export`，经子路径引入；Go 不渲染，只在路径白名单接受 `scores/` |
| 升级后老片子的声音 | 乐谱的 `synth` 字段锁版本；升级给新版本号 |
| 音色边界 | 14 个 GM 音色 / 鼓（电子、极简、氛围、基础乐队）；写实弦乐、人声不做 |
| 与外部生成（motion-music.md 阶段 3） | 并存，生成仍暂缓 |
| slides / canvas 的声音 | 暂不做 |
| 升格为 `music` kind 的触发 | 出现不带画面、只要一首曲子的使用场景，且乐谱在 motion 里已跑通 |

## 10. 实施状态与未验证

实施：见 #980 的阶段清单（格式与校验、渲染器与音色库、motion 引用与导出、Sound 轨与试听、skill 与示例）；本说明只写设计，不写进度。

未验证：
- Agent 写乐谱的水平（尤其旋律）要靠真实示例看（#980 阶段 5 会用 `tingly-design-one-sentence` 试）。
- 音色库里 14 个预设的样本来源没有逐个核对（MuseScore General 的来源表里有非 FluidR3 的乐器），商用分发前要核。
- 跨引擎（Node / Chrome / Safari）渲染的最后一位浮点是否一致没有测，只测了同一引擎下两次渲染逐字节一致。
- 渲染速度：24 秒、四声部在 Node 里约 0.6 s（一次实测），浏览器没测。

## 11. 图

没有单独画布：本说明的比较表和 §4 的数据流足够。实施时按 [self-design.md](./self-design.md) 在 `projects/tingly-design-ui-canvas` 的 motion 板上画「Sound 轨的乐谱片段」和「配乐面板」。

## 12. 默认关闭的功能开关（内测）

配乐在内测期**默认不展示、不起用**；开关打开后才完整可用。

- 开关：配置文件（`DC_CONFIG`）里的 `experimental.score: true`；环境变量 `DC_EXPERIMENTAL=score` 同效（可逗号分隔多个）。编辑器另有 URL 参数 `?score=1`（写入浏览器本地，`?score=0` 关掉），给连着没有这个配置的后端（例如嵌入 Tingly Box 的 Go 后端）的人内测；URL 参数只管界面、预览与浏览器导出，服务端的精确渲染看配置。
- 关闭时：编辑器不画乐谱片段、配乐面板和试听入口；`audioIssues` 把 `scores/…` 的 `src` 仍当作不合法的音频路径（原有的普通音频行为不变）；服务端渲染与浏览器导出不混入乐谱；委托给 Claude Code 的提示和 skill 不提配乐（说明放在 `.claude/skills/motion/reference/score.md`，只在开关打开时由提示指给 Agent，SKILL.md 本身不链接它）；命令行 `score` 命令拒绝并说明如何打开。
- 打开：见上；`pnpm e2e motion_score` 同时跑开与关两种状态。

## 13. 音色扩充与段内表现（synth 1 内的增量）

状态：**已实施**（默认关闭的开关不变）。

**原则：同一 synth 版本内只加不改。** 新增的乐器名、鼓声部、`ramp` / `sweep` / `duck` / `cue` 都是可选字段；没用它们的乐谱展开结果逐位不变（展开里没有 `controls` 键，缓存键也不变），渲染结果与旧音色库逐字节一致（`apps/server/test/score.test.ts` 固定了旧库下的哈希，另有四份试点谱的新旧库对比）。所以**不升 `synth` 版本**；只有要改变一个已有预设的声音，才是 synth 2。

**音色库**（`score-bank.sf3`，还是 MuseScore General 的裁剪）：14 → 42 个预设，4.25 MB → 8.03 MB（+3.78 MB，浏览器仍只在打开配乐时懒加载）。其中弦乐一组（49/48/44 共用样本）约 1.26 MB、合唱 aahs 约 1.09 MB 是大头；铜管组 Brass Section、倍大提琴、长笛、木琴因体积舍去；钢琴（原版约 15 MB）不放进主库，见 §14 的独立钢琴包。新增：弦乐（`strings.ens/fast/trem/cello`）、竖琴、铜管（`brass.horn/trumpet/trombone/synth`）、合唱（`choir.aahs/oohs`、`voice.synth`）、定音鼓/太鼓/管弦乐重击（`timpani/taiko/hit.orch`）、钟琴/颤音琴/马林巴/钢片琴/八音盒/卡林巴/木鱼/合成鼓、`pad.soundtrack`、FX 小组（`fx.reverse` 反向镲、`fx.sea` 噪声浪、`fx.breath`）、管弦乐鼓组 `drums.orchestra`。鼓声部增加 shaker、tamb、cowbell、crash、ride、tri、wood/woodlo、claves、conga、bongo、cabasa、maracas（四套鼓组本来就都有这些键）。

**许可**：全部来自同一份 MuseScore General（MIT，原文与版权声明在 `packages/score-bank/LICENSE.md`），没有引入新来源或 CC0 采样。该库来源表（`MuseScore_General_Sample_Sources.csv`）里"未标注者均为 FluidR3Mono（MIT）"；新增预设里是否有来源表另行标注的样本，**仍未逐个核对**（§10 待核事项不变，范围变大）。

**格式**：`ramp`（段或声部：`"up"`/`"down"`/`[from,to]`）、`sweep`（声部：滤波开合）、`duck`（声部：随底鼓压低）、`cue`（`notes` 声部：只在段首或恰好在段尾结束）。实现：核心 `expandScore` 把它们展开成 `controls`（每 16 分音符一步、只在取值变化时写，CC11 表情与 CC74 亮度），渲染器按块转给合成器；鼓是共用通道，所以鼓的 `ramp` 乘进力度，`sweep` / `duck` 对鼓给警告。**未做**：超级锯齿（detune 叠层）、可调共振、旁链到非底鼓、逐音符编辑。

**配方**：`.claude/skills/motion/reference/score-recipes/` 四份完整乐谱（cinematic-rise、lofi、corporate-uplift、playful-pizz），测试保证它们无错误且能出声。**与动效节拍接口**：`scoreBeatTable` 的 `{bpm, beats, downbeats, sections}`（毫秒）就是动效侧 `audio/*.beats.json` 的形状，不另起字段。

## 14. 原声钢琴与钢琴谱（synth 1 内的增量）

状态：**已实施**（开关不变；同一 synth 版本内只加不改）。

**问题**：钢琴是配乐里绕不开的音色（抒情、极简、片尾），而 MuseScore General 的钢琴约 15 MB（两套力度的立体声样本，每个样本循环到 9–12 秒），放进主库会让每个人的首次试听都多下载一倍。

**方案（选了 a）**：把钢琴做成**独立的可选音色包** `score-piano.sf3`（1.41 MB，和主库同在 `packages/score-bank`），由同一份 MuseScore General（MIT，许可原文不变）裁剪而来，脚本 `scripts/build-score-piano.mjs`（固定原文件的 SHA-256，需要带 libvorbis 的 ffmpeg）：

- 只留中力度（mf）一套样本，丢掉 ff 一套；力度和亮度由 SoundFont 默认的力度调制给出，所以软与硬仍然不同（单测：硬触键响度 ≥ 1.5 倍）。
- 只留左声道（单声道）；每个键区一个样本（41 个），不再合并相邻键区（合并两区是 0.55 MB，但音高移位过大）。
- 每个样本按音区截断（低音 6 s、中音 5 s、高音 3.2 s、最高 2 s），末尾淡出 0.5 s，**去掉循环**：钢琴本来就是衰减音，没有 sustain 段；延音靠踏板（见下）。
- 重新编码为 Ogg Vorbis（q3）；整体抬高 3 dB 衰减，使峰值与库里其他预设同量级（标定数值：钢琴 ≈ 0.10，keys.ep ≈ 0.10，pad ≈ 0.09）。

没选的路线：(a′) 合并相邻键区到 0.55 MB（低音还好，中高音移位过大）；(b) 其他轻量钢琴 SF2：CC0 / CC-BY 的小钢琴不少，但每一个都要单独核对采样来源和署名，且音色风格与库里其余乐器不统一，而 MuseScore General 的许可已经核过；只要这个包的体积可接受就没有理由引入第二个来源。

**加载**：`ScoreRenderInput` 里只要有音色 program 0 的非鼓声部（`scorePacksOf`），宿主才取包：服务端渲染读音色库文件夹里的 `score-piano.sf3`，编辑器取 `GET /api/score-bank?pack=piano`（与主库一样只在配乐开关打开时提供，`?pack=` 只认 `piano`），浏览器导出走同一条。主库里没有 program 0，所以旧乐谱的渲染逐字节不变（单测）。缺包时渲染报错而不是静默出无声。打包：和主库同在独立包里；`--with-score-bank` 时 `scripts/bundle.mjs` 把它和许可文件一起带上。

**格式增量**（都是可选字段；没用它们的乐谱展开结果不变）：
- 乐器 `piano`。
- `notes` 行：`[C4 E4 G4]/2` 和弦、`@72` 力度（1–127，沿用到下一个 `@`）、`|` 小节线（只给人看）。
- `pedal`（声部 `"1bar"`/`"2beat"`/`"0:3.9 4:7.9"` 拍区间/`true`，乐谱顶层 `pedal` 为共享行）→ 展开成 CC64 控制事件（`ScoreControl.cc` 加 64）；每个 `1bar` 周期的松踏板在下一次踩下前 0.06 拍，让旧音收掉。

**试奏与发现的缺口**：用 Mutopia 的巴赫《C 大调前奏曲》BWV 846（排版者 Tobias Erbsland 声明公有领域；作品本身公有领域）经 `scripts/midi-to-score.mjs` 转成乐谱。MIDI 导入是一个脚本，不是命令：纯数据转换、没有新依赖（自带一个 40 行的 SMF 读取器）。转换器把每个声部放进一个 `notes` 部（贪心分配，同刻同长的音成和弦）、把力度写成 `@`、把踏板（若 MIDI 有 CC64，否则 `--pedal 1bar`）写成 `pedal`。试奏暴露的缺口：一行只能单音，所以多声部要拆成多个部；没有踏板和力度就弹不像钢琴；没有逐音符力度，所以乐句强弱靠段落的 `energy` / `ramp`（试奏里是 6 段）。**没做**：变速（rit.、rubato：一个乐谱只有一个 `bpm`）、三连音、装饰音、半踏板、连音线（过长或不规则的时值被缩短到可写的最长时值，踏板和自然衰减补上）。

**未验证**：音质只用频谱与响度分析核对过（谐波结构、衰减、力度越大越亮、段落的强弱起伏），**没有真人听感评测**；音符是否被缩短得太多没有逐谱对照。
