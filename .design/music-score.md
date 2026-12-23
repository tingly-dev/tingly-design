# 配乐：Agent 自己写的乐谱，由内置合成器出声

状态：**研究 + 讨论稿**（2026-12-23，基线 `origin/main@88984e76`）。只调研和提方案，不改产品代码、不写原型。需求：[#980](https://github.com/tingly-dev/tingly-design/issues/980)。

相关：这份说明**接着** [motion-music.md](./motion-music.md)（#917）往下写，不重复它。那份回答了「一首现成的曲子怎么进来、许可怎么记、怎么卡点、外部生成 API 和开源模型怎么接」，它的前提是**音乐是一段不透明的音频**。本说明回答它没回答的另一半：**音乐是 Agent 能读能改的源文件**（乐谱），由我们自己的合成器出声。现行音轨契约是 [motion-audio.md](./motion-audio.md)（已实施）；视频化与后期是 [motion-video-model.md](./motion-video-model.md)、[motion-postproduction.md](./motion-postproduction.md)；连续镜头与 `data-beats` 是 [motion-stack.md](./motion-stack.md) §11；新增 kind 的清单是 [project-kinds.md](./project-kinds.md)、[kind-registry.md](./kind-registry.md)。

## 0. 结论先看

| 问题 | 建议 |
|---|---|
| 是新 kind 吗？ | **现在不是。** 做成 motion 的**资源 + 一种新的音轨片段**：乐谱文件 `scores/<id>.score.json`，由 `motion.json.audio[]` 的片段引用。理由 §1。留一个缝：乐谱格式与合成器是纯函数，将来要独立的 `music` kind，只是再加一圈壳 |
| 叫什么？ | 用户看到的叫**配乐 / Soundtrack**（它是给片子配的，附属）；文件格式叫 **score（乐谱）**；`music` 这个名字留给将来的独立 kind，展示名「音乐」。三个词各管一件事，不混用 |
| 怎么生成？ | **主路线：符号化乐谱 + 纯 JS 合成器**（§3 路线 A）。Agent 写的是一份几十行的 JSON：速度、调、段落、声部、鼓型、和弦，不是逐音符。外部生成模型（motion-music.md 的 MusicGen 卡片）作为**另一个来源**并存，不互相取代 |
| 为什么赢 | 文本源可 diff、可撤销；节拍网格是**精确的**（不用检测）；合成确定性，三条导出路径出同一份声音；无外部依赖、无费用、离线可用、无 Content ID 风险；人能直接静音某个声部、换音色、改速度 |
| 代价 | 音色是合成器的音色（芯片 / 合成垫音 / 电子鼓 / 钢琴音色勉强），**不是真人演奏或人声**；Agent 凭空写旋律的水平有限，必须给它高层词汇。这决定它适合做「产品片 / 演示 / 数据片的背景」，不适合做主打歌 |
| 先做什么 | 一周的 spike 验证「Agent 写得出能听的谱」，再做 MVP（§7），约 4–5 周 |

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
    { "id": "intro", "bars": 4, "energy": 0.3 },
    { "id": "build", "bars": 4, "energy": 0.7 },
    { "id": "drop",  "bars": 8, "energy": 1.0 }
  ],
  "parts": [                          // 声部
    { "id": "drums", "inst": "drums.808", "in": ["build", "drop"],
      "pattern": { "kick": "x...x...x...x...", "snare": "....x.......x...", "hat": "x.x.x.x.x.x.x.x." } },
    { "id": "pad",   "inst": "pad.warm", "in": "*",
      "chords": "i VI III VII", "per": "1bar", "voicing": "open" },        // 罗马数字和弦，随 key 转调
    { "id": "bass",  "inst": "bass.sub", "in": ["build", "drop"], "follow": "pad", "rhythm": "x..x..x." },
    { "id": "lead",  "inst": "pluck",    "in": ["drop"],
      "notes": "A4/8 C5/8 E5/4 D5/8 C5/8 A4/4" }                           // 逃生口：note/时值
  ],
  "master": { "volume": 0.8, "fadeOut": 2 }
}
```

要点：

- **段落带 `energy`**：「build 处要起势、drop 在第二场景的揭示」直接是 `sections` 的一行，对应 motion 的场景边界；声部用 `in` 声明在哪些段落出现，简单的「铺陈 → 加鼓 → 爆发」不需要写一个音符。
- **鼓型是字符串网格**（`x` 响、`.` 休止，每格 16 分音符；`X` 重音），大模型写得稳、人也读得懂。
- **和弦用罗马数字**，不用具体音高：换调只改 `key`。`follow` 让低音跟和弦根音。
- **音色是名字**（`pad.warm`、`pluck`、`bass.sub`、`drums.808`），从一个小而固定的预设表里选（§4.1）；Agent 不写合成参数，人也只换名字。
- **逐音符逃生口**：`notes` 用紧凑的文本（音名 + 时值，借 ABC 的写法，不是 ABC 全集）。
- **可校验**：`checkScore`（core，纯）报告到 `parts[i].字段`：未知音色、网格长度不是 16 的约数、`in` 引用了不存在的段落、总小节数与时长不符等，错误码走 `cli.*` 的 i18n，和 `motionEdit` 同一套风格。
- **导出节拍表**：`scoreGrid(score)` 返回 `{beats, downbeats, sections:[{id,at,end,energy}]}`（秒）；这是**精确的**，所以 motion-music.md §5 里的「节拍检测」对乐谱来说是白送的，而且不会有「低置信度」。

> 以上字段名是示意，真正定稿要等 spike（§7 第 0 阶段）看 Agent 实际会怎么写。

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

### 4.1 合成器

- **纯 JS、不依赖 Web Audio**：输入（乐谱 + 采样率）→ 输出立体声 `Float32Array`。振荡器（正弦 / 锯齿 / 方波 / 三角 / 噪声）、包络（ADSR）、一个双二阶滤波器、一个反馈延迟、一个简单混响（Schroeder）、鼓的合成（kick = 下扫正弦，snare = 噪声 + 音调，hat = 高通噪声）。无随机性依赖：噪声用带种子的伪随机，所以**同一份乐谱 + 种子得到逐字节相同的 PCM**。
- **为什么不直接用 Web Audio**：服务端导出路径是 Chrome 截图 + ffmpeg，没有 `OfflineAudioContext`；Go 不渲染。纯 JS 一个实现，Node、浏览器、Goja 都能跑，符合「核心逻辑一份，后端只做 I/O」（[architecture-review-2026-12.md](./architecture-review-2026-12.md) §1）。Web Audio 只用于**试听时的播放**（把 PCM 放进 `AudioBufferSourceNode`），不参与合成。
- **性能**：一首 30 s、44.1 kHz 立体声、约 8 个同时发声的复音，每秒几十万次振荡器步进，Node 里亚秒到数秒；编辑器里放进 Web Worker，试听用「渲染到 N 秒处」的惰性分块。这是**估算，未实测**。
- **位置**：乐谱格式、校验、展开、节拍网格是 core 的纯逻辑（和 `motionAudio.ts` 同层）；合成器是 `packages/export` 里的纯模块（它已有 `audio.ts` 的混音计划，且不依赖 core / 编辑器 / 服务端）。两者之间只传 plain 数据。是否要把合成器放进 core 是 §9 的开放问题（放 core 则 Goja 也能渲染，`go/core.js` 约 882 KB 还会再胖）。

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
- **Go**：`export: false` 不变，不渲染；编辑器预览在浏览器里渲染，所以 Go 宿主（Tingly Box）里**配乐照样能听**，只是没有服务端精确渲染——和现在的导入音频一样。

## 8. 版权与许可

- 乐谱 + 合成器是我们自己的、无采样的原创渲染，**没有曲库授权、Content ID、水印问题**，也没有每次生成的费用和限速。
- 我们不为 AI 生成内容的版权归属下判断（各法域不同）；`.sources.json` 记 `origin: score`、乐谱哈希和生成时的请求，供人自己留证。`check` 不为 `origin: score` 报许可警告。
- 依赖：不用 AGPL / GPL / NC 的库；采样音色（阶段 3）只收 CC0 / MIT 等能随 Apache-2.0 产品再分发的，逐个记来源；SoundFont 同理。
- 风格上避免「模仿某首歌」的提示：skill 里写一条（让 Agent 不照着某首名曲的旋律写）。这是一条行为准则，不是技术保证。

## 9. 需要用户决定（开放问题）

1. **定位**：同意「现在不做 kind，作为 motion 的附属，乐谱格式保持独立」吗？**升格为 `music` kind 的触发条件**建议是：出现不带画面、只要一首曲子的使用场景（用户反馈或 issue），并且乐谱在 motion 里已跑通一轮。
2. **命名**：「配乐」（用户词）+ `score`（文件）+ `music`（保留给将来的 kind），同意吗？
3. **先 spike**：同意先做一周的丢弃式 spike，让 Agent 真写一份谱、你亲耳听过再决定做不做 MVP 吗？（本说明没有听过任何合成结果；所有「够用」的判断都是推测。）
4. **与外部生成的关系**：A（乐谱）与 D（motion-music.md 的 MusicGen 卡片，暂缓）并存，还是 A 做成之后 D 就不再需要？
5. **合成器的位置**：放 `packages/export`（浏览器 + Node，Go 不渲染，推荐）还是放 core（Goja 也能渲染，`go/core.js` 变胖）？
6. **声音可重复性**：升级合成器是否允许老片子的声音改变？推荐**默认锁版本**（`synth` 字段，片子重开声音不变），代价是旧音色留在包里。
7. **音色边界**：能接受「电子 / 极简 / 氛围」风格、不做写实钢琴 / 弦乐 / 人声吗？要写实则必须上 D 或采样包（体积、许可）。
8. **范围**：slides 的背景音乐是否仍「暂不做」（motion-music.md §8）？

## 10. 未验证

- Agent 写乐谱的水平（尤其旋律）没有测过；spike 的第一件事。
- 纯 JS 合成器的音质与速度没有原型，估算值。
- 第三方库的许可（Strudel 的 AGPL、abcjs、各 SoundFont）只凭记忆，没有逐字核对；写进依赖前必须核。
- 未实现、未改产品代码；本说明的字段名与命令名都是示意。

## 11. 图

没有单独画布：本说明的比较表和 §4 的数据流足够，且 [motion-music.md](./motion-music.md) 没有图。实施时按 [self-design.md](./self-design.md) 在 `projects/tingly-design-ui-canvas` 的 motion 板上画「Sound 轨的乐谱片段」和「配乐面板」。
